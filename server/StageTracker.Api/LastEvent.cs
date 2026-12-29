using System.Globalization;

namespace StageTracker.Api;

/// <summary>Timing-relevant fields of a round, as read from the database.</summary>
public record RoundTiming(long Id, long RoundNumber, string? Name, string State, string? ScheduledAt);

/// <summary>Timing-relevant fields of a contact event, as read from the database.</summary>
public record ContactEventTiming(long Id, string EventDate, string Type, string Direction, string? Summary);

/// <summary>The item currently driving Last Event.</summary>
public record LastEventWinner(string Kind, long SourceId, DateTime At, string Label);

/// <summary>The soonest upcoming non-cancelled round, used to replace Days Waiting.</summary>
public record UpcomingInterview(long SourceId, DateTime At, string Label);

/// <summary>
/// ST-24 / ST-32 / ST-33 pure Last Event / timeline rules, kept free of SQL and HTTP so
/// they can be unit-tested with an injected "now".
/// Last Event = the newest item that has already happened, from the union of
/// past non-cancelled rounds, past inbound contact events, and past <b>Call</b>
/// contact events in either direction. Future-dated items, one-way outbound
/// Email/Text/LinkedIn/Other events, cancelled rounds and legacy log entries never count.
/// </summary>
public static class LastEventLogic
{
    public const string InterviewKind = "interview";
    public const string EventKind = "event";

    private static readonly string[] MomentFormats =
    [
        "yyyy-MM-ddTHH:mm:ss", "yyyy-MM-ddTHH:mm", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm",
        "yyyy-MM-dd",
    ];

    /// <summary>Parses a stored date ("yyyy-MM-dd", midnight) or date-time ("yyyy-MM-ddTHH:mm").</summary>
    public static DateTime? ParseMoment(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        if (DateTime.TryParseExact(trimmed, MomentFormats, CultureInfo.InvariantCulture,
                DateTimeStyles.None, out var parsed))
        {
            return parsed;
        }

        return DateTime.TryParse(trimmed, CultureInfo.InvariantCulture, DateTimeStyles.None, out var fallback)
            ? fallback
            : null;
    }

    public static bool IsValidMoment(string? value) => ParseMoment(value) is not null;

    /// <summary>Short label shown next to a Last Event / timeline interview date.</summary>
    public static string InterviewLabel(RoundTiming round)
        => string.IsNullOrWhiteSpace(round.Name) ? $"Interview {round.RoundNumber}" : round.Name.Trim();

    /// <summary>Short label shown next to a Last Event / timeline contact-event date.</summary>
    public static string EventLabel(ContactEventTiming contactEvent)
        => string.IsNullOrWhiteSpace(contactEvent.Summary) ? contactEvent.Type : contactEvent.Summary.Trim();

    /// <summary>
    /// Finds the Last Event winner at <paramref name="now"/> (local time), or null when
    /// nothing qualifies. Ties on the same instant prefer the interview.
    /// </summary>
    public static LastEventWinner? ComputeWinner(
        IEnumerable<RoundTiming> rounds,
        IEnumerable<ContactEventTiming> contactEvents,
        DateTime now)
    {
        LastEventWinner? best = null;

        foreach (var round in rounds)
        {
            if (string.Equals(round.State, "cancelled", StringComparison.OrdinalIgnoreCase)) continue;
            var at = ParseMoment(round.ScheduledAt);
            if (at is null || at.Value > now) continue;

            var candidate = new LastEventWinner(InterviewKind, round.Id, at.Value, InterviewLabel(round));
            if (best is null || CompareForWinner(candidate, best) > 0) best = candidate;
        }

        foreach (var contactEvent in contactEvents)
        {
            if (!CountsTowardLastEvent(contactEvent)) continue;
            var at = ParseMoment(contactEvent.EventDate);
            if (at is null || at.Value > now) continue;

            var candidate = new LastEventWinner(EventKind, contactEvent.Id, at.Value, EventLabel(contactEvent));
            if (best is null || CompareForWinner(candidate, best) > 0) best = candidate;
        }

        return best;
    }

    /// <summary>
    /// ST-33: inbound events of every type count. A completed Call is two-way contact,
    /// so a past Call counts whether Direction is Inbound or Outbound. One-way outbound
    /// Email, Text, LinkedIn and Other events stay history-only.
    /// </summary>
    public static bool CountsTowardLastEvent(ContactEventTiming contactEvent)
    {
        if (string.Equals(contactEvent.Direction, "Inbound", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return string.Equals(contactEvent.Type, "Call", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// ST-32: soonest non-cancelled round whose scheduled time is still in the future
    /// (<c>at &gt; now</c>). Cancelled rounds and rounds that have already started
    /// (<c>at &lt;= now</c>) are ignored. Ties on the same instant prefer the lower id.
    /// </summary>
    public static UpcomingInterview? SoonestUpcomingRound(IEnumerable<RoundTiming> rounds, DateTime now)
    {
        UpcomingInterview? best = null;

        foreach (var round in rounds)
        {
            if (string.Equals(round.State, "cancelled", StringComparison.OrdinalIgnoreCase)) continue;
            var at = ParseMoment(round.ScheduledAt);
            if (at is null || at.Value <= now) continue;

            var candidate = new UpcomingInterview(round.Id, at.Value, InterviewLabel(round));
            if (best is null
                || candidate.At < best.At
                || (candidate.At == best.At && candidate.SourceId < best.SourceId))
            {
                best = candidate;
            }
        }

        return best;
    }

    /// <summary>Whole calendar days from today until the upcoming interview; 0 means today.</summary>
    public static int? DaysUntilInterview(UpcomingInterview? upcoming, DateTime now)
        => upcoming is null ? null : Math.Max(0, (upcoming.At.Date - now.Date).Days);

    /// <summary>Whole days from the winner's calendar date to today's; null when there is no winner.</summary>
    public static int? DaysWaiting(LastEventWinner? winner, DateTime now)
        => winner is null ? null : Math.Max(0, (now.Date - winner.At.Date).Days);

    /// <summary>
    /// ST-21: the stored initial contact date (when the recruiter first wrote back)
    /// is only surfaced when it is before the first actual meeting. Returns the date
    /// (yyyy-MM-dd) to display, or null when nothing is stored or the stored date is
    /// not strictly before the earliest non-cancelled round. The stored value itself
    /// is never altered — cancelling/rescheduling that round can make it visible again.
    /// </summary>
    public static string? VisibleInitialContactDate(string? storedDate, IEnumerable<RoundTiming> rounds)
    {
        var stored = ParseMoment(storedDate);
        if (stored is null) return null;

        var firstRound = rounds
            .Where(round => !string.Equals(round.State, "cancelled", StringComparison.OrdinalIgnoreCase))
            .Select(round => ParseMoment(round.ScheduledAt))
            .Where(at => at is not null)
            .Select(at => at!.Value)
            .OrderBy(at => at)
            .Cast<DateTime?>()
            .FirstOrDefault();

        return firstRound is not null && stored.Value >= firstRound.Value
            ? null
            : stored.Value.ToString("yyyy-MM-dd");
    }

    // Later instant wins; on a tie the interview wins; then the higher source id (deterministic).
    private static int CompareForWinner(LastEventWinner candidate, LastEventWinner current)
    {
        var byTime = candidate.At.CompareTo(current.At);
        if (byTime != 0) return byTime;

        var candidateRank = candidate.Kind == InterviewKind ? 0 : 1;
        var currentRank = current.Kind == InterviewKind ? 0 : 1;
        var byKind = currentRank.CompareTo(candidateRank);
        if (byKind != 0) return byKind;

        return candidate.SourceId.CompareTo(current.SourceId);
    }

    /// <summary>
    /// Builds the combined timeline: everything (past and future, inbound and outbound,
    /// cancelled included) with Upcoming first (soonest first), then history newest-first.
    /// Exactly one row — the Last Event winner — is flagged <c>IsLastEvent</c>.
    /// </summary>
    public static List<TimelineRow> BuildTimeline(
        long opportunityId,
        IEnumerable<RoundTiming> rounds,
        IEnumerable<ContactEventTiming> contactEvents,
        DateTime now)
    {
        var roundList = rounds.ToList();
        var eventList = contactEvents.ToList();
        var winner = ComputeWinner(roundList, eventList, now);

        var rows = new List<(TimelineRow Row, DateTime? At)>();

        foreach (var round in roundList)
        {
            var at = ParseMoment(round.ScheduledAt);
            rows.Add((new TimelineRow(
                Kind: InterviewKind,
                SourceId: round.Id,
                OpportunityId: opportunityId,
                At: round.ScheduledAt ?? string.Empty,
                Label: InterviewLabel(round),
                Type: null,
                Direction: null,
                Summary: null,
                State: round.State,
                IsLastEvent: winner is not null && winner.Kind == InterviewKind && winner.SourceId == round.Id,
                IsUpcoming: at is not null && at.Value > now), at));
        }

        foreach (var contactEvent in eventList)
        {
            var at = ParseMoment(contactEvent.EventDate);
            rows.Add((new TimelineRow(
                Kind: EventKind,
                SourceId: contactEvent.Id,
                OpportunityId: opportunityId,
                At: contactEvent.EventDate,
                Label: EventLabel(contactEvent),
                Type: contactEvent.Type,
                Direction: contactEvent.Direction,
                Summary: string.IsNullOrWhiteSpace(contactEvent.Summary) ? null : contactEvent.Summary.Trim(),
                State: null,
                IsLastEvent: winner is not null && winner.Kind == EventKind && winner.SourceId == contactEvent.Id,
                IsUpcoming: at is not null && at.Value > now), at));
        }

        return rows
            .OrderByDescending(item => item.Row.IsUpcoming)
            .ThenBy(item => item.Row.IsUpcoming ? (item.At ?? DateTime.MaxValue) : DateTime.MinValue)
            .ThenByDescending(item => item.Row.IsUpcoming ? DateTime.MinValue : (item.At ?? DateTime.MinValue))
            .ThenBy(item => item.Row.Kind == InterviewKind ? 0 : 1)
            .ThenByDescending(item => item.Row.SourceId)
            .Select(item => item.Row)
            .ToList();
    }
}
