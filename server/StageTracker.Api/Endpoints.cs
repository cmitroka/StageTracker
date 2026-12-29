using Dapper;
using Microsoft.Data.Sqlite;

namespace StageTracker.Api;

public record OpportunityRow(
    long Id,
    string Company,
    string JobTitle,
    string? WorkMode,
    string Priority,
    string Status,
    string Stage,
    string? NextStepText,
    string? NextStepDate,
    string? PayValue,
    string? PayLabel,
    string? JobUrl,
    string? ClosedReason,
    string CreatedAt,
    // ST-24: null when nothing qualifies (no past round and no past inbound contact
    // event); DaysWaiting is likewise null rather than 0 in that case.
    string? LastEventDate,
    string? LastEventLabel,
    long? DaysWaiting,
    long LastCompletedRound,
    // ST-21: stored initial contact date, nulled at read time when it is not before
    // the first actual round (see LastEventLogic.VisibleInitialContactDate).
    string? InitialContactDate,
    // ST-32: soonest upcoming non-cancelled round (at > now). Null when none remain.
    // DaysWaiting is unchanged; the UI replaces the waiting counter with a countdown
    // while NextInterviewAt is set. Last Event still means the newest item that
    // already happened.
    string? NextInterviewAt,
    string? NextInterviewLabel,
    long? NextInterviewInDays);

public record SettingsRow(int AmberDays, int RedDays);

public record CreateOpportunityRequest(
    string? Company,
    string? JobTitle,
    string? WorkMode,
    string? Priority,
    string? NextStepText,
    string? NextStepDate,
    string? PayValue,
    string? PayLabel,
    string? JobUrl,
    string? InitialContactDate);

public record LogEventRequest(string? Date, string? Note, string? NextStepText, string? NextStepDate);

public record StatusRequest(string? Status, string? ClosedReason);

/// <summary>null leaves a field alone; an empty string clears it (except Company/JobTitle,
/// which must stay non-empty).</summary>
public record UpdateOpportunityRequest(
    string? ClosedReason = null,
    string? Company = null,
    string? JobTitle = null,
    string? WorkMode = null,
    string? Priority = null,
    string? PayValue = null,
    string? PayLabel = null,
    string? NextStepText = null,
    string? NextStepDate = null,
    string? JobUrl = null,
    string? InitialContactDate = null);

public record EventRow(long Id, string EventDate, string Note, string Type);

public record SettingEntry(string Key, string Value);

public static class Endpoints
{
    private const string ActiveStatuses = "'active','offer'";
    private const string ClosedStatuses = "'rejected','withdrew','ghosted'";
    // ST-20: archived rows appear on neither grid; they have their own page.
    private const string ArchivedStatuses = "'archived'";

    /// <summary>
    /// Grid read model: v_grid plus the last event note and a formatted stage.
    /// Every expression column is wrapped in an explicit CAST: without one, SQLite reports no
    /// declared type, and on an empty result set (e.g. an empty Closed grid) Microsoft.Data.Sqlite
    /// cannot infer a value type either, so Dapper receives byte[] and fails to materialize.
    /// Nullable expression columns (NextStepText/NextStepDate come from COALESCEs in v_grid)
    /// additionally coalesce to '' — a CAST of NULL still reads back as byte[] when the first
    /// row read has no next step (e.g. single-row reads via ReadRow, or a grid whose first row
    /// is null-next-step) — and NormalizeRow maps '' back to null so the API contract is unchanged.
    /// </summary>
    private const string SelectGridRow = """
        SELECT
          o.id AS Id,
          o.company AS Company,
          o.job_title AS JobTitle,
          o.work_mode AS WorkMode,
          o.priority AS Priority,
          o.status AS Status,
          CAST(CASE WHEN o.last_completed_round IS NULL THEN 'Initial'
               ELSE 'Interview ' || o.last_completed_round END AS TEXT) AS Stage,
          CAST(COALESCE(o.next_step_text, '') AS TEXT) AS NextStepText,
          CAST(COALESCE(o.next_step_date, '') AS TEXT) AS NextStepDate,
          o.pay_value AS PayValue,
          o.pay_label AS PayLabel,
          o.job_url AS JobUrl,
          o.closed_reason AS ClosedReason,
          o.created_at AS CreatedAt,
          -- ST-24 placeholders: WithLastEvents overwrites these from rounds + contact
          -- events (LastEventLogic) before any row leaves the API. Typed literals keep
          -- Dapper's empty-set inference safe exactly like the coalesced columns above.
          CAST('' AS TEXT) AS LastEventDate,
          CAST('' AS TEXT) AS LastEventLabel,
          -- -1 sentinel (a CAST of NULL infers byte[] in Dapper; real values are >= 0).
          CAST(-1 AS INTEGER) AS DaysWaiting,
          CAST(COALESCE(CAST(o.last_completed_round AS INTEGER), 0) AS INTEGER) AS LastCompletedRound,
          CAST(COALESCE(o.initial_contact_date, '') AS TEXT) AS InitialContactDate,
          -- ST-32 placeholders: WithLastEvents overwrites these from upcoming rounds.
          CAST('' AS TEXT) AS NextInterviewAt,
          CAST('' AS TEXT) AS NextInterviewLabel,
          CAST(-1 AS INTEGER) AS NextInterviewInDays
        FROM v_grid o
        """;

    public static void MapStageTrackerEndpoints(this WebApplication app)
    {
        var api = app.MapGroup("/api");

        api.MapGet("/settings", GetSettings)
            .WithName("GetSettings")
            .Produces<SettingsRow>();

        api.MapGet("/opportunities", ListOpportunities)
            .WithName("ListOpportunities")
            .Produces<OpportunityRow[]>();

        api.MapGet("/opportunities/{id:int}", GetOpportunity)
            .WithName("GetOpportunity")
            .Produces<OpportunityRow>()
            .Produces(StatusCodes.Status404NotFound);

        api.MapPost("/opportunities", CreateOpportunity)
            .WithName("CreateOpportunity")
            .Produces<OpportunityRow>(StatusCodes.Status201Created)
            .Produces(StatusCodes.Status400BadRequest);

        api.MapPost("/opportunities/{id:int}/events", LogEvent)
            .WithName("LogEvent")
            .Produces(StatusCodes.Status410Gone)
            .Produces(StatusCodes.Status404NotFound);

        api.MapPost("/opportunities/{id:int}/status", SetStatus)
            .WithName("SetStatus")
            .Produces<OpportunityRow>()
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status400BadRequest);

        api.MapPatch("/opportunities/{id:int}", UpdateOpportunity)
            .WithName("UpdateOpportunity")
            .Produces<OpportunityRow>()
            .Produces(StatusCodes.Status404NotFound);

        api.MapGet("/opportunities/{id:int}/events", ListEvents)
            .WithName("ListEvents")
            .Produces<EventRow[]>()
            .Produces(StatusCodes.Status404NotFound);
    }

    internal static IResult GetSettings()
    {
        using var db = Database.OpenConnection();
        var values = db
            .Query<SettingEntry>("SELECT key AS Key, value AS Value FROM setting")
            .ToDictionary(row => row.Key, row => row.Value);

        return Results.Ok(new SettingsRow(
            AmberDays: ParseThreshold(values, "amber_days", 5),
            RedDays: ParseThreshold(values, "red_days", 10)));
    }

    internal static IResult ListOpportunities(string? grid)
    {
        // ST-20: 'archived' is its own list — archived rows show on neither the Active
        // nor the Closed grid. Anything unrecognised falls back to Active.
        var archived = grid == "archived";
        var closed = grid == "closed" || archived;
        var statuses = archived ? ArchivedStatuses : closed ? ClosedStatuses : ActiveStatuses;
        var where = $"WHERE o.status IN ({statuses})";

        using var db = Database.OpenConnection();

        // Dapper builds its row deserializer before reading a single row. On an empty result set
        // Microsoft.Data.Sqlite reports byte[] for expression columns (Stage, DaysWaiting, ...)
        // because there is no value to infer a type from, and materialization throws. An empty
        // grid must therefore be answered before the row query runs.
        var hasRows = db.ExecuteScalar<int>(
            $"SELECT EXISTS(SELECT 1 FROM v_grid o {where})") == 1;
        if (!hasRows)
        {
            return Results.Ok(new List<OpportunityRow>());
        }

        // No SQL ORDER BY: ST-24 Last Event / Days Waiting are computed in C#
        // (WithLastEvents) and the historical ordering below is applied in memory.
        // Spec section 3: offers pinned, then longest waiting. Section 4: Last Event,
        // newest first. ST-8: a Next Up due within 7 days lifts its row above the
        // waiting list (soonest first).
        var rows = db.Query<OpportunityRow>(SelectGridRow + "\n" + where)
            .Select(NormalizeRow)
            .ToList();

        var now = DateTime.Now;
        var enriched = WithLastEvents(db, rows, now);
        var dueSoon = DueSoonByOpportunity(db, rows, now);

        var ordered = closed
            ? enriched
                .OrderBy(row => row.LastEventDate is null ? 1 : 0)
                .ThenByDescending(row => row.LastEventDate)
                .ThenByDescending(row => row.Id)
            : enriched
                .OrderBy(row => row.Status == "offer" ? 0 : 1)
                .ThenBy(row => dueSoon.TryGetValue(row.Id, out var due) && due is not null ? 0 : 1)
                .ThenBy(row => dueSoon.TryGetValue(row.Id, out var due) && due is not null
                    ? due.Value
                    : DateTime.MaxValue)
                .ThenByDescending(row => row.DaysWaiting ?? -1)
                .ThenByDescending(row => row.Id);

        return Results.Ok(ordered.ToList());
    }

    internal static IResult GetOpportunity(int id)
    {
        using var db = Database.OpenConnection();
        if (!OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        return Results.Ok(ReadRow(db, id));
    }

    internal static IResult CreateOpportunity(CreateOpportunityRequest request)
    {
        var errors = new Dictionary<string, string[]>();
        if (string.IsNullOrWhiteSpace(request.Company))
        {
            errors["company"] = ["Company is required."];
        }

        if (string.IsNullOrWhiteSpace(request.JobTitle))
        {
            errors["jobTitle"] = ["Job is required."];
        }

        if (request.WorkMode is not null && request.WorkMode is not ("remote" or "hybrid" or "onsite"))
        {
            errors["workMode"] = ["Must be remote, hybrid or onsite."];
        }

        if (request.Priority is not null && request.Priority is not ("A" or "B" or "C"))
        {
            errors["priority"] = ["Must be A, B or C."];
        }

        if (request.PayLabel is not null && request.PayLabel is not ("posted" or "ask" or "offer"))
        {
            errors["payLabel"] = ["Must be posted, ask or offer."];
        }

        if (!string.IsNullOrWhiteSpace(request.InitialContactDate)
            && !DateTime.TryParseExact(request.InitialContactDate.Trim(), "yyyy-MM-dd", null,
                System.Globalization.DateTimeStyles.None, out _))
        {
            errors["initialContactDate"] = ["Use the format yyyy-MM-dd."];
        }

        if (errors.Count > 0)
        {
            return Results.ValidationProblem(errors);
        }

        using var db = Database.OpenConnection();
        using var transaction = db.BeginTransaction();

        var id = db.ExecuteScalar<long>(
            """
            INSERT INTO opportunity
              (company, job_title, work_mode, priority, status, next_step_text, next_step_date,
               initial_contact_date, pay_value, pay_label, job_url, created_at)
            VALUES
              (@Company, @JobTitle, @WorkMode, @Priority, 'active', @NextStepText, @NextStepDate,
               @InitialContactDate, @PayValue, @PayLabel, @JobUrl, @CreatedAt);
            SELECT last_insert_rowid();
            """,
            new
            {
                request.Company,
                request.JobTitle,
                request.WorkMode,
                Priority = request.Priority ?? "B",
                request.NextStepText,
                request.NextStepDate,
                InitialContactDate = string.IsNullOrWhiteSpace(request.InitialContactDate)
                    ? null
                    : request.InitialContactDate.Trim(),
                request.PayValue,
                request.PayLabel,
                request.JobUrl,
                CreatedAt = Database.Today()
            },
            transaction);

        // Spec section 8: Last Event defaults to today with the note "Added".
        db.Execute(
            "INSERT INTO event (opportunity_id, event_date, note, type) VALUES (@id, @date, 'Added', 'note')",
            new { id, date = Database.Today() },
            transaction);

        transaction.Commit();

        var row = ReadRow(db, (int)id);

        return Results.Created($"/api/opportunities/{row.Id}", row);
    }

    /// <summary>
    /// ST-34: legacy POST /events is deprecated. Human contact updates must go through
    /// POST /api/opportunities/{id}/contact-events so Last Event and Days Waiting move.
    /// System audit rows (Added, Interview N scheduled) are written internally only.
    /// </summary>
    internal static IResult LogEvent(int id, LogEventRequest request)
    {
        using var db = Database.OpenConnection();
        if (!OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        return Results.Problem(
            title: "Legacy /events writes are deprecated.",
            detail: "Log human contact updates with POST /api/opportunities/{id}/contact-events. GET /api/opportunities/{id}/events is a read-only system audit log. Optional next-step updates belong on PATCH /api/opportunities/{id}.",
            statusCode: StatusCodes.Status410Gone);
    }

    /// <summary>Spec sections 6 and 7: explicit status rules. Ghosted is only ever user-set.
    /// ST-20: archiving/unarchiving also goes through here (status 'archived' / back to
    /// 'active'); an archived row takes an optional note, like Ghosted.</summary>
    internal static IResult SetStatus(int id, StatusRequest request)
    {
        var status = request.Status?.Trim().ToLowerInvariant();
        var errors = new Dictionary<string, string[]>();

        if (status is not ("active" or "offer" or "rejected" or "withdrew" or "ghosted" or "archived"))
        {
            errors["status"] = ["Must be active, offer, rejected, withdrew, ghosted or archived."];
        }

        var reason = string.IsNullOrWhiteSpace(request.ClosedReason) ? null : request.ClosedReason.Trim();
        if (status is "rejected" or "withdrew" && reason is null)
        {
            errors["closedReason"] = [status == "rejected"
                ? "A reason is required when marking Rejected."
                : "A reason is required when marking Withdrew."];
        }

        if (errors.Count > 0)
        {
            return Results.ValidationProblem(errors);
        }

        using var db = Database.OpenConnection();
        if (!OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        var retainsReason = status is "rejected" or "withdrew" or "ghosted" or "archived";
        db.Execute(
            "UPDATE opportunity SET status = @status, closed_reason = @reason WHERE id = @id",
            new { id, status, reason = retainsReason ? reason : null });

        return Results.Ok(ReadRow(db, id));
    }

    /// <summary>Spec section 4 (Closed grid Reason/Note) and ST-7 (editable header fields).
    /// Null leaves a field alone; an empty string clears it.</summary>
    internal static IResult UpdateOpportunity(int id, UpdateOpportunityRequest request)
    {
        using var db = Database.OpenConnection();
        if (!OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        var errors = new Dictionary<string, string[]>();

        // Columns that may never be emptied.
        if (request.Company is not null && string.IsNullOrWhiteSpace(request.Company))
        {
            errors["company"] = ["Company cannot be empty."];
        }
        if (request.JobTitle is not null && string.IsNullOrWhiteSpace(request.JobTitle))
        {
            errors["jobTitle"] = ["Job title cannot be empty."];
        }
        if (request.Priority is not null && request.Priority is not ("A" or "B" or "C"))
        {
            errors["priority"] = ["Priority must be A, B or C."];
        }
        if (request.WorkMode is not null
            && request.WorkMode is not ("" or "remote" or "hybrid" or "onsite"))
        {
            errors["workMode"] = ["Work mode must be remote, hybrid or onsite."];
        }
        if (request.PayLabel is not null
            && request.PayLabel is not ("" or "posted" or "ask" or "offer"))
        {
            errors["payLabel"] = ["Pay label must be posted, ask or offer."];
        }
        if (request.NextStepDate is not null
            && request.NextStepDate != string.Empty
            && !DateTime.TryParseExact(request.NextStepDate, "yyyy-MM-dd", null,
                System.Globalization.DateTimeStyles.None, out _))
        {
            errors["nextStepDate"] = ["Use the format yyyy-MM-dd."];
        }
        if (request.InitialContactDate is not null
            && request.InitialContactDate != string.Empty
            && !DateTime.TryParseExact(request.InitialContactDate.Trim(), "yyyy-MM-dd", null,
                System.Globalization.DateTimeStyles.None, out _))
        {
            errors["initialContactDate"] = ["Use the format yyyy-MM-dd."];
        }
        if (request.JobUrl is not null
            && request.JobUrl.Trim() != string.Empty
            && (!Uri.TryCreate(request.JobUrl.Trim(), UriKind.Absolute, out var uri)
                || (uri.Scheme != "http" && uri.Scheme != "https")))
        {
            errors["jobUrl"] = ["The posting URL must start with http:// or https://."];
        }

        if (errors.Count > 0)
        {
            return Results.ValidationProblem(errors);
        }

        var sets = new List<string>();
        var parameters = new DynamicParameters();
        parameters.Add("id", id);
        var index = 0;

        void Set(string column, object? value)
        {
            var name = $"p{++index}";
            sets.Add($"{column} = @{name}");
            parameters.Add(name, value);
        }

        void SetText(string column, string? value, bool clearable = true)
        {
            if (value is null) return;
            var trimmed = value.Trim();
            if (trimmed == string.Empty)
            {
                if (clearable) Set(column, null);
                return;
            }
            Set(column, trimmed);
        }

        SetText("closed_reason", request.ClosedReason);
        SetText("company", request.Company, clearable: false);
        SetText("job_title", request.JobTitle, clearable: false);
        SetText("work_mode", request.WorkMode);
        SetText("priority", request.Priority, clearable: false);
        SetText("pay_value", request.PayValue);
        SetText("pay_label", request.PayLabel);
        SetText("next_step_text", request.NextStepText);
        SetText("next_step_date", request.NextStepDate);
        SetText("initial_contact_date", request.InitialContactDate);
        SetText("job_url", request.JobUrl);

        if (sets.Count > 0)
        {
            db.Execute(
                $"UPDATE opportunity SET {string.Join(", ", sets)} WHERE id = @id",
                parameters);
        }

        return Results.Ok(ReadRow(db, id));
    }

    internal static bool OpportunityExists(SqliteConnection db, int id)
        => db.ExecuteScalar<int>("SELECT COUNT(*) FROM opportunity WHERE id = @id", new { id }) > 0;

    /// <summary>
    /// ST-34: read-only system audit log (Added, Interview N scheduled, Interview N done,
    /// and any historical notes). These rows never drive Last Event. Human contact
    /// updates live on /contact-events.
    /// </summary>
    internal static IResult ListEvents(int id)
    {
        using var db = Database.OpenConnection();
        if (!OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        // Same empty-result-set constraint as ListOpportunities: no rows means no types to infer.
        var hasEvents = db.ExecuteScalar<int>(
            "SELECT EXISTS(SELECT 1 FROM event WHERE opportunity_id = @id)", new { id }) == 1;
        if (!hasEvents)
        {
            return Results.Ok(new List<EventRow>());
        }

        var rows = db.Query<EventRow>(
            """
            SELECT id AS Id, event_date AS EventDate, CAST(COALESCE(note, '') AS TEXT) AS Note, type AS Type
            FROM event
            WHERE opportunity_id = @id
            ORDER BY event_date DESC, id DESC
            """,
            new { id });

        return Results.Ok(rows.ToList());
    }

    private static OpportunityRow ReadRow(SqliteConnection db, int id)
    {
        var row = NormalizeRow(db.QuerySingle<OpportunityRow>(
            SelectGridRow + "\n WHERE o.id = @id", new { id }));
        return WithLastEvents(db, [row], DateTime.Now)[0];
    }

    /// <summary>SelectGridRow coalesces nullable next-step columns to '' (see its comment);
    /// map '' back to null so clients still see null for "no next step". The ST-24
    /// Last Event placeholders are ''/NULL as well and are overwritten by WithLastEvents.</summary>
    private static OpportunityRow NormalizeRow(OpportunityRow row)
        => row with
        {
            NextStepText = row.NextStepText is "" ? null : row.NextStepText,
            NextStepDate = row.NextStepDate is "" ? null : row.NextStepDate,
            LastEventDate = row.LastEventDate is "" ? null : row.LastEventDate,
            LastEventLabel = row.LastEventLabel is "" ? null : row.LastEventLabel,
            DaysWaiting = row.DaysWaiting is -1 ? null : row.DaysWaiting,
            InitialContactDate = row.InitialContactDate is "" ? null : row.InitialContactDate,
            NextInterviewAt = row.NextInterviewAt is "" ? null : row.NextInterviewAt,
            NextInterviewLabel = row.NextInterviewLabel is "" ? null : row.NextInterviewLabel,
            NextInterviewInDays = row.NextInterviewInDays is -1 ? null : row.NextInterviewInDays,
        };

    /// <summary>
    /// ST-24: computes Last Event / Days Waiting at read time from each opportunity's
    /// rounds and contact events (LastEventLogic). One batched fetch per table rather
    /// than a query per row. Editing or deleting a round/contact event is therefore
    /// reflected on the very next read. ST-21: the same round fetch also decides
    /// whether the stored initial contact date precedes the first actual round.
    /// </summary>
    private static List<OpportunityRow> WithLastEvents(
        SqliteConnection db, List<OpportunityRow> rows, DateTime now)
    {
        if (rows.Count == 0) return rows;

        var ids = rows.Select(row => row.Id).ToList();

        var roundsByOpportunity = db.Query<(long OpportunityId, long Id, long RoundNumber, string? Name, string State, string? ScheduledAt)>(
            """
            SELECT opportunity_id AS OpportunityId, id AS Id, round_number AS RoundNumber,
                   name AS Name, state AS State, scheduled_at AS ScheduledAt
            FROM round
            WHERE opportunity_id IN @ids
            """, new { ids })
            .GroupBy(round => round.OpportunityId)
            .ToDictionary(
                group => group.Key,
                group => group.Select(round => new RoundTiming(
                    round.Id, round.RoundNumber, round.Name, round.State, round.ScheduledAt)).ToList());

        var eventsByOpportunity = db.Query<(long OpportunityId, long Id, string EventDate, string Type, string Direction, string? Summary)>(
            """
            SELECT opportunity_id AS OpportunityId, id AS Id, event_date AS EventDate,
                   type AS Type, direction AS Direction, summary AS Summary
            FROM contact_event
            WHERE opportunity_id IN @ids
            """, new { ids })
            .GroupBy(contactEvent => contactEvent.OpportunityId)
            .ToDictionary(
                group => group.Key,
                group => group.Select(contactEvent => new ContactEventTiming(
                    contactEvent.Id, contactEvent.EventDate, contactEvent.Type,
                    contactEvent.Direction, contactEvent.Summary)).ToList());

        return rows.Select(row =>
        {
            var roundsForRow = roundsByOpportunity.TryGetValue(row.Id, out var rounds) ? rounds : [];
            var winner = LastEventLogic.ComputeWinner(
                roundsForRow,
                eventsByOpportunity.TryGetValue(row.Id, out var contactEvents) ? contactEvents : [],
                now);
            var upcoming = LastEventLogic.SoonestUpcomingRound(roundsForRow, now);

            return row with
            {
                LastEventDate = winner?.At.ToString("yyyy-MM-dd"),
                LastEventLabel = winner?.Label,
                DaysWaiting = LastEventLogic.DaysWaiting(winner, now),
                // ST-21: surface the stored initial contact date only when it is
                // before the first actual (non-cancelled) round.
                InitialContactDate = LastEventLogic.VisibleInitialContactDate(
                    row.InitialContactDate, roundsForRow),
                NextInterviewAt = upcoming?.At.ToString("yyyy-MM-ddTHH:mm"),
                NextInterviewLabel = upcoming?.Label,
                NextInterviewInDays = LastEventLogic.DaysUntilInterview(upcoming, now),
            };
        }).ToList();
    }

    /// <summary>Earliest Next Up scheduled within 7 days (date comparison, as the old SQL
    /// ORDER BY did) per opportunity; null/absent when none is due soon.</summary>
    private static Dictionary<long, DateTime?> DueSoonByOpportunity(
        SqliteConnection db, List<OpportunityRow> rows, DateTime now)
    {
        if (rows.Count == 0) return [];

        var ids = rows.Select(row => row.Id).ToList();
        var dueSoon = db.Query<(long OpportunityId, string? ScheduledAt)>(
            """
            SELECT opportunity_id AS OpportunityId, scheduled_at AS ScheduledAt
            FROM round
            WHERE opportunity_id IN @ids AND state = 'next_up'
            """, new { ids });

        var cutoff = now.Date.AddDays(7);
        return dueSoon
            .GroupBy(round => round.OpportunityId)
            .ToDictionary(
                group => group.Key,
                group => group
                    .Select(round => LastEventLogic.ParseMoment(round.ScheduledAt))
                    .Where(at => at is not null && at.Value.Date <= cutoff)
                    .Select(at => at!.Value)
                    .OrderBy(at => at)
                    .Cast<DateTime?>()
                    .FirstOrDefault());
    }

    private static int ParseThreshold(Dictionary<string, string> values, string key, int fallback)
        => values.TryGetValue(key, out var raw) && int.TryParse(raw, out var parsed) ? parsed : fallback;
}
