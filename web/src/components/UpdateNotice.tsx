import { useEffect, useState } from 'react';
import { api, type UpdateStatus } from '../api';
import { Icon } from '../ui';
import { localGet, localSet } from '../util';

/** A slim banner for admins when GitHub has a newer release. */
export function UpdateNotice({ accent }: { accent: string }) {
  const [s, setS] = useState<UpdateStatus | null>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    api.updateStatus().then(setS).catch(() => {});
  }, []);
  if (!s?.updateAvailable || !s.latest || hidden || localGet('propshelf.dismissed') === s.latest.version) return null;
  return (
    <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm lsl-fade" style={{ borderColor: `color-mix(in srgb, ${accent} 45%, transparent)`, background: `color-mix(in srgb, ${accent} 10%, var(--surface))` }}>
      <span style={{ color: accent }}>{Icon.download}</span>
      <span>PropShelf {s.latest.version} is available (you have {s.current}). Open the account menu to update.</span>
      <button onClick={() => { localSet('propshelf.dismissed', s.latest!.version); setHidden(true); }} className="ml-auto text-xs text-[#8A93A6] hover:text-[#F2F4F8] underline">Hide</button>
    </div>
  );
}
