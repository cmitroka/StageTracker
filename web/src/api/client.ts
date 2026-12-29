import type { components } from './schema';

export type OpportunityRow = components['schemas']['OpportunityRow'];
export type CreateOpportunityRequest = components['schemas']['CreateOpportunityRequest'];
export type LogEventRequest = components['schemas']['LogEventRequest'];
export type StatusRequest = components['schemas']['StatusRequest'];
export type UpdateOpportunityRequest = Partial<components['schemas']['UpdateOpportunityRequest']>;
export type EventRow = components['schemas']['EventRow'];
export type ContactEventRow = components['schemas']['ContactEventRow'];
export type CreateContactEventRequest = components['schemas']['CreateContactEventRequest'];
export type UpdateContactEventRequest = Partial<components['schemas']['UpdateContactEventRequest']>;
export type TimelineRow = components['schemas']['TimelineRow'];
export type AttachmentRow = components['schemas']['AttachmentRow'];
export type AttachmentBodyRow = components['schemas']['AttachmentBodyRow'];
export type CreateAttachmentRequest = components['schemas']['CreateAttachmentRequest'];
export type RoundRow = components['schemas']['RoundRow'];
export type RoundPerson = components['schemas']['RoundPerson'];
export type CreateRoundRequest = components['schemas']['CreateRoundRequest'];
export type UpdateRoundRequest = components['schemas']['UpdateRoundRequest'];
export type JobDescriptionRow = components['schemas']['JobDescriptionRow'];
export type SaveJobDescriptionRequest = components['schemas']['SaveJobDescriptionRequest'];

/** Thresholds arrive as `number | string` from the OpenAPI generator; normalise to numbers. */
export interface SettingsRow {
  amberDays: number;
  redDays: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly fieldErrors: Record<string, string[]>,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    headers: { 'content-type': 'application/json' },
    ...init,
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { errors?: Record<string, string[]>; title?: string }
      | null;
    throw new ApiError(response.status, body?.errors ?? {}, body?.title ?? `Request failed (${response.status})`);
  }

  // 204 No Content (e.g. cancel round) has nothing to parse.
  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const api = {
  settings: async (): Promise<SettingsRow> => {
    const raw = await request<components['schemas']['SettingsRow']>('/api/settings');
    return { amberDays: Number(raw.amberDays), redDays: Number(raw.redDays) };
  },

  opportunities: (grid: 'active' | 'closed' | 'archived' = 'active') =>
    request<OpportunityRow[]>(`/api/opportunities?grid=${grid}`),

  opportunity: (id: number | string) => request<OpportunityRow>(`/api/opportunities/${id}`),

  // ST-34: read-only system audit log. Human contact updates use contact-events.
  events: (id: number | string) => request<EventRow[]>(`/api/opportunities/${id}/events`),

  createOpportunity: (body: CreateOpportunityRequest) =>
    request<OpportunityRow>('/api/opportunities', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** @deprecated ST-34: POST /events returns 410. Use createContactEvent. */
  logEvent: (id: number | string, body: LogEventRequest) =>
    request<OpportunityRow>(`/api/opportunities/${id}/events`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  setStatus: (id: number | string, body: StatusRequest) =>
    request<OpportunityRow>(`/api/opportunities/${id}/status`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateOpportunity: (id: number | string, body: UpdateOpportunityRequest) =>
    request<OpportunityRow>(`/api/opportunities/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  // ST-24 contact events (recruiter emails/calls, distinct from the legacy log above).
  contactEvents: (id: number | string) => request<ContactEventRow[]>(`/api/opportunities/${id}/contact-events`),

  createContactEvent: (id: number | string, body: CreateContactEventRequest) =>
    request<ContactEventRow>(`/api/opportunities/${id}/contact-events`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateContactEvent: (eventId: number | string, body: UpdateContactEventRequest) =>
    request<ContactEventRow>(`/api/contact-events/${eventId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteContactEvent: (eventId: number | string) =>
    request<void>(`/api/contact-events/${eventId}`, { method: 'DELETE' }),

  timeline: (id: number | string) => request<TimelineRow[]>(`/api/opportunities/${id}/timeline`),

  // ST-18 attachments. Lists return metadata only; bodies are fetched on demand.
  attachments: (id: number | string) => request<AttachmentRow[]>(`/api/opportunities/${id}/attachments`),

  attachment: (attachmentId: number | string) =>
    request<AttachmentBodyRow>(`/api/attachments/${attachmentId}`),

  createAttachment: (id: number | string, body: CreateAttachmentRequest) =>
    request<AttachmentRow>(`/api/opportunities/${id}/attachments`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  deleteAttachment: (attachmentId: number | string) =>
    request<void>(`/api/attachments/${attachmentId}`, { method: 'DELETE' }),

  rounds: (id: number | string) => request<RoundRow[]>(`/api/opportunities/${id}/rounds`),

  createRound: (id: number | string, body: CreateRoundRequest) =>
    request<RoundRow>(`/api/opportunities/${id}/rounds`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateRound: (roundId: number | string, body: UpdateRoundRequest) =>
    request<RoundRow>(`/api/rounds/${roundId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  cancelRound: (roundId: number | string) =>
    request<void>(`/api/rounds/${roundId}`, { method: 'DELETE' }),

  completeRound: (roundId: number | string) =>
    request<RoundRow>(`/api/rounds/${roundId}/complete`, { method: 'POST' }),

  /** Direct download URL for the round's calendar file (not fetched as JSON). */
  icsUrl: (roundId: number | string) => `/api/rounds/${roundId}/ics`,

  jobDescription: (id: number | string) =>
    request<JobDescriptionRow>(`/api/opportunities/${id}/job-description`),

  saveJobDescription: (id: number | string, body: SaveJobDescriptionRequest) =>
    request<JobDescriptionRow>(`/api/opportunities/${id}/job-description`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
};
