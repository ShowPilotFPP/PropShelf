import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { groupSubmodels } from '../shared/submodels';

const names = (list: string[]) => list.map((name) => ({ name }));

describe('groupSubmodels', () => {
  it('groups numbered siblings, effect sets and singles', () => {
    const subs = names([
      'Whole Model', 'Spoke 01', 'Spoke 02', 'Spoke 03', 'Feather 01 Short', 'Feather 02 Short', 'Feather 01 Long', 'Feather 02 Long',
      'Superfly', 'Superfly-01', 'Superfly-02', 'Torch Long V2', 'Torch Long V2-01', 'Torch Long V2-02', 'Outer Ring', 'Spirit-1',
    ]);
    const g = groupSubmodels(subs).map((x) => [x.kind, x.label, x.members.length]);
    expect(g).toEqual([
      ['single', 'Whole Model', 1],
      ['series', 'Spoke 01–03', 3],
      ['series', 'Feather 01–02 Short', 2],
      ['series', 'Feather 01–02 Long', 2],
      ['set', 'Superfly', 2],
      ['set', 'Torch Long V2', 2],
      ['single', 'Outer Ring', 1],
      ['single', 'Spirit-1', 1],
    ]);
  });

  it('ignores a leading index number, so effects keep their parts', () => {
    const g = groupSubmodels(names(['01 Cascading Arches', '02 Cascading Arches-Odd', 'Cascading Arches-01', 'Cascading Arches-02', '14 Fireworks', '85 Fireworks']));
    expect(g.map((x) => [x.kind, x.label, x.members.length])).toEqual([
      ['set', '01 Cascading Arches', 2],
      ['single', '02 Cascading Arches-Odd', 1],
      ['single', '14 Fireworks', 1],
      ['single', '85 Fireworks', 1],
    ]);
  });

  it('keeps every submodel exactly once', () => {
    const xml = readFileSync('test/fixtures/rosa-names.txt', 'utf8').trim().split('\n');
    const groups = groupSubmodels(names(xml));
    const seen = groups.flatMap((g) => [...g.members, ...(g.parent !== undefined ? [g.parent] : [])]).sort((a, b) => a - b);
    expect(seen).toEqual(xml.map((_, i) => i));
    expect(groups.length).toBeLessThan(80);
    expect(groups.find((g) => g.label === 'Spoke 01–48')?.members.length).toBe(48);
    expect(groups.find((g) => g.label === 'Superfly')?.kind).toBe('set');
  });
});
