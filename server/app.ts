import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Db } from './db.js';
import { createAuth } from './auth.js';
import { lookupUrl, variantForLabel, fetchModel } from './lookup.js';
import { FetchError } from './net.js';
import { parseXModelBytes } from './xmodel.js';
import { BadRequest, validateHolidays, validateProp, validateStrands } from './validate.js';
import { applyUpdate, updateStatus } from './updater.js';

/** Small per-user limiter for endpoints that reach out to other sites. */
function rateLimit(perMinute: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.user?.id ?? req.ip ?? 'anon';
    const now = Date.now();
    const list = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
    if (list.length >= perMinute) return res.status(429).json({ error: 'Slow down a little and try again in a minute.' });
    list.push(now);
    hits.set(key, list);
    next();
  };
}

export function createApp(db: Db, opts: { webDir?: string; onUpdateApplied?: () => void } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Behind a reverse proxy (Caddy, Nginx, Traefik, Cloudflare Tunnel) req.secure and req.ip need this.
  app.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback, linklocal, uniquelocal');

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "img-src 'self' data: https:",
        "connect-src 'self'",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; '),
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  app.use(cookieParser());
  app.use(express.json({ limit: '25mb' }));
  const auth = createAuth(db);
  app.use(auth.load);
  app.use('/api', auth.sameOrigin);

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/auth', auth.router);

  const api = express.Router();
  api.use(auth.requireUser);

  const holidayIds = () => new Set(db.listHolidays().map((h) => h.id));

  api.get('/state', (_req, res) => {
    res.json({ holidays: db.listHolidays(), props: db.listProps(), strands: db.getStrands() });
  });

  api.put('/holidays', (req, res) => res.json(db.saveHolidays(validateHolidays(req.body))));

  api.post('/props', (req, res) => {
    const input = validateProp({ ...req.body, id: undefined }, holidayIds());
    res.status(201).json(db.saveProp(input));
  });
  api.put('/props/:id', (req, res) => {
    if (!db.getProp(String(req.params.id))) return res.status(404).json({ error: 'That prop no longer exists.' });
    res.json(db.saveProp(validateProp({ ...req.body, id: String(req.params.id) }, holidayIds())));
  });
  api.patch('/props/:id/bought', (req, res) => {
    const p = db.setBought(String(req.params.id), Boolean(req.body?.bought));
    return p ? res.json(p) : res.status(404).json({ error: 'That prop no longer exists.' });
  });
  api.delete('/props/:id', (req, res) => {
    db.deleteProp(String(req.params.id));
    res.json({ ok: true });
  });

  api.put('/strands', (req, res) => res.json(db.saveStrands(validateStrands(req.body))));

  /** Parse an uploaded .xmodel or .zip (sent as base64 so it fits in JSON). */
  api.post('/xmodel/parse', (req, res) => {
    const { fileName, data } = req.body ?? {};
    if (typeof fileName !== 'string' || typeof data !== 'string') throw new BadRequest('Send a file name and its contents.');
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length > 20 * 1024 * 1024) throw new BadRequest('That file is too large.');
    try {
      res.json(parseXModelBytes(new Uint8Array(bytes), fileName.slice(0, 200)));
    } catch (e) {
      throw new BadRequest((e as Error).message);
    }
  });

  /** Load a model from one of the links a lookup found (e.g. on the store's models page). */
  api.post('/xmodel/fetch', rateLimit(20), async (req, res) => {
    const { url, name } = req.body ?? {};
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new BadRequest('That is not a valid link.');
    try {
      res.json(await fetchModel(url, typeof name === 'string' ? name.slice(0, 100) : 'model'));
    } catch (e) {
      throw e instanceof FetchError ? e : new BadRequest((e as Error).message);
    }
  });

  api.post('/lookup', rateLimit(15), async (req, res) => {
    const url = req.body?.url;
    if (typeof url !== 'string' || !url.trim()) throw new BadRequest('Paste a product link.');
    res.json(await lookupUrl(url));
  });

  /** Re-check one prop's link now and record the price. */
  api.post('/props/:id/recheck', rateLimit(15), async (req, res) => {
    const p = db.getProp(String(req.params.id));
    if (!p) return res.status(404).json({ error: 'That prop no longer exists.' });
    if (!p.url) throw new BadRequest('This prop has no buy link.');
    const r = await lookupUrl(p.url, undefined, { priceOnly: true });
    const v = variantForLabel(r, p.optionLabel);
    db.recordPriceCheck(p.id, v ? v.price : r.variants.length && p.optionLabel ? null : r.price ?? null, v?.inStock ?? r.inStock ?? null);
    res.json(db.getProp(p.id));
  });

  api.get('/update', auth.requireAdmin, async (_req, res) => res.json(await updateStatus()));
  api.post('/update/check', auth.requireAdmin, async (_req, res) => res.json(await updateStatus(true)));
  api.post('/update/apply', auth.requireAdmin, async (_req, res) => {
    try {
      const result = await applyUpdate(() => opts.onUpdateApplied?.());
      res.json({ ...result, restarting: true });
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });

  app.use('/api', api);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  const webDir = resolve(opts.webDir ?? join(process.cwd(), 'dist', 'web'));
  if (existsSync(webDir)) {
    app.use(express.static(webDir, { index: false, maxAge: '1h', setHeaders: (res, path) => {
      if (path.includes(`${join('assets', '')}`)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
    } }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(join(webDir, 'index.html')));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof BadRequest || err instanceof FetchError) return res.status(400).json({ error: err.message });
    if ((err as { type?: string })?.type === 'entity.too.large') return res.status(413).json({ error: 'That upload is too large.' });
    if ((err as { type?: string })?.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request was not valid JSON.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  return app;
}
