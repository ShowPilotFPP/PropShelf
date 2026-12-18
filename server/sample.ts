import type { Holiday, PropInput, XModel } from '../shared/types.js';

/** Starter categories for a fresh install. Users can rename, re-theme or delete them. */
export const SAMPLE_HOLIDAYS: Holiday[] = [
  { id: 'christmas', name: 'Christmas', accent: '#FF3B4E', theme: 'christmas', sort: 0 },
  { id: 'halloween', name: 'Halloween', accent: '#FF8A1F', theme: 'halloween', sort: 1 },
];

/**
 * A small custom model made for the demo data: a 7-point star on a short trunk,
 * with a few submodels so the preview has something to cycle through.
 */
export function sampleStarModel(): XModel {
  const pts: Array<[number, number]> = [];
  const outline: number[] = [];
  const cx = 20;
  const cy = 18;
  // Star outline, 7 points, sampled along each edge.
  const corners: Array<[number, number]> = [];
  for (let i = 0; i < 14; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 7;
    const r = i % 2 === 0 ? 17 : 7.5;
    corners.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  for (let i = 0; i < 14; i++) {
    const [x0, y0] = corners[i];
    const [x1, y1] = corners[(i + 1) % 14];
    for (let k = 0; k < 4; k++) {
      pts.push([Math.round(x0 + ((x1 - x0) * k) / 4), Math.round(y0 + ((y1 - y0) * k) / 4)]);
      outline.push(pts.length);
    }
  }
  // Inner ring.
  const ring: number[] = [];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    pts.push([Math.round(cx + Math.cos(a) * 4), Math.round(cy + Math.sin(a) * 4)]);
    ring.push(pts.length);
  }
  // Trunk.
  const trunk: number[] = [];
  for (let y = 36; y <= 46; y += 2) {
    pts.push([cx, y]);
    trunk.push(pts.length);
  }
  const xy: number[] = [];
  for (const [x, y] of pts) xy.push(x, y);
  const tips = outline.filter((_, i) => i % 8 === 0);
  return {
    name: 'Sample Star',
    file: 'Sample_Star.xmodel',
    w: 41,
    h: 47,
    xy,
    subs: [
      { name: 'Outline', lines: [outline] },
      { name: 'Inner ring', lines: [ring] },
      { name: 'Tips', lines: tips.map((n) => [n]) },
      { name: 'Trunk', lines: [trunk] },
    ],
  };
}

const base = {
  vendor: '', url: '', price: 0, bought: false, pixelsIncluded: false, optionLabel: '', notes: '', imageUrl: '', listedSize: '',
  xmodelName: '', model: null, inStock: null,
} satisfies Partial<PropInput>;

/** Made-up starter props so a new install isn't empty. Clearly labelled as samples. */
export function samplePropsFor(): PropInput[] {
  const star = sampleStarModel();
  return [
    { ...base, holidayId: 'christmas', name: 'Sample Star', pixels: star.xy.length / 2, qty: 2, shape: 'star', effect: 'chase', color: '#FFD15C', xmodelName: star.file, model: star, notes: 'Sample prop — edit or delete me.' },
    { ...base, holidayId: 'christmas', name: 'Mini Arch', pixels: 50, qty: 6, shape: 'arch', effect: 'chase', color: '#5CFFB1', notes: 'Sample prop — edit or delete me.' },
    { ...base, holidayId: 'christmas', name: 'Pixel Snowflake', pixels: 100, qty: 4, shape: 'snowflake', effect: 'twinkle', color: '#DCEBFF', notes: 'Sample prop — edit or delete me.' },
    { ...base, holidayId: 'christmas', name: 'Candy Cane', pixels: 99, qty: 4, shape: 'cane', effect: 'chase', color: '#FF3B4E', bought: true, notes: 'Sample prop — edit or delete me.' },
    { ...base, holidayId: 'halloween', name: 'Pixel Spider', pixels: 75, qty: 3, shape: 'spider', effect: 'wave', color: '#B25CFF', notes: 'Sample prop — edit or delete me.' },
    { ...base, holidayId: 'halloween', name: 'Pumpkin Face', pixels: 120, qty: 2, shape: 'pumpkin', effect: 'colorwash', color: '#FF8A1F', notes: 'Sample prop — edit or delete me.' },
    { ...base, holidayId: 'halloween', name: 'Flying Bat', pixels: 40, qty: 4, shape: 'bat', effect: 'chase', color: '#B25CFF', notes: 'Sample prop — edit or delete me.' },
  ];
}
