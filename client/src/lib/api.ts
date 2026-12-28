import type { ProfileResponse } from '@ludo/shared';
import type { LocalProfile } from './storage';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(message, res.status);
  }
  return (await res.json()) as T;
}

/** Creates or updates the device's profile on the server and returns stats + history. */
export async function syncProfile(profile: LocalProfile, signal?: AbortSignal): Promise<ProfileResponse> {
  return request<ProfileResponse>(`/api/profiles/${encodeURIComponent(profile.id)}`, {
    method: 'PUT',
    body: JSON.stringify({ username: profile.username, avatar: profile.avatar }),
    signal,
  });
}

export async function fetchProfile(id: string, signal?: AbortSignal): Promise<ProfileResponse | null> {
  try {
    return await request<ProfileResponse>(`/api/profiles/${encodeURIComponent(id)}`, { signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export async function checkHealth(signal?: AbortSignal): Promise<{ ok: boolean; storage: string }> {
  return request<{ ok: boolean; storage: string }>('/api/health', { signal });
}
