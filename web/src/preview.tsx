import { useEffect, useMemo, useRef, useState } from 'react';
import type { Shape, Effect, XModel } from '../../shared/types';
import { shapePoints, type Pt } from './geometry';
import { groupSubmodels, groupCount, type SubGroup } from '../../shared/submodels';

/** Node positions from the compact xy array; null where a node number is unused. */
export function modelNodes(m: XModel): (Pt | null)[] {
  const out: (Pt | null)[] = [];
  for (let i = 0; i < m.xy.length; i += 2) out.push(m.xy[i] >= 0 ? [m.xy[i], m.xy[i + 1]] : null);
  return out;
}
export const nodeCount = (m: XModel) => {
  let n = 0;
  for (let i = 0; i < m.xy.length; i += 2) if (m.xy[i] >= 0) n++;
  return n;
};
export const subColor = (i: number) => `hsl(${(i * 137.5 + 20) % 360} 95% 62%)`;

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

/** What the preview shows: the effect, one submodel (by index), or a whole group (index into groupSubmodels). */
export type Focus = 'all' | 'cycle' | number | { group: number };

/** Seconds one sweep through a group's members takes (plus a short rest). */
const sweepSeconds = (n: number) => Math.min(4, Math.max(1.5, n * 0.12));
const stepSeconds = (g: SubGroup | null) => (!g || g.kind === 'single' ? 1.8 : sweepSeconds(g.members.length) * 1.25 + 0.4);

export function PixelPreview({ shape, effect, color, pixels, dim = false, model, focus = 'cycle', showCaption = true }: {
  shape: Shape; effect: Effect; color: string; pixels: number; dim?: boolean; model?: XModel | null; focus?: Focus; showCaption?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const shapePts = useMemo(() => (model ? [] : shapePoints(shape, pixels)), [shape, pixels, model]);
  const [caption, setCaption] = useState<string>('');

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let lastCaption = '';
    const base = hexToRgb(color);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    // Points in unit space + node order
    let pts: Pt[] = shapePts;
    let aspect = 1;
    if (model) {
      const nodes = modelNodes(model);
      const real = nodes.map((p, i) => (p ? { p, i } : null)).filter(Boolean) as { p: Pt; i: number }[];
      const xs = real.map(r => r.p[0]), ys = real.map(r => r.p[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
      // xLights grids aren't square cells; use real dimensions when the file has them
      aspect = model.widthIn && model.heightIn ? model.widthIn / model.heightIn : (bw * (model.cellAspect ?? 1)) / bh;
      pts = nodes.map(p => (p ? [(p[0] - minX) / bw, (p[1] - minY) / bh] : [-1, -1]) as Pt);
    }
    const seeds = pts.map((_, i) => Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1));
    const subs = model?.subs ?? [];
    const groups = subs.length ? groupSubmodels(subs) : [];
    // Auto cycle: the whole model, then each group (a family sweeps once, a single shows briefly).
    const steps: (SubGroup | null)[] = [null, ...groups];
    const starts: number[] = [];
    let cycleTotal = 0;
    for (const g of steps) { starts.push(cycleTotal); cycleTotal += stepSeconds(g); }
    // Node -> which member of a group it belongs to (in order) and where along that member's line.
    const groupCache = new Map<number, Map<number, { k: number; pos: number }>>();
    const groupInfo = (gi: number) => {
      let m = groupCache.get(gi);
      if (m) return m;
      m = new Map();
      const g = groups[gi];
      g.members.forEach((si, k) => subs[si]?.lines.forEach(line => line.forEach((n, j) => {
        if (!m!.has(n - 1)) m!.set(n - 1, { k, pos: line.length > 1 ? j / (line.length - 1) : 0 });
      })));
      if (g.parent !== undefined) subs[g.parent]?.lines.forEach(line => line.forEach(n => { if (!m!.has(n - 1)) m!.set(n - 1, { k: -1, pos: 0 }); }));
      groupCache.set(gi, m);
      return m;
    };
    // per-node position along its line in the focused submodel
    const lineInfo = (si: number) => {
      const m = new Map<number, number>();
      subs[si]?.lines.forEach(line => line.forEach((n, j) => m.set(n - 1, line.length > 1 ? j / (line.length - 1) : 0)));
      return m;
    };
    const lineCache = new Map<number, Map<number, number>>();

    const draw = (time: number) => {
      const dpr = window.devicePixelRatio || 1;
      const cw = canvas.clientWidth, ch = canvas.clientHeight;
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) { canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      const t = reduce ? 0 : time / 1000;

      // fit box
      let bw: number, bh: number;
      if (model) { bh = ch * 0.86; bw = bh * aspect; if (bw > cw * 0.9) { bw = cw * 0.9; bh = bw / aspect; } }
      else { bw = bh = Math.min(cw, ch) * 0.95; }
      const ox = (cw - bw) / 2, oy = (ch - bh) / 2;
      const n = pts.length;
      const dot = model ? Math.max(1.3, Math.min(2.6, bh / 110)) : Math.max(1.6, Math.min(3.4, bw / 70));

      // What to show: one submodel (si), a group (gi, swept from local time gt), or the effect.
      let si = -1, gi = -1, gt = 0;
      if (model && subs.length) {
        if (focus === 'cycle') {
          const tt = t % cycleTotal;
          let k = steps.length - 1;
          while (k > 0 && starts[k] > tt) k--;
          const g = steps[k];
          if (g?.kind === 'single') si = g.members[0];
          else if (g) { gi = k - 1; gt = tt - starts[k]; }
        } else if (typeof focus === 'number') si = focus;
        else if (typeof focus === 'object') { const g = groups[focus.group]; if (g?.kind === 'single') si = g.members[0]; else if (g) { gi = focus.group; gt = t; } }
      }
      if (showCaption && model) {
        const g = gi >= 0 ? groups[gi] : null;
        const cap = g ? `${g.label} · ${groupCount(g)}` : si >= 0 ? `${subs[si].name} · ${subs[si].lines.reduce((s, l) => s + l.length, 0)}` : `Whole model · ${nodeCount(model)}`;
        if (cap !== lastCaption) { lastCaption = cap; setCaption(cap); }
      }
      let focusMap: Map<number, number> | null = null;
      if (si >= 0) { focusMap = lineCache.get(si) ?? lineInfo(si); lineCache.set(si, focusMap); }
      const [fr, fg, fb] = si >= 0 ? hslToRgb((si * 137.5 + 20) % 360, 0.95, 0.62) : base;
      // Group sweep: members light up one after another, each in its own hue around the color wheel.
      const gmap = gi >= 0 ? groupInfo(gi) : null;
      const glen = gi >= 0 ? groups[gi].members.length : 0;
      const ghead = gi >= 0 ? ((gt % (sweepSeconds(glen) * 1.25)) / sweepSeconds(glen)) * glen : 0;

      for (let i = 0; i < n; i++) {
        const [x, y] = pts[i];
        if (x < 0) continue;
        let a: number;
        let cr = base[0], cg = base[1], cb = base[2];
        if (gmap) {
          const info = gmap.get(i);
          if (!info) a = 0.07;
          else if (info.k < 0) a = 0.2;
          else {
            [cr, cg, cb] = hslToRgb((info.k / Math.max(1, glen)) * 300 + 20, 0.95, 0.62);
            const d = ghead - info.k;
            a = d >= 0 && d < 3 ? 1 - (d / 3) * 0.7 : 0.28;
          }
        } else if (focusMap) {
          const pos = focusMap.get(i);
          if (pos === undefined) { a = 0.07; }
          else {
            cr = fr; cg = fg; cb = fb;
            const head = (t * 0.7) % 1.3;
            const d = head - pos;
            a = d >= 0 && d < 0.35 ? 1 - d / 0.35 * 0.75 : 0.3;
          }
        } else {
          switch (effect) {
            case 'chase': { const head = (t * n * (model ? 0.12 : 0.35)) % n; const d = (head - i + n) % n; a = d < n * 0.22 ? 1 - d / (n * 0.22) : 0.12; break; }
            case 'twinkle': a = 0.25 + 0.75 * Math.max(0, Math.sin(t * 3 + seeds[i] * 40)) ** 3; break;
            case 'wave': a = 0.2 + 0.8 * (0.5 + 0.5 * Math.sin(t * 3 - y * 10)); break;
            default: { [cr, cg, cb] = hslToRgb((t * 40 + x * 160 + y * 80) % 360, 0.95, 0.6); a = 0.9; }
          }
        }
        if (dim) a *= 0.35;
        const px = ox + x * bw, py = oy + y * bh;
        if (a > 0.1) {
          ctx.beginPath();
          ctx.fillStyle = `rgba(${cr},${cg},${cb},${a * 0.22})`;
          ctx.arc(px, py, dot * 2.8, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.beginPath();
        ctx.fillStyle = `rgba(${Math.min(255, cr + 40 * a)},${Math.min(255, cg + 40 * a)},${Math.min(255, cb + 40 * a)},${0.15 + a * 0.85})`;
        ctx.arc(px, py, dot, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [shapePts, model, effect, color, dim, focus, showCaption]);

  return (
    <>
      <canvas ref={ref} className="w-full h-full block" aria-hidden="true" />
      {model && showCaption && caption && (
        <span className="lsl-mono absolute bottom-3 left-3 rounded-md bg-[var(--bg)]/85 border border-[var(--border)] px-2 py-1 text-[11px] text-[#C9D0DD] pointer-events-none">{caption}</span>
      )}
    </>
  );
}

