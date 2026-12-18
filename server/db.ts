import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Holiday, Prop, PropInput, XModel } from '../shared/types.js';
import { SAMPLE_HOLIDAYS, samplePropsFor } from './sample.js';
import { DEFAULT_STRANDS, type StrandOption } from '../shared/pixels.js';

export type Db = ReturnType<typeof openDb>;

/** Schema changes, applied in order. Never edit a shipped step; add a new one. */
export const MIGRATIONS: string[] = [
  `CREATE TABLE holidays (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     accent TEXT NOT NULL,
     theme TEXT NOT NULL,
     sort INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE props (
     id TEXT PRIMARY KEY,
     holiday_id TEXT NOT NULL REFERENCES holidays(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     vendor TEXT NOT NULL DEFAULT '',
     url TEXT NOT NULL DEFAULT '',
     pixels INTEGER NOT NULL DEFAULT 0,
     qty INTEGER NOT NULL DEFAULT 1,
     price REAL NOT NULL DEFAULT 0,
     shape TEXT NOT NULL DEFAULT 'arch',
     effect TEXT NOT NULL DEFAULT 'chase',
     color TEXT NOT NULL DEFAULT '#5CFFB1',
     bought INTEGER NOT NULL DEFAULT 0,
     pixels_included INTEGER NOT NULL DEFAULT 0,
     notes TEXT NOT NULL DEFAULT '',
     image_url TEXT NOT NULL DEFAULT '',
     listed_size TEXT NOT NULL DEFAULT '',
     xmodel_name TEXT NOT NULL DEFAULT '',
     model_json TEXT,
     in_stock INTEGER,
     price_checked_at TEXT,
     previous_price REAL,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE INDEX props_holiday ON props(holiday_id);
   CREATE TABLE price_history (
     prop_id TEXT NOT NULL REFERENCES props(id) ON DELETE CASCADE,
     checked_at TEXT NOT NULL,
     price REAL,
     in_stock INTEGER
   );
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE users (
     id TEXT PRIMARY KEY,
     username TEXT NOT NULL UNIQUE COLLATE NOCASE,
     password_hash TEXT,
     role TEXT NOT NULL DEFAULT 'editor',
     oidc_sub TEXT UNIQUE,
     created_at TEXT NOT NULL
   );
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created_at TEXT NOT NULL,
     expires_at TEXT NOT NULL
   );`,
  // 0.1.2: remember which store options (color, size…) were picked for a prop.
  `ALTER TABLE props ADD COLUMN option_label TEXT NOT NULL DEFAULT '';`,
];

export function dataDir(): string {
  return process.env.DATA_DIR ?? join(process.cwd(), 'data');
}

/** Copy the database file aside, e.g. before an update. Returns the backup path. */
export function backupDb(dbPath: string, label: string): string | null {
  if (!existsSync(dbPath)) return null;
  const dir = join(dirname(dbPath), 'backups');
  mkdirSync(dir, { recursive: true });
  const dest = join(dir, `propshelf-${label}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  // VACUUM INTO makes a consistent copy even while the app has the database open (WAL mode).
  const src = new DatabaseSync(dbPath);
  try {
    src.prepare('VACUUM INTO ?').run(dest);
  } finally {
    src.close();
  }
  return dest;
}

type Row = Record<string, unknown>;

function toProp(r: Row): Prop {
  return {
    id: String(r.id),
    holidayId: String(r.holiday_id),
    name: String(r.name),
    vendor: String(r.vendor),
    url: String(r.url),
    pixels: Number(r.pixels),
    qty: Number(r.qty),
    price: Number(r.price),
    shape: r.shape as Prop['shape'],
    effect: r.effect as Prop['effect'],
    color: String(r.color),
    bought: Boolean(r.bought),
    pixelsIncluded: Boolean(r.pixels_included),
    optionLabel: String(r.option_label ?? ''),
    notes: String(r.notes),
    imageUrl: String(r.image_url),
    listedSize: String(r.listed_size),
    xmodelName: String(r.xmodel_name),
    model: r.model_json ? (JSON.parse(String(r.model_json)) as XModel) : null,
    inStock: r.in_stock === null || r.in_stock === undefined ? null : Boolean(r.in_stock),
    priceCheckedAt: (r.price_checked_at as string | null) ?? null,
    previousPrice: r.previous_price === null || r.previous_price === undefined ? null : Number(r.previous_price),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function openDb(file = join(dataDir(), 'propshelf.db'), { seed = true } = {}) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const version = Number((db.prepare('PRAGMA user_version').get() as Row).user_version);
  const fresh = version === 0;
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  const api = {
    raw: db,
    file,

    listHolidays(): Holiday[] {
      return (db.prepare('SELECT * FROM holidays ORDER BY sort, name').all() as Row[]).map((r) => ({
        id: String(r.id), name: String(r.name), accent: String(r.accent), theme: r.theme as Holiday['theme'], sort: Number(r.sort),
      }));
    },

    /** Replace the whole holiday list (the categories dialog saves them together). */
    saveHolidays(list: Holiday[]): Holiday[] {
      db.exec('BEGIN');
      try {
        const keep = new Set(list.map((h) => h.id));
        for (const h of api.listHolidays()) if (!keep.has(h.id)) db.prepare('DELETE FROM holidays WHERE id = ?').run(h.id);
        const up = db.prepare(`INSERT INTO holidays (id, name, accent, theme, sort) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET name = excluded.name, accent = excluded.accent, theme = excluded.theme, sort = excluded.sort`);
        list.forEach((h, i) => up.run(h.id || randomUUID(), h.name, h.accent, h.theme, i));
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return api.listHolidays();
    },

    listProps(): Prop[] {
      return (db.prepare('SELECT * FROM props ORDER BY created_at').all() as Row[]).map(toProp);
    },

    getProp(id: string): Prop | null {
      const r = db.prepare('SELECT * FROM props WHERE id = ?').get(id) as Row | undefined;
      return r ? toProp(r) : null;
    },

    saveProp(p: PropInput): Prop {
      const now = new Date().toISOString();
      const id = p.id || randomUUID();
      const existing = p.id ? api.getProp(p.id) : null;
      const values = [
        p.holidayId, p.name, p.vendor, p.url, Math.round(p.pixels), Math.round(p.qty), p.price, p.shape, p.effect, p.color,
        p.bought ? 1 : 0, p.pixelsIncluded ? 1 : 0, p.optionLabel ?? '', p.notes, p.imageUrl, p.listedSize, p.xmodelName, p.model ? JSON.stringify(p.model) : null,
        p.inStock === null || p.inStock === undefined ? null : p.inStock ? 1 : 0,
      ] as const;
      if (existing) {
        db.prepare(`UPDATE props SET holiday_id=?, name=?, vendor=?, url=?, pixels=?, qty=?, price=?, shape=?, effect=?, color=?,
          bought=?, pixels_included=?, option_label=?, notes=?, image_url=?, listed_size=?, xmodel_name=?, model_json=?, in_stock=?, updated_at=? WHERE id=?`).run(...values, now, id);
      } else {
        db.prepare(`INSERT INTO props (holiday_id, name, vendor, url, pixels, qty, price, shape, effect, color, bought, pixels_included, option_label, notes,
          image_url, listed_size, xmodel_name, model_json, in_stock, created_at, updated_at, id)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...values, now, now, id);
      }
      return api.getProp(id)!;
    },

    setBought(id: string, bought: boolean): Prop | null {
      db.prepare('UPDATE props SET bought = ?, updated_at = ? WHERE id = ?').run(bought ? 1 : 0, new Date().toISOString(), id);
      return api.getProp(id);
    },

    deleteProp(id: string): void {
      db.prepare('DELETE FROM props WHERE id = ?').run(id);
    },

    /** Record a price re-check. Keeps the old price when it changed, so the UI can flag it. */
    recordPriceCheck(id: string, price: number | null, inStock: boolean | null): void {
      const now = new Date().toISOString();
      const prop = api.getProp(id);
      if (!prop) return;
      db.prepare('INSERT INTO price_history (prop_id, checked_at, price, in_stock) VALUES (?, ?, ?, ?)')
        .run(id, now, price, inStock === null ? null : inStock ? 1 : 0);
      const changed = price !== null && prop.price > 0 && Math.abs(price - prop.price) >= 0.01;
      db.prepare(`UPDATE props SET price_checked_at = ?, in_stock = COALESCE(?, in_stock),
        previous_price = CASE WHEN ? THEN price ELSE previous_price END,
        price = CASE WHEN ? IS NOT NULL AND (price = 0 OR ?) THEN ? ELSE price END WHERE id = ?`)
        .run(now, inStock === null ? null : inStock ? 1 : 0, changed ? 1 : 0, price, changed ? 1 : 0, price, id);
    },

    getStrands(): StrandOption[] {
      const raw = api.getSetting('pixelStrands');
      if (!raw) return DEFAULT_STRANDS;
      try {
        return JSON.parse(raw) as StrandOption[];
      } catch {
        return DEFAULT_STRANDS;
      }
    },
    saveStrands(list: StrandOption[]): StrandOption[] {
      api.setSetting('pixelStrands', JSON.stringify(list));
      return api.getStrands();
    },

    getSetting(key: string): string | null {
      const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined;
      return r ? String(r.value) : null;
    },
    setSetting(key: string, value: string): void {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
    },
  };

  if (fresh && seed && process.env.SEED_SAMPLE_DATA !== 'false') {
    api.saveHolidays(SAMPLE_HOLIDAYS);
    for (const p of samplePropsFor()) api.saveProp(p);
  }
  return api;
}
