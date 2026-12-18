import { useEffect, type ReactNode } from 'react';
import { Icon } from '../ui';

export function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 lsl-fade" role="dialog" aria-modal="true" aria-label={title}>
      <button className="absolute inset-0 bg-black/60 cursor-default" aria-label="Close" onClick={onClose} />
      <div className={`relative w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} max-h-[90vh] overflow-y-auto rounded-2xl bg-[var(--surface)] border border-[var(--border)] p-6`}>
        <div className="flex items-center justify-between gap-4">
          <h2 className="lsl-display text-2xl font-bold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="p-2 rounded-md text-[#8A93A6] hover:text-[#F2F4F8] hover:bg-[var(--surface-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">{Icon.x}</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const btnPrimary = 'px-4 py-2 text-sm font-semibold rounded-lg text-[#0B0D12] hover:brightness-110 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)] focus-visible:ring-[var(--accent)]';
export const btnGhost = 'px-4 py-2 text-sm rounded-lg text-[#C9D0DD] hover:bg-[var(--surface-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]';
