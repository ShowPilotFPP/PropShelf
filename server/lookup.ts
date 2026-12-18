import * as cheerio from 'cheerio';
import type { FieldSource, LookupResult, LookupVariant } from '../shared/types.js';
import { safeFetch, FetchError, assertPublicUrl } from './net.js';
import { parseXModelBytes } from './xmodel.js';

type Fetcher = typeof safeFetch;

export function parsePrice(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : undefined;
  if (typeof v !== 'string') return undefined;
  const m = /(\d{1,3}(?:[,\s]\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)/.exec(v.replace(/\u00a0/g, ' '));
  if (!m) return undefined;
  const n = Number(m[1].replace(/[,\s]/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

function stockFrom(v: unknown): boolean | undefined {
  const s = String(v ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (!s) return undefined;
  if (/outofstock|soldout|discontinued|unavailable/.test(s)) return false;
  if (/instock|available|preorder|backorder|limitedavailability/.test(s)) return true;
  return undefined;
}

/**
 * Find a pixel/node count in free text. "Label: value" forms win over loose mentions,
 * and loose mentions are ranked by how often the same number appears.
 */
export function findPixelCount(text: string): number | undefined {
  const t = text.replace(/\s+/g, ' ');
  const labelled = /(?:node|pixel|bulb)\s*(?:count|qty|quantity|s)?\s*[:=–-]\s*(\d{1,5})\b/i.exec(t);
  if (labelled) return Number(labelled[1]);
  const counts = new Map<number, { n: number; first: number }>();
  const re = /\b(\d{1,5})\s*(?:-\s*)?(?:rgb\s+|smart\s+|12v\s+|5v\s+)?(nodes?|pixels?|bulbs?)\b/gi;
  for (let m; (m = re.exec(t)); ) {
    // Skip pixel sizes like "12mm pixels" and voltages.
    const before = t.slice(Math.max(0, m.index - 1), m.index);
    if (/\d/.test(before)) continue;
    const n = Number(m[1]);
    if (n < 1 || n > 20000) continue;
    const c = counts.get(n);
    counts.set(n, { n: (c?.n ?? 0) + 1, first: c?.first ?? m.index });
  }
  const best = [...counts.entries()].sort((a, b) => b[1].n - a[1].n || a[1].first - b[1].first)[0];
  return best?.[0];
}

export function findSize(text: string): string | undefined {
  const m = /(\d+(?:\.\d+)?\s*(?:"|″|in(?:ch(?:es)?)?|cm|mm)?\s*[x×]\s*\d+(?:\.\d+)?(?:\s*[x×]\s*\.?\d+(?:\.\d+)?)?\s*(?:"|″|in(?:ch(?:es)?)?|cm|mm)?)/i.exec(text);
  return m?.[1].trim().replace(/\s+/g, ' ');
}

/** Walk JSON-LD (objects, arrays, @graph) for the first Product node. */
function findProductLd(node: unknown): Record<string, unknown> | undefined {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = findProductLd(n);
      if (f) return f;
    }
    return undefined;
  }
  const o = node as Record<string, unknown>;
  const type = o['@type'];
  if (type === 'Product' || (Array.isArray(type) && type.includes('Product'))) return o;
  return findProductLd(o['@graph']);
}

function firstImage(v: unknown): string | undefined {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return firstImage(v[0]);
  if (v && typeof v === 'object') return firstImage((v as Record<string, unknown>).url);
  return undefined;
}

function hostVendor(url: string): string {
  const host = new URL(url).hostname.replace(/^www\./, '');
  const base = host.split('.').slice(0, -1).join(' ') || host;
  return base.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function stripHtml(html: string): string {
  return cheerio.load(`<div>${html}</div>`)('div').text().replace(/\s+/g, ' ').trim();
}

/** Extract product facts from a page's HTML. Pure: no network, easy to test. */
export function extractFromHtml(html: string, pageUrl: string): LookupResult {
  const $ = cheerio.load(html);
  const r: LookupResult = { url: pageUrl, variants: [], xmodelLinks: [], sources: {}, warnings: [] };
  const set = <K extends keyof LookupResult['sources']>(key: K, value: LookupResult[K & keyof LookupResult] | undefined, src: FieldSource) => {
    if (value === undefined || value === '' || (r as unknown as Record<string, unknown>)[key] !== undefined) return;
    (r as unknown as Record<string, unknown>)[key] = value;
    r.sources[key] = src;
  };

  // 1. Structured product data (JSON-LD), used by most store platforms for search engines.
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const p = findProductLd(JSON.parse($(el).text()));
      if (!p) return;
      set('name', typeof p.name === 'string' ? p.name.trim() : undefined, 'jsonld');
      const brand = p.brand as unknown;
      set('vendor', typeof brand === 'string' ? brand : (brand as Record<string, string> | undefined)?.name, 'jsonld');
      set('imageUrl', firstImage(p.image), 'jsonld');
      const offers = ([] as unknown[]).concat(p.offers ?? []) as Record<string, unknown>[];
      const offer = offers[0];
      if (offer) {
        set('price', parsePrice(offer.price ?? offer.lowPrice), 'jsonld');
        if (offer.priceCurrency) r.currency = String(offer.priceCurrency);
        set('inStock', stockFrom(offer.availability), 'jsonld');
      }
      if (typeof p.description === 'string' && !r.description) r.description = stripHtml(p.description);
    } catch {
      /* ignore malformed JSON-LD */
    }
  });

  // 2. Meta tags (Open Graph, product:*, Twitter label/data pairs).
  const meta = (k: string) => $(`meta[property="${k}"], meta[name="${k}"]`).attr('content')?.trim();
  set('name', meta('og:title'), 'meta');
  set('imageUrl', meta('og:image'), 'meta');
  set('price', parsePrice(meta('product:price:amount') ?? meta('og:price:amount')), 'meta');
  if (!r.currency) r.currency = meta('product:price:currency') ?? meta('og:price:currency');
  set('inStock', stockFrom(meta('product:availability') ?? meta('og:availability')), 'meta');
  set('vendor', meta('product:brand'), 'meta');
  for (let i = 1; i <= 4; i++) {
    const label = meta(`twitter:label${i}`)?.toLowerCase() ?? '';
    const data = meta(`twitter:data${i}`);
    if (/price/.test(label)) set('price', parsePrice(data), 'meta');
    if (/avail|stock/.test(label)) set('inStock', stockFrom(data), 'meta');
  }
  // Microdata and common store markup as a last resort for price.
  set('price', parsePrice($('[itemprop="price"]').attr('content') ?? $('[itemprop="price"]').first().text()), 'meta');
  set('price', parsePrice($('.product .price .amount, p.price .amount, .price .woocommerce-Price-amount').first().text()), 'text');

  set('name', $('h1').first().text().trim() || $('title').text().split(/[|–-]/)[0].trim(), 'text');
  set('vendor', meta('og:site_name'), 'meta');

  // 3. Page text: description, spec tables, pixel count and size.
  const specRows: Record<string, string> = {};
  $('table tr').each((_, tr) => {
    const k = $(tr).find('th, td').first().text().trim().toLowerCase();
    const v = $(tr).find('td').last().text().trim();
    if (k && v) specRows[k] = v;
  });
  if (!r.description) {
    r.description = (meta('og:description') ?? $('.woocommerce-product-details__short-description, .product-description, [itemprop="description"]').first().text().trim()) || undefined;
  }
  $('script, style, noscript, header, footer, nav').remove();
  const bodyText = $('main').text() || $('body').text();
  const specText = Object.entries(specRows).map(([k, v]) => `${k}: ${v}`).join('. ');
  set('pixels', findPixelCount(specText) ?? findPixelCount(r.description ?? '') ?? findPixelCount(bodyText), 'text');
  const dimRow = Object.entries(specRows).find(([k]) => /dimension|size/.test(k))?.[1];
  set('listedSize', (dimRow && findSize(dimRow)) ?? findSize(/dimensions?[^.]{0,80}/i.exec(bodyText)?.[0] ?? ''), 'text');

  // 4. Links to xLights models.
  const seen = new Set<string>();
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href') ?? '';
    const text = `${$(a).text()} ${$(a).attr('title') ?? ''} ${$(a).attr('download') ?? ''}`.toLowerCase();
    const looksLikeModel =
      /\.xmodel(\?|#|$)/i.test(href) ||
      /x\s?-?model|xlights\s*(model|file)|download\s+(the\s+)?model/.test(text) ||
      (/\.zip(\?|#|$)/i.test(href) && /model|xlights/i.test(`${href} ${text}`));
    if (!looksLikeModel) return;
    // Skip catalog pages like "All xModels" — we want this product's own download.
    const isDownload = /\.(xmodel|zip)(\?|#|$)/i.test(href) || /download/i.test(`${href} ${text}`);
    if (!isDownload && /\ball\b|xmodels\b|browse|library$/i.test(text.trim())) return;
    try {
      const abs = new URL(href, pageUrl).toString();
      if (!seen.has(abs)) {
        seen.add(abs);
        r.xmodelLinks.push(abs);
      }
    } catch {
      /* ignore bad hrefs */
    }
  });

  if (r.imageUrl) {
    try {
      r.imageUrl = new URL(r.imageUrl, pageUrl).toString();
    } catch {
      r.imageUrl = undefined;
    }
  }
  return r;
}

interface ShopifyProduct {
  title?: string;
  vendor?: string;
  body_html?: string;
  images?: Array<{ src?: string }>;
  image?: { src?: string };
  variants?: Array<{ title?: string; price?: string; available?: boolean }>;
}

/** Shopify stores publish product JSON at /products/<handle>.json. */
export function extractFromShopify(p: ShopifyProduct, pageUrl: string): Partial<LookupResult> {
  const variants: LookupVariant[] = (p.variants ?? []).map((v) => ({
    title: v.title ?? '',
    price: parsePrice(v.price) ?? null,
    pixels: findPixelCount(v.title ?? '') ?? null,
  }));
  const description = p.body_html ? stripHtml(p.body_html) : undefined;
  const anyAvailable = (p.variants ?? []).some((v) => v.available !== false);
  return {
    url: pageUrl,
    name: p.title,
    vendor: p.vendor,
    price: variants[0]?.price ?? undefined,
    imageUrl: p.image?.src ?? p.images?.[0]?.src,
    description,
    pixels: variants[0]?.pixels ?? (description ? findPixelCount(description) : undefined),
    inStock: p.variants?.length ? anyAvailable : undefined,
    variants: variants.length > 1 || (variants[0] && variants[0].title !== 'Default Title') ? variants : [],
  };
}

async function aiFill(r: LookupResult, text: string): Promise<void> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return;
  const model = process.env.AI_MODEL || 'claude-haiku-5-5';
  const prompt = `From this holiday light prop product page, return only JSON with keys name (string), vendor (string), price (number, USD), pixels (integer number of pixels/nodes the prop uses), listedSize (string). Use null when unknown. Do not guess pixels.\n\nURL: ${r.url}\n\nPAGE TEXT:\n${text.slice(0, 12000)}`;
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 400, messages: [{ role: 'user', content: prompt }] }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      r.warnings.push(`AI fallback failed (HTTP ${res.status}).`);
      return;
    }
    const body = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
    const raw = body.content?.find((c) => c.type === 'text')?.text ?? '';
    const json = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as Record<string, unknown>;
    const fill = (k: 'name' | 'vendor' | 'price' | 'pixels' | 'listedSize', v: unknown) => {
      if (r[k] !== undefined || v === null || v === undefined || v === '') return;
      (r as unknown as Record<string, unknown>)[k] = v;
      r.sources[k] = 'ai';
    };
    fill('name', typeof json.name === 'string' ? json.name : null);
    fill('vendor', typeof json.vendor === 'string' ? json.vendor : null);
    fill('price', typeof json.price === 'number' ? json.price : null);
    fill('pixels', Number.isInteger(json.pixels) ? json.pixels : null);
    fill('listedSize', typeof json.listedSize === 'string' ? json.listedSize : null);
  } catch (e) {
    r.warnings.push(`AI fallback failed (${(e as Error).message}).`);
  }
}

/** Look up a product link and return everything we could fill in, with where each value came from. */
export async function lookupUrl(raw: string, fetcher: Fetcher = safeFetch): Promise<LookupResult> {
  const url = await assertPublicUrl(raw.trim());
  const pageUrl = url.toString();
  let r: LookupResult = { url: pageUrl, variants: [], xmodelLinks: [], sources: {}, warnings: [] };

  // Shopify JSON first: it's the most complete and needs no guessing.
  const shop = /^(\/(?:collections\/[^/]+\/)?products\/[^/?#]+)/.exec(url.pathname);
  if (shop) {
    try {
      const res = await fetcher(`${url.origin}${shop[1].replace(/\/$/, '')}.json`, { accept: 'application/json', maxBytes: 2 * 1024 * 1024 });
      const data = JSON.parse(res.text()) as { product?: ShopifyProduct };
      if (data.product) {
        const s = extractFromShopify(data.product, pageUrl);
        for (const k of ['name', 'vendor', 'price', 'pixels', 'imageUrl', 'inStock'] as const) {
          if (s[k] !== undefined) {
            (r as unknown as Record<string, unknown>)[k] = s[k];
            r.sources[k] = k === 'pixels' ? 'text' : 'shopify';
          }
        }
        r.description = s.description;
        r.variants = s.variants ?? [];
      }
    } catch {
      /* not Shopify after all; fall through to the HTML page */
    }
  }

  let pageText = '';
  try {
    const page = await fetcher(pageUrl);
    const html = page.text();
    const fromHtml = extractFromHtml(html, page.url);
    pageText = cheerio.load(html)('body').text().replace(/\s+/g, ' ');
    // Keep Shopify values; fill the gaps from the HTML.
    for (const k of Object.keys(fromHtml.sources) as Array<keyof LookupResult['sources']>) {
      if ((r as unknown as Record<string, unknown>)[k] === undefined) {
        (r as unknown as Record<string, unknown>)[k] = (fromHtml as unknown as Record<string, unknown>)[k];
        r.sources[k] = fromHtml.sources[k];
      }
    }
    r.currency ??= fromHtml.currency;
    r.description ??= fromHtml.description;
    r.xmodelLinks = fromHtml.xmodelLinks;
  } catch (e) {
    if (!r.name) throw e instanceof FetchError ? e : new FetchError((e as Error).message);
    r.warnings.push(`Could not read the full page: ${(e as Error).message}`);
  }

  if (!r.vendor) {
    r.vendor = hostVendor(pageUrl);
    r.sources.vendor = 'meta';
  }

  // Download and parse the first model link that works.
  for (const link of r.xmodelLinks.slice(0, 3)) {
    try {
      const file = await fetcher(link, { maxBytes: 15 * 1024 * 1024, timeoutMs: 20_000, accept: '*/*' });
      const name = decodeURIComponent(new URL(file.url).pathname.split('/').filter(Boolean).pop() ?? 'model.xmodel');
      const models = parseXModelBytes(file.bytes, /\.(xmodel|zip)$/i.test(name) ? name : `${r.name ?? 'model'}.xmodel`);
      r.model = models[0];
      r.sources.model = 'xmodel';
      if (models.length > 1) r.warnings.push(`The download had ${models.length} models; using "${models[0].name}".`);
      break;
    } catch (e) {
      r.modelError = (e as Error).message;
    }
  }
  if (r.model && r.model.file && !/\.xmodel$/i.test(r.model.file)) r.model.file = `${r.model.file}.xmodel`;

  if (r.name === undefined || r.pixels === undefined || r.price === undefined) await aiFill(r, `${r.description ?? ''}\n${pageText}`);
  if (r.pixels === undefined && r.model) {
    let n = 0;
    for (let i = 0; i < r.model.xy.length; i += 2) if (r.model.xy[i] >= 0) n++;
    r.pixels = n;
    r.sources.pixels = 'xmodel';
  }
  if (r.description && r.description.length > 600) r.description = `${r.description.slice(0, 600)}…`;
  r = { ...r, warnings: [...new Set(r.warnings)] };
  return r;
}
