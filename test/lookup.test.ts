import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { zipSync, strToU8 } from 'fflate';
import { extractFromHtml, extractFromShopify, findPixelCount, parsePrice, lookupUrl } from '../server/lookup';
import { FetchError } from '../server/net';

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');

describe('text helpers', () => {
  it('parses prices', () => {
    expect(parsePrice('$1,299.50')).toBe(1299.5);
    expect(parsePrice('40.00')).toBe(40);
    expect(parsePrice('call us')).toBeUndefined();
  });
  it('finds pixel counts and ignores pixel sizes', () => {
    expect(findPixelCount('Uses 12mm pixels. 450 nodes total, 450 nodes on coro')).toBe(450);
    expect(findPixelCount('Node count: 99. Ships with 2 strings of 50 pixels')).toBe(99);
    expect(findPixelCount('no counts here')).toBeUndefined();
  });
});

describe('extractFromHtml', () => {
  it('reads a WooCommerce page with meta tags and a download link', () => {
    const r = extractFromHtml(fx('woocommerce.html'), 'https://shop.example.com/product/spiral-thing/');
    expect(r.name).toBe('Spiral Thing');
    expect(r.vendor).toBe('Example Props');
    expect(r.price).toBe(40);
    expect(r.inStock).toBe(true);
    expect(r.pixels).toBe(450);
    expect(r.listedSize).toBe('47 × 24 × .395 in');
    expect(r.imageUrl).toBe('https://shop.example.com/wp-content/uploads/spiral.jpg');
    expect(r.xmodelLinks).toEqual(['https://shop.example.com/downloads/model-123/']);
    expect(r.sources.price).toBe('meta');
  });

  it('reads JSON-LD inside @graph', () => {
    const r = extractFromHtml(fx('jsonld.html'), 'https://arch.example.com/p/mega');
    expect(r.name).toBe('Mega Arch Kit');
    expect(r.vendor).toBe('Arch Co');
    expect(r.price).toBe(64.99);
    expect(r.inStock).toBe(false);
    expect(r.pixels).toBe(100);
    expect(r.sources.name).toBe('jsonld');
    expect(r.xmodelLinks).toEqual(['https://cdn.example.com/files/MegaArch_xlights.zip']);
  });
});

describe('extractFromShopify', () => {
  it('reads variants with their own pixel counts', () => {
    const r = extractFromShopify({
      title: 'Pixel Bat', vendor: 'Bat Works', body_html: '<p>Flat bat prop.</p>',
      images: [{ src: 'https://cdn.example.com/bat.jpg' }],
      variants: [{ title: '50 Pixels', price: '25.00', available: true }, { title: '100 Pixels', price: '39.00', available: false }],
    }, 'https://bats.example.com/products/pixel-bat');
    expect(r.name).toBe('Pixel Bat');
    expect(r.price).toBe(25);
    expect(r.pixels).toBe(50);
    expect(r.variants).toHaveLength(2);
    expect(r.variants?.[1]).toMatchObject({ title: '100 Pixels', price: 39, pixels: 100, inStock: false });
  });
});

describe('lookupUrl', () => {
  const makeFetcher = (routes: Record<string, string | Uint8Array>) =>
    (async (url: string) => {
      const body = routes[url];
      if (body === undefined) throw new FetchError('not found', 404);
      const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
      return { url, status: 200, contentType: '', bytes, text: () => new TextDecoder().decode(bytes) };
    }) as never;

  it('fills fields and loads the model from a zipped download', async () => {
    const zip = zipSync({ 'MegaArch.xmodel': strToU8(fx('old-format.xmodel')) });
    // Public IPs avoid real DNS lookups in the private-address check.
    const page = 'https://93.184.216.34/p/mega';
    const r = await lookupUrl(page, makeFetcher({
      [page]: fx('jsonld.html'),
      'https://cdn.example.com/files/MegaArch_xlights.zip': zip,
    }));
    expect(r.name).toBe('Mega Arch Kit');
    expect(r.model?.file).toBe('MegaArch.xmodel');
    expect(r.sources.model).toBe('xmodel');
  });

  it('blocks private and local addresses', async () => {
    await expect(lookupUrl('http://127.0.0.1/admin')).rejects.toThrow(/private/);
    await expect(lookupUrl('http://10.0.0.5/')).rejects.toThrow(/private/);
    await expect(lookupUrl('file:///etc/passwd')).rejects.toThrow(/http/);
  });
});
