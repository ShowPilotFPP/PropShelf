import { randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response, NextFunction, Router } from 'express';
import express from 'express';
import type { Db } from './db.js';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SESSION_DAYS = 30;
export const COOKIE = 'propshelf_session';

export type Role = 'admin' | 'editor';
export interface User {
  id: string;
  username: string;
  role: Role;
  hasPassword: boolean;
  sso: boolean;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: User;
  }
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [kind, salt, key] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = await scrypt(pw, Buffer.from(salt, 'base64'), want.length, SCRYPT);
  return got.length === want.length && timingSafeEqual(got, want);
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== 'string' || pw.length < 10) return 'Use a password of at least 10 characters.';
  if (pw.length > 200) return 'That password is too long.';
  return null;
}

type Row = Record<string, unknown>;
const toUser = (r: Row): User => ({
  id: String(r.id), username: String(r.username), role: r.role as Role, hasPassword: Boolean(r.password_hash), sso: Boolean(r.oidc_sub),
});

/** Failed-login tracking, in memory: 5 misses per username or 20 per address locks for 15 minutes. */
class Throttle {
  private hits = new Map<string, { n: number; until: number; first: number }>();
  blocked(key: string): number {
    const h = this.hits.get(key);
    if (!h) return 0;
    if (h.until > Date.now()) return Math.ceil((h.until - Date.now()) / 60000);
    if (Date.now() - h.first > 15 * 60_000) this.hits.delete(key);
    return 0;
  }
  fail(key: string, limit: number) {
    const now = Date.now();
    const h = this.hits.get(key);
    const cur = !h || now - h.first > 15 * 60_000 ? { n: 0, until: 0, first: now } : h;
    cur.n++;
    if (cur.n >= limit) cur.until = now + 15 * 60_000;
    this.hits.set(key, cur);
  }
  clear(key: string) {
    this.hits.delete(key);
  }
}

export function createAuth(db: Db) {
  const throttle = new Throttle();
  const raw = db.raw;

  const users = {
    count: () => Number((raw.prepare('SELECT COUNT(*) AS n FROM users').get() as Row).n),
    list: () => (raw.prepare('SELECT * FROM users ORDER BY created_at').all() as Row[]).map(toUser),
    byName: (u: string) => raw.prepare('SELECT * FROM users WHERE username = ?').get(u) as Row | undefined,
    byId: (id: string) => raw.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row | undefined,
    bySub: (sub: string) => raw.prepare('SELECT * FROM users WHERE oidc_sub = ?').get(sub) as Row | undefined,
    async create(username: string, password: string | null, role: Role, oidcSub: string | null = null): Promise<User> {
      const id = randomUUID();
      raw.prepare('INSERT INTO users (id, username, password_hash, role, oidc_sub, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, username, password ? await hashPassword(password) : null, role, oidcSub, new Date().toISOString());
      return toUser(users.byId(id)!);
    },
  };

  function startSession(res: Response, req: Request, userId: string) {
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
    raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(sha(token), userId, new Date().toISOString(), expires.toISOString());
    raw.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: req.secure, expires, path: '/' });
  }

  /** Attach req.user when the session cookie is valid. */
  function load(req: Request, _res: Response, next: NextFunction) {
    const token = req.cookies?.[COOKIE];
    if (typeof token === 'string' && token.length > 20) {
      const r = raw.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`)
        .get(sha(token), new Date().toISOString()) as Row | undefined;
      if (r) req.user = toUser(r);
    }
    next();
  }

  /**
   * Block cross-site writes: browsers always send Origin on POST/PUT/DELETE from pages,
   * so a mismatch means another site is trying to use the session cookie.
   * The page's host may reach us as Host or X-Forwarded-Host (proxies differ), may carry
   * a default port, and PUBLIC_URL / ALLOWED_ORIGINS can name extra addresses it's served at.
   */
  function sameOrigin(req: Request, res: Response, next: NextFunction) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (!origin) return next();
    let originHost = '';
    try {
      const u = new URL(origin);
      originHost = normalizeHost(u.host, u.protocol);
    } catch { /* "null" or junk: blocked below */ }
    const seen = [req.get('x-forwarded-host'), req.get('host')]
      .flatMap((h) => (h ?? '').split(','))
      .map((h) => normalizeHost(h))
      .filter(Boolean);
    if (originHost && (seen.includes(originHost) || allowedOrigins().includes(originHost))) return next();
    console.warn(`Blocked a write from origin "${origin}"; this server was reached as "${seen.join(', ') || 'unknown'}". `
      + 'If that origin is really where you open PropShelf, add it to PUBLIC_URL.');
    return res.status(403).json({
      error: `Cross-site request blocked: the page is at ${origin} but the server was reached as ${seen[0] ?? 'an unknown address'}. `
        + 'If you open PropShelf at that address, set PUBLIC_URL to it (see the README).',
    });
  }

  const requireUser = (req: Request, res: Response, next: NextFunction) =>
    req.user ? next() : res.status(401).json({ error: 'Please sign in.' });
  const requireAdmin = (req: Request, res: Response, next: NextFunction) =>
    !req.user ? res.status(401).json({ error: 'Please sign in.' }) : req.user.role !== 'admin' ? res.status(403).json({ error: 'Only an admin can do that.' }) : next();

  const router: Router = express.Router();

  router.get('/status', (req, res) => {
    res.json({ user: req.user ?? null, needsSetup: users.count() === 0, sso: oidcEnabled() ? { label: process.env.OIDC_LABEL || 'Single sign-on' } : null });
  });

  /** First-run: create the admin. Only works while there are no users at all. */
  router.post('/setup', async (req, res) => {
    if (users.count() > 0) return res.status(409).json({ error: 'Setup is already done.' });
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || !/^[\w.@-]{2,40}$/.test(username)) return res.status(400).json({ error: 'Pick a username of 2–40 letters, numbers, dots, dashes or @.' });
    const bad = passwordProblem(password);
    if (bad) return res.status(400).json({ error: bad });
    const u = await users.create(username, password, 'admin');
    startSession(res, req, u.id);
    res.json({ user: u });
  });

  router.post('/login', async (req, res) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string') return res.status(400).json({ error: 'Enter your username and password.' });
    const ipKey = `ip:${req.ip}`;
    const userKey = `u:${username.toLowerCase()}`;
    const wait = Math.max(throttle.blocked(ipKey), throttle.blocked(userKey));
    if (wait) return res.status(429).json({ error: `Too many tries. Wait ${wait} minute${wait === 1 ? '' : 's'} and try again.` });
    const row = users.byName(username);
    // Always run a hash so response time doesn't reveal whether the username exists.
    const ok = await verifyPassword(password, (row?.password_hash as string | null) ?? 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAA');
    if (!row || !ok) {
      throttle.fail(ipKey, 20);
      throttle.fail(userKey, 5);
      return res.status(401).json({ error: 'Wrong username or password.' });
    }
    throttle.clear(userKey);
    startSession(res, req, String(row.id));
    res.json({ user: toUser(row) });
  });

  router.post('/logout', (req, res) => {
    const token = req.cookies?.[COOKIE];
    if (typeof token === 'string') raw.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  router.post('/password', requireUser, async (req, res) => {
    const { current, next: pw } = req.body ?? {};
    const row = users.byId(req.user!.id)!;
    if (row.password_hash && !(await verifyPassword(String(current ?? ''), String(row.password_hash)))) return res.status(400).json({ error: 'Your current password is wrong.' });
    const bad = passwordProblem(pw);
    if (bad) return res.status(400).json({ error: bad });
    raw.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(pw), String(row.id));
    // Sign out other devices.
    const token = req.cookies?.[COOKIE];
    raw.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(String(row.id), sha(String(token)));
    res.json({ ok: true });
  });

  router.get('/users', requireAdmin, (_req, res) => res.json(users.list()));
  router.post('/users', requireAdmin, async (req, res) => {
    const { username, password, role } = req.body ?? {};
    if (typeof username !== 'string' || !/^[\w.@-]{2,40}$/.test(username)) return res.status(400).json({ error: 'Pick a username of 2–40 letters, numbers, dots, dashes or @.' });
    if (users.byName(username)) return res.status(409).json({ error: 'That username is taken.' });
    const bad = passwordProblem(password);
    if (bad) return res.status(400).json({ error: bad });
    res.json(await users.create(username, password, role === 'admin' ? 'admin' : 'editor'));
  });
  router.delete('/users/:id', requireAdmin, (req, res) => {
    if (String(req.params.id) === req.user!.id) return res.status(400).json({ error: "You can't remove yourself." });
    raw.prepare('DELETE FROM users WHERE id = ?').run(String(req.params.id));
    res.json({ ok: true });
  });

  /* ── Optional OpenID Connect sign-in (Authentik, Authelia, Keycloak, Google…) ── */
  function oidcEnabled() {
    return Boolean(process.env.OIDC_ISSUER && process.env.OIDC_CLIENT_ID && process.env.OIDC_CLIENT_SECRET);
  }
  let discovery: { authorization_endpoint: string; token_endpoint: string; userinfo_endpoint: string } | null = null;
  async function discover() {
    if (discovery) return discovery;
    const issuer = process.env.OIDC_ISSUER!.replace(/\/$/, '');
    const r = await fetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`OIDC discovery failed (HTTP ${r.status})`);
    discovery = (await r.json()) as typeof discovery;
    return discovery!;
  }
  const pending = new Map<string, { verifier: string; at: number }>();
  const redirectUri = (req: Request) => process.env.OIDC_REDIRECT_URL || `${req.protocol}://${req.get('host')}/api/auth/oidc/callback`;

  router.get('/oidc/start', async (req, res) => {
    if (!oidcEnabled()) return res.status(404).end();
    try {
      const d = await discover();
      const state = randomBytes(16).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      for (const [k, v] of pending) if (Date.now() - v.at > 10 * 60_000) pending.delete(k);
      pending.set(state, { verifier, at: Date.now() });
      const u = new URL(d.authorization_endpoint);
      u.search = new URLSearchParams({
        response_type: 'code', client_id: process.env.OIDC_CLIENT_ID!, redirect_uri: redirectUri(req),
        scope: 'openid profile email', state, code_challenge: challenge, code_challenge_method: 'S256',
      }).toString();
      res.redirect(u.toString());
    } catch (e) {
      res.status(502).send(`Single sign-on is not reachable: ${(e as Error).message}`);
    }
  });

  router.get('/oidc/callback', async (req, res) => {
    if (!oidcEnabled()) return res.status(404).end();
    const state = String(req.query.state ?? '');
    const p = pending.get(state);
    pending.delete(state);
    if (!p || !req.query.code) return res.status(400).send('Sign-in expired. Go back and try again.');
    try {
      const d = await discover();
      const tok = await fetch(d.token_endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code', code: String(req.query.code), redirect_uri: redirectUri(req),
          client_id: process.env.OIDC_CLIENT_ID!, client_secret: process.env.OIDC_CLIENT_SECRET!, code_verifier: p.verifier,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!tok.ok) throw new Error(`token exchange failed (HTTP ${tok.status})`);
      const { access_token } = (await tok.json()) as { access_token: string };
      const info = await fetch(d.userinfo_endpoint, { headers: { authorization: `Bearer ${access_token}` }, signal: AbortSignal.timeout(10_000) });
      if (!info.ok) throw new Error(`userinfo failed (HTTP ${info.status})`);
      const claims = (await info.json()) as Record<string, unknown>;
      const sub = `${process.env.OIDC_ISSUER}|${claims.sub}`;
      let row = users.bySub(sub);
      if (!row) {
        // New SSO users are created only when allowed; the very first user becomes admin.
        const allowed = (process.env.OIDC_ALLOWED_USERS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        const name = String(claims.preferred_username ?? claims.email ?? claims.sub).slice(0, 40);
        const email = String(claims.email ?? '').toLowerCase();
        if (users.count() > 0 && allowed.length && !allowed.includes(name.toLowerCase()) && !allowed.includes(email)) {
          return res.status(403).send('Your account is not allowed to use this PropShelf.');
        }
        if (users.count() > 0 && !allowed.length && process.env.OIDC_AUTO_CREATE !== 'true') {
          return res.status(403).send('Ask the admin to allow your account (OIDC_ALLOWED_USERS).');
        }
        const unique = users.byName(name) ? `${name}-${randomBytes(2).toString('hex')}` : name;
        await users.create(unique, null, users.count() === 0 ? 'admin' : 'editor', sub);
        row = users.bySub(sub);
      }
      startSession(res, req, String(row!.id));
      res.redirect('/');
    } catch (e) {
      res.status(502).send(`Single sign-on failed: ${(e as Error).message}`);
    }
  });

  return { router, load, sameOrigin, requireUser, requireAdmin, users };
}

/** Lower-case host with the default port for its scheme removed, e.g. "Example.com:443" -> "example.com". */
export function normalizeHost(host: string, protocol?: string): string {
  let h = host.trim().toLowerCase();
  if (!h) return '';
  if (h.endsWith(':80') && protocol !== 'https:') h = h.slice(0, -3);
  else if (h.endsWith(':443') && protocol !== 'http:') h = h.slice(0, -4);
  return h;
}

/** Hosts from PUBLIC_URL and ALLOWED_ORIGINS (comma-separated URLs) that may send writes. */
export function allowedOrigins(): string[] {
  return [process.env.PUBLIC_URL, process.env.ALLOWED_ORIGINS]
    .flatMap((v) => (v ?? '').split(','))
    .map((v) => v.trim())
    .filter(Boolean)
    .flatMap((v) => {
      try { const u = new URL(v.includes('://') ? v : `http://${v}`); return [normalizeHost(u.host, u.protocol)]; } catch { return []; }
    });
}
