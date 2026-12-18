import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { api, type AuthStatus } from './api';
import { THEMES, Ambience, LightString } from './themes';
import { Shelf } from './Shelf';
import { inputCls } from './ui';

function AuthScreen({ status, onDone }: { status: AuthStatus; onDone: () => void }) {
  const setup = status.needsSetup;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const theme = THEMES.christmas;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (setup && password !== confirm) return setError('The two passwords don’t match.');
    setBusy(true);
    try {
      await (setup ? api.setup(username, password) : api.login(username, password));
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="lsl-root lsl-themed relative min-h-screen w-full grid place-items-center px-4 text-[#F2F4F8]" style={{ ...theme.vars, ['--accent' as string]: theme.accent, background: theme.backdrop } as CSSProperties}>
      <Ambience kind="snow" accent={theme.accent} second={theme.second} />
      <LightString colors={theme.bulbs} />
      <form onSubmit={submit} className="relative z-10 w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--surface)]/90 backdrop-blur p-7 flex flex-col gap-4">
        <div>
          <h1 className="lsl-display text-3xl font-bold">PropShelf</h1>
          <p className="text-sm text-[#8A93A6] mt-1">{setup ? 'Create the admin account to get started. You’ll use it to sign in from now on.' : 'Sign in to your prop list.'}</p>
        </div>
        <label className="block"><span className="block text-xs text-[#8A93A6] mb-1.5">Username</span>
          <input className={inputCls} autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} required /></label>
        <label className="block"><span className="block text-xs text-[#8A93A6] mb-1.5">Password</span>
          <input className={inputCls} type="password" autoComplete={setup ? 'new-password' : 'current-password'} minLength={setup ? 10 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {setup && (
          <label className="block"><span className="block text-xs text-[#8A93A6] mb-1.5">Password again</span>
            <input className={inputCls} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
            <span className="block text-xs text-[#5D6577] mt-1">At least 10 characters.</span></label>
        )}
        {error && <p role="alert" className="text-sm text-[#FF6B7A]">{error}</p>}
        <button disabled={busy} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-[#0B0D12] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)] focus-visible:ring-[var(--accent)]" style={{ background: 'var(--accent)' }}>
          {busy ? 'One moment…' : setup ? 'Create account' : 'Sign in'}
        </button>
        {status.sso && !setup && (
          <a href="/api/auth/oidc/start" className="text-center rounded-lg px-4 py-2.5 text-sm border border-[var(--border)] text-[#C9D0DD] hover:text-[#F2F4F8] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
            Sign in with {status.sso.label}
          </a>
        )}
      </form>
    </div>
  );
}

export function App() {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(() => {
    api.status().then((s) => { setStatus(s); setError(''); }).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(refresh, [refresh]);

  if (error) {
    return <div className="lsl-root min-h-screen grid place-items-center text-[#C9D0DD]" style={{ background: THEMES.night.backdrop }}><p role="alert">Can’t reach PropShelf: {error} <button className="underline" onClick={refresh}>Try again</button></p></div>;
  }
  if (!status) return <div className="min-h-screen" style={{ background: THEMES.christmas.backdrop }} />;
  if (!status.user) return <AuthScreen status={status} onDone={refresh} />;
  return <Shelf me={status.user} onSignedOut={() => setStatus({ ...status, user: null })} />;
}
