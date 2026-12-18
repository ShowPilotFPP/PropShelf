import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { zipSync, strToU8 } from 'fflate';
import { parseRanges, parseXModel, parseXModelBytes, nodeCount } from '../server/xmodel';

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');

describe('parseRanges', () => {
  it('expands ranges in both directions and skips blanks and zeros', () => {
    expect(parseRanges('1-3, 7 ,0,,10-8')).toEqual([1, 2, 3, 7, 10, 9, 8]);
  });
});

describe('parseXModel', () => {
  it('reads the older <custommodel> grid format', () => {
    const m = parseXModel(fx('old-format.xmodel'), 'Tiny_Tree.xmodel');
    expect(m.name).toBe('Tiny_Tree');
    expect([m.w, m.h]).toEqual([5, 4]);
    expect(nodeCount(m)).toBe(7);
    expect(m.xy.slice(0, 2)).toEqual([2, 0]); // node 1 at column 2, row 0
    expect(m.subs.map((s) => s.name)).toEqual(['Top', 'Bottom']);
    expect(m.subs[1].lines).toEqual([[6, 5, 4], [7]]);
    expect([m.widthIn, m.heightIn]).toEqual([12, 24]);
  });

  it('reads the newer <models><model DisplayAs="Custom"> compressed format', () => {
    const m = parseXModel(fx('new-format.xmodel'), 'Tiny_Cane.xmodel');
    expect(m.name).toBe('Tiny Cane');
    expect(nodeCount(m)).toBe(7);
    expect(m.xy.slice(0, 2)).toEqual([1, 9]); // node 1: row 9, col 1 -> x=1, y=9
    expect([m.w, m.h]).toEqual([6, 10]);
    expect(m.cellAspect).toBe(0.5);
    expect(m.subs.map((s) => s.name)).toEqual(['Hook', 'Shaft']);
  });

  it('keeps nothing personal from the file', () => {
    const json = JSON.stringify(parseXModel(fx('new-format.xmodel'), 'x.xmodel'));
    expect(json).not.toMatch(/Users|Controller|Port|face/i);
  });

  it('explains which model types are not supported', () => {
    expect(() => parseXModel(fx('arches.xmodel'), 'a.xmodel')).toThrow(/"Arches"/);
    expect(() => parseXModel('<nope/>', 'a.xmodel')).toThrow();
  });

  it('reads models out of a zip', () => {
    const zip = zipSync({ 'models/Tree.xmodel': strToU8(fx('old-format.xmodel')), '__MACOSX/._Tree.xmodel': strToU8('junk'), 'readme.txt': strToU8('hi') });
    const models = parseXModelBytes(zip, 'download.zip');
    expect(models).toHaveLength(1);
    expect(models[0].file).toBe('Tree.xmodel');
  });
});
