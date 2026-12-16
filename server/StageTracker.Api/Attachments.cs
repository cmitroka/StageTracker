using Dapper;
using Microsoft.Data.Sqlite;

namespace StageTracker.Api;

/// <summary>ST-18 attachment metadata (no body — lists stay fast; fetch the body on demand).</summary>
public record AttachmentRow(
    long Id,
    long OpportunityId,
    long? RoundId,
    string Kind,
    string? Filename,
    long WordCount);

/// <summary>Full attachment body, fetched only when a transcript/document is expanded.</summary>
public record AttachmentBodyRow(long Id, string? Filename, string Body, long WordCount);

public record CreateAttachmentRequest(string? Kind, long? RoundId, string? Filename, string? Body);

public static class AttachmentEndpoints
{
    private static readonly string[] Kinds = ["transcript", "take_home", "other"];

    private const string MetadataColumns = """
        SELECT
          id AS Id,
          opportunity_id AS OpportunityId,
          round_id AS RoundId,
          kind AS Kind,
          filename AS Filename,
          CAST(COALESCE(word_count, 0) AS INTEGER) AS WordCount
        FROM attachment
        """;

    public static void MapAttachmentEndpoints(this WebApplication app)
    {
        var api = app.MapGroup("/api");

        api.MapGet("/opportunities/{id:int}/attachments", ListAttachments)
            .WithName("ListAttachments")
            .Produces<AttachmentRow[]>()
            .Produces(StatusCodes.Status404NotFound);

        api.MapPost("/opportunities/{id:int}/attachments", CreateAttachment)
            .WithName("CreateAttachment")
            .Produces<AttachmentRow>(StatusCodes.Status201Created)
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);

        api.MapGet("/attachments/{attachmentId:int}", GetAttachment)
            .WithName("GetAttachment")
            .Produces<AttachmentBodyRow>()
            .Produces(StatusCodes.Status404NotFound);

        api.MapDelete("/attachments/{attachmentId:int}", DeleteAttachment)
            .WithName("DeleteAttachment")
            .Produces(StatusCodes.Status204NoContent)
            .Produces(StatusCodes.Status404NotFound);
    }

    internal static IResult ListAttachments(int id)
    {
        using var db = Database.OpenConnection();
        if (!Endpoints.OpportunityExists(db, id))
        {
            return Results.NotFound();
        }

        var rows = db.Query<AttachmentRow>(
            MetadataColumns + "\nWHERE opportunity_id = @id\nORDER BY id ASC",
            new { id });

        return Results.Ok(rows.ToList());
    }

    internal static IResult CreateAttachment(int id, CreateAttachmentRequest request)
    {
        var errors = new Dictionary<string, string[]>();

        var kind = request.Kind?.Trim().ToLowerInvariant();
        if (kind != "transcript" && kind != "take_home" && kind != "other")
        {
            errors["kind"] = kind == "job_description"
                ? ["Use the job-description endpoint for the saved job description."]
                : [$"Must be one of: {string.Join(", ", Kinds)}."];
        }

        if (string.IsNullOrWhiteSpace(request.Body))
        {
            errors["body"] = ["Body is required."];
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

        if (request.RoundId is not null)
        {
            var roundOpportunityId = db.QueryFirstOrDefault<long?>(
                "SELECT opportunity_id FROM round WHERE id = @roundId",
                new { roundId = request.RoundId });
            if (roundOpportunityId is null || roundOpportunityId.Value != id)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["roundId"] = ["That round does not belong to this opportunity."]
                });
            }
        }

        var body = request.Body!;
        var wordCount = body.Split(
            (char[]?)null, StringSplitOptions.RemoveEmptyEntries).LongLength;

        var attachmentId = db.ExecuteScalar<long>(
            """
            INSERT INTO attachment (opportunity_id, round_id, kind, filename, body, word_count)
            VALUES (@id, @roundId, @kind, @filename, @body, @wordCount);
            SELECT last_insert_rowid();
            """,
            new
            {
                id,
                roundId = request.RoundId,
                kind,
                filename = string.IsNullOrWhiteSpace(request.Filename) ? null : request.Filename.Trim(),
                body,
                wordCount,
            });

        return Results.Created($"/api/attachments/{attachmentId}", ReadAttachment(db, attachmentId));
    }

    internal static IResult GetAttachment(int attachmentId)
    {
        using var db = Database.OpenConnection();
        var row = db.QueryFirstOrDefault<AttachmentBodyRow>(
            """
            SELECT id AS Id,
                   filename AS Filename,
                   CAST(COALESCE(body, '') AS TEXT) AS Body,
                   CAST(COALESCE(word_count, 0) AS INTEGER) AS WordCount
            FROM attachment
            WHERE id = @attachmentId
            """,
            new { attachmentId });

        return row is null ? Results.NotFound() : Results.Ok(row);
    }

    internal static IResult DeleteAttachment(int attachmentId)
    {
        using var db = Database.OpenConnection();
        var deleted = db.Execute("DELETE FROM attachment WHERE id = @attachmentId", new { attachmentId });
        return deleted == 0 ? Results.NotFound() : Results.NoContent();
    }

    private static AttachmentRow ReadAttachment(SqliteConnection db, long attachmentId)
        => db.QuerySingle<AttachmentRow>(MetadataColumns + "\nWHERE id = @attachmentId", new { attachmentId });
}
