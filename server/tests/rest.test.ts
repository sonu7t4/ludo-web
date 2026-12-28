import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProfileResponse } from '@ludo/shared';
import { makeProfile, startTestServer, type TestServer } from './helpers';

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

describe('REST API', () => {
  let ctx: TestServer;

  beforeEach(async () => {
    ctx = await startTestServer();
  });

  afterEach(async () => {
    await ctx.server.close();
  });

  it('reports health and storage backend', async () => {
    const response = await fetch(`${ctx.url}/api/health`);
    expect(response.status).toBe(200);
    const body = await json<{ ok: boolean; storage: string; queue: number; rooms: number }>(response);
    expect(body.ok).toBe(true);
    expect(body.storage).toBe('memory');
    expect(body.queue).toBe(0);
    expect(body.rooms).toBe(0);
  });

  it('creates, reads and updates a profile', async () => {
    const profile = makeProfile('Nova');
    const put = await fetch(`${ctx.url}/api/profiles/${profile.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '  <Nova>  Star  ', avatar: '🦊' }),
    });
    expect(put.status).toBe(200);
    const created = await json<ProfileResponse>(put);
    expect(created.id).toBe(profile.id);
    expect(created.username).toBe('Nova Star');
    expect(created.avatar).toBe('🦊');
    expect(created.stats).toEqual({ games: 0, wins: 0, losses: 0, winRate: 0, captures: 0, tokensHome: 0 });
    expect(created.history).toEqual([]);
    expect(Date.parse(created.createdAt)).not.toBeNaN();

    const get = await fetch(`${ctx.url}/api/profiles/${profile.id}`);
    expect(get.status).toBe(200);
    const fetched = await json<ProfileResponse>(get);
    expect(fetched.username).toBe('Nova Star');

    const update = await fetch(`${ctx.url}/api/profiles/${profile.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'Captain Nova', avatar: '🐼' }),
    });
    expect(update.status).toBe(200);
    const updated = await json<ProfileResponse>(update);
    expect(updated.username).toBe('Captain Nova');
    expect(updated.avatar).toBe('🐼');
    expect(updated.createdAt).toBe(created.createdAt);
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(Date.parse(created.updatedAt));
  });

  it('normalises hostile or oversized profile fields', async () => {
    const id = `player-safe-${Date.now()}`;
    const response = await fetch(`${ctx.url}/api/profiles/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '<script>alert(1)</script>' + 'x'.repeat(80), avatar: '🐉🐉🐉🐉🐉🐉🐉🐉🐉' }),
    });
    const profile = await json<ProfileResponse>(response);
    expect(profile.username).not.toContain('<');
    expect(profile.username).not.toContain('>');
    expect(Array.from(profile.username).length).toBeLessThanOrEqual(18);
    expect(Array.from(profile.avatar).length).toBeLessThanOrEqual(8);
  });

  it('rejects invalid ids, unknown profiles and unknown API routes', async () => {
    const bad = await fetch(`${ctx.url}/api/profiles/ab`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'Too Short', avatar: '🦊' }),
    });
    expect(bad.status).toBe(400);

    const missing = await fetch(`${ctx.url}/api/profiles/player-does-not-exist`);
    expect(missing.status).toBe(404);
    expect((await json<{ error: string }>(missing)).error).toBeTruthy();

    const unknown = await fetch(`${ctx.url}/api/nope`);
    expect(unknown.status).toBe(404);

    const malformed = await fetch(`${ctx.url}/api/profiles/player-malformed`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json',
    });
    expect(malformed.status).toBe(400);
  });
});
