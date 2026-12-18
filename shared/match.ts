// Ranking download links on a vendor's "xLights models" page against the prop being added.

const STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'for', 'with', 'by', 'to', 'in', 'on', 'download', 'downloads', 'xlights', 'xlight',
  'model', 'models', 'xmodel', 'xmodels', 'file', 'files', 'free', 'rgb', 'pixel', 'pixels', 'node', 'nodes', 'laser', 'cut',
  'coro', 'prop', 'props', 'exciting', 'new', 'zip', 'black', 'white', 'mm', 'usa', 'engineering',
]);

/** Sizes like 24", 24 in, 24-inch → "24in"; node counts like "50 nodes" → "50n". */
export function specTokens(text: string): string[] {
  const out = new Set<string>();
  const t = text.toLowerCase().replace(/[″”]/g, '"');
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(?:"|-?\s*inch(?:es)?\b|\s?in\b)/g)) out.add(`${Number(m[1])}in`);
  for (const m of t.matchAll(/(\d{1,5})\s*-?\s*(?:nodes?|pixels?|px|ct)\b/g)) out.add(`${Number(m[1])}n`);
  return [...out];
}

export function nameTokens(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .split(' ')
        .filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w)),
    ),
  ];
}

const kind = (spec: string) => (spec.endsWith('in') ? 'size' : 'nodes');

export interface ModelCandidate {
  url: string;
  label: string;
  /** Path of a product page linked next to the download (e.g. "Shop this prop"), if any. */
  product?: string;
}

/** "/products/stardust-1500/" from any product URL on the store, for comparing links. */
export function productPath(href: string, base?: string): string | undefined {
  try {
    const path = new URL(href, base).pathname.toLowerCase().replace(/\/+$/, '');
    const m = /\/products\/[^/]+$/.exec(path);
    return m ? m[0] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Score a candidate: shared name words count, and matching size or node count counts more.
 * A size or node count that contradicts the pick (e.g. a 36" file for a 24" prop) is penalised.
 */
export function scoreCandidate(c: ModelCandidate, name: string, optionLabel = '', pixels?: number): number {
  const text = `${c.label} ${decodeURIComponent(c.url.split('/').pop() ?? '').replace(/[_-]+/g, ' ')}`;
  const words = nameTokens(text);
  const want = nameTokens(name);
  let score = want.filter((w) => words.some((x) => x === w || (w.length > 3 && (x.startsWith(w) || w.startsWith(x))))).length * 2;
  if (!score) return 0;
  const have = specTokens(text);
  const wantSpecs = specTokens(`${optionLabel} ${pixels ? `${pixels} nodes` : ''}`);
  for (const s of wantSpecs) {
    if (have.includes(s)) score += 3;
    else if (have.some((h) => kind(h) === kind(s))) score -= 2; // same kind, different value
  }
  return score;
}

export function rankCandidates(list: ModelCandidate[], name: string, optionLabel = '', pixels?: number) {
  return list
    .map((c) => ({ ...c, score: scoreCandidate(c, name, optionLabel, pixels) }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score);
}

/** Turn share links into direct downloads where the host allows it. */
export function directDownloadUrl(url: string): string {
  try {
    const u = new URL(url);
    const drive = /drive\.google\.com\/file\/d\/([^/]+)/.exec(url) ?? (u.hostname === 'drive.google.com' && u.searchParams.get('id') ? [null, u.searchParams.get('id')] : null);
    if (drive?.[1]) return `https://drive.google.com/uc?export=download&id=${drive[1]}`;
    if (/(^|\.)dropbox\.com$/.test(u.hostname)) {
      u.searchParams.set('dl', '1');
      return u.toString();
    }
  } catch {
    /* leave as is */
  }
  return url;
}
