using Dapper;
using Microsoft.Data.Sqlite;

namespace StageTracker.Api;

/// <summary>ST-24 contact event: a non-interview contact such as a recruiter email or call.</summary>
public record ContactEventRow(
    long Id,
    long OpportunityId,
    string EventDate,
    string Type,
    string Direction,
    string? Summary,
    string CreatedAt);

public record CreateContactEventRequest(string? EventDate, string? Type, string? Direction, string? Summary);

/// <summary>null leaves a field alone; an empty Summary clears it. Required fields may not be emptied.</summary>
public record UpdateContactEventRequest(
    string? EventDate = null,
    string? Type = null,
    string? Direction = null,
    string? Summary = null);

/// <summary>One merged timeline row. Kind is "interview" (a round) or "event" (a contact event).</summary>
public record TimelineRow(
    string Kind,
    long SourceId,
    long OpportunityId,
    string At,
    string Label,
    string? Type,
    string? Direction,
    string? Summary,
    string? State,
    bool IsLastEvent,
    bool IsUpcoming);

public static class ContactEventEndpoints
{
    internal static readonly string[] Types = ["Email", "Call", "Text", "LinkedIn", "Other"];
    internal static readonly string[] Directions = ["Inbound", "Outbound"];

    private const string ContactEventColumns = """
        SELECT
          id AS Id,
          opportunity_id AS OpportunityId,
          event_date AS EventDate,
          type AS Type,
          direction AS Direction,
          summary AS Summary,
          created_at AS CreatedAt
        FROM contact_event
        """;

    private const string RoundTimingColumns = """
        SELECT
          id AS Id,
          round_number AS RoundNumber,
          name AS Name,
          state AS State,
          scheduled_at AS ScheduledAt
        FROM round
        WHERE opportunity_id = @id
        """;

    private const string ContactEventTimingColumns = """
        SELECT
          id AS Id,
          event_date AS EventDate,
          type AS Type,
          direction AS Direction,
          summary AS Summary
        FROM contact_event
        WHERE opportunity_id = @id
        """;

    public static void MapContactEventEndpoints(this WebApplication app)
    {
        var api = app.MapGroup("/api");

        api.MapGet("/opportunities/{id:int}/contact-events", ListContactEvents)
            .WithName("ListContactEvents")
            .Produces<ContactEventRow[]>()
            .Produces(StatusCodes.Status404NotFound);

        api.MapPost("/opportunities/{id:int}/contact-events", CreateContactEvent)
            .WithName("CreateContactEvent")
            .Produces<ContactEventRow>(StatusCodes.Status201Created)
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);

        api.MapPut("/contact-events/{eventId:int}", UpdateContactEvent)
            .WithName("UpdateContactEvent")
            .Produces<ContactEventRow>()
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);

        api.MapDelete("/contact-events/{eventId:int}", DeleteContactEvent)
            .WithName("DeleteContactEvent")
            .Produces(StatusCodes.Status204NoContent)
            .Produces(StatusCodes.Status404NotFound);

        api.MapGet("/opportunities/{id:int}/timeline", GetTimeline)
            .WithName("GetTimeline")
            .Produces<TimelineRow[]>()
            .Produces(StatusCodes.Status404NotFound);
    }

    internal static IResult ListContactEvents(int id)
    {
        using var db = Database.OpenConnection();
        if (!Endpoints.OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        var rows = db.Query<ContactEventRow>(
            ContactEventColumns + "\nWHERE opportunity_id = @id\nORDER BY event_date DESC, id DESC",
            new { id });

        return Results.Ok(rows.ToList());
    }

    internal static IResult CreateContactEvent(int id, CreateContactEventRequest request)
    {
        var errors = ValidateEvent(request.EventDate, request.Type, request.Direction, requireAll: true);
        if (errors.Count > 0)
        {
            return Results.ValidationProblem(errors);
        }

        using var db = Database.OpenConnection();
        if (!Endpoints.OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        var eventId = db.ExecuteScalar<long>(
            """
            INSERT INTO contact_event (opportunity_id, event_date, type, direction, summary)
            VALUES (@id, @eventDate, @type, @direction, @summary);
            SELECT last_insert_rowid();
            """,
            new
            {
                id,
                eventDate = request.EventDate!.Trim(),
                type = Canonical(request.Type!, Types),
                direction = Canonical(request.Direction!, Directions),
                summary = NullIfEmpty(request.Summary),
            });

        return Results.Created($"/api/contact-events/{eventId}", ReadContactEvent(db, eventId));
    }

    internal static IResult UpdateContactEvent(int eventId, UpdateContactEventRequest request)
    {
        var errors = ValidateEvent(request.EventDate, request.Type, request.Direction, requireAll: false);
        if (errors.Count > 0)
        {
            return Results.ValidationProblem(errors);
        }

        using var db = Database.OpenConnection();
        var current = db.QueryFirstOrDefault<ContactEventRow>(
            ContactEventColumns + "\nWHERE id = @eventId", new { eventId });
        if (current is null)
        {
            return Results.NotFound();
        }

        var sets = new List<string>();
        var parameters = new DynamicParameters();
        parameters.Add("eventId", eventId);
        var index = 0;

        void Set(string column, object? value)
        {
            var name = $"p{++index}";
            sets.Add($"{column} = @{name}");
            parameters.Add(name, value);
        }

        if (request.EventDate is not null) Set("event_date", request.EventDate.Trim());
        if (request.Type is not null) Set("type", Canonical(request.Type, Types));
        if (request.Direction is not null) Set("direction", Canonical(request.Direction, Directions));
        if (request.Summary is not null) Set("summary", NullIfEmpty(request.Summary));

        if (sets.Count > 0)
        {
            db.Execute(
                $"UPDATE contact_event SET {string.Join(", ", sets)} WHERE id = @eventId",
                parameters);
        }

        return Results.Ok(ReadContactEvent(db, eventId));
    }

    internal static IResult DeleteContactEvent(int eventId)
    {
        using var db = Database.OpenConnection();
        var deleted = db.Execute("DELETE FROM contact_event WHERE id = @eventId", new { eventId });
        return deleted == 0 ? Results.NotFound() : Results.NoContent();
    }

    /// <summary>ST-24 combined timeline: rounds + contact events, Upcoming first, history newest-first.</summary>
    internal static IResult GetTimeline(int id)
    {
        using var db = Database.OpenConnection();
        if (!Endpoints.OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        var rounds = db.Query<RoundTiming>(RoundTimingColumns, new { id }).ToList();
        var contactEvents = db.Query<ContactEventTiming>(ContactEventTimingColumns, new { id }).ToList();

        return Results.Ok(LastEventLogic.BuildTimeline(id, rounds, contactEvents, DateTime.Now));
    }

    private static Dictionary<string, string[]> ValidateEvent(
        string? eventDate, string? type, string? direction, bool requireAll)
    {
        var errors = new Dictionary<string, string[]>();

        if (requireAll && string.IsNullOrWhiteSpace(eventDate))
        {
            errors["eventDate"] = ["Event date is required."];
        }
        else if (eventDate is not null && !LastEventLogic.IsValidMoment(eventDate))
        {
            errors["eventDate"] = ["Use yyyy-MM-dd, optionally with THH:mm."];
        }

        if (requireAll && string.IsNullOrWhiteSpace(type))
        {
            errors["type"] = ["Type is required."];
        }
        else if (type is not null && Canonical(type, Types) is null)
        {
            errors["type"] = [$"Must be one of: {string.Join(", ", Types)}."];
        }

        if (requireAll && string.IsNullOrWhiteSpace(direction))
        {
            errors["direction"] = ["Direction is required."];
        }
        else if (direction is not null && Canonical(direction, Directions) is null)
        {
            errors["direction"] = ["Must be Inbound or Outbound."];
        }

        return errors;
    }

    private static string? Canonical(string? value, string[] allowed)
        => value is null
            ? null
            : allowed.FirstOrDefault(candidate =>
                string.Equals(candidate, value.Trim(), StringComparison.OrdinalIgnoreCase));

    private static string? NullIfEmpty(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static ContactEventRow ReadContactEvent(SqliteConnection db, long eventId)
        => db.QuerySingle<ContactEventRow>(ContactEventColumns + "\nWHERE id = @eventId", new { eventId });
}
