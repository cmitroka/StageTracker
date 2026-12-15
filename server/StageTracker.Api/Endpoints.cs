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
    string LastEventDate,
    string LastEventNote,
    long DaysWaiting,
    long LastCompletedRound);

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
    string? JobUrl);

public record LogEventRequest(string? Date, string? Note, string? NextStepText, string? NextStepDate);

public record StatusRequest(string? Status, string? ClosedReason);

public record UpdateOpportunityRequest(string? ClosedReason);

public record EventRow(long Id, string EventDate, string Note, string Type);

public record SettingEntry(string Key, string Value);

public static class Endpoints
{
    private const string ActiveStatuses = "'active','offer'";
    private const string ClosedStatuses = "'rejected','withdrew','ghosted'";

    /// <summary>
    /// Grid read model: v_grid plus the last event note and a formatted stage.
    /// Every expression column is wrapped in an explicit CAST: without one, SQLite reports no
    /// declared type, and on an empty result set (e.g. an empty Closed grid) Microsoft.Data.Sqlite
    /// cannot infer a value type either, so Dapper receives byte[] and fails to materialize.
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
          o.next_step_text AS NextStepText,
          o.next_step_date AS NextStepDate,
          o.pay_value AS PayValue,
          o.pay_label AS PayLabel,
          o.job_url AS JobUrl,
          o.closed_reason AS ClosedReason,
          o.created_at AS CreatedAt,
          CAST(COALESCE(o.last_event_date, '') AS TEXT) AS LastEventDate,
          CAST(COALESCE((SELECT e.note FROM event e
             WHERE e.opportunity_id = o.id
             ORDER BY e.event_date DESC, e.id DESC LIMIT 1), '') AS TEXT) AS LastEventNote,
          CAST(COALESCE(o.days_waiting, 0) AS INTEGER) AS DaysWaiting,
          CAST(COALESCE(CAST(o.last_completed_round AS INTEGER), 0) AS INTEGER) AS LastCompletedRound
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
            .Produces<OpportunityRow>()
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status400BadRequest);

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
        var closed = grid == "closed";
        var statuses = closed ? ClosedStatuses : ActiveStatuses;
        var where = $"WHERE o.status IN ({statuses})";

        // Spec section 3: offers pinned, then longest waiting. Section 4: Last Event, newest first.
        var order = closed
            ? "ORDER BY o.last_event_date DESC, o.id DESC"
            : "ORDER BY (o.status = 'offer') DESC, o.days_waiting DESC, o.id DESC";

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

        var rows = db.Query<OpportunityRow>(
            SelectGridRow + "\n" + where + "\n" + order);

        return Results.Ok(rows.ToList());
    }

    internal static IResult GetOpportunity(int id)
    {
        using var db = Database.OpenConnection();
        if (!OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        var row = db.QuerySingle<OpportunityRow>(
            SelectGridRow + "\n WHERE o.id = @id",
            new { id });

        return Results.Ok(row);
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
               pay_value, pay_label, job_url, created_at)
            VALUES
              (@Company, @JobTitle, @WorkMode, @Priority, 'active', @NextStepText, @NextStepDate,
               @PayValue, @PayLabel, @JobUrl, @CreatedAt);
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

        var row = db.QuerySingle<OpportunityRow>(
            SelectGridRow + "\n WHERE o.id = @id",
            new { id });

        return Results.Created($"/api/opportunities/{row.Id}", row);
    }

    /// <summary>Spec section 5: log an event, optionally refreshing the Next Step.</summary>
    internal static IResult LogEvent(int id, LogEventRequest request)
    {
        var errors = new Dictionary<string, string[]>();
        if (string.IsNullOrWhiteSpace(request.Note))
        {
            errors["note"] = ["Note is required."];
        }

        var date = string.IsNullOrWhiteSpace(request.Date) ? Database.Today() : request.Date.Trim();
        if (!DateTime.TryParseExact(date, "yyyy-MM-dd", null, System.Globalization.DateTimeStyles.None, out _))
        {
            errors["date"] = ["Use the format yyyy-MM-dd."];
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

        using var transaction = db.BeginTransaction();
        db.Execute(
            "INSERT INTO event (opportunity_id, event_date, note, type) VALUES (@id, @date, @note, 'note')",
            new { id, date, note = request.Note!.Trim() },
            transaction);

        // Null leaves the field alone; an empty string clears it.
        if (request.NextStepText is not null || request.NextStepDate is not null)
        {
            db.Execute(
                """
                UPDATE opportunity SET
                  next_step_text = COALESCE(@text, next_step_text),
                  next_step_date = COALESCE(@stepDate, next_step_date)
                WHERE id = @id
                """,
                new { id, text = request.NextStepText, stepDate = request.NextStepDate },
                transaction);
        }

        transaction.Commit();

        return Results.Ok(ReadRow(db, id));
    }

    /// <summary>Spec sections 6 and 7: explicit status rules. Ghosted is only ever user-set.</summary>
    internal static IResult SetStatus(int id, StatusRequest request)
    {
        var status = request.Status?.Trim().ToLowerInvariant();
        var errors = new Dictionary<string, string[]>();

        if (status is not ("active" or "offer" or "rejected" or "withdrew" or "ghosted"))
        {
            errors["status"] = ["Must be active, offer, rejected, withdrew or ghosted."];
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

        var closed = status is "rejected" or "withdrew" or "ghosted";
        db.Execute(
            "UPDATE opportunity SET status = @status, closed_reason = @reason WHERE id = @id",
            new { id, status, reason = closed ? reason : null });

        return Results.Ok(ReadRow(db, id));
    }

    /// <summary>Spec section 4: the Closed grid's Reason/Note column is editable.</summary>
    internal static IResult UpdateOpportunity(int id, UpdateOpportunityRequest request)
    {
        using var db = Database.OpenConnection();
        if (!OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        if (request.ClosedReason is not null)
        {
            var trimmed = request.ClosedReason.Trim();
            db.Execute(
                "UPDATE opportunity SET closed_reason = @reason WHERE id = @id",
                new { id, reason = trimmed == string.Empty ? null : trimmed });
        }

        return Results.Ok(ReadRow(db, id));
    }

    private static bool OpportunityExists(SqliteConnection db, int id)
        => db.ExecuteScalar<int>("SELECT COUNT(*) FROM opportunity WHERE id = @id", new { id }) > 0;

    /// <summary>Spec section 5: the row's activity log, newest first.</summary>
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
        => db.QuerySingle<OpportunityRow>(SelectGridRow + "\n WHERE o.id = @id", new { id });

    private static int ParseThreshold(Dictionary<string, string> values, string key, int fallback)
        => values.TryGetValue(key, out var raw) && int.TryParse(raw, out var parsed) ? parsed : fallback;
}
