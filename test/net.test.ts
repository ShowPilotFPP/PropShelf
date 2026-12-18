import { describe, it, expect, beforeEach } from 'vitest';
import { politeFetch, resetPoliteFetch, cooldownMs, FetchError, type FetchedBody } from '../server/net';

const body = (url: string): FetchedBody => ({ url, status: 200, contentType: 'text/html', bytes: new TextEncoder().encode('ok'), text: () => 'ok' });

describe('politeFetch', () => {
  beforeEach(() => resetPoliteFetch());

  it('answers a repeat GET from memory', async () => {
    let calls = 0;
    const inner = async (u: string) => (calls++, body(u));
    await politeFetch('https://a.example/p', {}, inner);
    await politeFetch('https://a.example/p', {}, inner);
    expect(calls).toBe(1);
    await politeFetch('https://a.example/p', { cacheMs: 0 }, inner);
    expect(calls).toBe(2);
  });

  it('spaces out requests to the same store', async () => {
    const times: number[] = [];
    const inner = async (u: string) => (times.push(Date.now()), body(u));
    await Promise.all([
      politeFetch('https://b.example/1', {}, inner),
      politeFetch('https://b.example/2', {}, inner),
    ]);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(1400);
  });

  it('stops asking a store that answered 429 until its Retry-After passes', async () => {
    let calls = 0;
    const inner = async () => {
      calls++;
      const e = new FetchError('nope', 429) as FetchError & { retryAfter?: string };
      e.retryAfter = '120';
      throw e;
    };
    await expect(politeFetch('https://c.example/x', {}, inner)).rejects.toThrow(/slow down .*2 minutes/);
    await expect(politeFetch('https://c.example/y', {}, inner)).rejects.toThrow(/Try again in about 2 minutes/);
    expect(calls).toBe(1);
    // Other stores are unaffected.
    await expect(politeFetch('https://d.example/z', {}, async (u) => body(u))).resolves.toBeTruthy();
  });

  it('reads Retry-After within sensible bounds', () => {
    expect(cooldownMs(null)).toBe(600_000);
    expect(cooldownMs('5')).toBe(60_000);
    expect(cooldownMs('300')).toBe(300_000);
    expect(cooldownMs('99999')).toBe(3_600_000);
    expect(cooldownMs(new Date(Date.now() + 900_000).toUTCString())).toBeGreaterThan(890_000);
  });
});
