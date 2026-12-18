import { describe, expect, it } from 'vitest';
import { planStrands, addPlans, type StrandOption } from '../shared/pixels';

const strands = (p100: number, p50: number): StrandOption[] => [
  { id: 's100', count: 100, price: p100, vendor: '', url: '' },
  { id: 's50', count: 50, price: p50, vendor: '', url: '' },
];

describe('planStrands', () => {
  it('covers 450 with 4×100 + 1×50 when 100ct is the better deal', () => {
    const p = planStrands(450, strands(20, 12));
    expect(p.strands).toEqual({ s100: 4, s50: 1 });
    expect(p.cost).toBe(92);
    expect(p.covered).toBe(450);
  });
  it('uses 50ct strands when they are cheaper per pixel', () => {
    expect(planStrands(200, strands(30, 12)).strands).toEqual({ s50: 4 });
  });
  it('rounds up to whole strands without cutting', () => {
    const p = planStrands(99, strands(20, 12));
    expect(p.covered).toBe(100);
    expect(p.strands).toEqual({ s100: 1 });
  });
  it('still plans strand counts before prices are entered', () => {
    const p = planStrands(150, strands(0, 0));
    expect(p.covered).toBe(150);
    expect(p.cost).toBe(0);
  });
  it('adds plans by quantity', () => {
    const t = addPlans([{ plan: planStrands(450, strands(20, 12)), qty: 2 }, { plan: planStrands(50, strands(20, 12)), qty: 3 }]);
    expect(t.strands).toEqual({ s100: 8, s50: 5 });
    expect(t.cost).toBe(92 * 2 + 36);
  });
});
