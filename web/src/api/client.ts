import type { components } from './schema';

export type OpportunityRow = components['schemas']['OpportunityRow'];
export type CreateOpportunityRequest = components['schemas']['CreateOpportunityRequest'];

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

  return (await response.json()) as T;
}

export const api = {
  settings: async (): Promise<SettingsRow> => {
    const raw = await request<components['schemas']['SettingsRow']>('/api/settings');
    return { amberDays: Number(raw.amberDays), redDays: Number(raw.redDays) };
  },

  opportunities: (grid: 'active' | 'closed' = 'active') =>
    request<OpportunityRow[]>(`/api/opportunities?grid=${grid}`),

  opportunity: (id: number) => request<OpportunityRow>(`/api/opportunities/${id}`),

  createOpportunity: (body: CreateOpportunityRequest) =>
    request<OpportunityRow>('/api/opportunities', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};
