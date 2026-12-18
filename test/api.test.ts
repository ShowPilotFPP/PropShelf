import { describe, expect, it, beforeEach } from 'vitest';
import request from 'supertest';
import { openDb } from '../server/db';
import { createApp } from '../server/app';
import { compareVersions } from '../server/updater';

let agent: ReturnType<typeof request.agent>;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  app = createApp(openDb(':memory:'), { webDir: '/nonexistent' });
  agent = request.agent(app);
});

describe('auth', () => {
  it('requires setup, then sign-in, before any data', async () => {
    expect((await agent.get('/api/state')).status).toBe(401);
    expect((await agent.get('/api/auth/status')).body.needsSetup).toBe(true);
    expect((await agent.post('/api/auth/setup').send({ username: 'admin', password: 'short' })).status).toBe(400);
    const setup = await agent.post('/api/auth/setup').send({ username: 'admin', password: 'correct horse battery' });
    expect(setup.status).toBe(200);
    expect(setup.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
    expect((await agent.get('/api/state')).status).toBe(200);
    // Setup can't be run twice.
    expect((await request(app).post('/api/auth/setup').send({ username: 'x', password: 'another long password' })).status).toBe(409);
  });

  it('locks a username after repeated wrong passwords', async () => {
    await agent.post('/api/auth/setup').send({ username: 'admin', password: 'correct horse battery' });
    const other = request(app);
    for (let i = 0; i < 5; i++) expect((await other.post('/api/auth/login').send({ username: 'admin', password: 'nope nope nope' })).status).toBe(401);
    expect((await other.post('/api/auth/login').send({ username: 'admin', password: 'correct horse battery' })).status).toBe(429);
  });

  it('blocks cross-site writes', async () => {
    await agent.post('/api/auth/setup').send({ username: 'admin', password: 'correct horse battery' });
    const r = await agent.put('/api/strands').set('Origin', 'https://evil.example').send([]);
    expect(r.status).toBe(403);
  });

  it('allows same-site writes however the proxy reports the host', async () => {
    const setup = (h: Record<string, string>) => {
      let r = request(app).post('/api/auth/setup');
      for (const [k, v] of Object.entries(h)) r = r.set(k, v);
      return r.send({ username: 'admin', password: 'correct horse battery' });
    };
    // Default port in Host, upper case, and a list of forwarded hosts all count as a match.
    expect((await setup({ Origin: 'http://props.example', Host: 'props.example:80' })).status).not.toBe(403);
    app = createApp(openDb(':memory:'), { webDir: '/nonexistent' });
    expect((await setup({ Origin: 'https://props.example', Host: '127.0.0.1:3000', 'X-Forwarded-Host': 'Props.Example, 127.0.0.1' })).status).not.toBe(403);
    // A proxy that rewrites Host and sends no X-Forwarded-Host needs PUBLIC_URL.
    app = createApp(openDb(':memory:'), { webDir: '/nonexistent' });
    const blocked = await setup({ Origin: 'https://props.example', Host: '127.0.0.1:3000' });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toMatch(/PUBLIC_URL/);
    process.env.PUBLIC_URL = 'https://props.example/';
    try {
      expect((await setup({ Origin: 'https://props.example', Host: '127.0.0.1:3000' })).status).toBe(200);
    } finally { delete process.env.PUBLIC_URL; }
  });

  it('keeps editors out of admin-only actions', async () => {
    await agent.post('/api/auth/setup').send({ username: 'admin', password: 'correct horse battery' });
    await agent.post('/api/auth/users').send({ username: 'helper', password: 'helper password 1' });
    const helper = request.agent(app);
    expect((await helper.post('/api/auth/login').send({ username: 'helper', password: 'helper password 1' })).status).toBe(200);
    expect((await helper.get('/api/state')).status).toBe(200);
    expect((await helper.get('/api/update')).status).toBe(403);
    expect((await helper.get('/api/auth/users')).status).toBe(403);
  });
});

describe('props', () => {
  beforeEach(async () => {
    await agent.post('/api/auth/setup').send({ username: 'admin', password: 'correct horse battery' });
  });

  it('starts with sample data, including a sample model', async () => {
    const s = (await agent.get('/api/state')).body;
    expect(s.holidays.map((h: { name: string }) => h.name)).toEqual(['Christmas', 'Halloween']);
    expect(s.props.length).toBeGreaterThan(3);
    expect(s.props.find((p: { model: unknown }) => p.model)).toBeTruthy();
    expect(s.strands.map((x: { count: number }) => x.count)).toEqual([100, 50]);
  });

  it('creates, updates, marks bought and deletes a prop, validating input', async () => {
    expect((await agent.post('/api/props').send({ holidayId: 'christmas', name: '' })).status).toBe(400);
    expect((await agent.post('/api/props').send({ holidayId: 'nope', name: 'X' })).status).toBe(400);
    expect((await agent.post('/api/props').send({ holidayId: 'christmas', name: 'X', url: 'javascript:alert(1)' })).status).toBe(400);
    const c = await agent.post('/api/props').send({ holidayId: 'christmas', name: 'Arch', pixels: 50, qty: 2, price: 19.995, pixelsIncluded: true });
    expect(c.status).toBe(201);
    expect(c.body.price).toBe(20);
    expect(c.body.pixelsIncluded).toBe(true);
    const u = await agent.put(`/api/props/${c.body.id}`).send({ ...c.body, name: 'Big Arch' });
    expect(u.body.name).toBe('Big Arch');
    expect((await agent.patch(`/api/props/${c.body.id}/bought`).send({ bought: true })).body.bought).toBe(true);
    await agent.delete(`/api/props/${c.body.id}`);
    expect((await agent.get('/api/state')).body.props.find((p: { id: string }) => p.id === c.body.id)).toBeUndefined();
  });

  it('saves strand prices and categories', async () => {
    const s = await agent.put('/api/strands').send([{ id: 's100', count: 100, price: 21.5, vendor: 'Pixel Shop', url: 'https://pixels.example.com/100' }]);
    expect(s.body[0].price).toBe(21.5);
    const h = await agent.put('/api/holidays').send([{ id: 'christmas', name: 'Xmas', accent: '#ff0000', theme: 'christmas' }, { id: 'july', name: '4th', accent: '#5C8DFF', theme: 'patriotic' }]);
    expect(h.body.map((x: { name: string }) => x.name)).toEqual(['Xmas', '4th']);
    // Deleting Halloween removed its props too.
    expect((await agent.get('/api/state')).body.props.every((p: { holidayId: string }) => p.holidayId === 'christmas')).toBe(true);
  });

  it('parses an uploaded xmodel', async () => {
    const data = Buffer.from('<custommodel name="T" CustomModel="1,2;3,"/>').toString('base64');
    const r = await agent.post('/api/xmodel/parse').send({ fileName: 'T.xmodel', data });
    expect(r.status).toBe(200);
    expect(r.body[0].xy).toEqual([0, 0, 1, 0, 0, 1]);
  });
});

describe('compareVersions', () => {
  it('orders versions', () => {
    expect(compareVersions('v0.2.0', '0.1.9')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0', '1.0.10')).toBe(-1);
  });
});
