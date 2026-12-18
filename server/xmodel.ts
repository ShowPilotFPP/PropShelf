import { XMLParser } from 'fast-xml-parser';
import { unzipSync, strFromU8 } from 'fflate';
import type { SubModel, XModel } from '../shared/types.js';

/** Turn "1-5,9,12-10" into [1,2,3,4,5,9,12,11,10]. Blanks and zeros are skipped. */
export function parseRanges(s: string): number[] {
  const out: number[] = [];
  for (const raw of s.split(',')) {
    const t = raw.trim();
    if (!t) continue;
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(t);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      const step = b >= a ? 1 : -1;
      // Guard against absurd ranges in malformed files.
      if (Math.abs(b - a) > 100_000) continue;
      for (let n = a; step > 0 ? n <= b : n >= b; n += step) out.push(n);
    } else if (/^\d+$/.test(t)) {
      out.push(Number(t));
    }
  }
  return out.filter((n) => n > 0);
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  allowBooleanAttributes: true,
  isArray: (name) => name === 'subModel' || name === 'model',
});

type Attrs = Record<string, string | undefined>;

/**
 * Parse an xLights custom model (.xmodel) file.
 * Supports the CustomModel grid (including 3D layers split by "|") and "ranges" submodels.
 */
type ModelNode = Attrs & { subModel?: Attrs[]; dimensions?: Attrs };

function findModelNode(doc: Record<string, unknown>): ModelNode {
  // Older exports: <custommodel CustomModel="...">.
  if (doc.custommodel) return doc.custommodel as ModelNode;
  // Newer exports: <models><model DisplayAs="Custom" CustomModelCompressed="..."> (or a bare <model>).
  const wrapped = (doc.models as { model?: ModelNode[] } | undefined)?.model ?? (doc.model as ModelNode[] | undefined) ?? [];
  const custom = wrapped.find((m) => String(m.DisplayAs ?? '').toLowerCase() === 'custom');
  if (custom) return custom;
  const kind = wrapped[0]?.DisplayAs ?? Object.keys(doc).find((k) => k !== '?xml');
  throw new Error(
    kind
      ? `Only custom models can be previewed right now — this one is an xLights "${kind}" model.`
      : 'This does not look like an xLights model file.',
  );
}

/**
 * Parse an xLights custom model (.xmodel) file, in either export format.
 * Reads the node grid (CustomModel, including 3D layers split by "|", or CustomModelCompressed)
 * and "ranges" submodels. Nothing else from the file is kept: exports can carry
 * local file paths and controller settings that should not end up in a shared database.
 */
export function parseXModel(text: string, file: string): XModel {
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(text);
  } catch {
    throw new Error('That file is not valid XML.');
  }
  const root = findModelNode(doc);

  const pos: Array<[number, number] | undefined> = [];
  let w = 0;
  let h = 0;
  const grid = String(root.CustomModel ?? '');
  const compressed = String(root.CustomModelCompressed ?? '');
  if (grid) {
    for (const layer of grid.split('|')) {
      const rows = layer.split(';');
      h = Math.max(h, rows.length);
      rows.forEach((row, y) => {
        const cells = row.split(',');
        w = Math.max(w, cells.length);
        cells.forEach((c, x) => {
          const n = parseInt(c, 10);
          if (n > 0 && n < 1_000_000 && !pos[n - 1]) pos[n - 1] = [x, y];
        });
      });
    }
  } else if (compressed) {
    // Entries are "node,row,col" (a leading 3D layer value makes four), separated by ";".
    for (const entry of compressed.split(';')) {
      const v = entry.split(',').map((x) => parseInt(x, 10));
      if (v.length < 3 || v.some(Number.isNaN)) continue;
      const n = v[0];
      const row = v[v.length - 2];
      const col = v[v.length - 1];
      if (n > 0 && n < 1_000_000 && row >= 0 && col >= 0) {
        if (!pos[n - 1]) pos[n - 1] = [col, row];
        w = Math.max(w, col + 1);
        h = Math.max(h, row + 1);
      }
    }
    w = Math.max(w, parseInt(String(root.CustomWidth ?? '0'), 10) || 0);
    h = Math.max(h, parseInt(String(root.CustomHeight ?? '0'), 10) || 0);
  }
  if (!pos.some(Boolean)) throw new Error('This xmodel has no node layout.');

  const xy: number[] = [];
  for (let i = 0; i < pos.length; i++) {
    const p = pos[i];
    xy.push(p ? p[0] : -1, p ? p[1] : -1);
  }

  const subs: SubModel[] = [];
  for (const sm of root.subModel ?? []) {
    if ((sm.type ?? 'ranges') !== 'ranges') continue;
    const lines = Object.keys(sm)
      .filter((k) => /^line\d+$/.test(k))
      .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))
      .map((k) => parseRanges(String(sm[k] ?? '')).filter((n) => n <= pos.length))
      .filter((l) => l.length > 0);
    if (lines.length) subs.push({ name: String(sm.name ?? 'Submodel'), lines });
  }

  const dim = root.dimensions;
  let widthIn: number | undefined;
  let heightIn: number | undefined;
  if (dim) {
    const factor = dim.units === 'i' ? 1 : dim.units === 'cm' ? 1 / 2.54 : dim.units === 'mm' ? 1 / 25.4 : dim.units === 'm' ? 39.37 : NaN;
    const wv = parseFloat(String(dim.width ?? ''));
    const hv = parseFloat(String(dim.height ?? ''));
    if (Number.isFinite(factor) && wv > 0 && hv > 0) {
      widthIn = Math.round(wv * factor * 10) / 10;
      heightIn = Math.round(hv * factor * 10) / 10;
    }
  }
  // Newer exports carry the layout scale, which sets the real width-to-height of one grid cell.
  const sx = parseFloat(String(root.ScaleX ?? ''));
  const sy = parseFloat(String(root.ScaleY ?? ''));
  const cellAspect = sx > 0 && sy > 0 ? Math.round((sx / sy) * 10000) / 10000 : undefined;

  return { name: String(root.name ?? file.replace(/\.xmodel$/i, '')), file, w, h, xy, subs, widthIn, heightIn, cellAspect };
}

export const nodeCount = (m: XModel): number => {
  let n = 0;
  for (let i = 0; i < m.xy.length; i += 2) if (m.xy[i] >= 0) n++;
  return n;
};

/**
 * Accept either a raw .xmodel or a .zip holding one or more, and return the parsed models.
 * Zips are limited in size so a hostile download cannot exhaust memory.
 */
export function parseXModelBytes(bytes: Uint8Array, fileName: string): XModel[] {
  const isZip = bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) return [parseXModel(strFromU8(bytes), fileName)];

  let total = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (!/\.xmodel$/i.test(f.name) || f.name.startsWith('__MACOSX/')) return false;
      total += f.originalSize;
      return f.originalSize < 20 * 1024 * 1024 && total < 60 * 1024 * 1024;
    },
  });
  const names = Object.keys(files);
  if (!names.length) throw new Error('The zip has no .xmodel files in it.');
  const models: XModel[] = [];
  const errors: string[] = [];
  for (const name of names) {
    try {
      models.push(parseXModel(strFromU8(files[name]), name.split('/').pop() ?? name));
    } catch (e) {
      errors.push(`${name}: ${(e as Error).message}`);
    }
  }
  if (!models.length) throw new Error(errors[0] ?? 'No usable models in the zip.');
  return models;
}
