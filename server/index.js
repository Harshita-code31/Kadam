import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clearOldPaths, createApp } from './app.js';
import { createLimits } from './limits.js';
import { getServices } from './services.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Hosting providers set PORT. Without it, this runs privately on your own computer with no daily cap.
const { PORT, PATHS_PER_PERSON = 6, PATHS_PER_DAY = 25 } = process.env;
const online = Boolean(PORT);
const port = Number(PORT ?? 8787);
// Azure keeps /home when the server restarts or is updated.
const cacheDir = process.env.WEBSITE_SITE_NAME ? '/home/learning-path-cache' : path.join(root, '.cache');
const limits = online ? createLimits({ perPerson: Number(PATHS_PER_PERSON), perDay: Number(PATHS_PER_DAY) }) : null;

createApp({ getServices, cacheDir, limits, online }).listen(port, online ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(online ? `Learning path server online on port ${port}` : `Learning path server ready on http://127.0.0.1:${port}`);
});

const tidy = () => clearOldPaths(cacheDir).catch((error) => console.error(error.message));
tidy();
setInterval(tidy, 3600e3).unref();
