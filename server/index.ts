import { rm, readdir, readlink, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { currentVersion, updateStatus } from './updater.js';
import { lookupUrl, variantForLabel } from './lookup.js';

/** Mark the running release as good and delete old releases, keeping this one and the previous one. */
async function confirmRelease(home: string) {
  await rm(join(home, 'pending-update'), { force: true });
  const keep = new Set<string>();
  keep.add((await readlink(join(home, 'current'))).replace(/^releases\//, ''));
  const prev = await readFile(join(home, 'previous'), 'utf8').catch(() => '');
  if (prev.trim()) keep.add(prev.trim().replace(/^releases\//, ''));
  for (const name of await readdir(join(home, 'releases'))) {
    if (!keep.has(name)) await rm(join(home, 'releases', name), { recursive: true, force: true });
  }
}

async function main() {
  if (process.argv.includes('--version')) {
    console.log(await currentVersion());
    return;
  }
  const db = openDb();
  const app = createApp(db, {
    webDir: process.env.WEB_DIR,
    // systemd (Restart=always) or Docker starts the new version after we exit.
    onUpdateApplied: () => {
      console.log('Update installed; restarting.');
      process.exit(0);
    },
  });
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';
  app.listen(port, host, async () => {
    console.log(`PropShelf ${await currentVersion()} listening on http://${host}:${port}`);
    // An update counts as good once it has stayed up for a minute (bin/run.sh rolls back otherwise).
    if (process.env.PROPSHELF_HOME) {
      setTimeout(() => confirmRelease(process.env.PROPSHELF_HOME!).catch(() => {}), 65_000).unref();
    }
  });

  // Look for app updates in the background (the admin sees a notice in the app).
  const checkUpdates = () => updateStatus(true).catch(() => {});
  setTimeout(checkUpdates, 30_000);
  setInterval(checkUpdates, 6 * 3600_000).unref();

  // Re-check prices on props that still need buying. PRICE_CHECK_HOURS=0 turns this off.
  const hours = Number(process.env.PRICE_CHECK_HOURS ?? 24);
  if (hours > 0) {
    const recheck = async () => {
      const slowedDown = new Set<string>();
      for (const p of db.listProps()) {
        if (!p.url || p.bought) continue;
        const last = p.priceCheckedAt ? Date.parse(p.priceCheckedAt) : 0;
        if (Date.now() - last < hours * 3600_000 * 0.9) continue;
        let host = '';
        try {
          host = new URL(p.url).hostname;
        } catch {
          /* checked below */
        }
        if (slowedDown.has(host)) continue;
        try {
          const r = await lookupUrl(p.url, undefined, { priceOnly: true });
          const v = variantForLabel(r, p.optionLabel);
          // With options, only trust the price of the option that was picked.
          db.recordPriceCheck(p.id, v ? v.price : r.variants.length && p.optionLabel ? null : r.price ?? null, v?.inStock ?? r.inStock ?? null);
        } catch (e) {
          // A store that asked us to slow down is left alone until the next run.
          if ((e as { status?: number }).status === 429 || (e as { status?: number }).status === 503) {
            slowedDown.add(host);
            continue;
          }
          db.recordPriceCheck(p.id, null, null);
        }
        await new Promise((r) => setTimeout(r, 5_000)); // be polite to vendor sites
      }
      // Try the stores that pushed back again in a couple of hours rather than a whole day.
      if (slowedDown.size) setTimeout(recheck, 2 * 3600_000).unref();
    };
    setTimeout(recheck, 120_000);
    setInterval(recheck, Math.max(1, hours) * 3600_000).unref();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
