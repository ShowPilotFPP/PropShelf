import { useState } from 'react';
import type { StrandOption } from '../../../shared/pixels';
import { api } from '../api';
import { Icon, inputCls, uid, money } from '../ui';
import { Modal, btnGhost, btnPrimary } from './Modal';

/** Price per strand size (e.g. 100ct and 50ct), with where to buy them. */
export function PixelPricing({ strands, onClose, onSaved }: { strands: StrandOption[]; onClose: () => void; onSaved: (s: StrandOption[]) => void }) {
  const [rows, setRows] = useState<StrandOption[]>(strands.length ? strands : [{ id: uid(), count: 100, price: 0, vendor: '', url: '' }]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const edit = (id: string, patch: Partial<StrandOption>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      onSaved(await api.saveStrands(rows.filter((r) => r.count > 0)));
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  return (
    <Modal title="Pixel pricing" onClose={onClose} wide>
      <p className="text-sm text-[#8A93A6] mt-1">
        What a strand of pixels costs at each size. PropShelf picks the cheapest mix of whole strands for each prop, so nothing gets cut, and adds it to what you still have to spend.
      </p>
      <div className="mt-5 flex flex-col gap-3">
        {rows.map((r) => (
          <div key={r.id} className="rounded-lg border border-[var(--border)] bg-[var(--inset)] p-3 grid gap-2 grid-cols-2 sm:grid-cols-[90px_110px_1fr_auto] items-end">
            <label className="block">
              <span className="block text-xs text-[#8A93A6] mb-1">Pixels per strand</span>
              <input type="number" min={1} className={`${inputCls} lsl-mono`} value={r.count || ''} onChange={(e) => edit(r.id, { count: Number(e.target.value) })} />
            </label>
            <label className="block">
              <span className="block text-xs text-[#8A93A6] mb-1">Price per strand</span>
              <input type="number" min={0} step="0.01" className={`${inputCls} lsl-mono`} value={r.price || ''} placeholder="0.00" onChange={(e) => edit(r.id, { price: Number(e.target.value) })} />
            </label>
            <label className="block col-span-2 sm:col-span-1">
              <span className="block text-xs text-[#8A93A6] mb-1">Vendor</span>
              <input className={inputCls} value={r.vendor} placeholder="Where you buy them" onChange={(e) => edit(r.id, { vendor: e.target.value })} />
            </label>
            <button onClick={() => setRows((x) => x.filter((y) => y.id !== r.id))} aria-label={`Remove ${r.count}ct strand`} className="justify-self-end p-2 rounded-md text-[#8A93A6] hover:text-[#FF6B7A] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">{Icon.x}</button>
            <label className="block col-span-2 sm:col-span-4">
              <span className="block text-xs text-[#8A93A6] mb-1">Buy link (optional)</span>
              <input className={inputCls} value={r.url} placeholder="https://" onChange={(e) => edit(r.id, { url: e.target.value })} />
            </label>
            {r.price > 0 && r.count > 0 && <p className="col-span-2 sm:col-span-4 lsl-mono text-[11px] text-[#8A93A6]">{money(r.price / r.count)} per pixel</p>}
          </div>
        ))}
      </div>
      <button onClick={() => setRows((r) => [...r, { id: uid(), count: 50, price: 0, vendor: '', url: '' }])} className="mt-3 inline-flex items-center gap-2 text-sm text-[#C9D0DD] hover:text-[#F2F4F8] px-2 py-1.5 rounded-md hover:bg-[var(--surface-2)]">{Icon.plus} Add strand size</button>
      {error && <p role="alert" className="mt-3 text-sm text-[#FF6B7A]">{error}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button onClick={onClose} className={btnGhost}>Cancel</button>
        <button onClick={save} disabled={saving} className={btnPrimary} style={{ background: 'var(--accent)' }}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </Modal>
  );
}
