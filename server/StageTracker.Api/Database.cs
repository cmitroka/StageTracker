using Dapper;
using Microsoft.Data.Sqlite;

namespace StageTracker.Api;

/// <summary>
/// SQLite access. Every connection runs <c>PRAGMA foreign_keys = ON</c> (spec section 10).
/// </summary>
public static class Database
{
    private static string _connectionString = "Data Source=stagetracker.db";

    public static void Initialize(IConfiguration configuration)
    {
        var configured = configuration["Database:Path"];
        var path = string.IsNullOrWhiteSpace(configured)
            ? Path.Combine(Directory.GetCurrentDirectory(), "stagetracker.db")
            : Path.GetFullPath(configured);

        var directory = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(directory))
        {
            Directory.CreateDirectory(directory);
        }

        _connectionString = $"Data Source={path}";

        using var connection = OpenConnection();
        connection.Execute(Schema);

        var opportunityCount = connection.ExecuteScalar<int>("SELECT COUNT(*) FROM opportunity");
        if (opportunityCount == 0)
        {
            Seed(connection);
        }
    }

    public static SqliteConnection OpenConnection()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();

        using var command = connection.CreateCommand();
        command.CommandText = "PRAGMA foreign_keys = ON;";
        command.ExecuteNonQuery();

        return connection;
    }

    public static string Today() => DateTime.Now.ToString("yyyy-MM-dd");

    /// <summary>Schema from spec section 10, made idempotent with IF NOT EXISTS.</summary>
    private const string Schema = """
        CREATE TABLE IF NOT EXISTS opportunity (
          id INTEGER PRIMARY KEY,
          company TEXT NOT NULL,
          job_title TEXT NOT NULL,
          work_mode TEXT CHECK (work_mode IN ('remote','hybrid','onsite')),
          priority TEXT NOT NULL DEFAULT 'B' CHECK (priority IN ('A','B','C')),
          status TEXT NOT NULL DEFAULT 'active'
            CHECK (status IN ('active','offer','rejected','withdrew','ghosted')),
          next_step_text TEXT,
          next_step_date TEXT,
          pay_value TEXT,
          pay_label TEXT CHECK (pay_label IN ('posted','ask','offer')),
          job_url TEXT,
          closed_reason TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS person (
          id INTEGER PRIMARY KEY,
          opportunity_id INTEGER NOT NULL REFERENCES opportunity(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          title TEXT, email TEXT, phone TEXT, linkedin_url TEXT,
          is_primary_contact INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS round (
          id INTEGER PRIMARY KEY,
          opportunity_id INTEGER NOT NULL REFERENCES opportunity(id) ON DELETE CASCADE,
          round_number INTEGER NOT NULL,
          name TEXT,
          state TEXT NOT NULL DEFAULT 'next_up' CHECK (state IN ('next_up','completed')),
          scheduled_at TEXT, time_zone TEXT, duration_min INTEGER,
          video_url TEXT, address TEXT, phone TEXT,
          prep_notes TEXT, questions_to_ask TEXT,
          went_well TEXT, improve TEXT, notes TEXT,
          rating TEXT CHECK (rating IN ('A+','A','A-','B+','B','B-','C+','C','C-','D+','D','D-','F')),
          guesstimate INTEGER CHECK (guesstimate BETWEEN 0 AND 100),
          completed_at TEXT,
          UNIQUE (opportunity_id, round_number),
          CHECK (state = 'completed' OR video_url IS NOT NULL OR address IS NOT NULL OR phone IS NOT NULL)
        );

        CREATE TABLE IF NOT EXISTS round_person (
          round_id INTEGER NOT NULL REFERENCES round(id) ON DELETE CASCADE,
          person_id INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
          PRIMARY KEY (round_id, person_id)
        );

        CREATE TABLE IF NOT EXISTS attachment (
          id INTEGER PRIMARY KEY,
          opportunity_id INTEGER NOT NULL REFERENCES opportunity(id) ON DELETE CASCADE,
          round_id INTEGER REFERENCES round(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN ('transcript','job_description','take_home','other')),
          filename TEXT, body TEXT, word_count INTEGER
        );

        CREATE TABLE IF NOT EXISTS event (
          id INTEGER PRIMARY KEY,
          opportunity_id INTEGER NOT NULL REFERENCES opportunity(id) ON DELETE CASCADE,
          round_id INTEGER REFERENCES round(id) ON DELETE SET NULL,
          event_date TEXT NOT NULL,
          note TEXT,
          type TEXT NOT NULL DEFAULT 'note'
        );

        CREATE TABLE IF NOT EXISTS offer (
          opportunity_id INTEGER PRIMARY KEY REFERENCES opportunity(id) ON DELETE CASCADE,
          base TEXT, bonus TEXT, equity TEXT, benefits TEXT,
          start_date TEXT, response_deadline TEXT, notes TEXT
        );

        CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);

        INSERT OR IGNORE INTO setting (key, value) VALUES ('amber_days', '5'), ('red_days', '10');

        DROP VIEW IF EXISTS v_grid;
        CREATE VIEW v_grid AS
        SELECT
          o.id, o.company, o.job_title, o.work_mode, o.priority, o.status,
          o.pay_value, o.pay_label, o.job_url, o.closed_reason, o.created_at,
          -- Spec section 13: while a Next Up exists the grid Next Step shows the earliest one
          -- ("Interview 4 · Hiring manager · Thu Dec 18, 2:00 PM"); cancelling restores the
          -- stored text automatically because the derivation simply stops applying.
          COALESCE(
            (SELECT 'Interview ' || r.round_number
               || CASE WHEN r.name IS NOT NULL AND r.name <> '' THEN ' · ' || r.name ELSE '' END
               || ' · ' || strftime('%a %b ', replace(r.scheduled_at, 'T', ' '))
               || ltrim(strftime('%d', replace(r.scheduled_at, 'T', ' ')), '0') || ', '
               || ltrim(strftime('%I', replace(r.scheduled_at, 'T', ' ')), '0') || ':'
               || strftime('%M', replace(r.scheduled_at, 'T', ' '))
               || ' ' || strftime('%p', replace(r.scheduled_at, 'T', ' '))
             FROM round r
             WHERE r.opportunity_id = o.id AND r.state = 'next_up'
             ORDER BY r.scheduled_at, r.round_number
             LIMIT 1),
            o.next_step_text) AS next_step_text,
          COALESCE(
            (SELECT substr(r.scheduled_at, 1, 10)
             FROM round r
             WHERE r.opportunity_id = o.id AND r.state = 'next_up'
             ORDER BY r.scheduled_at, r.round_number
             LIMIT 1),
            o.next_step_date) AS next_step_date,
          (SELECT MAX(event_date) FROM event e WHERE e.opportunity_id = o.id) AS last_event_date,
          -- Spec: "Today minus Last Event". date('now','localtime') keeps the day count on the
          -- user's calendar; julianday('now') is UTC and runs a day ahead in the evening.
          -- Clamped at 0: completing a round scheduled in the future would otherwise show
          -- negative waiting days (NULL for no events is preserved and coalesced downstream).
          CAST(MAX(0, julianday(date('now', 'localtime')) - julianday(
            (SELECT MAX(event_date) FROM event e WHERE e.opportunity_id = o.id))) AS INTEGER) AS days_waiting,
          (SELECT MAX(round_number) FROM round r
            WHERE r.opportunity_id = o.id AND r.state = 'completed') AS last_completed_round
        FROM opportunity o;
        """;

    /// <summary>Fictional sample rows so the grid can be checked against the mockup.</summary>
    private static void Seed(SqliteConnection connection)
    {
        const string insertOpportunity = """
            INSERT INTO opportunity
              (company, job_title, work_mode, priority, status, next_step_text, next_step_date, pay_value, pay_label, job_url, created_at)
            VALUES
              (@Company, @JobTitle, @WorkMode, @Priority, @Status, @NextStepText, @NextStepDate, @PayValue, @PayLabel, @JobUrl, @CreatedAt);
            SELECT last_insert_rowid();
            """;

        const string insertEvent = """
            INSERT INTO event (opportunity_id, event_date, note, type)
            VALUES (@OpportunityId, @Date, @Note, 'note');
            """;

        var today = DateTime.Now;
        var northwind = connection.ExecuteScalar<long>(insertOpportunity, new
        {
            Company = "Northwind Digital",
            JobTitle = "Senior Frontend Engineer",
            WorkMode = "remote",
            Priority = "A",
            Status = "active",
            NextStepText = "Scheduling round 3",
            NextStepDate = (string?)null,
            PayValue = "$165k",
            PayLabel = "posted",
            JobUrl = "https://example.com/northwind/senior-frontend",
            CreatedAt = today.AddDays(-12).ToString("yyyy-MM-dd")
        });
        connection.Execute(insertEvent, new { OpportunityId = northwind, Date = today.AddDays(-12).ToString("yyyy-MM-dd"), Note = "Added" });
        connection.Execute(insertEvent, new { OpportunityId = northwind, Date = today.AddDays(-10).ToString("yyyy-MM-dd"), Note = "Recruiter replied" });

        var cobalt = connection.ExecuteScalar<long>(insertOpportunity, new
        {
            Company = "Cobalt Health",
            JobTitle = "Product Designer",
            WorkMode = "hybrid",
            Priority = "B",
            Status = "active",
            NextStepText = "Recruiter screen",
            NextStepDate = today.AddDays(3).ToString("yyyy-MM-dd"),
            PayValue = "$140k",
            PayLabel = "ask",
            JobUrl = "https://example.com/cobalt/product-designer",
            CreatedAt = today.AddDays(-4).ToString("yyyy-MM-dd")
        });
        connection.Execute(insertEvent, new { OpportunityId = cobalt, Date = today.AddDays(-4).ToString("yyyy-MM-dd"), Note = "Added" });
        connection.Execute(insertEvent, new { OpportunityId = cobalt, Date = today.AddDays(-2).ToString("yyyy-MM-dd"), Note = "I followed up" });

        var lumen = connection.ExecuteScalar<long>(insertOpportunity, new
        {
            Company = "Lumen Robotics",
            JobTitle = "Staff Software Engineer",
            WorkMode = "onsite",
            Priority = "C",
            Status = "offer",
            NextStepText = "Reviewing offer",
            NextStepDate = today.AddDays(5).ToString("yyyy-MM-dd"),
            PayValue = "$185k + equity",
            PayLabel = "offer",
            JobUrl = "https://example.com/lumen/staff-engineer",
            CreatedAt = today.AddDays(-21).ToString("yyyy-MM-dd")
        });
        connection.Execute(insertEvent, new { OpportunityId = lumen, Date = today.AddDays(-21).ToString("yyyy-MM-dd"), Note = "Added" });
        connection.Execute(insertEvent, new { OpportunityId = lumen, Date = today.AddDays(-3).ToString("yyyy-MM-dd"), Note = "Interview N done" });
        connection.Execute(insertEvent, new { OpportunityId = lumen, Date = today.AddDays(-1).ToString("yyyy-MM-dd"), Note = "Offer received" });
    }
}
