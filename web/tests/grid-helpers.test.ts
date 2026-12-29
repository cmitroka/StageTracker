import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { OpportunityRow, SettingsRow } from '../src/api/client.ts';
import {
  filterRows,
  needsAttention,
  parseGuesstimate,
  sortRows,
  upcomingInterviewLabel,
  waitingDaysForAttention,
} from '../src/lib/grid.ts';

const settings: SettingsRow = { amberDays: 5, redDays: 10 };

function row(overrides: Partial<OpportunityRow> & Pick<OpportunityRow, 'id' | 'company'>): OpportunityRow {
  return {
    jobTitle: 'Engineer',
    workMode: null,
    priority: 'B',
    status: 'active',
    stage: 'Initial',
    nextStepText: null,
    nextStepDate: null,
    payValue: null,
    payLabel: null,
    jobUrl: null,
    closedReason: null,
    createdAt: '2026-12-01',
    lastEventDate: '2026-12-10',
    lastEventLabel: 'Final panel',
    daysWaiting: 11,
    lastCompletedRound: 1,
    initialContactDate: null,
    nextInterviewAt: null,
    nextInterviewLabel: null,
    nextInterviewInDays: null,
    ...overrides,
  };
}

describe('ST-32 upcoming interview indicator', () => {
  it('shows In Xd / Today instead of treating the row as waiting', () => {
    const scheduled = row({
      id: 28,
      company: 'Ai2iO',
      nextInterviewAt: '2027-01-04T10:00',
      nextInterviewLabel: 'Onsite',
      nextInterviewInDays: 6,
    });
    assert.equal(upcomingInterviewLabel(scheduled), 'In 6d');
    assert.equal(waitingDaysForAttention(scheduled), null);
    assert.equal(needsAttention(scheduled, settings), false);

    const today = row({
      id: 2,
      company: 'TodayCo',
      nextInterviewAt: '2026-12-29T15:00',
      nextInterviewInDays: 0,
    });
    assert.equal(upcomingInterviewLabel(today), 'Today');
  });

  it('keeps Days Waiting when there is no upcoming round', () => {
    const waiting = row({ id: 3, company: 'Libra', daysWaiting: 19 });
    assert.equal(upcomingInterviewLabel(waiting), null);
    assert.equal(waitingDaysForAttention(waiting), 19);
    assert.equal(needsAttention(waiting, settings), true);
  });

  it('does not mark scheduled rows as stalled', () => {
    const scheduled = row({
      id: 4,
      company: 'NMI',
      daysWaiting: 18,
      nextInterviewAt: '2027-01-05T10:00',
      nextInterviewInDays: 7,
    });
    const stalled = filterRows([scheduled], 'stalled', settings);
    assert.equal(stalled.length, 0);
  });

  it('sorts scheduled rows after waiting rows, soonest interview first', () => {
    const waitingLong = row({ id: 1, company: 'LongWait', daysWaiting: 19 });
    const waitingShort = row({ id: 2, company: 'ShortWait', daysWaiting: 3 });
    const later = row({
      id: 3,
      company: 'Later',
      daysWaiting: 18,
      nextInterviewAt: '2027-01-08T10:00',
      nextInterviewInDays: 10,
    });
    const sooner = row({
      id: 4,
      company: 'Sooner',
      daysWaiting: 11,
      nextInterviewAt: '2027-01-04T10:00',
      nextInterviewInDays: 6,
    });

    const desc = sortRows([later, waitingShort, sooner, waitingLong], 'daysWaiting', 'desc');
    assert.deepEqual(desc.map((item) => item.company), ['LongWait', 'ShortWait', 'Sooner', 'Later']);
  });
});

describe('ST-36 chance to advance validation', () => {
  it('accepts blank, 0 and 100, and rejects decimals or out-of-range values', () => {
    assert.deepEqual(parseGuesstimate(''), { ok: true, value: null });
    assert.deepEqual(parseGuesstimate('0'), { ok: true, value: 0 });
    assert.deepEqual(parseGuesstimate('100'), { ok: true, value: 100 });
    assert.equal(parseGuesstimate('50.5').ok, false);
    assert.equal(parseGuesstimate('-1').ok, false);
    assert.equal(parseGuesstimate('101').ok, false);
    assert.equal(parseGuesstimate('abc').ok, false);
  });
});
