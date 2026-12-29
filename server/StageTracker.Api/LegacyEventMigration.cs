using Dapper;
using Microsoft.Data.Sqlite;

namespace StageTracker.Api;

/// <summary>
/// ST-34: one-time, repeatable review of the legacy <c>event</c> audit log.
/// System rows stay on the audit log and never become contact events. Rows that
/// already have a matching contact event are left alone. Remaining human-looking
/// notes have no type or direction, so they are recorded for manual review
/// instead of being guessed into <c>contact_event</c>.
/// </summary>
public static class LegacyEventMigration
{
    public const string StatusMigrated = "migrated";
    public const string StatusSkippedSystem = "skipped_system";
    public const string StatusSkippedDuplicate = "skipped_duplicate";
    public const string StatusNeedsReview = "needs_review";

    public static void EnsureTable(SqliteConnection connection)
    {
        connection.Execute(
            """
            CREATE TABLE IF NOT EXISTS legacy_event_migration (
              event_id INTEGER PRIMARY KEY REFERENCES event(id) ON DELETE CASCADE,
              status TEXT NOT NULL,
              contact_event_id INTEGER,
              reason TEXT
            );
            """);
    }

    /// <summary>Idempotent: already-classified event ids are left unchanged.</summary>
    public static void Run(SqliteConnection connection)
    {
        EnsureTable(connection);

        // CAST/COALESCE still materializes as byte[] on some SQLite result sets, so
        // read loosely and normalize the note the same way ListEvents does.
        var pending = connection.Query(
            """
            SELECT e.id AS Id, e.opportunity_id AS OpportunityId, e.event_date AS EventDate,
                   CAST(COALESCE(e.note, '') AS TEXT) AS Note, e.type AS Type
            FROM event e
            WHERE NOT EXISTS (
              SELECT 1 FROM legacy_event_migration m WHERE m.event_id = e.id
            )
            """)
            .Select(row => new LegacyEventRow(
                (long)row.Id,
                (long)row.OpportunityId,
                Convert.ToString(row.EventDate) ?? string.Empty,
                AsText(row.Note),
                Convert.ToString(row.Type) ?? "note"))
            .ToList();

        foreach (var row in pending)
        {
            if (IsSystemAudit(row.Type, row.Note))
            {
                Record(connection, row.Id, StatusSkippedSystem, null, "System audit row; never drives Last Event.");
                continue;
            }

            var duplicateId = FindDuplicateContactEvent(connection, row);
            if (duplicateId is not null)
            {
                Record(connection, row.Id, StatusSkippedDuplicate, duplicateId,
                    "A contact event already covers this opportunity, date and summary.");
                continue;
            }

            Record(connection, row.Id, StatusNeedsReview, null,
                "Legacy note has no contact type or direction; re-log it on /contact-events if it was a real contact.");
        }
    }

    public static bool IsSystemAudit(string? type, string? note)
    {
        if (string.Equals(type, "round_scheduled", StringComparison.OrdinalIgnoreCase)
            || string.Equals(type, "round_completed", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        var trimmed = (note ?? string.Empty).Trim();
        if (trimmed.Equals("Added", StringComparison.OrdinalIgnoreCase)) return true;
        if (trimmed.StartsWith("Interview ", StringComparison.OrdinalIgnoreCase)
            && (trimmed.EndsWith(" scheduled", StringComparison.OrdinalIgnoreCase)
                || trimmed.EndsWith(" done", StringComparison.OrdinalIgnoreCase)))
        {
            return true;
        }

        return false;
    }

    private static long? FindDuplicateContactEvent(SqliteConnection connection, LegacyEventRow row)
    {
        var datePrefix = row.EventDate.Length >= 10 ? row.EventDate[..10] : row.EventDate;
        return connection.ExecuteScalar<long?>(
            """
            SELECT id FROM contact_event
            WHERE opportunity_id = @OpportunityId
              AND substr(event_date, 1, 10) = @datePrefix
              AND COALESCE(summary, '') = @Note
            ORDER BY id
            LIMIT 1
            """,
            new { row.OpportunityId, datePrefix, row.Note });
    }

    private static string AsText(object? value)
        => value switch
        {
            null => string.Empty,
            byte[] bytes => System.Text.Encoding.UTF8.GetString(bytes),
            _ => Convert.ToString(value) ?? string.Empty,
        };

    private static void Record(
        SqliteConnection connection, long eventId, string status, long? contactEventId, string reason)
    {
        connection.Execute(
            """
            INSERT OR IGNORE INTO legacy_event_migration (event_id, status, contact_event_id, reason)
            VALUES (@eventId, @status, @contactEventId, @reason)
            """,
            new { eventId, status, contactEventId, reason });
    }

    private record LegacyEventRow(long Id, long OpportunityId, string EventDate, string Note, string Type);
}
