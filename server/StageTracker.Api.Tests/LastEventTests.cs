using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using StageTracker.Api;
using Xunit;
using Dapper;

// The API's Database connection string is a process-wide static, so integration
// tests re-initialise it against a fresh temp file per test/class. Pure-logic
// tests never touch it; disabling parallelisation keeps that guarantee simple.
[assembly: CollectionBehavior(DisableTestParallelization = true)]

namespace StageTracker.Api.Tests;

/// <summary>ST-24 pure Last Event rules with an injected "now".</summary>
public class LastEventLogicTests
{
    private static readonly DateTime Now = new(2026, 12, 15, 12, 0, 0);

    private static RoundTiming Round(long id, string scheduledAt, string state = "completed", string? name = "Final panel", long number = 4)
        => new(id, number, name, state, scheduledAt);

    private static ContactEventTiming Event(long id, string date, string direction = "Inbound", string type = "Email", string? summary = "Email from Emma Ryan")
        => new(id, date, type, direction, summary);

    [Fact]
    public void InboundEventNewerThanLastInterviewWins()
    {
        var winner = LastEventLogic.ComputeWinner(
            [Round(1, "2026-12-11T13:00")],
            [Event(7, "2026-12-12", summary: "Email from Emma Ryan")],
            Now);

        Assert.NotNull(winner);
        Assert.Equal("event", winner.Kind);
        Assert.Equal(7, winner.SourceId);
        Assert.Equal("Email from Emma Ryan", winner.Label);
        Assert.Equal(3, LastEventLogic.DaysWaiting(winner, Now));
    }

    [Fact]
    public void OutboundEventIsIgnored()
    {
        var winner = LastEventLogic.ComputeWinner(
            [Round(1, "2026-12-11T13:00")],
            [Event(7, "2026-12-14", direction: "Outbound", summary: "Chris checked in")],
            Now);

        Assert.NotNull(winner);
        Assert.Equal("interview", winner.Kind);
        Assert.Equal(4, LastEventLogic.DaysWaiting(winner, Now));
    }

    [Fact]
    public void FutureInterviewIsIgnoredUntilItsTimePasses()
    {
        var rounds = new[]
        {
            Round(1, "2026-12-15T08:30", name: "CEO interview", number: 1),
            Round(2, "2026-12-16T09:00", state: "next_up", name: "Team interview", number: 2),
        };

        var before = LastEventLogic.ComputeWinner(rounds, [], Now);
        Assert.NotNull(before);
        Assert.Equal(1, before.SourceId);

        var atStart = LastEventLogic.ComputeWinner(rounds, [], new DateTime(2026, 12, 16, 9, 0, 0));
        Assert.NotNull(atStart);
        Assert.Equal(2, atStart.SourceId);

        var after = LastEventLogic.ComputeWinner(rounds, [], new DateTime(2026, 12, 16, 10, 0, 0));
        Assert.NotNull(after);
        Assert.Equal("Team interview", after.Label);
        Assert.Equal(0, LastEventLogic.DaysWaiting(after, new DateTime(2026, 12, 16, 10, 0, 0)));
    }

    [Fact]
    public void CancelledInterviewIsIgnored()
    {
        var winner = LastEventLogic.ComputeWinner(
            [
                Round(1, "2026-12-11T13:00"),
                Round(2, "2026-12-14T10:00", state: "cancelled", name: "Cancelled panel"),
            ],
            [],
            Now);

        Assert.NotNull(winner);
        Assert.Equal(1, winner.SourceId);
    }

    [Fact]
    public void NoQualifyingItemsGivesBlank()
    {
        Assert.Null(LastEventLogic.ComputeWinner([], [], Now));
        Assert.Null(LastEventLogic.DaysWaiting(null, Now));

        // Only an outbound email and a future interview: still blank.
        var winner = LastEventLogic.ComputeWinner(
            [Round(1, "2026-12-20T10:00", state: "next_up")],
            [Event(2, "2026-12-14", direction: "Outbound")],
            Now);
        Assert.Null(winner);
    }

    [Fact]
    public void FutureInboundEventIsIgnored()
    {
        var winner = LastEventLogic.ComputeWinner(
            [Round(1, "2026-12-11T13:00")],
            [Event(9, "2026-12-18", summary: "Scheduled email")],
            Now);

        Assert.NotNull(winner);
        Assert.Equal("interview", winner.Kind);
    }

    [Fact]
    public void DaysWaitingMath()
    {
        var winner = LastEventLogic.ComputeWinner([Round(1, "2026-12-11T13:00")], [], Now);
        Assert.Equal(4, LastEventLogic.DaysWaiting(winner, Now));

        var today = LastEventLogic.ComputeWinner([Round(1, "2026-12-15T08:00")], [], Now);
        Assert.Equal(0, LastEventLogic.DaysWaiting(today, Now));
    }

    [Fact]
    public void TieOnSameInstantPrefersInterview()
    {
        var winner = LastEventLogic.ComputeWinner(
            [Round(3, "2026-12-12T10:00")],
            [Event(9, "2026-12-12T10:00")],
            Now);

        Assert.NotNull(winner);
        Assert.Equal("interview", winner.Kind);
    }

    [Fact]
    public void TimelineMergesSortsAndFlagsWinner()
    {
        var rounds = new[]
        {
            Round(1, "2026-12-11T13:00", name: "Final panel"),
            Round(2, "2026-12-18T10:00", state: "next_up", name: "Future interview"),
            Round(3, "2026-12-10T10:00", state: "cancelled", name: "Cancelled interview"),
        };
        var events = new[]
        {
            Event(5, "2026-12-12", summary: "Email from Emma Ryan"),
            Event(6, "2026-12-13", direction: "Outbound", summary: "Chris checked in"),
            Event(7, "2026-12-20", summary: "Future inbound"),
        };

        var timeline = LastEventLogic.BuildTimeline(42, rounds, events, Now);

        // Upcoming soonest-first, then history newest-first (outbound latest, but it
        // does not drive Last Event — the Dec 12 inbound email does).
        Assert.Equal(
            [("interview", 2L), ("event", 7L), ("event", 6L), ("event", 5L), ("interview", 1L), ("interview", 3L)],
            timeline.Select(row => (row.Kind, row.SourceId)).ToList());

        Assert.True(timeline[0].IsUpcoming);
        Assert.True(timeline[1].IsUpcoming);
        Assert.False(timeline[2].IsUpcoming);

        var flagged = timeline.Where(row => row.IsLastEvent).ToList();
        Assert.Single(flagged);
        Assert.Equal("event", flagged[0].Kind);
        Assert.Equal(5, flagged[0].SourceId);

        var cancelled = Assert.Single(timeline, row => row.SourceId == 3 && row.Kind == "interview");
        Assert.Equal("cancelled", cancelled.State);
        Assert.False(cancelled.IsLastEvent);
    }

    [Fact]
    public void InitialContactVisibleOnlyWhenBeforeFirstActualRound()
    {
        var rounds = new[]
        {
            Round(1, "2026-12-08T13:30", name: "Recruiter screen"),
            Round(2, "2026-12-11T13:00", name: "Final panel"),
        };

        // Before the first round (and on its calendar day, as a date-only contact
        // is midnight, ahead of the 1:30 PM round).
        Assert.Equal("2026-12-07", LastEventLogic.VisibleInitialContactDate("2026-12-07", rounds));
        Assert.Equal("2026-12-08", LastEventLogic.VisibleInitialContactDate("2026-12-08", rounds));

        // After the first round, or exactly at its start instant: hidden.
        Assert.Null(LastEventLogic.VisibleInitialContactDate("2026-12-09", rounds));
        Assert.Null(LastEventLogic.VisibleInitialContactDate("2026-12-08T13:30", rounds));

        // No rounds yet: visible. Nothing/invalid stored: blank.
        Assert.Equal("2026-12-07", LastEventLogic.VisibleInitialContactDate("2026-12-07", []));
        Assert.Null(LastEventLogic.VisibleInitialContactDate(null, rounds));
        Assert.Null(LastEventLogic.VisibleInitialContactDate("not-a-date", rounds));
    }

    [Fact]
    public void InitialContactIgnoresCancelledRounds()
    {
        var rounds = new[]
        {
            Round(1, "2026-12-05T10:00", state: "cancelled", name: "Cancelled screen"),
            Round(2, "2026-12-11T13:00", name: "Final panel"),
        };

        // Dec 7 is after the cancelled Dec 5 round but before the first actual one.
        Assert.Equal("2026-12-07", LastEventLogic.VisibleInitialContactDate("2026-12-07", rounds));
    }

    [Fact]
    public void PastOutboundCallCountsTowardLastEvent()
    {
        var winner = LastEventLogic.ComputeWinner(
            [Round(1, "2026-12-11T13:00")],
            [Event(7, "2026-12-14", direction: "Outbound", type: "Call", summary: "Call with Kritika")],
            Now);

        Assert.NotNull(winner);
        Assert.Equal("event", winner.Kind);
        Assert.Equal(7, winner.SourceId);
        Assert.Equal("Call with Kritika", winner.Label);
        Assert.Equal(1, LastEventLogic.DaysWaiting(winner, Now));
    }

    [Fact]
    public void PastInboundCallStillCounts()
    {
        var winner = LastEventLogic.ComputeWinner(
            [Round(1, "2026-12-11T13:00")],
            [Event(8, "2026-12-13", direction: "Inbound", type: "Call", summary: "Recruiter called")],
            Now);

        Assert.NotNull(winner);
        Assert.Equal("event", winner.Kind);
        Assert.Equal(8, winner.SourceId);
        Assert.Equal(2, LastEventLogic.DaysWaiting(winner, Now));
    }

    [Fact]
    public void FutureOutboundCallIsIgnoredUntilItsTimePasses()
    {
        var winner = LastEventLogic.ComputeWinner(
            [Round(1, "2026-12-11T13:00")],
            [Event(9, "2026-12-18T10:00", direction: "Outbound", type: "Call", summary: "Scheduled call")],
            Now);

        Assert.NotNull(winner);
        Assert.Equal("interview", winner.Kind);
        Assert.Equal(1, winner.SourceId);
    }

    [Theory]
    [InlineData("Email")]
    [InlineData("Text")]
    [InlineData("LinkedIn")]
    [InlineData("Other")]
    public void OutboundNonCallEventsStayExcluded(string type)
    {
        var winner = LastEventLogic.ComputeWinner(
            [Round(1, "2026-12-11T13:00")],
            [Event(7, "2026-12-14", direction: "Outbound", type: type, summary: "Follow-up")],
            Now);

        Assert.NotNull(winner);
        Assert.Equal("interview", winner.Kind);
        Assert.Equal(1, winner.SourceId);
    }

    [Fact]
    public void TieOnSameInstantPrefersInterviewOverOutboundCall()
    {
        var winner = LastEventLogic.ComputeWinner(
            [Round(3, "2026-12-12T10:00")],
            [Event(9, "2026-12-12T10:00", direction: "Outbound", type: "Call", summary: "Call")],
            Now);

        Assert.NotNull(winner);
        Assert.Equal("interview", winner.Kind);
        Assert.Equal(3, winner.SourceId);
    }

    [Fact]
    public void SoonestUpcomingRoundIgnoresCancelledAndPast()
    {
        var rounds = new[]
        {
            Round(1, "2026-12-11T13:00"),
            Round(2, "2026-12-16T09:00", state: "cancelled", name: "Cancelled later", number: 2),
            Round(3, "2026-12-18T10:00", state: "next_up", name: "Later panel", number: 3),
            Round(4, "2026-12-17T09:00", state: "next_up", name: "Sooner panel", number: 4),
            Round(5, "2026-12-15T08:00", state: "next_up", name: "Already started", number: 5),
        };

        var upcoming = LastEventLogic.SoonestUpcomingRound(rounds, Now);
        Assert.NotNull(upcoming);
        Assert.Equal(4, upcoming.SourceId);
        Assert.Equal("Sooner panel", upcoming.Label);
        Assert.Equal(2, LastEventLogic.DaysUntilInterview(upcoming, Now));
    }

    [Fact]
    public void UpcomingRoundTodayHasZeroDaysUntil()
    {
        var upcoming = LastEventLogic.SoonestUpcomingRound(
            [Round(2, "2026-12-15T16:00", state: "next_up", name: "Today panel")],
            Now);

        Assert.NotNull(upcoming);
        Assert.Equal(0, LastEventLogic.DaysUntilInterview(upcoming, Now));
    }

    [Fact]
    public void NoUpcomingRoundWhenOnlyPastOrCancelled()
    {
        Assert.Null(LastEventLogic.SoonestUpcomingRound(
            [
                Round(1, "2026-12-11T13:00"),
                Round(2, "2026-12-20T10:00", state: "cancelled", name: "Cancelled future"),
            ],
            Now));
        Assert.Null(LastEventLogic.DaysUntilInterview(null, Now));
    }
}

/// <summary>ST-24 integration: endpoints + temp SQLite database.</summary>
public class LastEventIntegrationTests : IDisposable
{
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };

    private readonly string _dbPath;

    public LastEventIntegrationTests()
    {
        _dbPath = Path.Combine(Path.GetTempPath(), $"stagetracker-st24-{Guid.NewGuid():N}.db");
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Database:Path"] = _dbPath })
            .Build();
        Database.Initialize(configuration);
    }

    public void Dispose()
    {
        try { File.Delete(_dbPath); } catch { /* best effort */ }
    }

    private static string At(DateTime value) => value.ToString("yyyy-MM-ddTHH:mm");

    private static string DaysAgo(int days, int hour = 10)
        => At(DateTime.Now.Date.AddDays(-days).AddHours(hour));

    private static string DaysFromNow(int days, int hour = 10)
        => At(DateTime.Now.Date.AddDays(days).AddHours(hour));

    private static long InsertOpportunity(string company = "TestCo")
    {
        using var db = Database.OpenConnection();
        return db.ExecuteScalar<long>(
            "INSERT INTO opportunity (company, job_title) VALUES (@company, 'Engineer'); SELECT last_insert_rowid();",
            new { company });
    }

    private static void InsertRound(long opportunityId, long number, string name, string state, string scheduledAt)
    {
        using var db = Database.OpenConnection();
        db.Execute(
            """
            INSERT INTO round (opportunity_id, round_number, name, state, scheduled_at, phone)
            VALUES (@opportunityId, @number, @name, @state, @scheduledAt, '555-0100')
            """,
            new { opportunityId, number, name, state, scheduledAt });
    }

    private static long InsertRoundReturningId(long opportunityId, long number, string name, string state, string scheduledAt)
    {
        using var db = Database.OpenConnection();
        return db.ExecuteScalar<long>(
            """
            INSERT INTO round (opportunity_id, round_number, name, state, scheduled_at, phone)
            VALUES (@opportunityId, @number, @name, @state, @scheduledAt, '555-0100');
            SELECT last_insert_rowid();
            """,
            new { opportunityId, number, name, state, scheduledAt });
    }

    private static void InsertLegacyLog(long opportunityId, string note, string type = "note")
    {
        using var db = Database.OpenConnection();
        db.Execute(
            "INSERT INTO event (opportunity_id, event_date, note, type) VALUES (@opportunityId, @date, @note, @type)",
            new { opportunityId, date = Database.Today(), note, type });
    }

    private static async Task<(int Status, string Body)> ExecuteAsync(IResult result)
    {
        // Typed results (Created<T>, ValidationProblem) resolve a few services
        // (TimeProvider, JSON options) from the request services.
        var services = new ServiceCollection()
            .AddLogging()
            .AddSingleton(TimeProvider.System)
            .AddSingleton<Microsoft.Extensions.Options.IOptions<Microsoft.AspNetCore.Http.Json.JsonOptions>>(
                Microsoft.Extensions.Options.Options.Create(new Microsoft.AspNetCore.Http.Json.JsonOptions()))
            .BuildServiceProvider();

        var context = new DefaultHttpContext
        {
            RequestServices = services,
            Response = { Body = new MemoryStream() },
        };
        await result.ExecuteAsync(context);
        context.Response.Body.Position = 0;
        using var reader = new StreamReader(context.Response.Body, Encoding.UTF8, leaveOpen: true);
        return (context.Response.StatusCode, await reader.ReadToEndAsync());
    }

    private static async Task<OpportunityRow> GetOpportunityAsync(long id)
    {
        var (status, body) = await ExecuteAsync(Endpoints.GetOpportunity((int)id));
        Assert.Equal(200, status);
        return JsonSerializer.Deserialize<OpportunityRow>(body, JsonOptions)!;
    }

    [Fact]
    public async Task ImportScenario_RealInterviewDateWinsOverImportDayLogEntries()
    {
        var opportunityId = InsertOpportunity("NMI-like");
        InsertRound(opportunityId, 1, "Recruiter screen", "completed", DaysAgo(7, 13));
        InsertRound(opportunityId, 2, "Final panel", "completed", DaysAgo(4, 13));

        // Bulk-import noise: created/scheduled log entries stamped "today".
        InsertLegacyLog(opportunityId, "Added");
        InsertLegacyLog(opportunityId, "Interview 2 scheduled", "round_scheduled");

        var row = await GetOpportunityAsync(opportunityId);

        Assert.Equal(DateTime.Now.Date.AddDays(-4).ToString("yyyy-MM-dd"), row.LastEventDate);
        Assert.Equal("Final panel", row.LastEventLabel);
        Assert.Equal(4, row.DaysWaiting);
    }

    [Fact]
    public async Task InboundContactEventWinsOutboundDoesNot_AndDeleteReverts()
    {
        var opportunityId = InsertOpportunity();
        InsertRound(opportunityId, 1, "Onsite final", "completed", DaysAgo(10));

        var (outboundStatus, _) = await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId,
            new CreateContactEventRequest(DaysAgo(5), "Email", "Outbound", "Chris checked in")));
        Assert.Equal(201, outboundStatus);

        var afterOutbound = await GetOpportunityAsync(opportunityId);
        Assert.Equal("Onsite final", afterOutbound.LastEventLabel);
        Assert.Equal(10, afterOutbound.DaysWaiting);

        var (inboundStatus, inboundBody) = await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId,
            new CreateContactEventRequest(DaysAgo(2), "email", "inbound", "Email from Emma Ryan")));
        Assert.Equal(201, inboundStatus);
        var created = JsonSerializer.Deserialize<ContactEventRow>(inboundBody, JsonOptions)!;
        Assert.Equal("Email", created.Type);
        Assert.Equal("Inbound", created.Direction);

        var afterInbound = await GetOpportunityAsync(opportunityId);
        Assert.Equal("Email from Emma Ryan", afterInbound.LastEventLabel);
        Assert.Equal(2, afterInbound.DaysWaiting);

        var (deleteStatus, _) = await ExecuteAsync(ContactEventEndpoints.DeleteContactEvent((int)created.Id));
        Assert.Equal(204, deleteStatus);

        var afterDelete = await GetOpportunityAsync(opportunityId);
        Assert.Equal("Onsite final", afterDelete.LastEventLabel);
    }

    [Fact]
    public async Task PastNextUpCounts_UntilSoftCancelled()
    {
        var opportunityId = InsertOpportunity();
        InsertRound(opportunityId, 1, "First", "completed", DaysAgo(12));
        var secondRoundId = InsertRoundReturningId(opportunityId, 2, "Second", "next_up", DaysAgo(2));

        var beforeCancel = await GetOpportunityAsync(opportunityId);
        Assert.Equal("Second", beforeCancel.LastEventLabel);

        var (cancelStatus, _) = await ExecuteAsync(RoundEndpoints.CancelRound((int)secondRoundId));
        Assert.Equal(204, cancelStatus);

        using (var db = Database.OpenConnection())
        {
            var state = db.QuerySingle<string>(
                "SELECT state FROM round WHERE id = @id", new { id = secondRoundId });
            Assert.Equal("cancelled", state);
        }

        var afterCancel = await GetOpportunityAsync(opportunityId);
        Assert.Equal("First", afterCancel.LastEventLabel);
        Assert.Equal(12, afterCancel.DaysWaiting);

        // A cancelled round can no longer be completed.
        var (completeStatus, _) = await ExecuteAsync(RoundEndpoints.CompleteRound((int)secondRoundId));
        Assert.Equal(400, completeStatus);
    }

    [Fact]
    public async Task NoQualifyingItemsGivesBlankLastEventAndDays()
    {
        var opportunityId = InsertOpportunity();
        InsertLegacyLog(opportunityId, "Added");
        InsertRound(opportunityId, 1, "Future interview", "next_up", DaysFromNow(2));

        var (_, outboundBody) = await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId,
            new CreateContactEventRequest(DaysAgo(1), "Email", "Outbound", "Left a voicemail")));
        Assert.False(string.IsNullOrWhiteSpace(outboundBody));

        var row = await GetOpportunityAsync(opportunityId);
        Assert.Null(row.LastEventDate);
        Assert.Null(row.LastEventLabel);
        Assert.Null(row.DaysWaiting);
    }

    [Fact]
    public async Task ContactEventCrudValidatesAndUpdates()
    {
        var opportunityId = InsertOpportunity();

        Assert.Equal(400, (await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId, new CreateContactEventRequest(DaysAgo(1), "Pigeon", "Inbound", "hi")))).Status);
        Assert.Equal(400, (await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId, new CreateContactEventRequest(DaysAgo(1), "Email", "Sideways", "hi")))).Status);
        Assert.Equal(400, (await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId, new CreateContactEventRequest("not-a-date", "Email", "Inbound", "hi")))).Status);
        Assert.Equal(404, (await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            999999, new CreateContactEventRequest(DaysAgo(1), "Email", "Inbound", "hi")))).Status);

        var (createStatus, createBody) = await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId, new CreateContactEventRequest(DaysAgo(3), "Call", "Outbound", "Initial call")));
        Assert.Equal(201, createStatus);
        var created = JsonSerializer.Deserialize<ContactEventRow>(createBody, JsonOptions)!;

        var (updateStatus, updateBody) = await ExecuteAsync(ContactEventEndpoints.UpdateContactEvent(
            (int)created.Id,
            new UpdateContactEventRequest(EventDate: DaysAgo(1), Type: "Text", Direction: "Inbound", Summary: "Text from recruiter")));
        Assert.Equal(200, updateStatus);
        var updated = JsonSerializer.Deserialize<ContactEventRow>(updateBody, JsonOptions)!;
        Assert.Equal("Text", updated.Type);
        Assert.Equal("Inbound", updated.Direction);
        Assert.Equal("Text from recruiter", updated.Summary);

        Assert.Equal(404, (await ExecuteAsync(
            ContactEventEndpoints.UpdateContactEvent(999999, new UpdateContactEventRequest(Summary: "x")))).Status);

        var row = await GetOpportunityAsync(opportunityId);
        Assert.Equal("Text from recruiter", row.LastEventLabel);
        Assert.Equal(1, row.DaysWaiting);
    }

    [Fact]
    public async Task TimelineEndpointMergesBothSources()
    {
        var opportunityId = InsertOpportunity();
        InsertRound(opportunityId, 1, "Past panel", "completed", DaysAgo(6));
        InsertRound(opportunityId, 2, "Future panel", "next_up", DaysFromNow(3));

        await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId, new CreateContactEventRequest(DaysAgo(2), "Email", "Inbound", "Email from Emma Ryan")));
        await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId, new CreateContactEventRequest(DaysAgo(1), "Email", "Outbound", "Chris checked in")));

        var (status, body) = await ExecuteAsync(ContactEventEndpoints.GetTimeline((int)opportunityId));
        Assert.Equal(200, status);
        var timeline = JsonSerializer.Deserialize<List<TimelineRow>>(body, JsonOptions)!;

        Assert.Equal(4, timeline.Count);
        Assert.Equal(("interview", "Future panel"), (timeline[0].Kind, timeline[0].Label));
        Assert.True(timeline[0].IsUpcoming);
        Assert.Equal(("event", "Chris checked in"), (timeline[1].Kind, timeline[1].Label));
        Assert.Equal(("event", "Email from Emma Ryan"), (timeline[2].Kind, timeline[2].Label));
        Assert.True(timeline[2].IsLastEvent);
        Assert.Equal(("interview", "Past panel"), (timeline[3].Kind, timeline[3].Label));
        Assert.Single(timeline, item => item.IsLastEvent);
    }

    [Fact]
    public async Task ClosedGridOrdersByLastEventNewestFirstWithBlankLast()
    {
        var older = InsertOpportunity("OlderCo");
        InsertRound(older, 1, "Old interview", "completed", DaysAgo(9));
        var newer = InsertOpportunity("NewerCo");
        InsertRound(newer, 1, "New interview", "completed", DaysAgo(1));
        var blank = InsertOpportunity("BlankCo");

        using (var db = Database.OpenConnection())
        {
            db.Execute(
                "UPDATE opportunity SET status = 'rejected', closed_reason = 'No' WHERE id IN (@older, @newer, @blank)",
                new { older, newer, blank });
        }

        var (status, body) = await ExecuteAsync(Endpoints.ListOpportunities("closed"));
        Assert.Equal(200, status);
        var rows = JsonSerializer.Deserialize<List<OpportunityRow>>(body, JsonOptions)!
            .Where(row => row.Id == older || row.Id == newer || row.Id == blank)
            .ToList();

        Assert.Equal(3, rows.Count);
        Assert.Equal(newer, rows[0].Id);
        Assert.Equal(older, rows[1].Id);
        Assert.Null(rows[2].LastEventDate);
        Assert.Null(rows[2].DaysWaiting);
    }

    private static string DateOnlyAgo(int days)
        => DateTime.Now.Date.AddDays(-days).ToString("yyyy-MM-dd");

    [Fact]
    public async Task InitialContact_CreateUpdateClear_AndHiddenUntilBeforeFirstRound()
    {
        // Created with an initial contact date 20 days ago: visible (no rounds yet).
        var (createStatus, createBody) = await ExecuteAsync(Endpoints.CreateOpportunity(
            new CreateOpportunityRequest("InitCo", "Engineer", null, null, null, null, null, null, null, DateOnlyAgo(20))));
        Assert.Equal(201, createStatus);
        var created = JsonSerializer.Deserialize<OpportunityRow>(createBody, JsonOptions)!;
        Assert.Equal(DateOnlyAgo(20), created.InitialContactDate);

        // Bad format is rejected on create and update.
        Assert.Equal(400, (await ExecuteAsync(Endpoints.CreateOpportunity(
            new CreateOpportunityRequest("BadCo", "Engineer", null, null, null, null, null, null, null, "20/12/2026")))).Status);
        Assert.Equal(400, (await ExecuteAsync(Endpoints.UpdateOpportunity((int)created.Id,
            new UpdateOpportunityRequest(InitialContactDate: "Dec 7")))).Status);

        // A round 10 days ago: initial contact (20d ago) is still before it.
        var roundId = InsertRoundReturningId(created.Id, 1, "Recruiter screen", "next_up", DaysAgo(10));
        Assert.Equal(DateOnlyAgo(20), (await GetOpportunityAsync(created.Id)).InitialContactDate);

        // Moving initial contact to 5 days ago (after that round) hides it in reads,
        // but the stored value is retained.
        var (updateStatus, _) = await ExecuteAsync(Endpoints.UpdateOpportunity((int)created.Id,
            new UpdateOpportunityRequest(InitialContactDate: DateOnlyAgo(5))));
        Assert.Equal(200, updateStatus);
        Assert.Null((await GetOpportunityAsync(created.Id)).InitialContactDate);
        using (var db = Database.OpenConnection())
        {
            var stored = db.QuerySingle<string>(
                "SELECT initial_contact_date FROM opportunity WHERE id = @id", new { id = created.Id });
            Assert.Equal(DateOnlyAgo(5), stored);
        }

        // Soft-cancelling the round makes the stored date visible again.
        Assert.Equal(204, (await ExecuteAsync(RoundEndpoints.CancelRound((int)roundId))).Status);
        Assert.Equal(DateOnlyAgo(5), (await GetOpportunityAsync(created.Id)).InitialContactDate);

        // Empty string clears it.
        var (clearStatus, _) = await ExecuteAsync(Endpoints.UpdateOpportunity((int)created.Id,
            new UpdateOpportunityRequest(InitialContactDate: "")));
        Assert.Equal(200, clearStatus);
        Assert.Null((await GetOpportunityAsync(created.Id)).InitialContactDate);
    }

    [Fact]
    public async Task AttachmentTranscript_CreateListBodyDelete()
    {
        var opportunityId = InsertOpportunity();
        var roundId = InsertRoundReturningId(opportunityId, 1, "Panel", "completed", DaysAgo(2));

        var (createStatus, createBody) = await ExecuteAsync(AttachmentEndpoints.CreateAttachment(
            (int)opportunityId,
            new CreateAttachmentRequest("transcript", roundId, "call.txt", "hello  brave\nnew world")));
        Assert.Equal(201, createStatus);
        var created = JsonSerializer.Deserialize<AttachmentRow>(createBody, JsonOptions)!;
        Assert.Equal("transcript", created.Kind);
        Assert.Equal("call.txt", created.Filename);
        Assert.Equal(roundId, created.RoundId);
        Assert.Equal(4, created.WordCount);

        // Metadata list carries no body; the body is fetched on demand.
        var (listStatus, listBody) = await ExecuteAsync(AttachmentEndpoints.ListAttachments((int)opportunityId));
        Assert.Equal(200, listStatus);
        var listed = JsonSerializer.Deserialize<List<AttachmentRow>>(listBody, JsonOptions)!;
        var row = Assert.Single(listed);
        Assert.Equal(created.Id, row.Id);

        var (getStatus, getBody) = await ExecuteAsync(AttachmentEndpoints.GetAttachment((int)created.Id));
        Assert.Equal(200, getStatus);
        var fetched = JsonSerializer.Deserialize<AttachmentBodyRow>(getBody, JsonOptions)!;
        Assert.Equal("hello  brave\nnew world", fetched.Body);
        Assert.Equal(4, fetched.WordCount);

        Assert.Equal(204, (await ExecuteAsync(AttachmentEndpoints.DeleteAttachment((int)created.Id))).Status);
        Assert.Equal(404, (await ExecuteAsync(AttachmentEndpoints.GetAttachment((int)created.Id))).Status);
        Assert.Equal(404, (await ExecuteAsync(AttachmentEndpoints.DeleteAttachment((int)created.Id))).Status);
    }

    [Fact]
    public async Task AttachmentValidation()
    {
        var opportunityId = InsertOpportunity();
        var otherOpportunityId = InsertOpportunity("OtherCo");
        var otherRoundId = InsertRoundReturningId(otherOpportunityId, 1, "Other panel", "completed", DaysAgo(2));

        Assert.Equal(400, (await ExecuteAsync(AttachmentEndpoints.CreateAttachment(
            (int)opportunityId, new CreateAttachmentRequest("pdf", null, null, "body")))).Status);
        Assert.Equal(400, (await ExecuteAsync(AttachmentEndpoints.CreateAttachment(
            (int)opportunityId, new CreateAttachmentRequest("job_description", null, null, "body")))).Status);
        Assert.Equal(400, (await ExecuteAsync(AttachmentEndpoints.CreateAttachment(
            (int)opportunityId, new CreateAttachmentRequest("transcript", null, null, "  ")))).Status);
        Assert.Equal(400, (await ExecuteAsync(AttachmentEndpoints.CreateAttachment(
            (int)opportunityId, new CreateAttachmentRequest("transcript", otherRoundId, null, "body")))).Status);
        Assert.Equal(404, (await ExecuteAsync(AttachmentEndpoints.CreateAttachment(
            999999, new CreateAttachmentRequest("transcript", null, null, "body")))).Status);
        Assert.Equal(404, (await ExecuteAsync(AttachmentEndpoints.ListAttachments(999999))).Status);
    }

    [Fact]
    public async Task AttachmentCascadesWhenOpportunityDeleted()
    {
        var opportunityId = InsertOpportunity();
        var (createStatus, createBody) = await ExecuteAsync(AttachmentEndpoints.CreateAttachment(
            (int)opportunityId,
            new CreateAttachmentRequest("take_home", null, "assignment.txt", "Do the thing")));
        Assert.Equal(201, createStatus);
        var created = JsonSerializer.Deserialize<AttachmentRow>(createBody, JsonOptions)!;

        using var db = Database.OpenConnection();
        db.Execute("DELETE FROM opportunity WHERE id = @id", new { id = opportunityId });
        var remaining = db.ExecuteScalar<int>(
            "SELECT COUNT(*) FROM attachment WHERE id = @id", new { id = created.Id });
        Assert.Equal(0, remaining);
    }

    [Fact]
    public async Task OutboundCallUpdatesLastEvent_EmailOutboundDoesNot()
    {
        var opportunityId = InsertOpportunity();
        InsertRound(opportunityId, 1, "Onsite final", "completed", DaysAgo(10));

        Assert.Equal(201, (await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId,
            new CreateContactEventRequest(DaysAgo(5), "Email", "Outbound", "Chris checked in")))).Status);

        var afterEmail = await GetOpportunityAsync(opportunityId);
        Assert.Equal("Onsite final", afterEmail.LastEventLabel);
        Assert.Equal(10, afterEmail.DaysWaiting);

        Assert.Equal(201, (await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId,
            new CreateContactEventRequest(DaysAgo(1), "Call", "Outbound", "Call with Kritika")))).Status);

        var afterCall = await GetOpportunityAsync(opportunityId);
        Assert.Equal("Call with Kritika", afterCall.LastEventLabel);
        Assert.Equal(1, afterCall.DaysWaiting);
    }

    [Fact]
    public async Task FutureOutboundCallDoesNotCountUntilItHappens()
    {
        var opportunityId = InsertOpportunity();
        InsertRound(opportunityId, 1, "Onsite final", "completed", DaysAgo(4));

        Assert.Equal(201, (await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId,
            new CreateContactEventRequest(DaysFromNow(2), "Call", "Outbound", "Scheduled call")))).Status);

        var row = await GetOpportunityAsync(opportunityId);
        Assert.Equal("Onsite final", row.LastEventLabel);
        Assert.Equal(4, row.DaysWaiting);
    }

    [Fact]
    public async Task UpcomingInterviewIsExposedWithoutChangingLastEvent()
    {
        var opportunityId = InsertOpportunity();
        InsertRound(opportunityId, 1, "Final panel", "completed", DaysAgo(11));
        InsertRound(opportunityId, 2, "CTO interview", "next_up", DaysFromNow(6));
        InsertRound(opportunityId, 3, "Later panel", "next_up", DaysFromNow(9));

        var row = await GetOpportunityAsync(opportunityId);
        Assert.Equal("Final panel", row.LastEventLabel);
        Assert.Equal(11, row.DaysWaiting);
        Assert.Equal("CTO interview", row.NextInterviewLabel);
        Assert.Equal(6, row.NextInterviewInDays);
        Assert.False(string.IsNullOrWhiteSpace(row.NextInterviewAt));
    }

    [Fact]
    public async Task CancelledFutureRoundDoesNotCountAsUpcoming()
    {
        var opportunityId = InsertOpportunity();
        InsertRound(opportunityId, 1, "Final panel", "completed", DaysAgo(8));
        var futureId = InsertRoundReturningId(opportunityId, 2, "Cancelled next", "next_up", DaysFromNow(4));

        Assert.Equal(204, (await ExecuteAsync(RoundEndpoints.CancelRound((int)futureId))).Status);

        var row = await GetOpportunityAsync(opportunityId);
        Assert.Null(row.NextInterviewAt);
        Assert.Null(row.NextInterviewInDays);
        Assert.Equal("Final panel", row.LastEventLabel);
        Assert.Equal(8, row.DaysWaiting);
    }

    [Fact]
    public async Task PastUncompletedRoundIsNotUpcoming()
    {
        var opportunityId = InsertOpportunity();
        InsertRound(opportunityId, 1, "Yesterday screen", "next_up", DaysAgo(1));

        var row = await GetOpportunityAsync(opportunityId);
        Assert.Null(row.NextInterviewAt);
        Assert.Equal("Yesterday screen", row.LastEventLabel);
        Assert.Equal(1, row.DaysWaiting);
    }

    [Fact]
    public async Task UpcomingInterviewShowsEvenWhenLastEventIsBlank()
    {
        var opportunityId = InsertOpportunity();
        InsertLegacyLog(opportunityId, "Added");
        InsertRound(opportunityId, 1, "First screen", "next_up", DaysFromNow(3));

        var row = await GetOpportunityAsync(opportunityId);
        Assert.Null(row.LastEventDate);
        Assert.Null(row.DaysWaiting);
        Assert.Equal("First screen", row.NextInterviewLabel);
        Assert.Equal(3, row.NextInterviewInDays);
    }

    [Fact]
    public async Task LegacyEventsWriteIsDeprecated_ReadRemainsAuditOnly()
    {
        var opportunityId = InsertOpportunity();
        InsertLegacyLog(opportunityId, "Added");
        InsertLegacyLog(opportunityId, "Recruiter replied");

        var (writeStatus, writeBody) = await ExecuteAsync(Endpoints.LogEvent(
            (int)opportunityId, new LogEventRequest(DaysAgo(1)[..10], "Trish emailed", null, null)));
        Assert.Equal(410, writeStatus);
        Assert.Contains("contact-events", writeBody, StringComparison.OrdinalIgnoreCase);

        var (listStatus, listBody) = await ExecuteAsync(Endpoints.ListEvents((int)opportunityId));
        Assert.Equal(200, listStatus);
        var events = JsonSerializer.Deserialize<List<EventRow>>(listBody, JsonOptions)!;
        Assert.Contains(events, item => item.Note == "Added");
        Assert.Contains(events, item => item.Note == "Recruiter replied");
        Assert.DoesNotContain(events, item => item.Note == "Trish emailed");

        var row = await GetOpportunityAsync(opportunityId);
        Assert.Null(row.LastEventDate);
        Assert.Null(row.DaysWaiting);
    }

    [Fact]
    public async Task ContactEventWriteUpdatesLastEvent()
    {
        var opportunityId = InsertOpportunity();
        InsertLegacyLog(opportunityId, "Added");

        Assert.Equal(201, (await ExecuteAsync(ContactEventEndpoints.CreateContactEvent(
            (int)opportunityId,
            new CreateContactEventRequest(At(DateTime.Now.AddMinutes(-30)), "Email", "Inbound", "Trish emailed")))).Status);

        var row = await GetOpportunityAsync(opportunityId);
        Assert.Equal("Trish emailed", row.LastEventLabel);
        Assert.Equal(0, row.DaysWaiting);
    }

    [Fact]
    public void LegacyMigrationSkipsSystemRowsAndDuplicates_AndIsIdempotent()
    {
        var opportunityId = InsertOpportunity("Everforth-like");
        InsertLegacyLog(opportunityId, "Added");
        InsertLegacyLog(opportunityId, "Interview 1 scheduled", "round_scheduled");
        InsertLegacyLog(opportunityId, "Had a coffee chat");
        using (var db = Database.OpenConnection())
        {
            db.Execute(
                """
                INSERT INTO contact_event (opportunity_id, event_date, type, direction, summary)
                VALUES (@opportunityId, @date, 'Email', 'Inbound', 'Already logged')
                """,
                new { opportunityId, date = Database.Today() });
        }
        InsertLegacyLog(opportunityId, "Already logged");

        using (var db = Database.OpenConnection())
        {
            LegacyEventMigration.Run(db);
            LegacyEventMigration.Run(db);

            var statuses = db.Query<(object Note, string Status)>(
                """
                SELECT CAST(COALESCE(e.note, '') AS TEXT) AS Note, m.status AS Status
                FROM event e
                JOIN legacy_event_migration m ON m.event_id = e.id
                WHERE e.opportunity_id = @opportunityId
                """,
                new { opportunityId }).ToList();

            static string NoteText(object? note) => note is byte[] bytes
                ? System.Text.Encoding.UTF8.GetString(bytes)
                : Convert.ToString(note) ?? string.Empty;

            Assert.Contains(statuses, row => NoteText(row.Note) == "Added" && row.Status == LegacyEventMigration.StatusSkippedSystem);
            Assert.Contains(statuses, row => NoteText(row.Note) == "Interview 1 scheduled" && row.Status == LegacyEventMigration.StatusSkippedSystem);
            Assert.Contains(statuses, row => NoteText(row.Note) == "Already logged" && row.Status == LegacyEventMigration.StatusSkippedDuplicate);
            Assert.Contains(statuses, row => NoteText(row.Note) == "Had a coffee chat" && row.Status == LegacyEventMigration.StatusNeedsReview);

            var contactCount = db.ExecuteScalar<int>(
                "SELECT COUNT(*) FROM contact_event WHERE opportunity_id = @opportunityId",
                new { opportunityId });
            Assert.Equal(1, contactCount);

            var migrationCount = db.ExecuteScalar<int>(
                """
                SELECT COUNT(*) FROM legacy_event_migration m
                JOIN event e ON e.id = m.event_id
                WHERE e.opportunity_id = @opportunityId
                """,
                new { opportunityId });
            Assert.Equal(4, migrationCount);
        }
    }

    [Fact]
    public async Task HeaderFieldsPersistAndClearOptionalValues()
    {
        var opportunityId = InsertOpportunity("OldCo");

        var (status, body) = await ExecuteAsync(Endpoints.UpdateOpportunity((int)opportunityId,
            new UpdateOpportunityRequest(
                Company: "NewCo",
                JobTitle: "Staff Engineer",
                WorkMode: "hybrid",
                Priority: "A",
                PayValue: "150000",
                PayLabel: "ask")));
        Assert.Equal(200, status);
        var updated = JsonSerializer.Deserialize<OpportunityRow>(body, JsonOptions)!;
        Assert.Equal("NewCo", updated.Company);
        Assert.Equal("Staff Engineer", updated.JobTitle);
        Assert.Equal("hybrid", updated.WorkMode);
        Assert.Equal("A", updated.Priority);
        Assert.Equal("150000", updated.PayValue);
        Assert.Equal("ask", updated.PayLabel);

        var (clearStatus, clearBody) = await ExecuteAsync(Endpoints.UpdateOpportunity((int)opportunityId,
            new UpdateOpportunityRequest(WorkMode: "", PayValue: "", PayLabel: "")));
        Assert.Equal(200, clearStatus);
        var cleared = JsonSerializer.Deserialize<OpportunityRow>(clearBody, JsonOptions)!;
        Assert.Null(cleared.WorkMode);
        Assert.Null(cleared.PayValue);
        Assert.Null(cleared.PayLabel);

        Assert.Equal(400, (await ExecuteAsync(Endpoints.UpdateOpportunity((int)opportunityId,
            new UpdateOpportunityRequest(Company: "  ")))).Status);
    }

    [Fact]
    public async Task GuesstimateCanBeSetUpdatedClearedAndPreserved()
    {
        var opportunityId = InsertOpportunity();
        var roundId = InsertRoundReturningId(opportunityId, 1, "Panel", "completed", DaysAgo(2));

        using (var db = Database.OpenConnection())
        {
            db.Execute("UPDATE round SET guesstimate = 75 WHERE id = @roundId", new { roundId });
        }

        var (preserveStatus, preserveBody) = await ExecuteAsync(RoundEndpoints.UpdateRound((int)roundId,
            new UpdateRoundRequest(
                Name: null, ScheduledAt: null, TimeZone: null, DurationMin: null,
                VideoUrl: null, Address: null, Phone: null, PrepNotes: null, QuestionsToAsk: null,
                WentWell: "Clear stories", Improve: null, Notes: "Follow up", Rating: "A",
                Guesstimate: null)));
        Assert.Equal(200, preserveStatus);
        var preserved = JsonSerializer.Deserialize<RoundRow>(preserveBody, JsonOptions)!;
        Assert.Equal(75, preserved.Guesstimate);
        Assert.Equal("A", preserved.Rating);

        var (updateStatus, updateBody) = await ExecuteAsync(RoundEndpoints.UpdateRound((int)roundId,
            new UpdateRoundRequest(
                Name: null, ScheduledAt: null, TimeZone: null, DurationMin: null,
                VideoUrl: null, Address: null, Phone: null, PrepNotes: null, QuestionsToAsk: null,
                WentWell: null, Improve: null, Notes: null, Rating: null,
                Guesstimate: 0)));
        Assert.Equal(200, updateStatus);
        Assert.Equal(0, JsonSerializer.Deserialize<RoundRow>(updateBody, JsonOptions)!.Guesstimate);

        Assert.Equal(400, (await ExecuteAsync(RoundEndpoints.UpdateRound((int)roundId,
            new UpdateRoundRequest(
                Name: null, ScheduledAt: null, TimeZone: null, DurationMin: null,
                VideoUrl: null, Address: null, Phone: null, PrepNotes: null, QuestionsToAsk: null,
                WentWell: null, Improve: null, Notes: null, Rating: null,
                Guesstimate: 101)))).Status);

        var (clearStatus, clearBody) = await ExecuteAsync(RoundEndpoints.UpdateRound((int)roundId,
            new UpdateRoundRequest(
                Name: null, ScheduledAt: null, TimeZone: null, DurationMin: null,
                VideoUrl: null, Address: null, Phone: null, PrepNotes: null, QuestionsToAsk: null,
                WentWell: null, Improve: null, Notes: null, Rating: null,
                Guesstimate: null, ClearGuesstimate: true)));
        Assert.Equal(200, clearStatus);
        Assert.Null(JsonSerializer.Deserialize<RoundRow>(clearBody, JsonOptions)!.Guesstimate);

        var (setStatus, setBody) = await ExecuteAsync(RoundEndpoints.UpdateRound((int)roundId,
            new UpdateRoundRequest(
                Name: null, ScheduledAt: null, TimeZone: null, DurationMin: null,
                VideoUrl: null, Address: null, Phone: null, PrepNotes: null, QuestionsToAsk: null,
                WentWell: null, Improve: null, Notes: null, Rating: null,
                Guesstimate: 100)));
        Assert.Equal(200, setStatus);
        Assert.Equal(100, JsonSerializer.Deserialize<RoundRow>(setBody, JsonOptions)!.Guesstimate);
    }
}
