import type { PassView, StationQueue } from '../core/views.js';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'content-type': 'application/json' },
  });
  const body = (await res.json()) as T & { error?: string; message?: string };
  if (!res.ok) throw new ApiError(body.error ?? 'error', body.message ?? res.statusText);
  return body;
}

export const getQueue = (station: string) =>
  call<StationQueue>(`/api/stations/${encodeURIComponent(station)}/queue`);

export const getPass = () => call<PassView>('/api/pass');

export const bumpStep = (stepId: string) =>
  call<unknown>(`/api/steps/${encodeURIComponent(stepId)}/bump`, { method: 'POST' });

export interface TicketInput {
  table: string;
  courses: string[][];
}

export const createTicket = (input: TicketInput) =>
  call<{ id: string }>('/api/tickets', { method: 'POST', body: JSON.stringify(input) });

export const fireCourse = (ticketId: string, n: number) =>
  call<unknown>(`/api/tickets/${encodeURIComponent(ticketId)}/courses/${n}/fire`, {
    method: 'POST',
  });

export const remakeDish = (dishId: string) =>
  call<unknown>(`/api/dishes/${encodeURIComponent(dishId)}/remake`, { method: 'POST' });

export const eightySixItem = (itemId: string) =>
  call<unknown>(`/api/items/${encodeURIComponent(itemId)}/86`, { method: 'POST' });
