import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractFromHtml, extractFromShopify, lookupUrl, pixelsForOption, variantForLabel, candidatesFromPage } from '../server/lookup';
import { FetchError } from '../server/net';
import { rankCandidates, directDownloadUrl, specTokens } from '../shared/match';
import { MIGRATIONS, openDb } from '../server/db';

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
const tinyModel = '<custommodel name="M" CustomModel="1,2;3,"/>';

type Route = string | Uint8Array | ((form?: Record<string, string>) => string);
const makeFetcher = (routes: Record<string, Route>, log: string[] = []) =>
  (async (url: string, opts: { form?: Record<string, string> } = {}) => {
    log.push(url);
    const r = routes[url];
    if (r === undefined) throw new FetchError('not found', 404);
    const body = typeof r === 'function' ? r(opts.form) : r;
    const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
    return { url, status: 200, contentType: '', bytes, text: () => new TextDecoder().decode(bytes) };
  }) as never;

describe('WooCommerce options', () => {
  it('reads the option dropdowns and every variation with its price and stock', () => {
    const r = extractFromHtml(fx('woo-variable.html'), 'https://shop.example.com/product/spinner/');
    expect(r.options.map((o) => [o.name, o.values.map((v) => v.label)])).toEqual([
      ['Coro Color', ['Black', 'White']],
      ['Size', ['36 inch', '46 inch']],
    ]);
    expect(r.variants).toHaveLength(4);
    const v = r.variants.find((x) => x.title === 'White · 46 inch')!;
    expect(v.price).toBe(60);
    expect(v.inStock).toBe(false);
    expect(v.imageUrl).toBe('https://shop.example.com/img/white-46-inch.jpg');
  });

  it('asks the store for each combination when the page leaves them out', async () => {
    const page = 'https://93.184.216.34/product/spinner/';
    const r = await lookupUrl(page, makeFetcher({
      [page]: fx('woo-variable-ajax.html'),
      'https://93.184.216.34/?wc-ajax=get_variation': (form) =>
        JSON.stringify({ display_price: form?.attribute_pa_size === '46-inch' ? 60 : 50, is_in_stock: true }),
      'https://93.184.216.34/downloads/model-777/': tinyModel,
    }));
    expect(r.variants.map((v) => `${v.title}=${v.price}`)).toEqual(['Black · 36 inch=50', 'Black · 46 inch=60', 'White · 36 inch=50', 'White · 46 inch=60']);
    expect(r.pixels).toBe(541);
    expect(r.warnings.join(' ')).toMatch(/depends on the options/);
    expect(variantForLabel(r, 'white · 46 INCH')?.price).toBe(60);
  });
});

describe('Shopify options and per-size node counts', () => {
  const bat = {
    title: 'Exciting Bat: 50 Node Laser Cut RGB Pixels', vendor: 'Bat Works',
    body_html: '<p>24": 50 nodes, about 10 in. tall x 24 in. wide</p><p>36": 75 nodes</p><p>42": 100 nodes</p>',
    options: [{ name: 'Size and Color', values: ['24" - Black', '36" - Black', '42" - Black'] }, { name: 'Material', values: ['10mm Coro', '6mm Coro'] }],
    variants: [
      { title: '24" - Black / 10mm Coro', option1: '24" - Black', option2: '10mm Coro', price: '9.00', available: true },
      { title: '24" - Black / 6mm Coro', option1: '24" - Black', option2: '6mm Coro', price: '5.00', available: true },
      { title: '36" - Black / 10mm Coro', option1: '36" - Black', option2: '10mm Coro', price: '18.25', available: true },
      { title: '42" - Black / 10mm Coro', option1: '42" - Black', option2: '10mm Coro', price: '28.25', available: false },
    ],
  };

  it('maps Shopify options to choices', () => {
    const r = extractFromShopify(bat, 'https://bats.example.com/products/bat');
    expect(r.options?.map((o) => o.name)).toEqual(['Size and Color', 'Material']);
    expect(r.variants?.[2]).toMatchObject({ title: '36" - Black · 10mm Coro', price: 18.25, choices: { option1: '36" - Black', option2: '10mm Coro' } });
  });

  it('finds node counts per size in the description', () => {
    const d = '24": 50 nodes, about 10 in tall. 36": 75 nodes. 42": 100 nodes';
    expect(pixelsForOption(d, '24" - Black · 6mm Coro')).toBe(50);
    expect(pixelsForOption(d, '42" - Black · 10mm Coro')).toBe(100);
    expect(pixelsForOption(d, 'Black · 10mm Coro')).toBeUndefined();
  });

  it('follows the store’s xLights models page and keeps the matching files', async () => {
    const page = 'https://93.184.216.34/products/bat';
    const log: string[] = [];
    const r = await lookupUrl(page, makeFetcher({
      'https://93.184.216.34/products/bat.json': JSON.stringify({ product: bat }),
      [page]: '<html><body><header><nav><a href="/pages/xlights-model-downloads">xLights Models</a></nav></header><main><h1>Exciting Bat</h1></main></body></html>',
      'https://93.184.216.34/pages/xlights-model-downloads': fx('models-page.html'),
    }, log));
    expect(r.modelPage).toBe('https://93.184.216.34/pages/xlights-model-downloads');
    expect(r.variants.map((v) => v.pixels)).toEqual([50, 50, 75, 100]);
    // Sizes change the node count, so nothing is loaded until an option is picked.
    expect(r.model).toBeUndefined();
    expect(r.modelCandidates.map((c) => c.url)).toContain('https://cdn.example.com/files/Bat_36in_75n.xmodel');
    expect(r.modelCandidates.some((c) => /Cane|Spider/.test(c.url))).toBe(false);
    // The editor then ranks for the picked option:
    const best = rankCandidates(r.modelCandidates, r.name!, '36" - Black · 10mm Coro', 75)[0];
    expect(best.url).toBe('https://cdn.example.com/files/Bat_36in_75n.xmodel');
    expect(rankCandidates(r.modelCandidates, r.name!, '24" - Black · 6mm Coro', 50)[0].url).toBe('https://cdn.example.com/files/Bat_24in_50n.xmodel');
  });

  it('loads the model straight away when the models page has one clear match and no options', async () => {
    const page = 'https://93.184.216.34/products/spider';
    const r = await lookupUrl(page, makeFetcher({
      [page]: '<html><body><nav><a href="/pages/xlights-model-downloads">xLights Models</a></nav><h1>Pixel Spider</h1><p>36" spider, 90 nodes</p></body></html>',
      'https://93.184.216.34/pages/xlights-model-downloads': fx('models-page.html'),
      'https://drive.google.com/uc?export=download&id=AbC123': tinyModel,
    }));
    expect(r.model?.name).toBe('M');
    expect(r.warnings.join(' ')).toMatch(/models page/);
  });
});

describe('models page with one card per prop (name, Download, "Shop this prop")', () => {
  const stardust = {
    title: 'Stardust 1500', vendor: 'Gilbert Engineering USA',
    body_html: '<p>1500 node spinner, 47 inches tall</p>',
    options: [{ name: 'Color', values: ['Black', 'White'] }, { name: 'Wiring Diagram', values: ['No', 'Yes'] }],
    variants: [
      { title: 'Black / No', option1: 'Black', option2: 'No', price: '400.00', available: true },
      { title: 'White / Yes', option1: 'White', option2: 'Yes', price: '425.00', available: true },
    ],
  };

  it('labels each download with its card, not just the buttons', () => {
    const c = candidatesFromPage(fx('model-cards.html'), 'https://93.184.216.34/pages/xlights-models');
    const sd = c.find((x) => x.url.endsWith('GE%20Stardust%201500.xmodel'));
    expect(sd?.label).toMatch(/StarDust 1500 1500 pixels/);
    expect(sd?.product).toBe('/products/stardust-1500');
    expect(c.find((x) => x.url.includes('Star%20Gazer.xmodel'))?.product).toBe('/products/star-gazer');
    expect(c.find((x) => x.url.includes('Gazer%20Back'))?.product).toBeUndefined();
  });

  it('loads the file whose card links to this product, even with color options', async () => {
    const page = 'https://93.184.216.34/products/stardust-1500';
    const r = await lookupUrl(`${page}?variant=52529072800056`, makeFetcher({
      'https://93.184.216.34/products/stardust-1500.json': JSON.stringify({ product: stardust }),
      [`${page}?variant=52529072800056`]: '<html><body><nav><a href="/pages/xlights-models">xLights Models</a></nav><h1>Stardust 1500</h1></body></html>',
      'https://93.184.216.34/pages/xlights-models': fx('model-cards.html'),
      'https://raw.githubusercontent.com/GEUSA/xmodels/refs/heads/master/xmodels/GE%20Stardust%201500.xmodel': tinyModel,
    }));
    expect(r.model?.name).toBe('M');
    expect(r.modelCandidates.map((c) => c.url)).toEqual(['https://raw.githubusercontent.com/GEUSA/xmodels/refs/heads/master/xmodels/GE%20Stardust%201500.xmodel']);
  });
});

describe('price checks', () => {
  it('only fetch the product data, not the models page or model file', async () => {
    const page = 'https://93.184.216.34/products/stardust-1500';
    const log: string[] = [];
    const r = await lookupUrl(page, makeFetcher({
      'https://93.184.216.34/products/stardust-1500.json': JSON.stringify({ product: { title: 'Stardust 1500', variants: [{ title: 'Default', price: '400.00', available: true }] } }),
      [page]: '<html><body><nav><a href="/pages/xlights-models">xLights Models</a></nav><h1>Stardust 1500</h1></body></html>',
      'https://93.184.216.34/pages/xlights-models': fx('model-cards.html'),
    }, log), { priceOnly: true });
    expect(r.price).toBe(400);
    expect(log).toEqual(['https://93.184.216.34/products/stardust-1500.json']);
  });
});

describe('matching helpers', () => {
  it('normalises sizes and node counts', () => {
    expect(specTokens('Bat 24" (50 nodes)')).toEqual(['24in', '50n']);
    expect(specTokens('36 inch spinner, 541 nodes')).toEqual(['36in', '541n']);
  });
  it('turns share links into downloads', () => {
    expect(directDownloadUrl('https://drive.google.com/file/d/XYZ/view?usp=sharing')).toBe('https://drive.google.com/uc?export=download&id=XYZ');
    expect(directDownloadUrl('https://www.dropbox.com/s/abc/Bat.xmodel?dl=0')).toBe('https://www.dropbox.com/s/abc/Bat.xmodel?dl=1');
  });
  it('reads list context around download links', () => {
    const c = candidatesFromPage(fx('models-page.html'), 'https://x.example.com/pages/xlights-model-downloads');
    expect(c.find((x) => x.url.endsWith('Bat_42in_100n.xmodel'))?.label).toMatch(/Bat 42" \(100 nodes\)/);
    expect(c.some((x) => x.url.includes('/collections/all'))).toBe(false);
  });
});

describe('database upgrade from 0.1.0', () => {
  it('adds the option column and keeps existing props', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ps-'));
    const file = join(dir, 'p.db');
    const old = new DatabaseSync(file);
    old.exec(MIGRATIONS[0]);
    old.exec('PRAGMA user_version = 1');
    old.exec(`INSERT INTO holidays VALUES ('h', 'Xmas', '#FF0000', 'christmas', 0)`);
    old.exec(`INSERT INTO props (id, holiday_id, name, created_at, updated_at) VALUES ('p1', 'h', 'Old prop', 'x', 'x')`);
    old.close();
    const db = openDb(file);
    expect(db.listProps().map((p) => [p.name, p.optionLabel])).toEqual([['Old prop', '']]);
    expect(Number((db.raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version)).toBe(MIGRATIONS.length);
  });
});
