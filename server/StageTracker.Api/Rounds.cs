using System.Text;
using Dapper;
using Microsoft.Data.Sqlite;

namespace StageTracker.Api;

public record RoundPerson(long Id, string Name, string? Title);

public record RoundRow(
    long Id,
    long OpportunityId,
    long RoundNumber,
    string? Name,
    string State,
    string? ScheduledAt,
    string? TimeZone,
    long? DurationMin,
    string? VideoUrl,
    string? Address,
    string? Phone,
    string? PrepNotes,
    string? QuestionsToAsk,
    string? WentWell,
    string? Improve,
    string? Notes,
    string? Rating,
    long? Guesstimate,
    string? CompletedAt,
    List<RoundPerson> People);

public record CreatePersonRequest(string? Name, string? Title);

public record CreateRoundRequest(
    string? Name,
    long? RoundNumber,
    string? ScheduledAt,
    string? TimeZone,
    long? DurationMin,
    string? VideoUrl,
    string? Address,
    string? Phone,
    string? PrepNotes,
    string? QuestionsToAsk,
    List<CreatePersonRequest>? People,
    long? Guesstimate);

public record UpdateRoundRequest(
    string? Name,
    string? ScheduledAt,
    string? TimeZone,
    long? DurationMin,
    string? VideoUrl,
    string? Address,
    string? Phone,
    string? PrepNotes,
    string? QuestionsToAsk,
    string? WentWell,
    string? Improve,
    string? Notes,
    string? Rating,
    long? Guesstimate,
    bool? ClearGuesstimate = null);

public record JobDescriptionRow(string Body, long WordCount);

public record SaveJobDescriptionRequest(string? Body);

/// <summary>Round rows as stored — Dapper cannot populate the People list in one pass.</summary>
internal record RoundDbRow(
    long Id,
    long OpportunityId,
    long RoundNumber,
    string? Name,
    string State,
    string? ScheduledAt,
    string? TimeZone,
    long? DurationMin,
    string? VideoUrl,
    string? Address,
    string? Phone,
    string? PrepNotes,
    string? QuestionsToAsk,
    string? WentWell,
    string? Improve,
    string? Notes,
    string? Rating,
    long? Guesstimate,
    string? CompletedAt);

public static class RoundEndpoints
{
    private static readonly string[] Ratings = ["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F"];

    private const string RoundColumns = """
        SELECT
          r.id AS Id,
          r.opportunity_id AS OpportunityId,
          r.round_number AS RoundNumber,
          r.name AS Name,
          r.state AS State,
          r.scheduled_at AS ScheduledAt,
          r.time_zone AS TimeZone,
          r.duration_min AS DurationMin,
          r.video_url AS VideoUrl,
          r.address AS Address,
          r.phone AS Phone,
          r.prep_notes AS PrepNotes,
          r.questions_to_ask AS QuestionsToAsk,
          r.went_well AS WentWell,
          r.improve AS Improve,
          r.notes AS Notes,
          r.rating AS Rating,
          r.guesstimate AS Guesstimate,
          r.completed_at AS CompletedAt
        FROM round r
        """;

    public static void MapRoundEndpoints(this WebApplication app)
    {
        var api = app.MapGroup("/api");

        api.MapGet("/opportunities/{id:int}/rounds", ListRounds)
            .WithName("ListRounds")
            .Produces<RoundRow[]>()
            .Produces(StatusCodes.Status404NotFound);

        api.MapPost("/opportunities/{id:int}/rounds", CreateRound)
            .WithName("CreateRound")
            .Produces<RoundRow>(StatusCodes.Status201Created)
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);

        api.MapPatch("/rounds/{roundId:int}", UpdateRound)
            .WithName("UpdateRound")
            .Produces<RoundRow>()
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);

        api.MapDelete("/rounds/{roundId:int}", CancelRound)
            .WithName("CancelRound")
            .Produces(StatusCodes.Status204NoContent)
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);

        api.MapPost("/rounds/{roundId:int}/complete", CompleteRound)
            .WithName("CompleteRound")
            .Produces<RoundRow>()
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);

        api.MapGet("/rounds/{roundId:int}/ics", DownloadIcs)
            .WithName("DownloadRoundIcs")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status404NotFound);

        api.MapGet("/opportunities/{id:int}/job-description", GetJobDescription)
            .WithName("GetJobDescription")
            .Produces<JobDescriptionRow>()
            .Produces(StatusCodes.Status404NotFound);

        api.MapPut("/opportunities/{id:int}/job-description", SaveJobDescription)
            .WithName("SaveJobDescription")
            .Produces<JobDescriptionRow>()
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);
    }

    /// <summary>Spec section 9: the round card timeline, newest round first.</summary>
    internal static IResult ListRounds(int id)
    {
        using var db = Database.OpenConnection();
        if (!Endpoints.OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        var rounds = db.Query<RoundDbRow>(
            RoundColumns + "\nWHERE r.opportunity_id = @id\nORDER BY r.round_number DESC, r.id DESC",
            new { id }).ToList();

        return Results.Ok(WithPeople(db, rounds));
    }

    /// <summary>Spec section 13: + Add Next Up — writes a round row and an event.</summary>
    internal static IResult CreateRound(int id, CreateRoundRequest request)
    {
        var errors = ValidateRound(
            request.ScheduledAt, request.DurationMin, request.VideoUrl, request.Address, request.Phone,
            null, null, request.Guesstimate);

        if (request.RoundNumber is < 1)
        {
            errors["roundNumber"] = ["Round number must be 1 or higher."];
        }

        if (errors.Count > 0)
        {
            return Results.ValidationProblem(errors);
        }

        using var db = Database.OpenConnection();
        if (!Endpoints.OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        using var transaction = db.BeginTransaction();

        var roundNumber = request.RoundNumber
            ?? db.ExecuteScalar<long>(
                "SELECT COALESCE(MAX(round_number), 0) + 1 FROM round WHERE opportunity_id = @id",
                new { id }, transaction);

        var taken = db.ExecuteScalar<int>(
            "SELECT COUNT(*) FROM round WHERE opportunity_id = @id AND round_number = @roundNumber",
            new { id, roundNumber }, transaction) > 0;
        if (taken)
        {
            errors["roundNumber"] = [$"Round {roundNumber} already exists for this opportunity."];
            return Results.ValidationProblem(errors);
        }

        var roundId = db.ExecuteScalar<long>(
            """
            INSERT INTO round
              (opportunity_id, round_number, name, state, scheduled_at, time_zone, duration_min,
               video_url, address, phone, prep_notes, questions_to_ask, guesstimate)
            VALUES
              (@id, @roundNumber, @Name, 'next_up', @ScheduledAt, @TimeZone, @DurationMin,
               @VideoUrl, @Address, @Phone, @PrepNotes, @QuestionsToAsk, @Guesstimate);
            SELECT last_insert_rowid();
            """,
            new
            {
                id,
                roundNumber,
                request.Name,
                request.ScheduledAt,
                request.TimeZone,
                request.DurationMin,
                request.VideoUrl,
                request.Address,
                request.Phone,
                request.PrepNotes,
                request.QuestionsToAsk,
                request.Guesstimate
            },
            transaction);

        InsertPeople(db, transaction, id, roundId, request.People);

        // Spec ST-8: saving a Next Up writes an event, so Last Event / Days Waiting follow.
        db.Execute(
            """
            INSERT INTO event (opportunity_id, round_id, event_date, note, type)
            VALUES (@id, @roundId, @date, @note, 'round_scheduled')
            """,
            new { id, roundId, date = Database.Today(), note = $"Interview {roundNumber} scheduled" },
            transaction);

        transaction.Commit();

        return Results.Created($"/api/rounds/{roundId}", ReadRound(db, roundId));
    }

    /// <summary>Reschedule or edit a round; null fields are left alone, "" clears.</summary>
    internal static IResult UpdateRound(int roundId, UpdateRoundRequest request)
    {
        using var db = Database.OpenConnection();
        var current = db.QueryFirstOrDefault<RoundDbRow>(
            RoundColumns + "\nWHERE r.id = @roundId", new { roundId });
        if (current is null)
        {
            return Results.NotFound();
        }

        var scheduledAt = request.ScheduledAt ?? current.ScheduledAt;
        var videoUrl = request.VideoUrl ?? current.VideoUrl;
        var address = request.Address ?? current.Address;
        var phone = request.Phone ?? current.Phone;

        var errors = ValidateRound(
            scheduledAt, request.DurationMin ?? current.DurationMin,
            videoUrl, address, phone, request.Rating, current.State, request.Guesstimate);

        if (request.ClearGuesstimate is true && request.Guesstimate is not null)
        {
            errors["guesstimate"] = ["Send a new chance to advance, or clear it, not both."];
        }

        if (errors.Count > 0)
        {
            return Results.ValidationProblem(errors);
        }

        var sets = new List<string>();
        var parameters = new DynamicParameters();
        parameters.Add("roundId", roundId);
        var index = 0;

        void Set(string column, object? value)
        {
            var name = $"p{++index}";
            sets.Add($"{column} = @{name}");
            parameters.Add(name, value);
        }

        void SetText(string column, string? value)
        {
            if (value is null) return;
            var trimmed = value.Trim();
            Set(column, trimmed == string.Empty ? null : trimmed);
        }

        SetText("name", request.Name);
        SetText("scheduled_at", request.ScheduledAt);
        SetText("time_zone", request.TimeZone);
        if (request.DurationMin is not null) Set("duration_min", request.DurationMin);
        SetText("video_url", request.VideoUrl);
        SetText("address", request.Address);
        SetText("phone", request.Phone);
        SetText("prep_notes", request.PrepNotes);
        SetText("questions_to_ask", request.QuestionsToAsk);
        SetText("went_well", request.WentWell);
        SetText("improve", request.Improve);
        SetText("notes", request.Notes);
        SetText("rating", request.Rating);
        // ST-36: null Guesstimate leaves the stored value alone so saving other
        // fields cannot wipe it. ClearGuesstimate is the explicit clear path.
        if (request.ClearGuesstimate is true) Set("guesstimate", null);
        else if (request.Guesstimate is not null) Set("guesstimate", request.Guesstimate);

        if (sets.Count > 0)
        {
            db.Execute(
                $"UPDATE round SET {string.Join(", ", sets)} WHERE id = @roundId",
                parameters);
        }

        return Results.Ok(ReadRound(db, roundId));
    }

    /// <summary>Spec section 13 / ST-24: cancelling a Next Up soft-cancels it
    /// (state 'cancelled') so it stays on the timeline marked cancelled, while the
    /// stored Next Step is untouched because the grid derives its Next Step from the
    /// earliest Next Up and Last Event ignores cancelled rounds.</summary>
    internal static IResult CancelRound(int roundId)
    {
        using var db = Database.OpenConnection();
        var state = db.QueryFirstOrDefault<string>(
            "SELECT state FROM round WHERE id = @roundId", new { roundId });
        if (state is null)
        {
            return Results.NotFound();
        }

        if (state != "next_up")
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["state"] = ["Only a Next Up round can be cancelled."]
            });
        }

        using var transaction = db.BeginTransaction();
        db.Execute("DELETE FROM event WHERE round_id = @roundId AND type = 'round_scheduled'",
            new { roundId }, transaction);
        db.Execute("UPDATE round SET state = 'cancelled' WHERE id = @roundId",
            new { roundId }, transaction);
        transaction.Commit();

        return Results.NoContent();
    }

    /// <summary>Spec ST-8: Mark completed advances Stage, sets Last Event to the interview date
    /// with note "Interview N done", and resets Days Waiting.</summary>
    internal static IResult CompleteRound(int roundId)
    {
        using var db = Database.OpenConnection();
        var current = db.QueryFirstOrDefault<RoundDbRow>(
            RoundColumns + "\nWHERE r.id = @roundId", new { roundId });
        if (current is null)
        {
            return Results.NotFound();
        }

        if (current.State == "completed")
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["state"] = ["This round is already completed."]
            });
        }

        if (current.State == "cancelled")
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["state"] = ["A cancelled round cannot be completed."]
            });
        }

        var completedOn = current.ScheduledAt?[..10] ?? Database.Today();

        using var transaction = db.BeginTransaction();
        db.Execute(
            "UPDATE round SET state = 'completed', completed_at = @completedOn WHERE id = @roundId",
            new { roundId, completedOn }, transaction);
        db.Execute(
            """
            INSERT INTO event (opportunity_id, round_id, event_date, note, type)
            VALUES (@opportunityId, @roundId, @date, @note, 'round_completed')
            """,
            new
            {
                // NB: property name must match the SQL parameter case exactly — SQLite binds
                // case-sensitively and Dapper names parameters after the property.
                opportunityId = current.OpportunityId,
                roundId,
                date = completedOn,
                note = $"Interview {current.RoundNumber} done"
            },
            transaction);
        transaction.Commit();

        return Results.Ok(ReadRound(db, roundId));
    }

    /// <summary>Spec ST-8: a valid .ics download for the round. Times are emitted in UTC so the
    /// instant survives any viewer's time zone without needing a VTIMEZONE block.</summary>
    internal static IResult DownloadIcs(int roundId)
    {
        using var db = Database.OpenConnection();
        var round = db.QueryFirstOrDefault<RoundDbRow>(
            RoundColumns + "\nWHERE r.id = @roundId", new { roundId });
        if (round is null)
        {
            return Results.NotFound();
        }

        if (round.State == "cancelled")
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["state"] = ["This round was cancelled."]
            });
        }

        var job = db.QuerySingle<(string Company, string JobTitle)>(
            "SELECT company AS Company, job_title AS JobTitle FROM opportunity WHERE id = @id",
            new { id = round.OpportunityId });

        if (!DateTime.TryParse(
                round.ScheduledAt, null, System.Globalization.DateTimeStyles.None, out var local))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["scheduledAt"] = ["The round has no valid date and time yet."]
            });
        }

        var utc = ToUtc(local, round.TimeZone);
        var end = utc.AddMinutes(round.DurationMin ?? 60);
        var summary = $"Interview {round.RoundNumber}"
            + (string.IsNullOrWhiteSpace(round.Name) ? string.Empty : $" · {round.Name}")
            + $" — {job.Company}";

        var lines = new List<string>
        {
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//StageTracker//EN",
            "CALSCALE:GREGORIAN",
            "METHOD:PUBLISH",
            "BEGIN:VEVENT",
            $"UID:round-{roundId}@stagetracker",
            $"DTSTAMP:{DateTime.UtcNow:yyyyMMddTHHmmssZ}",
            $"DTSTART:{utc:yyyyMMddTHHmmssZ}",
            $"DTEND:{end:yyyyMMddTHHmmssZ}",
            $"SUMMARY:{Escape(summary)}",
            $"DESCRIPTION:{Escape($"{job.JobTitle}{(round.PrepNotes is null ? string.Empty : $"\n\nPrep: {round.PrepNotes}")}")}",
        };

        if (round.VideoUrl is not null) lines.Add($"URL:{round.VideoUrl}");
        if (round.Address is not null) lines.Add($"LOCATION:{Escape(round.Address)}");
        lines.Add("END:VEVENT");
        lines.Add("END:VCALENDAR");

        var calendar = string.Join("\r\n", lines.Select(Fold)) + "\r\n";
        return Results.File(
            Encoding.UTF8.GetBytes(calendar),
            "text/calendar; charset=utf-8",
            $"interview-{round.RoundNumber}.ics");
    }

    internal static IResult GetJobDescription(int id)
    {
        using var db = Database.OpenConnection();
        if (!Endpoints.OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        // Empty sets break Dapper's type inference for expression columns, so check first.
        var exists = db.ExecuteScalar<int>(
            "SELECT EXISTS(SELECT 1 FROM attachment WHERE opportunity_id = @id AND kind = 'job_description')",
            new { id }) == 1;
        if (!exists)
        {
            return Results.Ok(new JobDescriptionRow(string.Empty, 0));
        }

        var row = db.QuerySingle<(string Body, long WordCount)>(
            """
            SELECT CAST(COALESCE(body, '') AS TEXT) AS Body,
                   CAST(COALESCE(word_count, 0) AS INTEGER) AS WordCount
            FROM attachment
            WHERE opportunity_id = @id AND kind = 'job_description'
            """,
            new { id });

        return Results.Ok(new JobDescriptionRow(row.Body, row.WordCount));
    }

    /// <summary>Spec ST-7: the job description is a saved copy stored as an attachment row.</summary>
    internal static IResult SaveJobDescription(int id, SaveJobDescriptionRequest request)
    {
        using var db = Database.OpenConnection();
        if (!Endpoints.OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        var body = request.Body ?? string.Empty;
        var wordCount = body.Split(
            (char[]?)null, StringSplitOptions.RemoveEmptyEntries).LongLength;

        using var transaction = db.BeginTransaction();
        db.Execute(
            "DELETE FROM attachment WHERE opportunity_id = @id AND kind = 'job_description'",
            new { id }, transaction);
        if (body.Trim().Length > 0)
        {
            db.Execute(
                """
                INSERT INTO attachment (opportunity_id, kind, filename, body, word_count)
                VALUES (@id, 'job_description', 'Job description', @body, @wordCount)
                """,
                new { id, body, wordCount }, transaction);
        }

        transaction.Commit();

        return Results.Ok(new JobDescriptionRow(body, wordCount));
    }

    private static Dictionary<string, string[]> ValidateRound(
        string? scheduledAt,
        long? durationMin,
        string? videoUrl,
        string? address,
        string? phone,
        string? rating,
        string? state,
        long? guesstimate = null)
    {
        var errors = new Dictionary<string, string[]>();

        if (string.IsNullOrWhiteSpace(scheduledAt)
            || !DateTime.TryParseExact(scheduledAt, "yyyy-MM-ddTHH:mm", null,
                System.Globalization.DateTimeStyles.None, out _))
        {
            errors["scheduledAt"] = ["Pick a date and time (yyyy-MM-ddTHH:mm)."];
        }

        // Spec ST-8: at least one of video_url / address / phone (schema CHECK for next_up).
        if (state is not ("completed" or "cancelled")
            && string.IsNullOrWhiteSpace(videoUrl)
            && string.IsNullOrWhiteSpace(address)
            && string.IsNullOrWhiteSpace(phone))
        {
            errors["videoUrl"] = ["Add a video link, a physical address or a phone number."];
        }

        if (durationMin is not null && (durationMin < 5 || durationMin > 600))
        {
            errors["durationMin"] = ["Duration must be between 5 and 600 minutes."];
        }

        if (rating is not null && !Ratings.Contains(rating))
        {
            errors["rating"] = ["Use a rating from A+ to F."];
        }

        if (guesstimate is not null && (guesstimate < 0 || guesstimate > 100))
        {
            errors["guesstimate"] = ["Chance to advance must be an integer from 0 to 100."];
        }

        if (videoUrl is not null && videoUrl.Trim().Length > 0
            && !Uri.TryCreate(videoUrl.Trim(), UriKind.Absolute, out _))
        {
            errors["videoUrl"] = ["The video link must be a full URL."];
        }

        return errors;
    }

    private static void InsertPeople(
        SqliteConnection db,
        SqliteTransaction transaction,
        long opportunityId,
        long roundId,
        List<CreatePersonRequest>? people)
    {
        if (people is null) return;

        foreach (var person in people)
        {
            var name = person.Name?.Trim();
            if (string.IsNullOrEmpty(name)) continue;

            var personId = db.ExecuteScalar<long>(
                """
                INSERT INTO person (opportunity_id, name, title)
                VALUES (@opportunityId, @name, @title);
                SELECT last_insert_rowid();
                """,
                new { opportunityId, name, title = NullIfEmpty(person.Title) },
                transaction);

            db.Execute(
                "INSERT INTO round_person (round_id, person_id) VALUES (@roundId, @personId)",
                new { roundId, personId },
                transaction);
        }
    }

    private static List<RoundRow> WithPeople(SqliteConnection db, List<RoundDbRow> rounds)
    {
        if (rounds.Count == 0)
        {
            return [];
        }

        var ids = rounds.Select(round => round.Id).ToList();
        var links = db.Query<(long RoundId, long Id, string Name, string? Title)>(
            """
            SELECT rp.round_id AS RoundId, p.id AS Id, p.name AS Name, p.title AS Title
            FROM round_person rp
            JOIN person p ON p.id = rp.person_id
            WHERE rp.round_id IN @ids
            ORDER BY p.id
            """,
            new { ids }).ToList();

        var byRound = links.GroupBy(link => link.RoundId)
            .ToDictionary(
                group => group.Key,
                group => group.Select(link => new RoundPerson(link.Id, link.Name, link.Title)).ToList());

        return rounds
            .Select(round => new RoundRow(
                round.Id, round.OpportunityId, round.RoundNumber, round.Name, round.State,
                round.ScheduledAt, round.TimeZone, round.DurationMin,
                round.VideoUrl, round.Address, round.Phone,
                round.PrepNotes, round.QuestionsToAsk,
                round.WentWell, round.Improve, round.Notes,
                round.Rating, round.Guesstimate, round.CompletedAt,
                byRound.TryGetValue(round.Id, out var people) ? people : []))
            .ToList();
    }

    private static RoundRow ReadRound(SqliteConnection db, long roundId)
    {
        var round = db.QuerySingle<RoundDbRow>(
            RoundColumns + "\nWHERE r.id = @roundId", new { roundId });
        return WithPeople(db, [round])[0];
    }

    private static DateTime ToUtc(DateTime local, string? timeZone)
    {
        if (!string.IsNullOrWhiteSpace(timeZone)
            && TimeZoneInfo.TryFindSystemTimeZoneById(timeZone, out var zone))
        {
            return TimeZoneInfo.ConvertTimeToUtc(
                DateTime.SpecifyKind(local, DateTimeKind.Unspecified), zone);
        }

        return DateTime.SpecifyKind(local, DateTimeKind.Local).ToUniversalTime();
    }

    private static string? NullIfEmpty(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    /// <summary>RFC 5545 text escaping.</summary>
    private static string Escape(string value)
        => value.Replace("\\", "\\\\").Replace(";", "\\;").Replace(",", "\\,")
            .Replace("\r\n", "\\n").Replace("\n", "\\n");

    /// <summary>RFC 5545 line folding at 75 octets.</summary>
    private static string Fold(string line)
    {
        if (line.Length <= 75) return line;

        var builder = new StringBuilder(line[..75]);
        var rest = line[75..];
        while (rest.Length > 73)
        {
            builder.Append("\r\n ").Append(rest[..73]);
            rest = rest[73..];
        }

        if (rest.Length > 0)
        {
            builder.Append("\r\n ").Append(rest);
        }

        return builder.ToString();
    }
}
