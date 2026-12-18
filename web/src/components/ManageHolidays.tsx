import { useState } from 'react';
import type { Holiday, ThemeKey } from '../../../shared/types';
import { api } from '../api';
import { THEMES } from '../themes';
import { Icon, inputCls, uid } from '../ui';

export function ManageHolidays({ holidays, counts, onClose, onSaved }: {
  holidays: Holiday[]; counts: Record<string, number>; onClose: () => void; onSaved: () => void;
}) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await api.saveHolidays(draft.map((h, i) => ({ ...h, name: h.name.trim() || 'Untitled', sort: i })));
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };
  const [draft, setDraft] = useState<Holiday[]>(holidays);
  const [confirm, setConfirm] = useState<string | null>(null);
  const palette = ['#FF3B4E', '#FF8A1F', '#5CFFB1', '#4FD1FF', '#B25CFF', '#FFD15C', '#FF5CC8'];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 lsl-fade" role="dialog" aria-modal="true" aria-label="Edit categories">
      <button className="absolute inset-0 bg-black/60 cursor-default" aria-label="Close" onClick={onClose} />
      <div className="relative w-full max-w-lg rounded-2xl bg-[var(--surface)] border border-[var(--border)] p-6">
        <div className="flex items-center justify-between">
          <h2 className="lsl-display text-2xl font-bold">Show categories</h2>
          <button onClick={onClose} aria-label="Close" className="p-2 rounded-md text-[#8A93A6] hover:text-[#F2F4F8] hover:bg-[var(--surface-2)]">{Icon.x}</button>
        </div>
        <p className="text-sm text-[#8A93A6] mt-1">Rename them, pick a page theme and glow color, or add holidays like 4th of July or Valentine's.</p>
        <ul className="mt-5 flex flex-col gap-2">
          {draft.map(h => (
            <li key={h.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--inset)] p-2">
              <div className="flex gap-1 shrink-0 order-2">
                {palette.map(c => (
                  <button key={c} onClick={() => setDraft(d => d.map(x => (x.id === h.id ? { ...x, accent: c } : x)))} aria-label={`Color ${c}`}
                    className={`w-4 h-4 rounded-full transition ${h.accent === c ? 'ring-2 ring-offset-2 ring-offset-[var(--inset)] ring-white' : 'opacity-60 hover:opacity-100'}`} style={{ background: c }} />
                ))}
              </div>
              <input value={h.name} onChange={e => setDraft(d => d.map(x => (x.id === h.id ? { ...x, name: e.target.value } : x)))} className={`${inputCls} py-1.5 min-w-0 flex-1 basis-40 order-1`} aria-label="Category name" />
              <select value={h.theme} onChange={e => { const th = e.target.value as ThemeKey; setDraft(d => d.map(x => (x.id === h.id ? { ...x, theme: th, accent: THEMES[th].accent } : x))); }}
                className={`${inputCls} py-1.5 w-auto flex-1 order-3`} aria-label={`Theme for ${h.name}`}>
                {(Object.keys(THEMES) as ThemeKey[]).map(k => <option key={k} value={k}>{THEMES[k].label}</option>)}
              </select>
              {confirm === h.id ? (
                <button onClick={() => { setDraft(d => d.filter(x => x.id !== h.id)); setConfirm(null); }} className="order-1 shrink-0 px-2 py-1.5 text-xs rounded-md bg-[#FF3B4E]/15 text-[#FF6B7A] whitespace-nowrap">Delete + {counts[h.id] ?? 0} props?</button>
              ) : (
                <button disabled={draft.length <= 1} onClick={() => setConfirm(h.id)} aria-label={`Delete ${h.name}`} className="order-1 shrink-0 p-2 rounded-md text-[#8A93A6] hover:text-[#FF6B7A] disabled:opacity-30 disabled:cursor-not-allowed">{Icon.x}</button>
              )}
            </li>
          ))}
        </ul>
        <button onClick={() => setDraft(d => [...d, { id: uid(), name: 'New category', accent: palette[d.length % palette.length], theme: 'night' as ThemeKey, sort: d.length }])} className="mt-3 inline-flex items-center gap-2 text-sm text-[#C9D0DD] hover:text-[#F2F4F8] px-2 py-1.5 rounded-md hover:bg-[var(--surface-2)]">{Icon.plus} Add category</button>
        {error && <p role="alert" className="mt-3 text-sm text-[#FF6B7A]">{error}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg text-[#C9D0DD] hover:bg-[var(--surface-2)]">Cancel</button>
          <button onClick={save} disabled={saving} className="px-4 py-2 text-sm font-semibold rounded-lg bg-[#F2F4F8] text-[#0B0D12] hover:bg-white">Save</button>
        </div>
      </div>
    </div>
  );
}

