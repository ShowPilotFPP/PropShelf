// Bundles the server and all its dependencies into one file, so a release
// needs nothing but Node to run (no npm install on the target machine).
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
await build({
  entryPoints: ['server/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: 'dist/server/index.cjs',
  define: { __APP_VERSION__: JSON.stringify(version) },
  legalComments: 'linked',
  logLevel: 'warning',
});
console.log(`Built server ${version}`);
