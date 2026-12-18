import type { StrandOption } from '../../shared/pixels';

/** "4×100ct + 1×50ct", multiplied by qty. Empty when nothing is needed. */
export function strandSummary(strands: Record<string, number>, options: StrandOption[], qty = 1): string {
  return [...options]
    .sort((a, b) => b.count - a.count)
    .filter((o) => (strands[o.id] ?? 0) > 0)
    .map((o) => `${strands[o.id] * qty}×${o.count}ct`)
    .join(' + ');
}

// localStorage can be missing or throw (private mode, embedded views); it only holds UI conveniences.
export function localGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function localSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}
