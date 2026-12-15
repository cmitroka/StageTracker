using Dapper;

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

public record SettingEntry(string Key, string Value);

public static class Endpoints
{
    private const string ActiveStatuses = "'active','offer'";
    private const string ClosedStatuses = "'rejected','withdrew','ghosted'";

    /// <summary>Grid read model: v_grid plus the last event note and a formatted stage.</summary>
    private const string SelectGridRow = """
        SELECT
          o.id AS Id,
          o.company AS Company,
          o.job_title AS JobTitle,
          o.work_mode AS WorkMode,
          o.priority AS Priority,
          o.status AS Status,
          CASE WHEN o.last_completed_round IS NULL THEN 'Initial'
               ELSE 'Interview ' || o.last_completed_round END AS Stage,
          o.next_step_text AS NextStepText,
          o.next_step_date AS NextStepDate,
          o.pay_value AS PayValue,
          o.pay_label AS PayLabel,
          o.job_url AS JobUrl,
          o.closed_reason AS ClosedReason,
          o.created_at AS CreatedAt,
          COALESCE(o.last_event_date, '') AS LastEventDate,
          COALESCE((SELECT e.note FROM event e
             WHERE e.opportunity_id = o.id
             ORDER BY e.event_date DESC, e.id DESC LIMIT 1), '') AS LastEventNote,
          COALESCE(o.days_waiting, 0) AS DaysWaiting,
          COALESCE(CAST(o.last_completed_round AS INTEGER), 0) AS LastCompletedRound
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
        var statuses = grid == "closed" ? ClosedStatuses : ActiveStatuses;

        using var db = Database.OpenConnection();
        var rows = db.Query<OpportunityRow>(
            SelectGridRow + "\n" + $"""
                WHERE o.status IN ({statuses})
                ORDER BY (o.status = 'offer') DESC, o.days_waiting DESC, o.id DESC
                """);

        return Results.Ok(rows.ToList());
    }

    internal static IResult GetOpportunity(int id)
    {
        using var db = Database.OpenConnection();
        var row = db.QueryFirstOrDefault<OpportunityRow>(
            SelectGridRow + "\n WHERE o.id = @id",
            new { id });

        return row is null ? Results.NotFound() : Results.Ok(row);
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

    private static int ParseThreshold(Dictionary<string, string> values, string key, int fallback)
        => values.TryGetValue(key, out var raw) && int.TryParse(raw, out var parsed) ? parsed : fallback;
}
