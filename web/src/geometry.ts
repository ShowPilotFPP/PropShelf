import type { Shape, Effect } from '../../shared/types';

export const SHAPES: { value: Shape; label: string }[] = [
  { value: 'cane', label: 'Candy cane' }, { value: 'arch', label: 'Arch' },
  { value: 'star', label: 'Star' }, { value: 'snowflake', label: 'Snowflake' },
  { value: 'megatree', label: 'Megatree (180°)' }, { value: 'tree', label: 'Spiral tree' },
  { value: 'matrix', label: 'Matrix' }, { value: 'spider', label: 'Spider' },
  { value: 'pumpkin', label: 'Pumpkin' }, { value: 'hand', label: 'Zombie hand' },
  { value: 'tombstone', label: 'Tombstone' }, { value: 'bat', label: 'Bat' },
];
export const EFFECTS: { value: Effect; label: string }[] = [
  { value: 'chase', label: 'Chase' }, { value: 'twinkle', label: 'Twinkle' },
  { value: 'wave', label: 'Wave' }, { value: 'colorwash', label: 'Color wash' },
];


export type Pt = [number, number];

export function sampleSegments(segs: Pt[][], n: number): Pt[] {
  const lens = segs.map(s => {
    let l = 0;
    for (let i = 1; i < s.length; i++) l += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
    return l;
  });
  const total = lens.reduce((a, b) => a + b, 0) || 1;
  const out: Pt[] = [];
  segs.forEach((s, si) => {
    const count = Math.max(2, Math.round((lens[si] / total) * n));
    for (let k = 0; k < count; k++) {
      const target = (k / (count - 1)) * lens[si];
      let acc = 0;
      for (let i = 1; i < s.length; i++) {
        const d = Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
        if (acc + d >= target || i === s.length - 1) {
          const t = d === 0 ? 0 : Math.min(1, (target - acc) / d);
          out.push([s[i - 1][0] + (s[i][0] - s[i - 1][0]) * t, s[i - 1][1] + (s[i][1] - s[i - 1][1]) * t]);
          break;
        }
        acc += d;
      }
    }
  });
  return out;
}

export const arc = (cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, steps = 48): Pt[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = a0 + (a1 - a0) * (i / steps);
    return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry] as Pt;
  });

export function shapePoints(shape: Shape, n: number): Pt[] {
  const N = Math.min(Math.max(n, 12), 220);
  switch (shape) {
    case 'cane':
      return sampleSegments([[[0.34, 0.4], ...arc(0.5, 0.28, 0.16, 0.16, Math.PI, 2 * Math.PI), [0.66, 0.92]]], N);
    case 'arch':
      return sampleSegments([arc(0.5, 0.82, 0.38, 0.62, Math.PI, 2 * Math.PI)], N);
    case 'star': {
      const pts: Pt[] = [];
      for (let i = 0; i <= 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? 0.4 : 0.17;
        pts.push([0.5 + Math.cos(a) * r, 0.53 + Math.sin(a) * r]);
      }
      return sampleSegments([pts], N);
    }
    case 'snowflake': {
      const segs: Pt[][] = [];
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 - Math.PI / 2;
        const c = Math.cos(a), s = Math.sin(a);
        segs.push([[0.5, 0.5], [0.5 + c * 0.4, 0.5 + s * 0.4]]);
        const bx = 0.5 + c * 0.24, by = 0.5 + s * 0.24;
        for (const side of [-1, 1]) {
          const b = a + side * 0.7;
          segs.push([[bx, by], [bx + Math.cos(b) * 0.11, by + Math.sin(b) * 0.11]]);
        }
      }
      return sampleSegments(segs, N);
    }
    case 'megatree': {
      const strings = 16, segs: Pt[][] = [];
      for (let i = 0; i < strings; i++) {
        const x = 0.12 + (0.76 * i) / (strings - 1);
        segs.push([[0.5, 0.08], [x, 0.92]]);
      }
      return sampleSegments(segs, N);
    }
    case 'tree': {
      const pts: Pt[] = [];
      for (let i = 0; i <= 200; i++) {
        const t = i / 200;
        const y = 0.9 - t * 0.8;
        const r = 0.36 * (1 - t);
        pts.push([0.5 + Math.sin(t * Math.PI * 10) * r, y]);
      }
      return sampleSegments([pts], N);
    }
    case 'matrix': {
      const cols = Math.round(Math.sqrt(N * 2.2)), rows = Math.max(3, Math.round(N / cols));
      const out: Pt[] = [];
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++)
          out.push([0.06 + (0.88 * c) / (cols - 1), 0.3 + (0.4 * r) / Math.max(1, rows - 1)]);
      return out;
    }
    case 'spider': {
      const segs: Pt[][] = [arc(0.5, 0.42, 0.1, 0.12, 0, Math.PI * 2, 24), arc(0.5, 0.62, 0.14, 0.16, 0, Math.PI * 2, 28)];
      for (const side of [-1, 1])
        for (let k = 0; k < 4; k++) {
          const y = 0.5 + k * 0.06;
          segs.push([[0.5 + side * 0.1, y], [0.5 + side * 0.3, y - 0.14 + k * 0.03], [0.5 + side * 0.42, y + 0.12 + k * 0.04]]);
        }
      return sampleSegments(segs, N);
    }
    case 'pumpkin':
      return sampleSegments([
        arc(0.5, 0.56, 0.38, 0.3, 0, Math.PI * 2, 60),
        [[0.36, 0.48], [0.42, 0.42], [0.46, 0.5], [0.36, 0.48]],
        [[0.54, 0.5], [0.58, 0.42], [0.64, 0.48], [0.54, 0.5]],
        [[0.34, 0.64], [0.42, 0.7], [0.5, 0.66], [0.58, 0.7], [0.66, 0.64]],
        [[0.5, 0.26], [0.52, 0.16]],
      ], N);
    case 'hand':
      return sampleSegments([[
        [0.34, 0.92], [0.34, 0.55], [0.26, 0.4], [0.3, 0.36], [0.38, 0.48], [0.38, 0.2], [0.43, 0.2],
        [0.45, 0.44], [0.48, 0.12], [0.53, 0.12], [0.54, 0.44], [0.58, 0.16], [0.63, 0.18],
        [0.62, 0.46], [0.68, 0.26], [0.72, 0.3], [0.66, 0.6], [0.64, 0.92],
      ]], N);
    case 'tombstone':
      return sampleSegments([[[0.25, 0.9], ...arc(0.5, 0.38, 0.25, 0.25, Math.PI, 2 * Math.PI), [0.75, 0.9], [0.25, 0.9]], [[0.42, 0.5], [0.58, 0.5]], [[0.5, 0.42], [0.5, 0.66]]], N);
    case 'bat':
      return sampleSegments([[
        [0.5, 0.4], [0.42, 0.32], [0.3, 0.3], [0.12, 0.36], [0.2, 0.44], [0.24, 0.56], [0.32, 0.5],
        [0.38, 0.6], [0.46, 0.52], [0.5, 0.62], [0.54, 0.52], [0.62, 0.6], [0.68, 0.5], [0.76, 0.56],
        [0.8, 0.44], [0.88, 0.36], [0.7, 0.3], [0.58, 0.32], [0.5, 0.4],
      ]], N);
  }
}
