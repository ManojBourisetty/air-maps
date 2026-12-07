// Builds a Vercel Build Output API (v3) bundle: static web app + one Node function for /api and /uss.
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const out = '.vercel/output';
const fn = `${out}/functions/api.func`;
rmSync(out, { recursive: true, force: true });
execSync('npm run build -w @air-maps/web', { stdio: 'inherit', env: { ...process.env, VITE_LIVE_TRANSPORT: 'poll' } });
cpSync('apps/web/dist', `${out}/static`, { recursive: true });
mkdirSync(fn, { recursive: true });
await build({
  entryPoints: ['apps/server/src/vercel.ts'],
  outfile: `${fn}/index.mjs`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
cpSync('apps/server/data/airports.json', `${fn}/airports.json`);
if (existsSync('official-data')) cpSync('official-data', `${fn}/official-data`, { recursive: true });
writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 30 }));
writeFileSync(`${out}/config.json`, JSON.stringify({
  version: 3,
  routes: [
    { src: '^/(api|uss)(/.*)?$', dest: '/api' },
    { src: '^/live$', status: 404 },
    { handle: 'filesystem' },
    { src: '/(.*)', dest: '/index.html' },
  ],
}, null, 2));
console.log('Vercel output ready in', out);
