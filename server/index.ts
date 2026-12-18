import { openDb } from './db.js';
import { createApp } from './app.js';
import { currentVersion, updateStatus } from './updater.js';
import { lookupUrl } from './lookup.js';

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
  });

  // Look for app updates in the background (the admin sees a notice in the app).
  const checkUpdates = () => updateStatus(true).catch(() => {});
  setTimeout(checkUpdates, 30_000);
  setInterval(checkUpdates, 6 * 3600_000).unref();

  // Re-check prices on props that still need buying. PRICE_CHECK_HOURS=0 turns this off.
  const hours = Number(process.env.PRICE_CHECK_HOURS ?? 24);
  if (hours > 0) {
    const recheck = async () => {
      for (const p of db.listProps()) {
        if (!p.url || p.bought) continue;
        const last = p.priceCheckedAt ? Date.parse(p.priceCheckedAt) : 0;
        if (Date.now() - last < hours * 3600_000 * 0.9) continue;
        try {
          const r = await lookupUrl(p.url);
          db.recordPriceCheck(p.id, r.price ?? null, r.inStock ?? null);
        } catch {
          db.recordPriceCheck(p.id, null, null);
        }
        await new Promise((r) => setTimeout(r, 5_000)); // be polite to vendor sites
      }
    };
    setTimeout(recheck, 120_000);
    setInterval(recheck, Math.max(1, hours) * 3600_000).unref();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
