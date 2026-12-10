import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer, type Server as HttpServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Server as IoServer } from 'socket.io';
import { z } from 'zod';
import { computeStats } from '@cards/engine';
import { getGame } from '@cards/games';
import type { Db } from './db';
import * as store from './store';

export interface AppOptions {
  db: Db;
  /** Built client (client/dist). Not served when missing, e.g. in dev and tests. */
  clientDir?: string;
  version?: string;
  /** `Authorization: Bearer <token>` may export everything and remove games. Unset: nobody can. */
  adminToken?: string;
}

// There is no login, only a self-chosen name recorded as an audit label, and an optional site password.
const GUEST_HEADER = 'x-guest-name';
// URI-encoded like the guest name.
const PASSWORD_HEADER = 'x-site-password';

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function bearerMatches(header: string | undefined, token: string | undefined): boolean {
  if (!token || !header?.startsWith('Bearer ')) return false;
  return same(header.slice(7), token);
}

/** The client URI-encodes the name so it survives as a header value. */
export function guestName(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let name: string;
  try {
    name = decodeURIComponent(raw);
  } catch {
    return undefined;
  }
  name = name.replace(/[\p{C}]/gu, '').trim().slice(0, 24);
  return name || undefined;
}

const roundBody = z.object({ phase: z.string(), entry: z.unknown(), version: z.number().int() });
const newGameBody = z.object({
  type: z.string(),
  playerIds: z.array(z.number().int()),
  firstDealer: z.number().int().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

export function createApp(opts: AppOptions): { http: HttpServer; io: IoServer } {
  const { db } = opts;
  const app = express();
  const http = createServer(app);
  const io = new IoServer(http, { serveClient: false });
  const version = opts.version ?? 'dev';

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  const userOf = (req: Request): string | undefined => {
    const name = guestName(req.header(GUEST_HEADER));
    return name ? `guest:${name}` : undefined;
  };
  const isOwner = (req: Request) => bearerMatches(req.header('authorization'), opts.adminToken);
  // The last password that checked out, so scrypt runs once per password rather than on every request.
  let verified: { hash: string; password: string } | undefined;
  // Wrong passwords allowed per minute, across all clients, to slow guessing. A known-good password skips the count.
  let misses = 0;
  let missWindow = 0;
  /** Throws unless no site password is set, or `raw` (URI-encoded) is it, or the owner's token is sent. */
  const checkPassword = (raw: unknown, authorization?: string) => {
    if (bearerMatches(authorization, opts.adminToken)) return;
    const hash = store.sitePasswordHash(db);
    if (!hash) return;
    if (typeof raw !== 'string' || !raw) throw new store.ApiError(401, 'Enter the site password');
    let password = '';
    try {
      password = decodeURIComponent(raw);
    } catch {
      // Falls through as a wrong password.
    }
    if (verified?.hash === hash && same(verified.password, password)) return;
    if (Date.now() - missWindow > 60_000) (misses = 0), (missWindow = Date.now());
    if (misses >= 10) throw new store.ApiError(429, 'Too many wrong passwords. Wait a minute and try again.');
    if (!store.passwordMatches(hash, password)) {
      misses++;
      throw new store.ApiError(401, 'That password is wrong');
    }
    verified = { hash, password };
  };
  const push = (game: store.GameDto) => io.to(`game:${game.id}`).emit('game:state', game);
  const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
    const r = schema.safeParse(value);
    if (!r.success) throw new store.ApiError(400, r.error.issues[0]?.message ?? 'Bad request');
    return r.data;
  };

  app.get('/healthz', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.type('text/plain').send('ok');
  });
  app.get('/version.json', (_req, res) => {
    res.set('Cache-Control', 'no-cache').json({ version });
  });

  const api = express.Router();
  // The whole API sits behind the site password once one is set.
  api.use((req, _res, next) => {
    checkPassword(req.header(PASSWORD_HEADER), req.header('authorization'));
    next();
  });
  api.get('/me', (req, res) => {
    res.json({ guest: guestName(req.header(GUEST_HEADER)) ?? null, owner: isOwner(req) });
  });
  api.get('/players', (_req, res) => {
    res.json(store.listPlayers(db));
  });
  api.post('/players', (req, res) => {
    const body = parse(z.object({ name: z.string() }), req.body);
    res.status(201).json(store.addPlayer(db, body.name));
  });
  api.get('/games', (req, res) => {
    const q = parse(
      z.object({ type: z.string().optional(), status: z.enum(['active', 'finished']).optional() }),
      req.query,
    );
    res.json(store.listGames(db, q));
  });
  api.post('/games', (req, res) => {
    res.status(201).json(store.createGame(db, parse(newGameBody, req.body), userOf(req)));
  });
  api.get('/games/:id', (req, res) => {
    res.json(store.getGameDto(db, req.params.id));
  });
  api.get('/games/:id/stats', (req, res) => {
    const dto = store.getGameDto(db, req.params.id);
    const rules = getGame(dto.type);
    res.json(rules ? computeStats(rules, store.stored(dto)) : []);
  });
  api.put('/games/:id/rounds/:n', (req, res) => {
    const body = parse(roundBody, req.body);
    const game = store.saveRound(db, req.params.id, Number(req.params.n), body, userOf(req));
    push(game);
    res.json(game);
  });
  api.delete('/games/:id/rounds/:n', (req, res) => {
    const { version: v } = parse(z.object({ version: z.coerce.number().int() }), req.query);
    const game = store.undoRound(db, req.params.id, Number(req.params.n), v);
    push(game);
    res.json(game);
  });
  api.post('/games/:id/end', (req, res) => {
    const { version: v } = parse(z.object({ version: z.number().int() }), req.body);
    const game = store.endGame(db, req.params.id, v);
    push(game);
    res.json(game);
  });
  api.delete('/games/:id/end', (req, res) => {
    const { version: v } = parse(z.object({ version: z.coerce.number().int() }), req.query);
    const game = store.resumeGame(db, req.params.id, v);
    push(game);
    res.json(game);
  });
  api.post('/games/:id/rematch', (req, res) => {
    res.status(201).json(store.rematch(db, req.params.id, userOf(req)));
  });
  api.delete('/games/:id', (req, res) => {
    if (!isOwner(req)) throw new store.ApiError(403, 'Only the owner can remove games');
    store.hideGame(db, req.params.id);
    res.status(204).end();
  });
  api.get('/records', (_req, res) => {
    res.json(store.records(db));
  });
  api.get('/stats/:type', (req, res) => {
    res.json(store.leaderboard(db, req.params.type));
  });
  api.get('/export', (req, res) => {
    if (!isOwner(req)) throw new store.ApiError(403, 'Only the owner can export');
    const ids = db.prepare('SELECT id FROM games ORDER BY created_at').all() as { id: string }[];
    res.json({
      exportedAt: new Date().toISOString(),
      players: store.listPlayers(db),
      games: ids.map(({ id }) => store.getGameDto(db, id)),
    });
  });
  // The admin page has its own password: ADMIN_TOKEN (Vault), never the site password.
  // 403, not 401, so the client tells it apart from the site lock.
  api.use('/admin', (req, _res, next) => {
    if (!opts.adminToken) throw new store.ApiError(403, 'The admin page is off until ADMIN_TOKEN is set on the server');
    if (!isOwner(req)) {
      throw new store.ApiError(403, req.header('authorization') ? 'That admin token is wrong' : 'Enter the admin token');
    }
    next();
  });
  api.get('/admin', (_req, res) => {
    res.json({
      passwordSet: !!store.sitePasswordHash(db),
      // shortcut: newest 500 games only, add paging if test games ever outnumber that.
      games: store.listGames(db, { withHidden: true, limit: 500 }),
      players: store.listPlayersWithGames(db),
    });
  });
  api.put('/admin/password', (req, res) => {
    const { password } = parse(z.object({ password: z.string().nullable() }), req.body);
    store.setSitePassword(db, password);
    res.status(204).end();
  });
  api.delete('/admin/games/:id', (req, res) => {
    store.deleteGame(db, req.params.id);
    res.status(204).end();
  });
  api.delete('/admin/players/:id', (req, res) => {
    store.deletePlayer(db, Number(req.params.id));
    res.status(204).end();
  });
  api.use((_req, _res, next) => next(new store.ApiError(404, 'No such API route')));
  app.use('/api', api);

  if (opts.clientDir && existsSync(join(opts.clientDir, 'index.html'))) {
    const index = join(opts.clientDir, 'index.html');
    app.use(
      express.static(opts.clientDir, {
        index: false,
        setHeaders: (res, path) => {
          res.setHeader(
            'Cache-Control',
            path.includes(`${join('assets', '')}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
          );
        },
      }),
    );
    // History-mode routes (/hearts, /tenone/p3x9m) all load the SPA.
    app.use((req, res, next) => {
      if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/socket.io')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(index);
    });
  }

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    void next;
    if (err instanceof store.ApiError) {
      res.status(err.status).json({ error: err.message, issues: err.issues, game: err.game });
      return;
    }
    if (err instanceof SyntaxError) {
      res.status(400).json({ error: 'That request body is not valid JSON' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server' });
  });

  io.on('connection', (socket) => {
    socket.emit('app:version', version);
    // One room per socket (a tab watches one game), and only for games that exist, so a client can't grow server state.
    socket.on('join', (id: unknown) => {
      if (typeof id !== 'string' || !/^[a-z0-9]{3,12}$/.test(id)) return;
      if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(id)) return;
      // Live game state is behind the site password too; the client sends it as handshake auth.
      try {
        checkPassword(socket.handshake.auth.password);
      } catch {
        return;
      }
      for (const room of socket.rooms) if (room.startsWith('game:')) void socket.leave(room);
      void socket.join(`game:${id}`);
    });
    socket.on('leave', (id: unknown) => {
      if (typeof id === 'string') void socket.leave(`game:${id}`);
    });
  });

  return { http, io };
}
