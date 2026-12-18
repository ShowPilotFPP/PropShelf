import * as cheerio from 'cheerio';
import type { FieldSource, LookupOption, LookupResult, LookupVariant } from '../shared/types.js';
import { politeFetch, FetchError, assertPublicUrl, type FetchOptions, type FetchedBody } from './net.js';
import { parseXModelBytes } from './xmodel.js';
import { directDownloadUrl, productPath, rankCandidates, specTokens, type ModelCandidate } from '../shared/match.js';

type Fetcher = (url: string, opts?: FetchOptions) => Promise<FetchedBody>;

/** How long to reuse a store's models page or a model file: they rarely change. */
const LONG_CACHE_MS = 12 * 3600_000;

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

/**
 * When a description lists node counts per size ("24": 50 nodes … 36": 75 nodes"),
 * find the count for the size named in an option label like '24" - Black · 10mm Coro'.
 */
export function pixelsForOption(description: string, optionLabel: string): number | undefined {
  const size = /(\d+(?:\.\d+)?)\s*(?:"|″|”|-?\s*inch(?:es)?\b|\s?in\b|')/i.exec(optionLabel);
  if (!size) return undefined;
  const t = description.replace(/[″”]/g, '"');
  const re = new RegExp(`(?:^|[^\\d.])${size[1].replace('.', '\\.')}\\s*(?:"|-?\\s*inch(?:es)?|\\s?in\\b|')[^\\d]{0,40}?(\\d{1,5})\\s*(?:nodes?|pixels?)`, 'i');
  const m = re.exec(t);
  return m ? Number(m[1]) : undefined;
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

/** Joins the labels of a variant's choices in option order: "Black · 36 inch". */
export function variantTitle(options: LookupOption[], choices: Record<string, string>): string {
  return options
    .map((o) => {
      const v = choices[o.key] ?? '';
      if (!v) return `Any ${o.name.toLowerCase()}`;
      return o.values.find((x) => x.value === v)?.label ?? v;
    })
    .join(' · ');
}

interface WooVariation {
  attributes?: Record<string, string>;
  display_price?: number | string;
  is_in_stock?: boolean;
  variation_description?: string;
  sku?: string;
  image?: { src?: string; full_src?: string };
}

export function wooVariant(options: LookupOption[], v: WooVariation): LookupVariant {
  const choices: Record<string, string> = {};
  for (const o of options) choices[o.key] = String(v.attributes?.[o.key] ?? '');
  const desc = v.variation_description ? stripHtml(v.variation_description) : '';
  return {
    title: variantTitle(options, choices),
    price: parsePrice(v.display_price) ?? null,
    pixels: findPixelCount(desc) ?? null,
    choices,
    inStock: typeof v.is_in_stock === 'boolean' ? v.is_in_stock : null,
    imageUrl: v.image?.full_src || v.image?.src || undefined,
  };
}

/**
 * WooCommerce "variable products": the option dropdowns, and the variation list the page
 * embeds in data-product_variations. Large products leave that out ("false") and answer
 * each combination over wc-ajax instead; productId is returned so the caller can ask.
 */
export function extractWooOptions($: cheerio.CheerioAPI): { options: LookupOption[]; variants: LookupVariant[]; productId?: string; needsAjax: boolean } {
  const form = $('form.variations_form').first();
  const options: LookupOption[] = [];
  const scope = form.length ? form : $('table.variations').first();
  scope.find('select[name^="attribute_"]').each((_, el) => {
    const sel = $(el);
    const key = sel.attr('name')!;
    const id = sel.attr('id');
    const label =
      (id && $(`label[for="${id}"]`).first().text().trim()) ||
      sel.closest('tr').find('th, .label').first().text().trim() ||
      key.replace(/^attribute_(pa_)?/, '').replace(/[-_]+/g, ' ');
    const values = sel
      .find('option')
      .toArray()
      .map((o) => ({ value: $(o).attr('value') ?? '', label: $(o).text().trim() }))
      .filter((o) => o.value !== '');
    const name = label.replace(/:$/, '').trim();
    if (values.length) options.push({ key, name: name.charAt(0).toUpperCase() + name.slice(1), values });
  });
  if (!options.length) return { options, variants: [], needsAjax: false };
  const raw = form.attr('data-product_variations');
  const productId = form.attr('data-product_id') ?? $('input[name="product_id"], button[name="add-to-cart"], input[name="add-to-cart"]').first().attr('value');
  if (raw && raw !== 'false') {
    try {
      const list = JSON.parse(raw) as WooVariation[];
      return { options, variants: list.map((v) => wooVariant(options, v)), productId, needsAjax: false };
    } catch {
      /* fall through to ajax */
    }
  }
  return { options, variants: [], productId, needsAjax: Boolean(productId) };
}

type Internal = LookupResult & { wooProductId?: string; modelPages?: string[] };

const looksLikeHtml = (bytes: Uint8Array) => /^\s*(<!doctype html|<html|<head|<body)/i.test(new TextDecoder().decode(bytes.slice(0, 512)));

/**
 * Download links on a vendor's models page, each with the text around it
 * (list item, table row or paragraph) so it can be matched to the prop.
 */
export function candidatesFromPage(html: string, pageUrl: string): ModelCandidate[] {
  const $ = cheerio.load(html);
  $('script, style, noscript, header, footer, nav').remove();
  const out: ModelCandidate[] = [];
  const seen = new Set<string>();
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href') ?? '';
    const own = $(a).text().replace(/\s+/g, ' ').trim();
    const fileish = /\.(xmodel|zip)(\?|#|$)/i.test(href) || /drive\.google\.com|dropbox\.com|\/download|\/files?\//i.test(href);
    if (!fileish && !/x\s?model|download|model/i.test(own)) return;
    let url: string;
    try {
      url = new URL(href, pageUrl).toString();
    } catch {
      return;
    }
    if (seen.has(url) || url.split('#')[0] === pageUrl.split('#')[0]) return;
    seen.add(url);
    let context = own;
    let card: ReturnType<typeof $> | undefined;
    for (const sel of ['li', 'tr', 'p', 'figure', 'article', '.grid__item', '.product-card', 'div']) {
      const el = $(a).closest(sel);
      const t = el.text().replace(/\s+/g, ' ').trim();
      if (t && t.length <= 220 && t.length > context.length) {
        // A box holding only this row's buttons ("Download Shop this prop") isn't the entry: keep climbing.
        const linkText = el.find('a').map((_, x) => $(x).text()).get().join(' ').replace(/\s+/g, ' ').trim();
        if (t === linkText && sel === 'div') {
          const up = el.parent().closest('article, li, div');
          const ut = up.text().replace(/\s+/g, ' ').trim();
          if (ut && ut.length <= 220 && up.find('a[href]').length <= 4) { context = ut; card = up; break; }
        }
        context = t;
        card = el;
        break;
      }
    }
    // Re-read the entry with a space between tags, so "<h3>StarDust 1500</h3><p>1500 pixels" doesn't run together.
    if (card) context = cheerio.load(`<body>${($.html(card) ?? '').replace(/></g, '> <')}</body>`)('body').text().replace(/\s+/g, ' ').trim() || context;
    if (context.length <= own.length) {
      const heading = $(a).prevAll('h1,h2,h3,h4,h5,strong,b').first().text().trim();
      if (heading) context = `${heading} — ${own}`;
    }
    // A product link in the same entry ("Shop this prop") says exactly which prop the file is for.
    let product: string | undefined;
    card?.find('a[href]').each((_, x) => {
      product ??= productPath($(x).attr('href') ?? '', pageUrl);
    });
    out.push({ url, label: context.slice(0, 220), ...(product ? { product } : {}) });
  });
  return out;
}

/** Download a model from a link (handles Google Drive/Dropbox share links and zips). */
export async function fetchModel(link: string, nameHint: string, fetcher: Fetcher = politeFetch) {
  const file = await fetcher(directDownloadUrl(link), { maxBytes: 15 * 1024 * 1024, timeoutMs: 20_000, accept: '*/*', cacheMs: LONG_CACHE_MS });
  if (looksLikeHtml(file.bytes)) {
    const err = new FetchError('That link opens a web page, not a model file.') as FetchError & { html?: string; finalUrl?: string };
    err.html = file.text();
    err.finalUrl = file.url;
    throw err;
  }
  const name = decodeURIComponent(new URL(file.url).pathname.split('/').filter(Boolean).pop() ?? 'model.xmodel');
  const models = parseXModelBytes(file.bytes, /\.(xmodel|zip)$/i.test(name) ? name : `${nameHint || 'model'}.xmodel`);
  for (const m of models) if (!/\.xmodel$/i.test(m.file)) m.file = `${m.file}.xmodel`;
  return models;
}

/** Extract product facts from a page's HTML. Pure: no network, easy to test. */
export function extractFromHtml(html: string, pageUrl: string): LookupResult {
  const $ = cheerio.load(html);
  const r: LookupResult = { url: pageUrl, options: [], variants: [], xmodelLinks: [], modelCandidates: [], sources: {}, warnings: [] };
  const set = <K extends keyof LookupResult['sources']>(key: K, value: LookupResult[K & keyof LookupResult] | undefined, src: FieldSource) => {
    if (value === undefined || value === '' || (r as unknown as Record<string, unknown>)[key] !== undefined) return;
    (r as unknown as Record<string, unknown>)[key] = value;
    r.sources[key] = src;
  };

  // Options the buyer picks (color, size…). Read before anything is removed from the page.
  const woo = extractWooOptions($);
  r.options = woo.options;
  r.variants = woo.variants;
  if (woo.needsAjax && woo.productId) (r as LookupResult & { wooProductId?: string }).wooProductId = woo.productId;

  // Links to the store's separate "xLights models" page (often in the menu, so read before the menu is removed).
  const modelPages = new Set<string>();
  $('a[href]').each((_, a) => {
    const text = $(a).text().replace(/\s+/g, ' ').trim();
    const href = $(a).attr('href') ?? '';
    if (/\.(xmodel|zip)(\?|#|$)/i.test(href)) return;
    if (/\bx\s?lights?\s+(prop\s+)?models?\b|\bmodel\s+downloads?\b|\bxmodels?\s+(page|library|downloads?)\b/i.test(text) || /xlights[-_]?models?|model[-_]downloads?/i.test(href)) {
      try {
        modelPages.add(new URL(href, pageUrl).toString().split('#')[0]);
      } catch {
        /* ignore */
      }
    }
  });
  (r as Internal).modelPages = [...modelPages];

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
  options?: Array<{ name?: string; values?: string[] }>;
  title?: string;
  vendor?: string;
  body_html?: string;
  images?: Array<{ src?: string }>;
  image?: { src?: string };
  variants?: Array<{ title?: string; price?: string; available?: boolean; option1?: string | null; option2?: string | null; option3?: string | null; featured_image?: { src?: string } | null }>;
}

/** Shopify stores publish product JSON at /products/<handle>.json. */
export function extractFromShopify(p: ShopifyProduct, pageUrl: string): Partial<LookupResult> {
  // Shopify's product JSON always lists options; older or trimmed feeds may only have variant titles.
  const declared = p.options ?? (p.variants && p.variants.length > 1 ? [{ name: 'Option', values: [...new Set(p.variants.map((v) => v.option1 ?? v.title ?? ''))] }] : []);
  if (!p.options && p.variants) for (const v of p.variants) v.option1 ??= v.title ?? '';
  const options: LookupOption[] = declared
    .map((o, i) => ({ key: `option${i + 1}`, name: o.name ?? `Option ${i + 1}`, values: (o.values ?? []).map((v) => ({ value: v, label: v })) }))
    .filter((o) => !(o.name === 'Title' && o.values.length === 1 && o.values[0].value === 'Default Title'));
  const variants: LookupVariant[] = (p.variants ?? []).map((v) => {
    const choices: Record<string, string> = {};
    for (const o of options) choices[o.key] = String((v as Record<string, unknown>)[o.key] ?? '');
    return {
      title: options.length ? variantTitle(options, choices) : v.title ?? '',
      price: parsePrice(v.price) ?? null,
      pixels: findPixelCount(v.title ?? '') ?? null,
      choices,
      inStock: typeof v.available === 'boolean' ? v.available : null,
      imageUrl: v.featured_image?.src ?? undefined,
    };
  });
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
    options,
    variants: options.length ? variants : [],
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

/** Ask a WooCommerce store for each option combination (only for stores that don't embed them). */
async function wooAjaxVariants(pageUrl: string, productId: string, options: LookupOption[], fetcher: Fetcher): Promise<LookupVariant[]> {
  let combos: Array<Record<string, string>> = [{}];
  for (const o of options) combos = combos.flatMap((c) => o.values.map((v) => ({ ...c, [o.key]: v.value })));
  if (combos.length > 24) return [];
  const endpoint = `${new URL(pageUrl).origin}/?wc-ajax=get_variation`;
  const out: LookupVariant[] = [];
  for (const c of combos) {
    try {
      const res = await fetcher(endpoint, { method: 'POST', form: { product_id: productId, ...c }, accept: 'application/json', maxBytes: 512 * 1024 });
      const v = JSON.parse(res.text()) as WooVariation | false;
      if (v) out.push(wooVariant(options, { ...v, attributes: { ...c, ...(v.attributes ?? {}) } }));
    } catch {
      /* skip combinations the store won't price */
    }
  }
  return out;
}

/** Find the variant matching a saved option label, e.g. when re-checking a prop's price. */
export function variantForLabel(r: LookupResult, label: string): LookupVariant | undefined {
  if (!label) return undefined;
  const norm = (x: string) => x.toLowerCase().replace(/\s+/g, ' ').trim();
  return r.variants.find((v) => norm(v.title) === norm(label));
}

/** Look up a product link and return everything we could fill in, with where each value came from. */
export async function lookupUrl(raw: string, fetcher: Fetcher = politeFetch, opts: { priceOnly?: boolean } = {}): Promise<LookupResult> {
  // Price checks want a fresh price but nothing else: no models page, no model download, no AI.
  const fresh: FetchOptions = opts.priceOnly ? { cacheMs: 60_000 } : {};
  const url = await assertPublicUrl(raw.trim());
  const pageUrl = url.toString();
  let r: LookupResult = { url: pageUrl, options: [], variants: [], xmodelLinks: [], modelCandidates: [], sources: {}, warnings: [] };

  // Shopify JSON first: it's the most complete and needs no guessing.
  const shop = /^(\/(?:collections\/[^/]+\/)?products\/[^/?#]+)/.exec(url.pathname);
  if (shop) {
    try {
      const res = await fetcher(`${url.origin}${shop[1].replace(/\/$/, '')}.json`, { accept: 'application/json', maxBytes: 2 * 1024 * 1024, ...fresh });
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
        r.options = s.options ?? [];
        r.variants = s.variants ?? [];
      }
    } catch (e) {
      // A store that said "slow down" won't answer the HTML page either.
      if ((e as FetchError).status === 429 || (e as FetchError).status === 503) throw e;
      /* not Shopify after all; fall through to the HTML page */
    }
  }
  if (opts.priceOnly && r.price !== undefined) return r;

  let pageText = '';
  try {
    const page = await fetcher(pageUrl, fresh);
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
    (r as Internal).modelPages = (fromHtml as Internal).modelPages;
    if (!r.options.length && fromHtml.options.length) {
      r.options = fromHtml.options;
      r.variants = fromHtml.variants;
      const productId = (fromHtml as Internal).wooProductId;
      if (productId && !r.variants.length) r.variants = await wooAjaxVariants(page.url, productId, r.options, fetcher);
    }
  } catch (e) {
    if (!r.name) throw e instanceof FetchError ? e : new FetchError((e as Error).message);
    r.warnings.push(`Could not read the full page: ${(e as Error).message}`);
  }

  if (opts.priceOnly) return r;

  if (!r.vendor) {
    r.vendor = hostVendor(pageUrl);
    r.sources.vendor = 'meta';
  }

  // Download and parse the first model link that works. A "model" link that turns out to be
  // a web page is treated as a models page and searched below.
  const pages = new Set((r as Internal).modelPages ?? []);
  for (const link of r.xmodelLinks.slice(0, 3)) {
    try {
      const models = await fetchModel(link, r.name ?? 'model', fetcher);
      r.model = models[0];
      r.sources.model = 'xmodel';
      if (models.length > 1) r.warnings.push(`The download had ${models.length} models; using "${models[0].name}".`);
      break;
    } catch (e) {
      const html = (e as { html?: string }).html;
      if (html) {
        r.modelCandidates.push(...candidatesFromPage(html, (e as { finalUrl?: string }).finalUrl ?? link));
        r.modelPage ??= link;
      } else {
        r.modelError = (e as Error).message;
      }
    }
  }

  // No model on the product page: follow the store's "xLights models" page and look for this prop there.
  if (!r.model && !r.modelCandidates.length && pages.size) {
    for (const page of [...pages].slice(0, 2)) {
      try {
        const res = await fetcher(page, { maxBytes: 6 * 1024 * 1024, cacheMs: LONG_CACHE_MS });
        r.modelCandidates.push(...candidatesFromPage(res.text(), res.url));
        r.modelPage = page;
        if (r.modelCandidates.length) break;
      } catch (e) {
        r.warnings.push(`Couldn't open the store's models page (${(e as Error).message}).`);
      }
    }
  }
  if (r.modelCandidates.length) {
    // Entries that link straight to this product are the answer; the rest only if there are none.
    const here = productPath(r.url);
    const exact = here ? r.modelCandidates.filter((c) => c.product === here) : [];
    const pool = exact.length ? exact : r.modelCandidates;
    let ranked = rankCandidates(pool, r.name ?? '', '', r.variants.length ? undefined : r.pixels);
    if (exact.length) ranked = [...ranked, ...exact.filter((c) => !ranked.some((x) => x.url === c.url)).map((c) => ({ ...c, score: 0 }))];
    r.modelCandidates = ranked.slice(0, 15).map(({ url, label }) => ({ url, label }));
    // Load the best match now unless the options decide which file is right (the editor does that after the pick).
    // Options like color don't; sizes and node counts (or variants with different pixel counts) do.
    const pixelCounts = new Set(r.variants.map((v) => v.pixels).filter((n) => n !== null));
    const optionsMatter = r.options.length > 0
      && (pixelCounts.size > 1 || r.options.some((o) => o.values.some((v) => specTokens(`${v.label} ${v.value}`).length > 0)));
    const best = ranked[0];
    if (best && (exact.length === 1 || (!optionsMatter && (ranked.length === 1 || best.score > ranked[1].score)))) {
      try {
        const models = await fetchModel(best.url, r.name ?? 'model', fetcher);
        r.model = models[0];
        r.sources.model = 'xmodel';
        r.warnings.push(`Found the model on the store's models page ("${best.label.slice(0, 80)}"). Check it's the right one.`);
      } catch (e) {
        r.modelError = (e as Error).message;
      }
    } else if (!ranked.length) {
      r.warnings.push("The store has a models page, but nothing on it matched this prop's name.");
      r.modelCandidates = [];
    }
  }

  if (r.variants.length && r.description) {
    for (const v of r.variants) if (v.pixels === null) v.pixels = pixelsForOption(r.description, v.title) ?? null;
  }
  if (r.variants.length) {
    const prices = [...new Set(r.variants.map((v) => v.price).filter((p): p is number => p !== null))];
    if (prices.length > 1) {
      const fmt = (n: number) => `$${n.toFixed(2).replace(/\.00$/, '')}`;
      r.warnings.push(`The price depends on the options (${fmt(Math.min(...prices))} to ${fmt(Math.max(...prices))}). Pick yours below.`);
    }
    // Variants that list their own image are more specific than the page photo, but only once picked.
  }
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
