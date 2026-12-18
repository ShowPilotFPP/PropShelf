import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, rm, rename, symlink, readlink, writeFile, access, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { backupDb } from './db.js';

const run = promisify(execFile);

declare const __APP_VERSION__: string | undefined;

export async function currentVersion(): Promise<string> {
  if (typeof __APP_VERSION__ !== 'undefined') return __APP_VERSION__;
  try {
    return JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8')).version as string;
  } catch {
    return '0.0.0';
  }
}

/** -1, 0 or 1. Accepts "v1.2.3" and ignores pre-release suffixes for ordering ties. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => v.replace(/^v/, '').split(/[-+]/)[0].split('.').map((n) => parseInt(n, 10) || 0);
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) ? 1 : -1;
  return 0;
}

export type InstallMode = 'native' | 'docker' | 'manual';
export const installMode = (): InstallMode =>
  process.env.PROPSHELF_INSTALL === 'native' ? 'native' : process.env.PROPSHELF_INSTALL === 'docker' ? 'docker' : 'manual';

export interface ReleaseInfo {
  version: string;
  name: string;
  notes: string;
  url: string;
  publishedAt: string;
  tarball?: string;
  checksum?: string;
}

export interface UpdateStatus {
  current: string;
  latest: ReleaseInfo | null;
  updateAvailable: boolean;
  mode: InstallMode;
  checkedAt: string | null;
  error: string | null;
  /** Set while an update is being applied. */
  applying: string | null;
  /** A newer release exists but its update package isn't attached yet (it's built a few minutes after publishing). */
  packaging: boolean;
}

const repo = () => process.env.UPDATE_REPO || 'ShowPilotFPP/PropShelf';
const CHECK_EVERY = 6 * 3600_000;

let cache: { at: number; latest: ReleaseInfo | null; error: string | null } | null = null;
let applying: string | null = null;

export async function fetchLatest(force = false): Promise<{ latest: ReleaseInfo | null; error: string | null; at: number }> {
  // A release found without its package is re-checked after a couple of minutes instead of six hours.
  const ttl = cache?.latest && !(cache.latest.tarball && cache.latest.checksum) ? 120_000 : CHECK_EVERY;
  if (!force && cache && Date.now() - cache.at < ttl) return cache;
  try {
    const apiBase = (process.env.UPDATE_API_BASE || 'https://api.github.com').replace(/\/$/, '');
    const res = await fetch(`${apiBase}/repos/${repo()}/releases/latest`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'PropShelf-updater' },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) {
      cache = { at: Date.now(), latest: null, error: null };
      return cache;
    }
    if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`);
    const r = (await res.json()) as {
      tag_name: string; name?: string; body?: string; html_url: string; published_at: string;
      assets?: Array<{ name: string; browser_download_url: string }>;
    };
    const asset = (re: RegExp) => r.assets?.find((a) => re.test(a.name))?.browser_download_url;
    cache = {
      at: Date.now(),
      error: null,
      latest: {
        version: r.tag_name.replace(/^v/, ''),
        name: r.name || r.tag_name,
        notes: (r.body ?? '').slice(0, 4000),
        url: r.html_url,
        publishedAt: r.published_at,
        tarball: asset(/^propshelf-.*\.tar\.gz$/),
        checksum: asset(/^propshelf-.*\.tar\.gz\.sha256$/),
      },
    };
  } catch (e) {
    cache = { at: Date.now(), latest: cache?.latest ?? null, error: (e as Error).message };
  }
  return cache;
}

export async function updateStatus(force = false): Promise<UpdateStatus> {
  const current = await currentVersion();
  const { latest, error, at } = await fetchLatest(force);
  const newer = Boolean(latest && compareVersions(latest.version, current) > 0);
  const packaged = Boolean(latest?.tarball && latest?.checksum);
  // Docker installs update from the image, so only standard installs wait for the package.
  const needsPackage = installMode() !== 'docker';
  return {
    current,
    latest,
    updateAvailable: newer && (packaged || !needsPackage),
    packaging: newer && needsPackage && !packaged,
    mode: installMode(),
    checkedAt: at ? new Date(at).toISOString() : null,
    error,
    applying,
  };
}

async function download(url: string, max: number): Promise<Buffer> {
  const res = await fetch(url, { headers: { 'user-agent': 'PropShelf-updater' }, redirect: 'follow', signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > max) throw new Error('Download is larger than expected.');
  return buf;
}

/**
 * Native installs live in PROPSHELF_HOME:
 *   releases/<version>/   unpacked release
 *   current -> releases/<version>
 *   previous              text file naming the version to roll back to
 *   data/                 database and backups
 * Updating unpacks the new release beside the old one, checks it starts, backs up the
 * database, flips the `current` link, and exits so systemd starts the new version.
 * bin/run.sh rolls back automatically if the new version won't stay up.
 */
export async function applyUpdate(onDone: () => void): Promise<{ version: string; backup: string | null }> {
  if (installMode() !== 'native') throw new Error('One-click updates only work for the standard (non-Docker) install.');
  if (applying) throw new Error(`Already updating to ${applying}.`);
  const home = resolve(process.env.PROPSHELF_HOME || '/opt/propshelf');
  const status = await updateStatus(true);
  const latest = status.latest;
  if (!latest || !status.updateAvailable) throw new Error('You are already on the newest version.');
  if (!latest.tarball || !latest.checksum) throw new Error('That release is still being packaged. Try again in a few minutes.');

  applying = latest.version;
  const dir = join(home, 'releases', latest.version);
  const tmp = `${dir}.tmp`;
  try {
    const [tar, sumFile] = await Promise.all([download(latest.tarball, 200 * 1024 * 1024), download(latest.checksum, 4096)]);
    const want = sumFile.toString('utf8').trim().split(/\s+/)[0].toLowerCase();
    const got = createHash('sha256').update(tar).digest('hex');
    if (!/^[a-f0-9]{64}$/.test(want) || want !== got) throw new Error('The download failed its checksum. Nothing was changed.');

    await rm(tmp, { recursive: true, force: true });
    await mkdir(tmp, { recursive: true });
    const tarPath = join(tmp, 'release.tar.gz');
    await writeFile(tarPath, tar);
    // --no-same-owner and a fixed target dir; the archive is checksum-verified from our own release.
    await run('tar', ['-xzf', tarPath, '-C', tmp, '--no-same-owner']);
    await rm(tarPath);
    await access(join(tmp, 'dist', 'server', 'index.cjs'));

    // Make sure the new build at least loads before switching to it.
    const { stdout } = await run(process.execPath, [join(tmp, 'dist', 'server', 'index.cjs'), '--version'], { cwd: tmp, timeout: 20_000 });
    if (compareVersions(stdout.trim(), latest.version) !== 0) throw new Error(`The new build reports version ${stdout.trim()}.`);

    await rm(dir, { recursive: true, force: true });
    await rename(tmp, dir);

    const backup = backupDb(join(process.env.DATA_DIR || join(home, 'data'), 'propshelf.db'), `before-${latest.version}`);
    const currentLink = join(home, 'current');
    const prevTarget = await readlink(currentLink).catch(() => null);
    if (prevTarget) await writeFile(join(home, 'previous'), `${prevTarget}\n`);
    await writeFile(join(home, 'pending-update'), `${latest.version}\n`);
    const next = `${currentLink}.next`;
    await rm(next, { force: true });
    await symlink(join('releases', latest.version), next);
    await rename(next, currentLink); // atomic swap

    setTimeout(onDone, 600);
    return { version: latest.version, backup };
  } catch (e) {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
    applying = null;
    throw e;
  }
}
