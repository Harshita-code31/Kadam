// Makes the copy of the extension that other people install: npm run release -- https://your-server.example
import { execFileSync } from 'node:child_process';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let server;
try {
  server = new URL(process.argv[2]);
} catch {}
if (server?.protocol !== 'https:') {
  console.error('Add your online server address, for example: npm run release -- https://your-server.example');
  process.exit(1);
}
const out = `${root}/dist/learning-path`;
await rm(`${root}/dist`, { recursive: true, force: true });
await cp(`${root}/extension`, out, { recursive: true, filter: (f) => !f.endsWith('.DS_Store') });
await writeFile(`${out}/config.js`, `export const SERVER = ${JSON.stringify(server.origin)};\n`);
const manifest = JSON.parse(await readFile(`${out}/manifest.json`, 'utf8'));
delete manifest.host_permissions; // only the local server needs it; online, the server allows the extension itself
await writeFile(`${out}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
execFileSync('zip', ['-qr', '../learning-path.zip', '.'], { cwd: out });
console.log(`Ready: dist/learning-path.zip, connected to ${server.origin}`);
