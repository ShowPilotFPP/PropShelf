import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { Prop } from '../../shared/types';
import { addPlans, planStrands } from '../../shared/pixels';
import { api, ApiError, type Me, type State } from './api';
import { THEMES, Ambience, LightString } from './themes';
import { PixelPreview } from './preview';
import { Icon, fmt, money, inputCls, Stat, Progress } from './ui';
import { strandSummary, localGet, localSet } from './util';
import { PropDrawer, blankDraft, toDraft, type PropDraft } from './components/PropDrawer';
import { ManageHolidays } from './components/ManageHolidays';
import { PixelPricing } from './components/PixelPricing';
import { AccountDialog } from './components/AccountDialog';
import { UpdateNotice } from './components/UpdateNotice';
import { groupSubmodels } from '../../shared/submodels';

export function Shelf({ me, onSignedOut }: { me: Me; onSignedOut: () => void }) {
  const [state, setState] = useState<State | null>(null);
  const [loadError, setLoadError] = useState('');
  const [active, setActive] = useState<string>(() => localGet('propshelf.tab') ?? '');
  const [filter, setFilter] = useState<'all' | 'todo' | 'bought'>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'name' | 'pixels' | 'price'>('pixels');
  const [editing, setEditing] = useState<PropDraft | null>(null);
  const [dialog, setDialog] = useState<null | 'categories' | 'pixels' | 'account'>(null);
  const [toast, setToast] = useState('');
  // After a Buy click, offer to mark that prop bought (the store opens in a new tab).
  const [boughtPrompt, setBoughtPrompt] = useState<Prop | null>(null);

  const load = useCallback(() => {
    api.state().then(setState).catch((e: Error) => {
      if (e instanceof ApiError && e.status === 401) onSignedOut();
      else setLoadError(e.message);
    });
  }, [onSignedOut]);
  useEffect(load, [load]);
  useEffect(() => { if (active) localSet('propshelf.tab', active); }, [active]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { if (!boughtPrompt) return; const t = setTimeout(() => setBoughtPrompt(null), 20000); return () => clearTimeout(t); }, [boughtPrompt]);

  const holidays = state?.holidays ?? [];
  const props = state?.props ?? [];
  const strands = state?.strands ?? [];
  const holiday = holidays.find(h => h.id === active) ?? holidays[0];
  const accent = holiday?.accent ?? '#5CFFB1';
  const theme = THEMES[holiday?.theme ?? 'night'];

  const inHoliday = props.filter(p => p.holidayId === holiday?.id);
  const visible = inHoliday
    .filter(p => (filter === 'all' ? true : filter === 'todo' ? !p.bought : p.bought))
    .filter(p => `${p.name} ${p.vendor} ${p.notes}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'pixels' ? b.pixels * b.qty - a.pixels * a.qty : b.price * b.qty - a.price * a.qty);

  const plans = useMemo(() => new Map(props.map(p => [p.id, planStrands(p.pixelsIncluded ? 0 : p.pixels, strands)])), [props, strands]);

  const stats = useMemo(() => {
    const todo = inHoliday.filter(p => !p.bought);
    const pixelPlan = addPlans(todo.map(p => ({ plan: plans.get(p.id)!, qty: p.qty })));
    const propCost = todo.reduce((s, p) => s + p.price * p.qty, 0);
    return {
      totalPixels: inHoliday.reduce((s, p) => s + p.pixels * p.qty, 0),
      pixelsToBuy: todo.filter(p => !p.pixelsIncluded).reduce((s, p) => s + p.pixels * p.qty, 0),
      propCost,
      pixelCost: pixelPlan.cost,
      pixelPlan,
      bought: inHoliday.length - todo.length,
      count: inHoliday.length,
      xmodels: inHoliday.filter(p => p.model).length,
      missingPrices: todo.some(p => !p.price) || (pixelPlan.covered > 0 && strands.some(s => (pixelPlan.strands[s.id] ?? 0) > 0 && !s.price)),
    };
  }, [inHoliday, plans, strands]);

  const replaceProp = (p: Prop) => setState(s => s && ({ ...s, props: s.props.some(x => x.id === p.id) ? s.props.map(x => (x.id === p.id ? p : x)) : [...s.props, p] }));
  const toggleBought = async (p: Prop) => {
    replaceProp({ ...p, bought: !p.bought });
    try { replaceProp(await api.setBought(p.id, !p.bought)); } catch (e) { replaceProp(p); setToast((e as Error).message); }
  };
  const addProp = () => holiday && setEditing(blankDraft(holiday.id));

  if (!state) {
    return (
      <div className="lsl-root min-h-screen grid place-items-center text-[#C9D0DD]" style={{ background: THEMES.night.backdrop }}>
        {loadError ? <p role="alert">{loadError} <button className="underline" onClick={load}>Try again</button></p> : <p className="lsl-mono text-sm">Loading your shelf…</p>}
      </div>
    );
  }

  return (
    <div className="lsl-root lsl-themed relative min-h-screen w-full text-[#F2F4F8]" style={{ ...theme.vars, ['--accent' as string]: accent, ['--second' as string]: theme.second, background: theme.backdrop } as CSSProperties}>
      <Ambience key={theme.particles} kind={theme.particles} accent={accent} second={theme.second} />
      <LightString colors={theme.bulbs} />
      <div className="relative z-10 mx-auto w-full max-w-[1320px] px-5 sm:px-8 pt-14 pb-10">
        {/* header */}
        <header className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="lsl-display text-sm font-semibold" style={{ color: accent }}>PropShelf</p>
            <h1 className="lsl-display text-4xl sm:text-5xl font-bold tracking-tight mt-2" style={{ textShadow: `0 0 32px color-mix(in srgb, ${accent} 35%, transparent)` }}>{holiday?.name ?? ''} Prop List</h1>
          </div>
          <div className="flex items-center gap-2">
            <label className="relative flex-1 sm:flex-none">
              <span className="sr-only">Search props</span>
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8A93A6]">{Icon.search}</span>
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search props, vendors…" className={`${inputCls} pl-9 w-full sm:w-64`} />
            </label>
            <button
              onClick={addProp}
              className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-[#0B0D12] transition hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] focus-visible:ring-[var(--accent)]"
              style={{ background: accent }}
            >{Icon.plus} Add prop</button>
            <button onClick={() => setDialog('account')} aria-label="Account and settings" className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)]/70 text-[#C9D0DD] hover:text-[#F2F4F8] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">{Icon.user}</button>
          </div>
        </header>
        {me.role === 'admin' && <UpdateNotice accent={accent} />}

        {/* holiday tabs */}
        <nav className="mt-8 flex items-center gap-1 border-b border-[var(--border)]" aria-label="Holidays">
          {holidays.map(h => {
            const on = h.id === holiday?.id;
            const count = props.filter(p => p.holidayId === h.id).length;
            return (
              <button key={h.id} onClick={() => setActive(h.id)}
                className={`relative px-4 py-3 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-t-md ${on ? 'text-[#F2F4F8]' : 'text-[#8A93A6] hover:text-[#F2F4F8]'}`}>
                <span className="inline-flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full" style={{ background: h.accent, boxShadow: on ? `0 0 10px ${h.accent}` : 'none' }} />
                  {h.name}
                  <span className="lsl-mono text-xs text-[#8A93A6]">{count}</span>
                </span>
                {on && <span className="absolute left-2 right-2 -bottom-px h-0.5 rounded" style={{ background: h.accent }} />}
              </button>
            );
          })}
          <button onClick={() => setDialog('categories')} className="ml-auto inline-flex items-center gap-1.5 px-3 py-2 text-sm text-[#8A93A6] hover:text-[#F2F4F8] rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
            {Icon.gear} Edit categories
          </button>
        </nav>

        {/* stats */}
        <section className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-px rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--border)]">
          <Stat label="Pixels still to buy" value={fmt(stats.pixelsToBuy)} accent={accent} big
            sub={<>
              <span className="block">{strandSummary(stats.pixelPlan.strands, strands) || `${fmt(stats.totalPixels)} total in ${holiday?.name ?? ''}`}</span>
              <span className="flex flex-wrap gap-x-3 gap-y-1">
                <button onClick={() => setDialog('pixels')} className="underline decoration-dotted hover:text-[#F2F4F8]">Pixel pricing</button>
                {strands.filter(o => o.url && (stats.pixelPlan.strands[o.id] ?? 0) > 0).map(o => (
                  <a key={o.id} href={o.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-[#F2F4F8]" style={{ color: accent }}>
                    Buy {o.count}ct{o.vendor ? ` at ${o.vendor}` : ''} {Icon.ext}
                  </a>
                ))}
              </span>
            </>} />
          <Stat label="Still to spend" value={money(stats.propCost + stats.pixelCost) === '—' ? '$0' : money(stats.propCost + stats.pixelCost)}
            sub={<>
              <span className="block">Props {money(stats.propCost) === '—' ? '$0' : money(stats.propCost)} · Pixels {money(stats.pixelCost) === '—' ? '$0' : money(stats.pixelCost)}</span>
              {stats.missingPrices && <button onClick={() => setDialog('pixels')} className="underline decoration-dotted hover:text-[#F2F4F8]">Some prices are missing</button>}
            </>} />
          <Stat label="Props bought" value={`${stats.bought} / ${stats.count}`} sub={<Progress value={stats.count ? stats.bought / stats.count : 0} accent={accent} />} />
          <Stat label="xmodels loaded" value={`${stats.xmodels} / ${stats.count}`} sub="Props with a real layout preview" />
        </section>

        {/* toolbar */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-[var(--border)] p-1 bg-[var(--surface)]" role="group" aria-label="Filter">
            {(['all', 'todo', 'bought'] as const).map(f => (
              <button key={f} onClick={() => setFilter(f)}
                className={`px-3 py-1.5 text-sm rounded-md transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${filter === f ? 'bg-[var(--border)] text-[#F2F4F8]' : 'text-[#8A93A6] hover:text-[#F2F4F8]'}`}>
                {f === 'all' ? 'All' : f === 'todo' ? 'To buy' : 'Bought'}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm text-[#8A93A6] whitespace-nowrap">
            Sort by
            <select value={sort} onChange={e => setSort(e.target.value as typeof sort)} className={`${inputCls} w-auto py-1.5`}>
              <option value="pixels">Most pixels</option>
              <option value="price">Highest cost</option>
              <option value="name">Name</option>
            </select>
          </label>
        </div>

        {/* grid */}
        {visible.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-[var(--border)] py-20 text-center lsl-fade">
            <p className="lsl-display text-xl font-semibold">{inHoliday.length === 0 ? `No ${holiday?.name} props yet` : 'Nothing matches'}</p>
            <p className="text-sm text-[#8A93A6] mt-2">{inHoliday.length === 0 ? 'Add the first prop you want to buy for this show.' : 'Try another filter or search.'}</p>
            {inHoliday.length === 0 && (
              <button onClick={addProp} className="mt-5 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-[#0B0D12]" style={{ background: accent }}>{Icon.plus} Add prop</button>
            )}
          </div>
        ) : (
          <div className="mt-5 grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visible.map(p => (
              <article key={p.id} className={`lsl-card group rounded-xl border border-[var(--border)] bg-[var(--surface)]/90 backdrop-blur-sm overflow-hidden flex flex-col ${p.bought ? 'opacity-70' : ''}`}>
                <div className="relative aspect-[4/3] bg-[radial-gradient(ellipse_at_center,var(--stage-center)_0%,var(--stage-edge)_75%)]">
                  <PixelPreview shape={p.shape} effect={p.effect} color={p.color} pixels={p.pixels} dim={p.bought} model={p.model} focus="cycle" />
                  <div className="absolute top-3 left-3 flex gap-1.5">
                    {p.model ? (
                      <>
                        <span className="lsl-mono inline-flex items-center gap-1 rounded-md bg-[var(--bg)]/80 border border-[var(--border)] px-2 py-1 text-[11px] text-[#C9D0DD]" title={p.xmodelName}>{Icon.file} xmodel</span>
                        {p.model && p.model.subs.length > 0 && (
                          <span className="lsl-mono rounded-md bg-[var(--bg)]/80 border border-[var(--border)] px-2 py-1 text-[11px]" style={{ color: accent }}>{p.model.subs.length} submodels{(() => { const n = groupSubmodels(p.model.subs).length; return n <= p.model.subs.length * 0.8 ? ` · ${n} groups` : ''; })()}</span>
                        )}
                      </>
                    ) : (
                      <span className="lsl-mono rounded-md bg-[var(--bg)]/80 border border-dashed border-[var(--border-strong)] px-2 py-1 text-[11px] text-[#8A93A6]">no xmodel</span>
                    )}
                  </div>
                  {p.imageUrl && !p.bought && <img src={p.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="absolute top-3 right-3 w-11 h-11 rounded-md object-cover border border-[var(--border)] opacity-90" onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />}
                  {p.bought && <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-[#0B0D12]" style={{ background: accent }}>{Icon.check} Bought</span>}
                </div>
                <div className="p-4 flex flex-col gap-3 flex-1">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <h3 className="lsl-display font-semibold text-lg leading-tight truncate">{p.name}</h3>
                      {p.optionLabel && <p className="text-xs text-[#C9D0DD] truncate mt-0.5">{p.optionLabel}</p>}
                      {p.url ? (
                        <a href={p.url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm text-[#8A93A6] hover:text-[var(--accent)] focus:outline-none focus-visible:underline">
                          {p.vendor || 'Buy link'} {Icon.ext}
                        </a>
                      ) : (
                        <p className="mt-1 text-sm text-[#8A93A6] truncate">{p.vendor || 'No vendor yet'}</p>
                      )}
                    </div>
                    <button onClick={() => setEditing(toDraft(p))} aria-label={`Edit ${p.name}`} className="shrink-0 p-2 -m-1 rounded-md text-[#8A93A6] hover:text-[#F2F4F8] hover:bg-[var(--surface-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">{Icon.edit}</button>
                  </div>

                  <dl className="lsl-mono grid grid-cols-3 gap-2 text-center rounded-lg bg-[var(--inset)] border border-[var(--inset-border)] py-2.5">
                    <div><dt className="text-[10px] uppercase tracking-wider text-[#8A93A6]">Pixels</dt><dd className="text-sm font-semibold mt-0.5">{fmt(p.pixels)}</dd></div>
                    <div className="border-x border-[var(--inset-border)]"><dt className="text-[10px] uppercase tracking-wider text-[#8A93A6]">Qty</dt><dd className="text-sm font-semibold mt-0.5">×{p.qty}</dd></div>
                    <div><dt className="text-[10px] uppercase tracking-wider text-[#8A93A6]">Total</dt><dd className="text-sm font-semibold mt-0.5" style={{ color: accent }}>{fmt(p.pixels * p.qty)}</dd></div>
                  </dl>

                  <p className="lsl-mono text-[11px] text-[#8A93A6]">{p.pixelsIncluded ? 'Pixels included with prop' : strandSummary(plans.get(p.id)?.strands ?? {}, strands, p.qty) || 'No strand sizes set'}</p>
                  {(p.inStock === false || (p.previousPrice !== null && p.previousPrice !== p.price)) && (
                    <div className="flex flex-wrap gap-1.5">
                      {p.inStock === false && <span className="rounded-md bg-[#FF3B4E]/15 text-[#FF8A94] px-2 py-0.5 text-[11px]">Out of stock</span>}
                      {p.previousPrice !== null && p.previousPrice !== p.price && (
                        <span className={`rounded-md px-2 py-0.5 text-[11px] ${p.price < p.previousPrice ? 'bg-[#3DFF8C]/15 text-[#7DFFB0]' : 'bg-[#FFD15C]/15 text-[#FFE08F]'}`}>
                          {p.price < p.previousPrice ? 'Price dropped' : 'Price went up'} from {money(p.previousPrice)}
                        </span>
                      )}
                    </div>
                  )}
                  {p.notes && <p className="text-xs text-[#8A93A6] leading-relaxed line-clamp-2">{p.notes}</p>}

                  <div className="mt-auto flex items-center justify-between pt-1">
                    <span className="flex items-center gap-2.5">
                      {p.url && !p.bought && (
                        <a href={p.url} target="_blank" rel="noopener noreferrer" onClick={() => setBoughtPrompt(p)}
                          aria-label={`Buy ${p.name}${p.vendor ? ` from ${p.vendor}` : ''} (opens the store)`}
                          className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold text-[#0B0D12] hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)] focus-visible:ring-[var(--accent)]"
                          style={{ background: accent }}>
                          {Icon.cart} Buy
                        </a>
                      )}
                      <span className="lsl-mono text-sm text-[#C9D0DD]">{money(p.price * p.qty)}</span>
                    </span>
                    <label className="inline-flex items-center gap-2 text-sm cursor-pointer select-none text-[#C9D0DD]">
                      <input type="checkbox" checked={p.bought} onChange={() => toggleBought(p)} className="w-4 h-4" />
                      Bought
                    </label>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {editing && (
        <PropDrawer
          draft={editing}
          holidays={holidays}
          strands={strands}
          onClose={() => setEditing(null)}
          onSaved={p => { replaceProp(p); setEditing(null); setToast(`Saved ${p.name}.`); }}
          onDeleted={id => { setState(s => s && ({ ...s, props: s.props.filter(x => x.id !== id) })); setEditing(null); }}
        />
      )}
      {dialog === 'categories' && (
        <ManageHolidays
          holidays={holidays}
          counts={Object.fromEntries(holidays.map(h => [h.id, props.filter(p => p.holidayId === h.id).length]))}
          onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); load(); }}
        />
      )}
      {dialog === 'pixels' && <PixelPricing strands={strands} onClose={() => setDialog(null)} onSaved={list => { setState(s => s && ({ ...s, strands: list })); setDialog(null); }} />}
      {dialog === 'account' && <AccountDialog me={me} onClose={() => setDialog(null)} onSignedOut={onSignedOut} onOpenPixels={() => setDialog('pixels')} onOpenCategories={() => setDialog('categories')} />}
      {boughtPrompt && (
        <div role="status" className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex flex-wrap items-center gap-3 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] px-4 py-2.5 text-sm shadow-xl lsl-fade">
          <span>Did you buy {boughtPrompt.name}{boughtPrompt.qty > 1 ? ` (×${boughtPrompt.qty})` : ''}?</span>
          <button onClick={() => { const p = props.find(x => x.id === boughtPrompt.id); setBoughtPrompt(null); if (p && !p.bought) toggleBought(p); }}
            className="rounded-md px-2.5 py-1 text-xs font-semibold text-[#0B0D12] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]" style={{ background: accent }}>Mark bought</button>
          <button onClick={() => setBoughtPrompt(null)} className="text-xs text-[#8A93A6] hover:text-[#F2F4F8] underline">Not yet</button>
        </div>
      )}
      {toast && !boughtPrompt && <div role="status" className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] px-4 py-2.5 text-sm shadow-xl lsl-fade">{toast}</div>}
    </div>
  );
}
