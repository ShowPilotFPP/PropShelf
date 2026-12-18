import type { SubModel } from './types';

/**
 * Submodels grouped the way vendors name them, so a prop with hundreds of submodels
 * reads as a few dozen families:
 * - series: numbered siblings ("Spoke 01" … "Spoke 48", "Feather 01 Short" … "Feather 24 Short")
 * - set: an effect and its numbered parts ("Superfly" + "Superfly-01" … "Superfly-24")
 * - single: everything else ("Whole Model", "Outer Ring")
 */
export interface SubGroup {
  kind: 'series' | 'set' | 'single';
  /** e.g. "Spoke 01–48", "Superfly", "Outer Ring". */
  label: string;
  /** Indexes into model.subs, in file order. For a set these are the parts, without the parent. */
  members: number[];
  /** For a set: the submodel that is the whole effect. */
  parent?: number;
}

/** Without a leading index number ("01 Cascading Arches" -> "Cascading Arches"); vendors use it for ordering, not grouping. */
const stem = (name: string) => name.trim().replace(/^\d+\s+(?=\D)/, '');
const template = (name: string) => stem(name).replace(/\d+/g, '#').toLowerCase();
const runs = (name: string) => stem(name).match(/\d+/g) ?? [];

export function groupSubmodels(subs: Pick<SubModel, 'name'>[]): SubGroup[] {
  const buckets = new Map<string, number[]>();
  subs.forEach((s, i) => {
    if (!/\d/.test(stem(s.name))) return;
    const key = template(s.name);
    const list = buckets.get(key);
    if (list) list.push(i);
    else buckets.set(key, [i]);
  });

  const inSeries = new Set<number>();
  const series: (SubGroup & { base: string })[] = [];
  for (const members of buckets.values()) {
    if (members.length < 2) continue;
    const first = stem(subs[members[0]].name);
    const last = stem(subs[members[members.length - 1]].name);
    const all = members.map((i) => runs(subs[i].name));
    const varying = all[0].map((_, j) => new Set(all.map((r) => r[j])).size > 1);
    let j = 0;
    let base: string | null = null;
    const lastRuns = runs(last);
    const label = first.replace(/\d+/g, (m, offset: number) => {
      const idx = j++;
      if (!varying[idx]) return m;
      base ??= first.slice(0, offset);
      return `${m}–${lastRuns[idx]}`;
    });
    members.forEach((i) => inSeries.add(i));
    series.push({ kind: 'series', label, members, base: (base ?? '').replace(/[\s\-_·:]+$/, '') });
  }

  // A plain submodel named like a series' stem is the whole effect: "Superfly" + "Superfly-01…24".
  const singlesByName = new Map<string, number>();
  subs.forEach((s, i) => {
    if (inSeries.has(i)) return;
    singlesByName.set(s.name.trim().toLowerCase(), i);
    if (!singlesByName.has(stem(s.name).toLowerCase())) singlesByName.set(stem(s.name).toLowerCase(), i);
  });
  const usedAsParent = new Set<number>();
  for (const g of series) {
    const parent = g.base ? singlesByName.get(g.base.toLowerCase()) : undefined;
    if (parent !== undefined && !usedAsParent.has(parent)) {
      usedAsParent.add(parent);
      g.kind = 'set';
      g.parent = parent;
      g.label = subs[parent].name;
    }
  }

  const groups: SubGroup[] = series.map(({ base: _base, ...g }) => g);
  subs.forEach((s, i) => {
    if (!inSeries.has(i) && !usedAsParent.has(i)) groups.push({ kind: 'single', label: s.name, members: [i] });
  });
  const firstIndex = (g: SubGroup) => Math.min(g.parent ?? Infinity, ...g.members);
  return groups.sort((a, b) => firstIndex(a) - firstIndex(b));
}

/** Short text for a group's size, e.g. "×48" or "24 parts". */
export const groupCount = (g: SubGroup) => (g.kind === 'set' ? `${g.members.length} parts` : g.kind === 'series' ? `×${g.members.length}` : '');
