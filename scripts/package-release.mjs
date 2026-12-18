// Packs a built PropShelf into dist/release/propshelf-<version>.tar.gz plus a .sha256 file.
// The archive holds everything a server needs: the bundled server, the web app and the run scripts.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, cpSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
if (!existsSync('dist/server/index.cjs') || !existsSync('dist/web/index.html')) {
  console.error('Run `npm run build` first.');
  process.exit(1);
}
const stage = 'dist/stage';
rmSync(stage, { recursive: true, force: true });
mkdirSync(`${stage}/dist`, { recursive: true });
cpSync('dist/server', `${stage}/dist/server`, { recursive: true });
cpSync('dist/web', `${stage}/dist/web`, { recursive: true });
cpSync('bin', `${stage}/bin`, { recursive: true });
for (const f of ['package.json', 'README.md', 'LICENSE', '.env.example']) cpSync(f, `${stage}/${f}`);

mkdirSync('dist/release', { recursive: true });
const name = `propshelf-${version}.tar.gz`;
execFileSync('tar', ['-czf', `dist/release/${name}`, '-C', stage, '--owner=0', '--group=0', '.']);
const sum = createHash('sha256').update(readFileSync(`dist/release/${name}`)).digest('hex');
writeFileSync(`dist/release/${name}.sha256`, `${sum}  ${name}\n`);
rmSync(stage, { recursive: true, force: true });
console.log(`dist/release/${name}\n${sum}`);
