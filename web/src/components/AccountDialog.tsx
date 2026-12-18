import { useEffect, useState, type FormEvent } from 'react';
import { api, type Me, type UpdateStatus } from '../api';
import { Icon, inputCls } from '../ui';
import { Modal, btnGhost, btnPrimary } from './Modal';

const section = 'mt-6 pt-5 border-t border-[var(--border)]';
const h3 = 'lsl-display text-lg font-semibold';

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.changePassword(current, next);
      setMsg({ ok: true, text: 'Password changed. Other devices were signed out.' });
      setCurrent('');
      setNext('');
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
  };
  return (
    <form onSubmit={submit} className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto] items-end">
      <label className="block"><span className="block text-xs text-[#8A93A6] mb-1">Current password</span>
        <input type="password" autoComplete="current-password" className={inputCls} value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
      <label className="block"><span className="block text-xs text-[#8A93A6] mb-1">New password</span>
        <input type="password" autoComplete="new-password" minLength={10} className={inputCls} value={next} onChange={(e) => setNext(e.target.value)} /></label>
      <button className={btnGhost + ' border border-[var(--border)]'}>Change</button>
      {msg && <p role="status" className={`sm:col-span-3 text-xs ${msg.ok ? 'text-[#7DFFB0]' : 'text-[#FF6B7A]'}`}>{msg.text}</p>}
    </form>
  );
}

function Users({ me }: { me: Me }) {
  const [list, setList] = useState<Me[]>([]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'editor' | 'admin'>('editor');
  const [error, setError] = useState('');
  const load = () => api.users().then(setList).catch((e: Error) => setError(e.message));
  useEffect(() => { load(); }, []);
  const add = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.addUser(username, password, role);
      setUsername('');
      setPassword('');
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <div className={section}>
      <h3 className={h3}>People</h3>
      <p className="text-xs text-[#8A93A6] mt-1">Editors can change the list. Admins can also manage people, settings and updates.</p>
      <ul className="mt-3 flex flex-col gap-1.5">
        {list.map((u) => (
          <li key={u.id} className="flex items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 py-2 text-sm">
            <span className="flex-1 min-w-0 truncate">{u.username}{u.id === me.id ? ' (you)' : ''}</span>
            <span className="text-xs text-[#8A93A6]">{u.role}{u.sso ? ' · SSO' : ''}</span>
            {u.id !== me.id && (
              <button onClick={() => api.removeUser(u.id).then(load).catch((e: Error) => setError(e.message))} aria-label={`Remove ${u.username}`} className="p-1.5 rounded text-[#8A93A6] hover:text-[#FF6B7A]">{Icon.x}</button>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto] items-end">
        <label className="block"><span className="block text-xs text-[#8A93A6] mb-1">Username</span><input className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" /></label>
        <label className="block"><span className="block text-xs text-[#8A93A6] mb-1">Password</span><input type="password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></label>
        <label className="block"><span className="block text-xs text-[#8A93A6] mb-1">Role</span>
          <select className={inputCls} value={role} onChange={(e) => setRole(e.target.value as 'editor' | 'admin')}><option value="editor">Editor</option><option value="admin">Admin</option></select>
        </label>
        <button className={btnGhost + ' border border-[var(--border)]'}>Add</button>
      </form>
      {error && <p role="alert" className="mt-2 text-xs text-[#FF6B7A]">{error}</p>}
    </div>
  );
}

function Updates() {
  const [s, setS] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState<null | 'check' | 'apply'>(null);
  const [msg, setMsg] = useState('');
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { api.updateStatus().then(setS).catch((e: Error) => setMsg(e.message)); }, []);

  const check = async () => {
    setBusy('check');
    try { setS(await api.checkUpdate()); setMsg(''); } catch (e) { setMsg((e as Error).message); }
    setBusy(null);
  };

  const apply = async () => {
    setBusy('apply');
    setMsg('Downloading and installing… PropShelf will restart.');
    try {
      const r = await api.applyUpdate();
      // Wait for the server to come back on the new version, then reload.
      const started = Date.now();
      const poll = async (): Promise<void> => {
        await new Promise((res) => setTimeout(res, 2000));
        try {
          const st = await api.updateStatus();
          if (st.current === r.version) { window.location.reload(); return; }
        } catch { /* restarting */ }
        if (Date.now() - started > 120_000) { setMsg('PropShelf has not come back yet. Refresh in a minute; if it is still down, see the README for rollback.'); setBusy(null); return; }
        return poll();
      };
      await poll();
    } catch (e) {
      setMsg((e as Error).message);
      setBusy(null);
    }
  };

  return (
    <div className={section}>
      <h3 className={h3}>Updates</h3>
      {!s ? <p className="text-sm text-[#8A93A6] mt-2">{msg || 'Checking…'}</p> : (
        <>
          <p className="text-sm mt-2">
            You have <span className="lsl-mono">{s.current}</span>.{' '}
            {s.latest
              ? s.updateAvailable
                ? <>Version <span className="lsl-mono">{s.latest.version}</span> is available.</>
                : s.packaging
                  ? <>Version <span className="lsl-mono">{s.latest.version}</span> was just published and is still being packaged. Check again in a few minutes.</>
                  : 'This is the newest version.'
              : 'No releases published yet.'}
          </p>
          {s.error && <p className="text-xs text-[#FFE08F] mt-1">Couldn’t reach GitHub: {s.error}</p>}
          {s.updateAvailable && s.latest?.notes && (
            <details className="mt-2 text-xs text-[#C9D0DD]"><summary className="cursor-pointer text-[#8A93A6]">What’s new</summary><pre className="mt-2 whitespace-pre-wrap font-sans">{s.latest.notes}</pre></details>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button onClick={check} disabled={busy !== null} className={btnGhost + ' border border-[var(--border)]'}>{busy === 'check' ? 'Checking…' : 'Check now'}</button>
            {s.updateAvailable && s.mode === 'native' && (confirm ? (
              <button onClick={apply} disabled={busy !== null} className={btnPrimary} style={{ background: 'var(--accent)' }}>{busy === 'apply' ? 'Updating…' : `Yes, update to ${s.latest!.version}`}</button>
            ) : (
              <button onClick={() => setConfirm(true)} disabled={busy !== null} className={btnPrimary} style={{ background: 'var(--accent)' }}>Update now</button>
            ))}
          </div>
          {s.updateAvailable && s.mode === 'native' && confirm && busy !== 'apply' && (
            <p className="text-xs text-[#8A93A6] mt-2">Your database is backed up first. PropShelf restarts and is gone for a few seconds; if the new version fails to start, it switches back on its own.</p>
          )}
          {s.updateAvailable && s.mode === 'docker' && (
            <p className="text-xs text-[#C9D0DD] mt-2">Running in Docker. Update with <code className="lsl-mono">docker compose pull && docker compose up -d</code>, or turn on the Watchtower service in docker-compose.yml for automatic updates.</p>
          )}
          {s.updateAvailable && s.mode === 'manual' && (
            <p className="text-xs text-[#C9D0DD] mt-2">This copy wasn’t installed with the Linux installer, so it can’t update itself. Stop PropShelf, then in its folder run git pull, npm install and npm run build, and start it again. The Updating section of the README has the details.</p>
          )}
          {msg && <p role="status" className="text-xs text-[#C9D0DD] mt-2">{msg}</p>}
        </>
      )}
    </div>
  );
}

export function AccountDialog({ me, onClose, onSignedOut, onOpenPixels, onOpenCategories }: {
  me: Me; onClose: () => void; onSignedOut: () => void; onOpenPixels: () => void; onOpenCategories: () => void;
}) {
  return (
    <Modal title="Account & settings" onClose={onClose} wide>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <p className="text-sm text-[#C9D0DD] flex-1">Signed in as <strong>{me.username}</strong> ({me.role}).</p>
        <button onClick={() => api.logout().finally(onSignedOut)} className={btnGhost + ' border border-[var(--border)]'}>Sign out</button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button onClick={onOpenPixels} className={btnGhost + ' border border-[var(--border)]'}>Pixel pricing</button>
        <button onClick={onOpenCategories} className={btnGhost + ' border border-[var(--border)]'}>Categories & themes</button>
      </div>
      {(me.hasPassword || !me.sso) && (
        <div className={section}>
          <h3 className={h3}>Password</h3>
          <PasswordForm />
        </div>
      )}
      {me.role === 'admin' && <Users me={me} />}
      {me.role === 'admin' && <Updates />}
    </Modal>
  );
}
