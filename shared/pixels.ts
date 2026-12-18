// Pixel strand pricing: how many strands of each size a prop needs, and what they cost.

export interface StrandOption {
  id: string;
  /** Pixels per strand, e.g. 50 or 100. */
  count: number;
  /** Price per strand. */
  price: number;
  vendor: string;
  url: string;
}

export const DEFAULT_STRANDS: StrandOption[] = [
  { id: 'strand-100', count: 100, price: 0, vendor: '', url: '' },
  { id: 'strand-50', count: 50, price: 0, vendor: '', url: '' },
];

export interface StrandPlan {
  /** strand option id -> number of strands */
  strands: Record<string, number>;
  cost: number;
  /** Pixels covered by the strands (>= pixels needed). */
  covered: number;
}

/**
 * Cheapest way to cover `pixels` with whole strands (no cutting), allowing a little spare.
 * Ties go to fewer leftover pixels, then fewer strands. Strands with no price set are
 * treated as free for the count but still planned, so the strand list is useful before
 * prices are entered.
 */
export function planStrands(pixels: number, options: StrandOption[]): StrandPlan {
  const opts = options.filter((o) => o.count > 0).sort((a, b) => b.count - a.count);
  if (pixels <= 0 || !opts.length) return { strands: {}, cost: 0, covered: 0 };
  const priced = opts.every((o) => o.price > 0);
  // Unbounded knapsack over pixel counts, small enough for any real prop.
  const max = pixels + opts[0].count;
  type Cell = { cost: number; strands: number; pick: number; prev: number };
  const best: Array<Cell | undefined> = new Array(max + 1);
  best[0] = { cost: 0, strands: 0, pick: -1, prev: -1 };
  for (let n = 1; n <= max; n++) {
    for (let i = 0; i < opts.length; i++) {
      const o = opts[i];
      const from = n - o.count;
      if (from < 0 || !best[from]) continue;
      const b = best[from]!;
      const cand = { cost: b.cost + (priced ? o.price : 0), strands: b.strands + 1, pick: i, prev: from };
      const cur = best[n];
      if (!cur || cand.cost < cur.cost - 1e-9 || (Math.abs(cand.cost - cur.cost) < 1e-9 && cand.strands < cur.strands)) best[n] = cand;
    }
  }
  let target = -1;
  for (let n = pixels; n <= max; n++) {
    const c = best[n];
    if (!c) continue;
    if (target < 0) {
      target = n;
      continue;
    }
    const t = best[target]!;
    if (c.cost < t.cost - 1e-9) target = n;
  }
  if (target < 0) return { strands: {}, cost: 0, covered: 0 };
  const strands: Record<string, number> = {};
  let cost = 0;
  for (let n = target; n > 0; n = best[n]!.prev) {
    const o = opts[best[n]!.pick];
    strands[o.id] = (strands[o.id] ?? 0) + 1;
    cost += o.price;
  }
  return { strands, cost, covered: target };
}

/** Sum several plans, each multiplied by how many of that prop you're buying. */
export function addPlans(items: Array<{ plan: StrandPlan; qty: number }>): StrandPlan {
  const total: StrandPlan = { strands: {}, cost: 0, covered: 0 };
  for (const { plan, qty } of items) {
    total.cost += plan.cost * qty;
    total.covered += plan.covered * qty;
    for (const [id, n] of Object.entries(plan.strands)) total.strands[id] = (total.strands[id] ?? 0) + n * qty;
  }
  return total;
}
