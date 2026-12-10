import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io as connect, type Socket } from 'socket.io-client';
import { backup, openDb } from '../src/db';
import { createApp } from '../src/app';
import type { GameDto } from '../src/store';

const db = openDb(':memory:');
const { http, io } = createApp({ db, version: '9.9.9', adminToken: 'sekrit-token' });
let base = '';

beforeAll(async () => {
  await new Promise<void>((done) => http.listen(0, done));
  base = `http://localhost:${(http.address() as AddressInfo).port}`;
});
afterAll(() => {
  io.close();
  http.close();
});

async function call<T = unknown>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-guest-name': 'Ana', ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (res.status === 204 ? null : await res.json()) as T };
}

async function seatFour(): Promise<number[]> {
  const ids: number[] = [];
  for (const name of ['Mom', 'Dad', 'Ana', 'Theo']) {
    const existing = (await call<{ id: number; name: string }[]>('GET', '/api/players')).body.find((p) => p.name === name);
    ids.push(existing ? existing.id : (await call<{ id: number }>('POST', '/api/players', { name })).body.id);
  }
  return ids;
}

describe('api', () => {
  it('answers health and version checks', async () => {
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect(await (await fetch(`${base}/version.json`)).json()).toEqual({ version: '9.9.9' });
  });

  it('records a guest name and ignores the old Access header', async () => {
    const headers = { 'content-type': 'application/json', 'x-guest-name': encodeURIComponent(' Zoë\n ') };
    const me = await (await fetch(`${base}/api/me`, { headers })).json();
    expect(me).toEqual({ guest: 'Zoë', owner: false });
    const playerIds = await seatFour();
    const res = await fetch(`${base}/api/games`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ type: 'hearts', playerIds, firstDealer: 0 }),
    });
    expect(((await res.json()) as GameDto).createdBy).toBe('guest:Zoë');
    // The Access header is spoofable on a public site, so it labels nothing.
    const spoof = { ...headers, 'cf-access-authenticated-user-email': 'ana@example.com' };
    expect(await (await fetch(`${base}/api/me`, { headers: spoof })).json()).toEqual({ guest: 'Zoë', owner: false });
  });

  it('hides Access-era emails and never sends player emails', async () => {
    const playerIds = await seatFour();
    const { id } = (await call<GameDto>('POST', '/api/games', { type: 'hearts', playerIds, firstDealer: 0 })).body;
    db.prepare("UPDATE games SET created_by = 'old@example.com' WHERE id = ?").run(id);
    db.prepare("UPDATE players SET email = 'mom@example.com' WHERE name = 'Mom'").run();
    const game = (await call<GameDto>('GET', `/api/games/${id}`)).body;
    expect(game.createdBy).toBeNull();
    expect(JSON.stringify(game) + JSON.stringify((await call('GET', '/api/players')).body)).not.toContain('@');
  });

  it('keeps one roster entry per name', async () => {
    await seatFour();
    expect((await call('POST', '/api/players', { name: 'mom' })).status).toBe(409);
  });

  it('plays a hearts round, pushes it to the room and rejects stale saves', async () => {
    const playerIds = await seatFour();
    const created = await call<GameDto>('POST', '/api/games', { type: 'hearts', playerIds, firstDealer: 0 });
    expect(created.status).toBe(201);
    const game = created.body;
    expect(game.config).toEqual({ target: 100, moon: 'choose' });

    const socket: Socket = connect(base, { transports: ['websocket'] });
    await new Promise<void>((done) => socket.on('connect', () => done()));
    socket.emit('join', game.id);
    await new Promise((done) => setTimeout(done, 50));
    const pushed = new Promise<GameDto>((done) => socket.on('game:state', done));

    const bad = await call('PUT', `/api/games/${game.id}/rounds/0`, {
      phase: 'result',
      entry: { queen: 1, hearts: [3, 3, 3, 3] },
      version: game.version,
    });
    expect(bad.status).toBe(422);

    const saved = await call<GameDto>('PUT', `/api/games/${game.id}/rounds/0`, {
      phase: 'result',
      entry: { queen: 1, hearts: [3, 4, 2, 4] },
      version: game.version,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.rounds).toEqual([
      { n: 0, phase: 'result', entry: { queen: 1, hearts: [3, 4, 2, 4] }, enteredBy: 'guest:Ana' },
    ]);
    expect((await pushed).version).toBe(saved.body.version);
    socket.close();

    const stale = await call<{ error: string; game: GameDto }>('PUT', `/api/games/${game.id}/rounds/1`, {
      phase: 'result',
      entry: { queen: 0, hearts: [13, 0, 0, 0], moon: 'self-26' },
      version: game.version,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.game.version).toBe(saved.body.version);

    const undone = await call<GameDto>('DELETE', `/api/games/${game.id}/rounds/0?version=${saved.body.version}`);
    expect(undone.body.rounds).toEqual([]);
  });

  it('finishes a game, records results and builds the leaderboard', async () => {
    const playerIds = (await seatFour()).slice(0, 3);
    const { body: game } = await call<GameDto>('POST', '/api/games', {
      type: 'tenone',
      playerIds,
      config: { start: 3 },
    });
    let version = game.version;
    // Hands of 3, 2, 1 cards. Dealer rotates from seat 0; hook keeps bids off the hand size.
    const hands = [
      { bids: [1, 1, 0], tricks: [1, 1, 1] },
      { bids: [1, 0, 0], tricks: [1, 0, 1] },
      { bids: [0, 0, 0], tricks: [1, 0, 0] },
    ];
    for (const [n, h] of hands.entries()) {
      const b = await call<GameDto>('PUT', `/api/games/${game.id}/rounds/${n}`, { phase: 'bids', entry: { bids: h.bids }, version });
      expect(b.status).toBe(200);
      const t = await call<GameDto>('PUT', `/api/games/${game.id}/rounds/${n}`, { phase: 'tricks', entry: h, version: b.body.version });
      expect(t.status).toBe(200);
      version = t.body.version;
    }
    const final = await call<GameDto>('GET', `/api/games/${game.id}`);
    expect(final.body.status).toBe('finished');
    const board = await call<{ name: string; won: number; played: number }[]>('GET', '/api/stats/tenone');
    expect(board.body[0]).toMatchObject({ name: 'Dad', won: 1, played: 1 });
    const stats = await call<{ label: string; values: number[] }[]>('GET', `/api/games/${game.id}/stats`);
    expect(stats.body[0].label).toBe('Bid accuracy');

    const again = await call<GameDto>('POST', `/api/games/${game.id}/rematch`);
    expect(again.body.firstDealer).toBe(1);
    expect(again.body.config).toEqual(final.body.config);
  });

  it('ends a game early, counts it, and resumes it', async () => {
    const playerIds = await seatFour();
    const { body: game } = await call<GameDto>('POST', '/api/games', { type: 'hearts', playerIds });
    expect((await call('POST', `/api/games/${game.id}/end`, { version: game.version })).status).toBe(400);

    const r = await call<GameDto>('PUT', `/api/games/${game.id}/rounds/0`, { phase: 'result', entry: { queen: 0, hearts: [3, 3, 3, 4] }, version: game.version });
    const live = (await call<{ id: string; next: { n: number; dealer: string } | null; updatedAt: string }[]>('GET', '/api/games?status=active')).body.find((g) => g.id === game.id);
    expect(live?.next).toMatchObject({ n: 1, dealer: 'Dad' });
    expect(live?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2} /);

    expect((await call('POST', `/api/games/${game.id}/end`, { version: game.version })).status).toBe(409);
    const ended = await call<GameDto>('POST', `/api/games/${game.id}/end`, { version: r.body.version });
    expect(ended.body).toMatchObject({ status: 'finished', endedEarly: true });
    expect((await call('PUT', `/api/games/${game.id}/rounds/1`, { phase: 'result', entry: { queen: 0, hearts: [3, 3, 3, 4] }, version: ended.body.version })).status).toBe(422);

    const all = await call<{ name: string; won: number; avg: number | null; form: number[] }[]>('GET', '/api/stats/all');
    const dad = all.body.find((p) => p.name === 'Dad')!;
    expect(dad.avg).toBeNull();
    expect(dad.form.length).toBeGreaterThanOrEqual(2);
    const hearts = await call<{ name: string; won: number; avg: number }[]>('GET', '/api/stats/hearts');
    // Dad and Ana tie on 3 and share the win; the name breaks the tie in the list.
    expect(hearts.body.slice(0, 2)).toMatchObject([{ name: 'Ana', won: 1, avg: 3 }, { name: 'Dad', won: 1, avg: 3 }]);
    const recs = await call<{ label: string; value: string; name: string }[]>('GET', '/api/records');
    expect(recs.body).toContainEqual(expect.objectContaining({ label: 'Best Hearts game', value: '3' }));
    expect(recs.body).toContainEqual(expect.objectContaining({ label: 'Took the queen of spades', value: '1', name: 'Mom' }));

    const resumed = await call<GameDto>('DELETE', `/api/games/${game.id}/end?version=${ended.body.version}`);
    expect(resumed.body).toMatchObject({ status: 'active', endedEarly: false });
    expect((await call<unknown[]>('GET', '/api/stats/hearts')).body).toHaveLength(0);
  });

  it('keeps a hidden game hidden when anyone saves a round of it', async () => {
    const playerIds = (await seatFour()).slice(0, 3);
    const { body: game } = await call<GameDto>('POST', '/api/games', { type: 'hearts', playerIds, config: { target: 25 } });
    const round = { phase: 'result', entry: { queen: 0, hearts: [12, 1, 0] } };
    const done = await call<GameDto>('PUT', `/api/games/${game.id}/rounds/0`, { ...round, version: game.version });
    expect(done.body.status).toBe('finished');
    expect((await call('DELETE', `/api/games/${game.id}`, undefined, { authorization: 'Bearer sekrit-token' })).status).toBe(204);

    const hidden = await call<GameDto>('GET', `/api/games/${game.id}`);
    const again = await call<GameDto>('PUT', `/api/games/${game.id}/rounds/0`, { ...round, version: hidden.body.version });
    expect(again.body.status).toBe('hidden');
    const listed = await call<{ id: string }[]>('GET', '/api/games?status=finished');
    expect(listed.body.map((g) => g.id)).not.toContain(game.id);
  });

  it('lets a socket watch one real game at a time', async () => {
    const [a, b] = await Promise.all(
      [0, 1].map(async () => (await call<GameDto>('POST', '/api/games', { type: 'hearts', playerIds: await seatFour() })).body.id),
    );
    const socket: Socket = connect(base, { transports: ['websocket'] });
    await new Promise<void>((done) => socket.on('connect', () => done()));
    for (const id of ['zzzzzzzzzzzz', a, 'nogame1', b]) socket.emit('join', id);
    await new Promise((done) => setTimeout(done, 50));
    const rooms = [...io.of('/').adapter.rooms.keys()].filter((r) => r.startsWith('game:'));
    expect(rooms).toEqual([`game:${b}`]);
    socket.close();
  });

  it('refuses unknown games and keeps export for the owner', async () => {
    expect((await call('GET', '/api/stats/poker')).status).toBe(404);
    expect((await call('GET', '/api/export')).status).toBe(403);
    expect((await call('GET', '/api/export', undefined, { authorization: 'Bearer wrong-token' })).status).toBe(403);
    expect((await call('GET', '/api/export', undefined, { authorization: 'Bearer sekrit-token' })).status).toBe(200);
  });

  it('keeps the admin page behind ADMIN_TOKEN and locks the site once a password is set', async () => {
    const pw = (p: string) => ({ 'x-site-password': encodeURIComponent(p) });
    const admin = { authorization: 'Bearer sekrit-token' };
    const { body: test } = await call<{ id: number }>('POST', '/api/players', { name: 'Tester' });
    const { body: game } = await call<GameDto>('POST', '/api/games', { type: 'hearts', playerIds: [...(await seatFour()).slice(0, 2), test.id] });
    expect((await call('GET', '/api/admin')).status).toBe(403);
    expect((await call('GET', '/api/admin', undefined, { authorization: 'Bearer wrong-token' })).status).toBe(403);
    expect((await call<{ passwordSet: boolean }>('GET', '/api/admin', undefined, admin)).body.passwordSet).toBe(false);
    expect((await call('PUT', '/api/admin/password', { password: 'short' }, admin)).status).toBe(400);
    expect((await call('PUT', '/api/admin/password', { password: 'pässword' }, admin)).status).toBe(204);
    // The site password opens the site, not the admin page.
    expect((await call('GET', '/api/admin', undefined, pw('pässword'))).status).toBe(403);

    for (const path of ['/api/players', '/api/games', `/api/games/${game.id}`]) {
      expect((await call('GET', path)).status).toBe(401);
    }
    expect((await call('GET', '/api/players', undefined, pw('wrong-one'))).status).toBe(401);
    expect((await call('GET', '/api/players', undefined, pw('pässword'))).status).toBe(200);
    expect((await call('GET', '/api/players', undefined, { authorization: 'Bearer sekrit-token' })).status).toBe(200);
    expect((await fetch(`${base}/healthz`)).status).toBe(200);

    // Live updates only reach sockets that send the password.
    const rooms = async (auth: Record<string, string>) => {
      const socket: Socket = connect(base, { transports: ['websocket'], auth });
      await new Promise<void>((done) => socket.on('connect', () => done()));
      socket.emit('join', game.id);
      await new Promise((done) => setTimeout(done, 50));
      const joined = io.of('/').adapter.rooms.get(`game:${game.id}`)?.has(socket.id!) ?? false;
      socket.close();
      return joined;
    };
    expect(await rooms({})).toBe(false);
    expect(await rooms({ password: encodeURIComponent('pässword') })).toBe(true);

    expect((await call('DELETE', `/api/admin/players/${test.id}`, undefined, admin)).status).toBe(409);
    expect((await call('DELETE', `/api/admin/games/${game.id}`, undefined, pw('pässword'))).status).toBe(403);
    expect((await call('DELETE', `/api/admin/games/${game.id}`, undefined, admin)).status).toBe(204);
    expect((await call('GET', `/api/games/${game.id}`, undefined, pw('pässword'))).status).toBe(404);
    expect((await call('DELETE', `/api/admin/players/${test.id}`, undefined, admin)).status).toBe(204);

    expect((await call('PUT', '/api/admin/password', { password: null }, admin)).status).toBe(204);
    expect((await call('GET', '/api/players')).status).toBe(200);
  });
});

describe('admin without ADMIN_TOKEN', () => {
  it('stays shut', async () => {
    const bare = createApp({ db: openDb(':memory:') });
    await new Promise<void>((done) => bare.http.listen(0, done));
    try {
      const res = await fetch(`http://localhost:${(bare.http.address() as AddressInfo).port}/api/admin`);
      expect(res.status).toBe(403);
    } finally {
      bare.io.close();
      bare.http.close();
    }
  });
});

describe('backup', () => {
  it('writes one copy a day and keeps the newest 14', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cards-backup-'));
    try {
      for (let d = 1; d <= 16; d++) backup(db, dir, 14, new Date(Date.UTC(2026, 10, d)));
      expect(backup(db, dir, 14, new Date(Date.UTC(2026, 10, 16)))).toBeUndefined();
      const files = readdirSync(dir).sort();
      expect(files).toHaveLength(14);
      expect(files[0]).toBe('cards-2026-11-03.db');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
