import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FieldSource, Holiday, LookupResult, LookupVariant, Prop, PropInput } from '../../../shared/types';
import { planStrands, type StrandOption } from '../../../shared/pixels';
import { api } from '../api';
import { PixelPreview, nodeCount, subColor, type Focus } from '../preview';
import { groupSubmodels, groupCount, type SubGroup } from '../../../shared/submodels';
import { SHAPES, EFFECTS } from '../geometry';
import { Icon, Field, inputCls, labelCls, money } from '../ui';
import { strandSummary } from '../util';
import { rankCandidates } from '../../../shared/match';

export type PropDraft = PropInput & { id?: string; priceCheckedAt?: string | null };

export const blankDraft = (holidayId: string): PropDraft => ({
  holidayId, name: '', vendor: '', url: '', pixels: 50, qty: 1, price: 0, shape: 'arch', effect: 'chase', color: '#5CFFB1',
  bought: false, pixelsIncluded: false, optionLabel: '', notes: '', imageUrl: '', listedSize: '', xmodelName: '', model: null, inStock: null,
});

export const toDraft = (p: Prop): PropDraft => {
  const { createdAt: _c, updatedAt: _u, previousPrice: _p, ...rest } = p;
  return { ...rest };
};

type Field = 'name' | 'vendor' | 'price' | 'pixels' | 'imageUrl' | 'listedSize' | 'model';

const SOURCE_LABEL: Record<FieldSource, string> = {
  shopify: 'From store data',
  jsonld: 'From store data',
  meta: 'From page tags',
  text: 'Found in page text — check it',
  xmodel: 'From the xmodel',
  ai: 'AI guess — check it',
};

function SourceTag({ src }: { src?: FieldSource }) {
  if (!src) return null;
  const warn = src === 'ai' || src === 'text';
  return (
    <span className={`mt-1 flex items-center gap-1 text-[11px] leading-tight ${warn ? 'text-[#FFE08F]' : 'text-[#9BE3FF]'}`}>
      <span className={`w-1.5 h-1.5 shrink-0 rounded-full ${warn ? 'bg-[#FFD15C]' : 'bg-[#4FD1FF]'}`} />
      {SOURCE_LABEL[src]}
    </span>
  );
}

/** Field label; the "where this came from" note goes under the input so labels stay one line. */
function Labeled({ label, src, children, error }: { label: string; src?: FieldSource; children: ReactNode; error?: string }) {
  return (
    <label className="block">
      <span className={labelCls}>{label}</span>
      {children}
      <SourceTag src={src} />
      {error && <span className="block text-xs text-[#FF6B7A] mt-1">{error}</span>}
    </label>
  );
}

export function PropDrawer({ draft, holidays, strands, onClose, onSaved, onDeleted }: {
  draft: PropDraft;
  holidays: Holiday[];
  strands: StrandOption[];
  onClose: () => void;
  onSaved: (p: Prop) => void;
  onDeleted: (id: string) => void;
}) {
  const [d, setD] = useState<PropDraft>(draft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [focus, setFocus] = useState<Focus>('cycle');
  const [importError, setImportError] = useState('');
  const [busy, setBusy] = useState<null | 'save' | 'delete' | 'lookup' | 'import' | 'recheck'>(null);
  const [lookupUrl, setLookupUrl] = useState(draft.url);
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [lookupError, setLookupError] = useState('');
  const [sources, setSources] = useState<Partial<Record<Field, FieldSource>>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Store options (color, size…) chosen for this prop: option key -> value.
  const [picks, setPicks] = useState<Record<string, string>>({});
  // Model file chosen from the store's models page (when the product page has none of its own).
  const [modelUrl, setModelUrl] = useState('');
  const [modelBusy, setModelBusy] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    panel.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const set = <K extends keyof PropDraft>(k: K, v: PropDraft[K]) => {
    setD((x) => ({ ...x, [k]: v }));
    if (k in sources) setSources((s) => ({ ...s, [k as Field]: undefined }));
  };

  /** The variant matching every pick (an empty store value means "any"), once all options are picked. */
  const matchVariant = (r: LookupResult, p: Record<string, string>): LookupVariant | undefined => {
    if (r.options.some((o) => !p[o.key])) return undefined;
    return r.variants.find((v) => r.options.every((o) => !v.choices?.[o.key] || v.choices[o.key] === p[o.key]));
  };
  const pricesDiffer = (r: LookupResult) => new Set(r.variants.map((v) => v.price).filter((p) => p !== null)).size > 1;

  const applyLookup = (r: LookupResult, variant?: LookupVariant) => {
    setD((x) => {
      const n = { ...x, url: r.url };
      if (variant) {
        n.optionLabel = variant.title;
        if (variant.inStock !== undefined && variant.inStock !== null) n.inStock = variant.inStock;
        if (variant.imageUrl) n.imageUrl = variant.imageUrl;
      }
      if (r.name) n.name = r.name;
      if (r.vendor) n.vendor = r.vendor;
      if (r.imageUrl) n.imageUrl = r.imageUrl;
      if (r.listedSize) n.listedSize = r.listedSize;
      if (r.inStock !== undefined && !variant) n.inStock = r.inStock;
      // When the options change the price, wait for a pick instead of guessing the cheapest one.
      const price = variant ? variant.price : pricesDiffer(r) ? null : r.price;
      const pixels = variant?.pixels ?? r.pixels;
      if (price !== undefined && price !== null) n.price = price;
      if (pixels !== undefined && pixels !== null) n.pixels = pixels;
      if (r.model) {
        n.model = r.model;
        n.xmodelName = r.model.file;
      }
      return n;
    });
    const src: Partial<Record<Field, FieldSource>> = {};
    for (const k of ['name', 'vendor', 'price', 'pixels', 'imageUrl', 'listedSize', 'model'] as Field[]) if (r.sources[k]) src[k] = r.sources[k];
    if (variant?.pixels) src.pixels = 'shopify';
    if (variant?.price !== undefined && variant?.price !== null) src.price = 'shopify';
    setSources(src);
    if (r.model) setFocus('cycle');
  };

  const runLookup = async () => {
    const url = lookupUrl.trim();
    if (!url) return;
    setBusy('lookup');
    setLookupError('');
    setLookup(null);
    try {
      const r = await api.lookup(url);
      setLookup(r);
      // Pre-pick options that have only one choice, and the saved choice when re-reading a known prop.
      const saved = r.variants.find((v) => v.title.toLowerCase() === d.optionLabel.toLowerCase());
      const start: Record<string, string> = {};
      for (const o of r.options) start[o.key] = saved?.choices?.[o.key] || (o.values.length === 1 ? o.values[0].value : '');
      setPicks(start);
      setModelUrl('');
      const first = saved ?? (r.options.length ? matchVariant(r, start) : undefined);
      applyLookup(r, first);
      if (first && !r.model) autoModel(r, r.name ?? d.name, first.title, first.pixels);
    } catch (e) {
      setLookupError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const importFile = async (f: File) => {
    setBusy('import');
    setImportError('');
    try {
      const models = await api.parseXModel(f);
      const m = models[0];
      setD((x) => ({ ...x, model: m, xmodelName: m.file, pixels: nodeCount(m), name: x.name || m.name.replace(/[_-]+/g, ' ') }));
      setSources((s) => ({ ...s, model: 'xmodel', pixels: 'xmodel' }));
      setFocus('cycle');
      if (models.length > 1) setImportError(`The zip had ${models.length} models; using "${m.name}".`);
    } catch (e) {
      setImportError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const loadCandidate = async (url: string, name: string) => {
    if (!url) return;
    setModelUrl(url);
    setModelBusy(true);
    setImportError('');
    try {
      const [m] = await api.fetchModel(url, name);
      setD((x) => ({ ...x, model: m, xmodelName: m.file }));
      setSources((s) => ({ ...s, model: 'xmodel' }));
      setFocus('cycle');
    } catch (e) {
      setImportError(`Couldn't load that file: ${(e as Error).message}`);
    } finally {
      setModelBusy(false);
    }
  };

  /** After options are picked, load the models-page file that best fits the name, size and node count. */
  const autoModel = (r: LookupResult, name: string, optionLabel: string, pixels: number | null) => {
    if (!r.modelCandidates.length) return;
    const ranked = rankCandidates(r.modelCandidates, name, optionLabel, pixels ?? undefined);
    const best = ranked[0];
    if (best && (ranked.length === 1 || best.score > ranked[1].score) && best.url !== modelUrl) loadCandidate(best.url, name);
  };

  const pick = (r: LookupResult, key: string, value: string) => {
    const next = { ...picks, [key]: value };
    setPicks(next);
    const v = matchVariant(r, next);
    if (v) {
      applyLookup(r, v);
      autoModel(r, d.name || r.name || '', v.title, v.pixels);
    }
    else if (!r.variants.length && r.options.every((o) => next[o.key])) {
      // The store lists options but not their prices; still remember what was picked.
      set('optionLabel', r.options.map((o) => o.values.find((x) => x.value === next[o.key])?.label ?? next[o.key]).join(' · '));
    }
  };
  const unpicked = lookup ? lookup.options.filter((o) => !picks[o.key]) : [];
  const picked = lookup && lookup.options.length ? matchVariant(lookup, picks) : undefined;

  const save = async () => {
    const e: Record<string, string> = {};
    if (!d.name.trim()) e.name = 'Give the prop a name.';
    if (!(d.pixels >= 0)) e.pixels = 'Pixel count can’t be negative.';
    if (!(d.qty >= 1)) e.qty = 'Quantity must be at least 1.';
    if (d.url && !/^https?:\/\//i.test(d.url)) e.url = 'Link should start with http:// or https://';
    if (unpicked.length) e.options = `Pick which ${unpicked.map((o) => o.name.toLowerCase()).join(' and ')} you're buying.`;
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy('save');
    try {
      onSaved(d.id ? await api.updateProp(d.id, d) : await api.createProp(d));
    } catch (err) {
      setErrors({ form: (err as Error).message });
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!d.id) return;
    setBusy('delete');
    try {
      await api.deleteProp(d.id);
      onDeleted(d.id);
    } catch (err) {
      setErrors({ form: (err as Error).message });
      setBusy(null);
    }
  };

  const recheck = async () => {
    if (!d.id) return;
    setBusy('recheck');
    try {
      const p = await api.recheck(d.id);
      setD((x) => ({ ...x, price: p.price, inStock: p.inStock, priceCheckedAt: p.priceCheckedAt }));
    } catch (err) {
      setErrors({ url: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const plan = planStrands(d.pixelsIncluded ? 0 : d.pixels, strands);
  const btn = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]';

  return (
    <div className="fixed inset-0 z-40 flex justify-end lsl-fade" role="dialog" aria-modal="true" aria-label={d.id ? 'Edit prop' : 'Add prop'}>
      <button className="absolute inset-0 bg-black/60 cursor-default" aria-label="Close" onClick={onClose} />
      <div ref={panel} tabIndex={-1} className="lsl-drawer-enter relative w-full max-w-md h-full overflow-y-auto bg-[var(--surface)] border-l border-[var(--border)] p-6 flex flex-col gap-5 outline-none">
        <div className="flex items-center justify-between">
          <h2 className="lsl-display text-2xl font-bold">{d.id ? 'Edit prop' : 'Add prop'}</h2>
          <button onClick={onClose} aria-label="Close" className={`p-2 rounded-md text-[#8A93A6] hover:text-[#F2F4F8] hover:bg-[var(--surface-2)] ${btn}`}>{Icon.x}</button>
        </div>

        {/* From link */}
        <form className="shrink-0 rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3" onSubmit={(e) => { e.preventDefault(); runLookup(); }}>
          <label htmlFor="lookup-url" className={labelCls}>Fill in from a product link</label>
          <div className="flex gap-2">
            <input id="lookup-url" type="url" inputMode="url" className={inputCls} value={lookupUrl} onChange={(e) => setLookupUrl(e.target.value)} placeholder="https://store.example.com/product/…" />
            <button type="submit" disabled={busy === 'lookup' || !lookupUrl.trim()}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-[#0B0D12] disabled:opacity-50 ${btn}`} style={{ background: 'var(--accent)' }}>
              {busy === 'lookup' ? <span className="lsl-spin inline-block w-3.5 h-3.5 rounded-full border-2 border-[#0B0D12] border-t-transparent" /> : Icon.link}
              {busy === 'lookup' ? 'Reading…' : 'Fill in'}
            </button>
          </div>
          {lookupError && <p role="alert" className="text-xs text-[#FF6B7A] mt-2">{lookupError}</p>}
          {lookup && (
            <div className="mt-2.5 text-xs text-[#C9D0DD] space-y-1.5" role="status">
              <p>
                Filled {Object.keys(lookup.sources).length} field{Object.keys(lookup.sources).length === 1 ? '' : 's'}.
                {lookup.model
                  ? ' Loaded the xmodel.'
                  : lookup.modelCandidates.length
                    ? lookup.options.length
                      ? ` Found ${lookup.modelCandidates.length} possible file${lookup.modelCandidates.length === 1 ? '' : 's'} on the store's models page; the match loads when you pick options.`
                      : ` Found possible files on the store's models page; pick the right one below.`
                    : lookup.xmodelLinks.length
                      ? ` Found a model link but couldn't load it${lookup.modelError ? ` (${lookup.modelError})` : ''}.`
                      : ' No xmodel found for it.'}
                {' '}Check anything marked in yellow.
              </p>
              {lookup.warnings.map((w) => <p key={w} className="text-[#FFE08F]">{w}</p>)}
            </div>
          )}
        </form>

        {lookup && lookup.options.length > 0 && (
          <fieldset className={`shrink-0 rounded-xl border p-3 ${unpicked.length ? 'border-[var(--accent)]' : 'border-[var(--border)]'} bg-[var(--inset)]`}>
            <legend className="px-1 text-xs font-semibold" style={{ color: unpicked.length ? 'var(--accent)' : '#8A93A6' }}>
              {unpicked.length ? 'This prop comes in options. Which one are you buying?' : 'Your options'}
            </legend>
            <div className="grid gap-3 grid-cols-2">
              {lookup.options.map((o) => (
                <label key={o.key} className="block">
                  <span className={labelCls}>{o.name}</span>
                  <select className={inputCls} value={picks[o.key] ?? ''} onChange={(e) => pick(lookup, o.key, e.target.value)}>
                    <option value="">Choose…</option>
                    {o.values.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <p className="lsl-mono text-[11px] mt-2.5 text-[#8A93A6]" role="status">
              {unpicked.length
                ? lookup.variants.length
                  ? `Prices: ${[...new Set(lookup.variants.map((v) => v.price).filter((p): p is number => p !== null))].sort((a, b) => a - b).map((p) => money(p)).join(', ')}`
                  : 'Pick each option to save which one you want.'
                : picked
                  ? `${picked.title}${picked.price !== null ? ` · ${money(picked.price)}` : ''}${picked.inStock === false ? ' · out of stock' : ''}${picked.pixels ? ` · ${picked.pixels} px` : ''}`
                  : lookup.variants.length ? 'The store doesn’t sell that combination.' : d.optionLabel}
            </p>
            {errors.options && <p role="alert" className="text-xs text-[#FF6B7A] mt-1.5">{errors.options}</p>}
          </fieldset>
        )}

        <div className={`relative shrink-0 ${d.model ? 'aspect-[4/3]' : 'aspect-[16/9]'} rounded-xl border border-[var(--border)] bg-[radial-gradient(ellipse_at_center,var(--stage-center)_0%,var(--stage-edge)_75%)] overflow-hidden`}>
          <PixelPreview shape={d.shape} effect={d.effect} color={d.color} pixels={d.pixels} model={d.model} focus={focus} />
          {d.imageUrl && <img src={d.imageUrl} alt="Product photo" referrerPolicy="no-referrer" className="absolute top-3 right-3 w-14 h-14 rounded-md object-cover border border-[var(--border)]" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />}
        </div>

        {d.model && d.model.subs.length > 0 && (
          <SubmodelPicker model={d.model} focus={focus} setFocus={setFocus} btn={btn} labelCls={labelCls} />
        )}

        <Labeled label="Name" src={sources.name} error={errors.name}>
          <input className={inputCls} value={d.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Pixel Spider" />
        </Labeled>
        {(d.optionLabel || (lookup && lookup.options.length > 0)) && (
          <label className="block -mt-2">
            <span className={labelCls}>Option</span>
            <input className={inputCls} value={d.optionLabel} onChange={(e) => set('optionLabel', e.target.value)} placeholder="e.g. Black · 36 inch" />
          </label>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Labeled label="Vendor" src={sources.vendor}>
            <input className={inputCls} value={d.vendor} onChange={(e) => set('vendor', e.target.value)} placeholder="Store name" />
          </Labeled>
          <Field label="Category">
            <select className={inputCls} value={d.holidayId} onChange={(e) => set('holidayId', e.target.value)}>
              {holidays.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Buy link" error={errors.url}>
          <div className="flex gap-2">
            <input className={inputCls} value={d.url} onChange={(e) => set('url', e.target.value)} placeholder="https://" />
            {/^https?:\/\//i.test(d.url) && (
              <a href={d.url} target="_blank" rel="noopener noreferrer" title="Open the store page"
                className={`shrink-0 inline-flex items-center gap-1.5 px-3 rounded-lg text-sm font-semibold text-[#0B0D12] hover:brightness-110 ${btn}`} style={{ background: 'var(--accent)' }}>
                {Icon.cart} Buy
              </a>
            )}
            {d.id && d.url && (
              <button type="button" onClick={recheck} disabled={busy === 'recheck'} title="Check the price and stock now"
                className={`shrink-0 px-3 rounded-lg border border-[var(--border)] text-[#C9D0DD] hover:text-[#F2F4F8] disabled:opacity-50 ${btn}`}>
                <span className={busy === 'recheck' ? 'lsl-spin inline-block' : ''}>{Icon.refresh}</span>
              </button>
            )}
          </div>
          {(d.priceCheckedAt || d.inStock === false) && (
            <span className="block text-xs text-[#8A93A6] mt-1">
              {d.inStock === false ? 'Out of stock. ' : ''}{d.priceCheckedAt ? `Price checked ${new Date(d.priceCheckedAt).toLocaleDateString()}.` : ''}
            </span>
          )}
        </Field>
        <div className="grid grid-cols-3 gap-3 items-start">
          <Labeled label="Pixels each" src={sources.pixels} error={errors.pixels}>
            <input type="number" min={0} className={`${inputCls} lsl-mono`} value={Number.isFinite(d.pixels) ? d.pixels : ''} onChange={(e) => set('pixels', Number(e.target.value))} />
          </Labeled>
          <Field label="Qty" error={errors.qty}>
            <input type="number" min={1} className={`${inputCls} lsl-mono`} value={d.qty || ''} onChange={(e) => set('qty', Number(e.target.value))} />
          </Field>
          <Labeled label="Price each" src={sources.price}>
            <input type="number" min={0} step="0.01" className={`${inputCls} lsl-mono`} value={d.price || ''} onChange={(e) => set('price', Number(e.target.value))} placeholder="0" />
          </Labeled>
        </div>
        <div className="-mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-2 text-[#C9D0DD]">
            <input type="checkbox" className="w-4 h-4" checked={d.pixelsIncluded} onChange={(e) => set('pixelsIncluded', e.target.checked)} /> Comes with pixels
          </label>
          <span className="lsl-mono text-[#8A93A6]">
            {d.pixelsIncluded ? 'No strands needed' : strandSummary(plan.strands, strands, Math.max(1, d.qty)) || 'Set strand sizes in Pixel pricing'}
            {!d.pixelsIncluded && plan.cost > 0 ? ` · ${money(plan.cost * Math.max(1, d.qty))}` : ''}
          </span>
        </div>
        {sources.listedSize || d.listedSize ? (
          <Labeled label="Listed size" src={sources.listedSize}>
            <input className={inputCls} value={d.listedSize} onChange={(e) => set('listedSize', e.target.value)} />
          </Labeled>
        ) : null}

        <div>
          <span className={labelCls}>xmodel</span>
          {d.model ? (
            <div className="flex items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 py-2.5">
              <span className="text-[#8A93A6]">{Icon.file}</span>
              <div className="min-w-0 flex-1">
                <p className="lsl-mono text-sm truncate">{d.xmodelName || d.model.file}</p>
                <p className="text-xs text-[#8A93A6]">{nodeCount(d.model)} nodes · {d.model.subs.length} submodels{d.model.widthIn && d.model.heightIn ? ` · ${d.model.widthIn}" × ${d.model.heightIn}"` : ''}</p>
              </div>
              <button type="button" onClick={() => { set('model', null); set('xmodelName', ''); }} className={`text-xs text-[#8A93A6] hover:text-[#FF6B7A] px-2 py-1 rounded ${btn}`}>Remove</button>
            </div>
          ) : (
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--inset)] px-3 py-4 text-sm text-[#C9D0DD] hover:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]">
              {busy === 'import' ? 'Reading file…' : <>{Icon.plus} Import .xmodel or .zip</>}
              <input type="file" accept=".xmodel,.xml,.zip" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f); }} />
            </label>
          )}
          <SourceTag src={sources.model} />
          {lookup && lookup.modelCandidates.length > 0 && (
            <label className="block mt-2">
              <span className="block text-xs text-[#8A93A6] mb-1">
                From the store’s models page{modelBusy ? ' — loading…' : ''}
                {lookup.modelPage && <> (<a href={lookup.modelPage} target="_blank" rel="noopener noreferrer" className="underline">open it</a>)</>}
              </span>
              <select className={inputCls} value={modelUrl} disabled={modelBusy} onChange={(e) => loadCandidate(e.target.value, d.name)}>
                <option value="">{d.model ? 'Pick a different file…' : 'Pick the file for this prop…'}</option>
                {rankCandidates(lookup.modelCandidates, d.name, d.optionLabel, d.pixels).concat(
                  lookup.modelCandidates.filter((c) => !rankCandidates([c], d.name, d.optionLabel, d.pixels).length).map((c) => ({ ...c, score: 0 })),
                ).map((c) => <option key={c.url} value={c.url}>{c.label.slice(0, 90)}</option>)}
              </select>
            </label>
          )}
          {importError && <span className="block text-xs text-[#FFE08F] mt-1">{importError}</span>}
        </div>

        <div className="grid grid-cols-[1fr_1fr_auto] gap-3 items-end">
          <Field label={d.model ? 'Fallback shape' : 'Preview shape'}>
            <select className={inputCls} value={d.shape} onChange={(e) => set('shape', e.target.value as PropDraft['shape'])}>
              {SHAPES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </Field>
          <Field label="Animation">
            <select className={inputCls} value={d.effect} onChange={(e) => set('effect', e.target.value as PropDraft['effect'])}>
              {EFFECTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </Field>
          <Field label="Color"><input type="color" value={d.color} onChange={(e) => set('color', e.target.value.toUpperCase())} className="h-[38px] w-12 rounded-lg bg-[var(--inset)] border border-[var(--border)] p-1 cursor-pointer" /></Field>
        </div>
        <Field label="Notes"><textarea rows={3} className={inputCls} value={d.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Mounting, where it goes, etc." /></Field>
        <label className="inline-flex items-center gap-2 text-sm text-[#C9D0DD]"><input type="checkbox" checked={d.bought} onChange={(e) => set('bought', e.target.checked)} className="w-4 h-4" /> Already bought</label>

        {errors.form && <p role="alert" className="text-sm text-[#FF6B7A]">{errors.form}</p>}
        <div className="mt-auto flex items-center gap-2 pt-4 border-t border-[var(--border)]">
          {d.id && (confirmDelete ? (
            <button type="button" onClick={remove} disabled={busy === 'delete'} className={`px-3 py-2 text-sm rounded-lg bg-[#FF3B4E]/15 text-[#FF6B7A] ${btn}`}>Delete for good?</button>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} className={`px-3 py-2 text-sm rounded-lg text-[#FF6B7A] hover:bg-[#FF3B4E]/10 ${btn}`}>Delete</button>
          ))}
          <button type="button" onClick={onClose} className={`ml-auto px-4 py-2 text-sm rounded-lg text-[#C9D0DD] hover:bg-[var(--surface-2)] ${btn}`}>Cancel</button>
          <button type="button" onClick={save} disabled={busy === 'save'} className={`px-4 py-2 text-sm font-semibold rounded-lg text-[#0B0D12] hover:brightness-110 disabled:opacity-60 ${btn}`} style={{ background: 'var(--accent)' }}>
            {busy === 'save' ? 'Saving…' : d.id ? 'Save changes' : 'Add to list'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Submodels grouped into families, effect sets and singles, with search; picks what the preview shows. */
function SubmodelPicker({ model, focus, setFocus, btn, labelCls }: {
  model: NonNullable<PropDraft['model']>; focus: Focus; setFocus: (f: Focus) => void; btn: string; labelCls: string;
}) {
  const subs = model.subs;
  const groups = useMemo(() => groupSubmodels(subs), [subs]);
  const groupOf = useMemo(() => {
    const m = new Map<number, number>();
    groups.forEach((g, gi) => { g.members.forEach((i) => m.set(i, gi)); if (g.parent !== undefined) m.set(g.parent, gi); });
    return m;
  }, [groups]);
  const [query, setQuery] = useState('');
  const size = (i: number) => subs[i].lines.reduce((s2, l) => s2 + l.length, 0);
  const selectedGroup = typeof focus === 'object' ? focus.group : typeof focus === 'number' ? groupOf.get(focus) ?? -1 : -1;
  const open = selectedGroup >= 0 && groups[selectedGroup]?.kind !== 'single' ? groups[selectedGroup] : null;
  const chip = (active: boolean) => `inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs border transition ${btn} ${active ? 'bg-[var(--border)] text-[#F2F4F8] border-[var(--border-strong)]' : 'border-[var(--border)] text-[#C9D0DD] hover:border-[var(--border-strong)]'}`;
  const rainbow = 'conic-gradient(from 20deg, hsl(20 95% 62%), hsl(120 95% 62%), hsl(220 95% 62%), hsl(320 95% 62%), hsl(20 95% 62%))';
  const q = query.trim().toLowerCase();
  const matches = q ? subs.map((sm, i) => ({ sm, i })).filter(({ sm }) => sm.name.toLowerCase().includes(q)) : [];

  const members = open && (
    <div className="mt-2 rounded-lg border border-[var(--border)] p-2.5">
      <p className="lsl-mono text-[10px] uppercase tracking-wider text-[#5D6577] mb-1.5">{open.label} · pick one</p>
      <div className="flex flex-wrap gap-1 max-h-40 overflow-y-auto">
        <button type="button" onClick={() => setFocus({ group: selectedGroup })} aria-pressed={typeof focus === 'object'} className={chip(typeof focus === 'object')}>All, in order</button>
        {open.parent !== undefined && (
          <button type="button" onClick={() => setFocus(open.parent!)} aria-pressed={focus === open.parent} className={chip(focus === open.parent)}>Whole effect</button>
        )}
        {open.members.map((i) => (
          <button key={i} type="button" onClick={() => setFocus(i)} aria-pressed={focus === i} className={chip(focus === i)}>{subs[i].name}</button>
        ))}
      </div>
    </div>
  );
  const section = (title: string, kind: SubGroup['kind']) => {
    const list = groups.map((g, gi) => ({ g, gi })).filter(({ g }) => g.kind === kind);
    if (!list.length) return null;
    return (
      <div className="mt-3">
        <p className="lsl-mono text-[10px] uppercase tracking-wider text-[#5D6577] mb-1.5">{title} <span className="normal-case">({list.length})</span></p>
        <div className="flex flex-wrap gap-1.5">
          {list.map(({ g, gi }) => {
            const active = kind === 'single' ? focus === g.members[0] : selectedGroup === gi;
            return (
              <button key={gi} type="button" aria-pressed={active}
                onClick={() => setFocus(kind === 'single' ? g.members[0] : { group: gi })} className={chip(active)}>
                <span className="w-2 h-2 rounded-full" style={{ background: kind === 'single' ? subColor(g.members[0]) : rainbow }} />
                {g.label}
                <span className="lsl-mono text-[#5D6577]">{kind === 'single' ? size(g.members[0]) : groupCount(g)}</span>
              </button>
            );
          })}
        </div>
        {open?.kind === kind && members}
      </div>
    );
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-2">
        <p className={`${labelCls} !mb-0`}>Submodels <span className="lsl-mono text-[#5D6577]">({subs.length}{groups.length < subs.length ? ` in ${groups.length} groups` : ''})</span></p>
        {subs.length > 12 && (
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search submodels" aria-label="Search submodels"
            className="w-40 rounded-md border border-[var(--border)] bg-transparent px-2 py-1 text-xs text-[#F2F4F8] placeholder:text-[#5D6577] focus:outline-none focus:border-[var(--border-strong)]" />
        )}
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Preview">
        {(['cycle', 'all'] as const).map((f) => (
          <button key={f} type="button" onClick={() => setFocus(f)} aria-pressed={focus === f}
            className={`px-2.5 py-1 rounded-md text-xs border transition ${btn} ${focus === f ? 'bg-[#F2F4F8] text-[#0B0D12] border-transparent' : 'border-[var(--border)] text-[#C9D0DD] hover:border-[var(--border-strong)]'}`}>
            {f === 'cycle' ? 'Auto cycle' : 'Whole model'}
          </button>
        ))}
      </div>

      {q ? (
        <div className="mt-3">
          <p className="lsl-mono text-[10px] uppercase tracking-wider text-[#5D6577] mb-1.5">{matches.length} match{matches.length === 1 ? '' : 'es'}</p>
          <div className="flex flex-wrap gap-1.5">
            {matches.slice(0, 150).map(({ sm, i }) => (
              <button key={i} type="button" onClick={() => setFocus(i)} aria-pressed={focus === i} className={chip(focus === i)}>
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: subColor(i) }} />{sm.name}<span className="lsl-mono text-[#5D6577]">{size(i)}</span>
              </button>
            ))}
            {matches.length > 150 && <span className="text-xs text-[#5D6577] self-center">…and {matches.length - 150} more</span>}
          </div>
        </div>
      ) : (
        <>
          {section('Families', 'series')}
          {section('Effect sets', 'set')}
          {section('Individual', 'single')}
        </>
      )}
    </div>
  );
}
