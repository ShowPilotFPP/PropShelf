import type { Holiday, PropInput, ThemeKey, Shape, Effect, XModel } from '../shared/types.js';
import type { StrandOption } from '../shared/pixels.js';

export class BadRequest extends Error {}

const THEMES: ThemeKey[] = ['christmas', 'halloween', 'patriotic', 'valentine', 'night'];
const SHAPES: Shape[] = ['cane', 'arch', 'star', 'snowflake', 'megatree', 'matrix', 'tree', 'spider', 'pumpkin', 'hand', 'tombstone', 'bat'];
const EFFECTS: Effect[] = ['chase', 'twinkle', 'wave', 'colorwash'];

const str = (v: unknown, max: number, field: string): string => {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new BadRequest(`${field} must be text.`);
  const s = v.trim();
  if (s.length > max) throw new BadRequest(`${field} is too long.`);
  return s;
};
const num = (v: unknown, min: number, max: number, field: string, int = false): number => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new BadRequest(`${field} must be a number.`);
  if (n < min || n > max) throw new BadRequest(`${field} must be between ${min} and ${max}.`);
  return int ? Math.round(n) : Math.round(n * 100) / 100;
};
const httpUrl = (v: unknown, field: string): string => {
  const s = str(v, 2000, field);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
  } catch {
    /* fall through */
  }
  throw new BadRequest(`${field} must start with http:// or https://`);
};
const color = (v: unknown): string => {
  const s = str(v, 7, 'Color');
  if (!/^#[0-9a-fA-F]{6}$/.test(s)) throw new BadRequest('Color must look like #FF3B4E.');
  return s.toUpperCase();
};
const oneOf = <T extends string>(v: unknown, list: T[], field: string): T => {
  if (!list.includes(v as T)) throw new BadRequest(`${field} is not a valid choice.`);
  return v as T;
};

export function validateModel(v: unknown): XModel | null {
  if (v === null || v === undefined) return null;
  const m = v as XModel;
  if (typeof m !== 'object' || !Array.isArray(m.xy) || !Array.isArray(m.subs)) throw new BadRequest('The model data is not valid.');
  if (m.xy.length > 400_000 || m.xy.length % 2 !== 0 || !m.xy.every((n) => Number.isInteger(n) && n >= -1 && n < 100_000)) throw new BadRequest('The model data is not valid.');
  const nodes = m.xy.length / 2;
  if (m.subs.length > 5000) throw new BadRequest('The model has too many submodels.');
  const subs = m.subs.map((s) => {
    if (!s || !Array.isArray(s.lines) || s.lines.length > 2000) throw new BadRequest('A submodel is not valid.');
    return {
      name: str(s.name, 120, 'Submodel name') || 'Submodel',
      lines: s.lines.map((l) => {
        if (!Array.isArray(l) || l.length > 100_000) throw new BadRequest('A submodel is not valid.');
        return l.filter((n) => Number.isInteger(n) && n >= 1 && n <= nodes);
      }),
    };
  });
  const opt = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 && x < 100_000 ? x : undefined);
  return {
    name: str(m.name, 200, 'Model name'),
    file: str(m.file, 200, 'Model file name'),
    w: num(m.w, 0, 100_000, 'Model width', true),
    h: num(m.h, 0, 100_000, 'Model height', true),
    xy: m.xy,
    subs,
    widthIn: opt(m.widthIn),
    heightIn: opt(m.heightIn),
    cellAspect: opt(m.cellAspect),
  };
}

export function validateProp(b: Record<string, unknown>, holidayIds: Set<string>): PropInput {
  const holidayId = str(b.holidayId, 100, 'Category');
  if (!holidayIds.has(holidayId)) throw new BadRequest('Pick a category that exists.');
  const name = str(b.name, 200, 'Name');
  if (!name) throw new BadRequest('Give the prop a name.');
  return {
    id: typeof b.id === 'string' && b.id ? b.id : undefined,
    holidayId,
    name,
    vendor: str(b.vendor, 200, 'Vendor'),
    url: httpUrl(b.url, 'Buy link'),
    pixels: num(b.pixels ?? 0, 0, 1_000_000, 'Pixel count', true),
    qty: num(b.qty ?? 1, 1, 10_000, 'Quantity', true),
    price: num(b.price ?? 0, 0, 1_000_000, 'Price'),
    shape: oneOf(b.shape ?? 'arch', SHAPES, 'Preview shape'),
    effect: oneOf(b.effect ?? 'chase', EFFECTS, 'Animation'),
    color: color(b.color ?? '#5CFFB1'),
    bought: Boolean(b.bought),
    pixelsIncluded: Boolean(b.pixelsIncluded),
    optionLabel: str(b.optionLabel, 300, 'Option'),
    notes: str(b.notes, 4000, 'Notes'),
    imageUrl: httpUrl(b.imageUrl, 'Image link'),
    listedSize: str(b.listedSize, 200, 'Listed size'),
    xmodelName: str(b.xmodelName, 200, 'xmodel file name'),
    model: validateModel(b.model),
    inStock: b.inStock === null || b.inStock === undefined ? null : Boolean(b.inStock),
  };
}

export function validateHolidays(v: unknown): Holiday[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > 50) throw new BadRequest('Keep between 1 and 50 categories.');
  return v.map((h: Record<string, unknown>, i) => ({
    id: str(h.id, 100, 'Category id'),
    name: str(h.name, 60, 'Category name') || 'Untitled',
    accent: color(h.accent),
    theme: oneOf(h.theme, THEMES, 'Theme'),
    sort: i,
  }));
}

export function validateStrands(v: unknown): StrandOption[] {
  if (!Array.isArray(v) || v.length > 20) throw new BadRequest('Keep up to 20 strand sizes.');
  return v.map((s: Record<string, unknown>, i) => ({
    id: str(s.id, 100, 'Strand id') || `strand-${i}`,
    count: num(s.count, 1, 10_000, 'Pixels per strand', true),
    price: num(s.price ?? 0, 0, 100_000, 'Strand price'),
    vendor: str(s.vendor, 200, 'Strand vendor'),
    url: httpUrl(s.url, 'Strand buy link'),
  }));
}
