import { lookup } from 'node:dns/promises';
import net from 'node:net';

const USER_AGENT = 'Mozilla/5.0 (compatible; PropShelf/0.1; +https://github.com/ShowPilotFPP/PropShelf)';

export class FetchError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  const v = ip.toLowerCase();
  if (v === '::1' || v === '::') return true;
  if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
  return v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
}

/** Refuse URLs that point at this machine or the local network, unless the admin allows it. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchError('That is not a valid link.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchError('Only http and https links are supported.');
  if (url.username || url.password) throw new FetchError('Links with a username or password are not supported.');
  if (process.env.ALLOW_PRIVATE_URLS === 'true') return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => {
    throw new FetchError(`Could not find the site ${url.hostname}.`);
  });
  if (addrs.some((a) => isPrivateAddress(a.address))) {
    throw new FetchError('Links to local or private network addresses are blocked.');
  }
  return url;
}

export interface FetchedBody {
  url: string;
  status: number;
  contentType: string;
  bytes: Uint8Array;
  text(): string;
}

/** Fetch a public URL with a timeout, a size cap, and the private-address check on every redirect. */
export async function safeFetch(
  raw: string,
  opts: { maxBytes?: number; timeoutMs?: number; accept?: string; method?: 'GET' | 'POST'; form?: Record<string, string> } = {},
): Promise<FetchedBody> {
  const maxBytes = opts.maxBytes ?? 4 * 1024 * 1024;
  const timeoutMs = opts.timeoutMs ?? 12_000;
  let current = raw;
  for (let hop = 0; hop < 6; hop++) {
    const url = await assertPublicUrl(current);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res: Response;
    try {
      const post = opts.method === 'POST' && hop === 0;
      res = await fetch(url, {
        redirect: 'manual',
        signal: ctrl.signal,
        method: post ? 'POST' : 'GET',
        body: post && opts.form ? new URLSearchParams(opts.form) : undefined,
        headers: {
          'user-agent': USER_AGENT,
          accept: opts.accept ?? 'text/html,application/json;q=0.9,*/*;q=0.8',
          ...(post ? { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' } : {}),
        },
      });
    } catch (e) {
      clearTimeout(timer);
      throw new FetchError(ctrl.signal.aborted ? 'The site took too long to answer.' : `Could not reach the site (${(e as Error).message}).`);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      clearTimeout(timer);
      current = new URL(res.headers.get('location')!, url).toString();
      continue;
    }
    if (!res.ok) {
      clearTimeout(timer);
      const blocked = res.status === 403 || res.status === 429 || res.status === 503;
      const err = new FetchError(blocked ? `The site refused the request (HTTP ${res.status}). It may block automated lookups.` : `The site answered with HTTP ${res.status}.`, res.status) as FetchError & { retryAfter?: string | null };
      err.retryAfter = res.headers.get('retry-after');
      throw err;
    }
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > maxBytes) {
      clearTimeout(timer);
      throw new FetchError('The file is too large.');
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      const reader = res.body?.getReader();
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > maxBytes) {
            await reader.cancel();
            throw new FetchError('The file is too large.');
          }
          chunks.push(value);
        }
      }
    } finally {
      clearTimeout(timer);
    }
    const bytes = new Uint8Array(size);
    let off = 0;
    for (const c of chunks) {
      bytes.set(c, off);
      off += c.length;
    }
    return {
      url: url.toString(),
      status: res.status,
      contentType: res.headers.get('content-type') ?? '',
      bytes,
      text: () => new TextDecoder().decode(bytes),
    };
  }
  throw new FetchError('Too many redirects.');
}

// ---------------------------------------------------------------------------
// Being a good guest on vendor sites: space out requests to the same store,
// reuse recent answers, and back off completely when a store says "too many requests".

export type FetchOptions = NonNullable<Parameters<typeof safeFetch>[1]> & {
  /** Reuse a successful GET of the same URL for this long (default 10 minutes; 0 = always fetch). */
  cacheMs?: number;
};

const MIN_GAP_MS = Number(process.env.FETCH_GAP_MS ?? 1500);
const DEFAULT_CACHE_MS = 10 * 60_000;
const CACHE_MAX_BYTES = 64 * 1024 * 1024;

const hostQueue = new Map<string, Promise<unknown>>();
const lastRequest = new Map<string, number>();
const coolUntil = new Map<string, number>();
const cache = new Map<string, { at: number; ttl: number; body: FetchedBody }>();
let cacheBytes = 0;

const hostOf = (raw: string) => {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/** Seconds (or an HTTP date) from Retry-After, kept between 1 minute and 1 hour; 10 minutes if absent. */
export function cooldownMs(retryAfter: string | null, now = Date.now()): number {
  let ms = 10 * 60_000;
  if (retryAfter) {
    const secs = Number(retryAfter);
    const date = Date.parse(retryAfter);
    if (Number.isFinite(secs)) ms = secs * 1000;
    else if (Number.isFinite(date)) ms = date - now;
  }
  return Math.min(3600_000, Math.max(60_000, ms));
}

function remember(key: string, ttl: number, body: FetchedBody) {
  const old = cache.get(key);
  if (old) cacheBytes -= old.body.bytes.length;
  cache.set(key, { at: Date.now(), ttl, body });
  cacheBytes += body.bytes.length;
  for (const [k, v] of cache) {
    if (cacheBytes <= CACHE_MAX_BYTES) break;
    cache.delete(k);
    cacheBytes -= v.body.bytes.length;
  }
}

/** Forget cached pages and cool-downs (tests). */
export function resetPoliteFetch() {
  hostQueue.clear();
  lastRequest.clear();
  coolUntil.clear();
  cache.clear();
  cacheBytes = 0;
}

/**
 * safeFetch with manners: one request at a time per store, at least FETCH_GAP_MS apart;
 * recent GETs answered from memory; and after a 429/503, no requests to that store until
 * its Retry-After has passed.
 */
export async function politeFetch(raw: string, opts: FetchOptions = {}, inner: typeof safeFetch = safeFetch): Promise<FetchedBody> {
  const host = hostOf(raw);
  const ttl = opts.cacheMs ?? DEFAULT_CACHE_MS;
  const key = `${opts.method ?? 'GET'} ${opts.accept ?? ''} ${raw}`;
  const cacheable = (opts.method ?? 'GET') === 'GET' && ttl > 0;
  if (cacheable) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < Math.min(hit.ttl, ttl)) return hit.body;
  }
  const wait = () => {
    const until = coolUntil.get(host) ?? 0;
    if (until > Date.now()) {
      const mins = Math.ceil((until - Date.now()) / 60_000);
      throw new FetchError(`${host} asked PropShelf to slow down. Try again in about ${mins} minute${mins === 1 ? '' : 's'}.`, 429);
    }
  };
  wait();
  const run = async () => {
    wait();
    const gap = (lastRequest.get(host) ?? 0) + MIN_GAP_MS - Date.now();
    if (gap > 0) await new Promise((r) => setTimeout(r, gap));
    lastRequest.set(host, Date.now());
    try {
      const body = await inner(raw, opts);
      if (cacheable) remember(key, ttl, body);
      return body;
    } catch (e) {
      const status = (e as FetchError).status;
      if (status === 429 || status === 503) {
        const ms = cooldownMs((e as FetchError & { retryAfter?: string | null }).retryAfter ?? null);
        coolUntil.set(host, Date.now() + ms);
        const mins = Math.ceil(ms / 60_000);
        throw new FetchError(`${host} asked PropShelf to slow down (HTTP ${status}). PropShelf will wait about ${mins} minute${mins === 1 ? '' : 's'} before asking that store again.`, status);
      }
      throw e;
    }
  };
  const prev = hostQueue.get(host) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(run);
  hostQueue.set(host, next);
  try {
    return await next;
  } finally {
    if (hostQueue.get(host) === next) hostQueue.delete(host);
  }
}
