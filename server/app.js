import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { AiError } from './ai.js';
import { LimitError, visitor } from './limits.js';
import { PAGES } from './pages.js';
import { buildPath } from './pipeline.js';
import { LANGUAGES } from './rules.js';
import { YouTubeError } from './youtube.js';

const WEEK = 7 * 86400e3;
const RULES_VERSION = 11; // raise this when the rules change, so old paths are rebuilt
// How each kind of photo starts once it is written as base64.
const PHOTOS = [['/9j/', 'image/jpeg'], ['iVBORw0KGgo', 'image/png'], ['UklGR', 'image/webp']];
const LEVELS = ['Beginner', 'Intermediate', 'Advanced'];

export function readRequest(body) {
  const goal = typeof body?.goal === 'string' ? body.goal.trim().replace(/\s+/g, ' ') : '';
  const known = typeof body?.known === 'string' ? body.known.trim().slice(0, 300) : '';
  if (goal.length < 3 || goal.length > 300) throw new Error('Describe what you want to learn in 3 to 300 characters.');
  if (!LANGUAGES.includes(body.language) || !LEVELS.includes(body.level)) throw new Error('Choose a language and a level.');
  const request = { goal, known, language: body.language, level: body.level };
  const line = (value, max) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '');
  if (line(body.audience, 150)) request.audience = line(body.audience, 150);
  const choices = Array.isArray(body.choices) ? body.choices.map((c) => line(c, 200)).filter(Boolean).slice(0, 5) : [];
  if (choices.length) request.choices = choices;
  if (body.playlistId !== undefined) {
    if (!/^[\w-]{10,60}$/.test(body.playlistId)) throw new Error('That playlist cannot be used.');
    request.playlistId = body.playlistId;
    if (line(body.teacher, 100)) request.teacher = line(body.teacher, 100);
  }
  if (body.topics !== undefined) {
    const topics = Array.isArray(body.topics) ? body.topics.filter((t) => typeof t === 'string').map((t) => t.trim().replace(/\s+/g, ' ').slice(0, 200)).filter(Boolean) : [];
    request.topics = [...new Set(topics)];
    if (!request.topics.length) throw new Error('Add at least one topic to this unit.');
    if (request.topics.length > 25) throw new Error('Keep a unit to 25 topics or fewer.');
  }
  return request;
}

export function readSyllabusRequest(body) {
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  const pdf = typeof body?.pdf === 'string' ? body.pdf : '';
  const focus = typeof body?.focus === 'string' ? body.focus.trim().replace(/\s+/g, ' ').slice(0, 300) : '';
  if (pdf) {
    if (!pdf.startsWith('JVBERi')) throw new Error('That file is not a PDF.'); // "%PDF-" in base64
    return { pdf, focus };
  }
  if (typeof body?.image === 'string' && body.image) {
    const type = PHOTOS.find(([start]) => body.image.startsWith(start))?.[1];
    if (!type) throw new Error('That photo cannot be read. Use a JPG, PNG or WebP.');
    return { image: { data: body.image, type }, focus };
  }
  if (text.length < 10) throw new Error('Paste your syllabus, or add a PDF or a photo of it.');
  if (text.length > 30_000) throw new Error('That syllabus is too long. Paste one subject at a time.');
  return { text, focus };
}

// Strangers should not see setup advice or internal details.
function publicMessage(error) {
  const known = error instanceof LimitError || error instanceof AiError || error instanceof YouTubeError;
  return known && !/_API_KEY|_TOKEN|\.env/.test(error.message) ? error.message : 'Kadam has a problem on its side. Please try again later.';
}

// Paths are kept for a week. This deletes older ones, because some hosts never clear their disk.
export async function clearOldPaths(cacheDir, now = Date.now()) {
  const files = await readdir(cacheDir).catch(() => []);
  for (const name of files.filter((f) => /^[0-9a-f]{64}\.json$/.test(f))) {
    const file = path.join(cacheDir, name);
    const savedAt = await readFile(file, 'utf8').then((text) => JSON.parse(text).savedAt).catch(() => null);
    if (savedAt !== null && now - savedAt >= WEEK) await rm(file, { force: true });
  }
}

export function createApp({ getServices, cacheDir, limits = null, online = false, whoIs = visitor }) {
  const explain = (error) => (online ? publicMessage(error) : error.message || 'Something went wrong. Please try again.');
  const building = new Map();

  async function readCache(file) {
    try {
      const saved = JSON.parse(await readFile(file, 'utf8'));
      return Date.now() - saved.savedAt < WEEK ? saved.path : null;
    } catch {
      return null;
    }
  }

  return createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') return res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    if (req.method === 'GET' && PAGES[req.url]) return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGES[req.url]);
    const origin = req.headers.origin;
    // Only the extension may call this server, so other websites cannot spend your API limits.
    // A program can fake this header, which is why the daily cap in limits.js also exists.
    const allowed = /^chrome-extension:\/\/[a-p]{32}$/.test(origin ?? '');
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'content-type');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') return res.writeHead(allowed ? 204 : 403).end();
    const isSyllabus = req.url === '/syllabus';
    if (req.method !== 'POST' || !(isSyllabus || req.url === '/path')) return res.writeHead(404).end();
    if (!allowed) return res.writeHead(403).end();

    const send = (event) => res.writable && res.write(`${JSON.stringify(event)}\n`);
    let request;
    try {
      const parts = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (size > (isSyllabus ? 15e6 : 20_000)) throw new Error(isSyllabus ? 'That file is too big. Use one under 10 MB.' : 'That request is too long.');
        parts.push(part);
      }
      const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
      request = isSyllabus ? readSyllabusRequest(body) : readRequest(body);
    } catch (error) {
      res.writeHead(400, { 'content-type': 'application/x-ndjson' });
      return res.end(`${JSON.stringify({ type: 'error', message: error instanceof SyntaxError ? 'Invalid request.' : error.message })}\n`);
    }

    res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
    // Hosts can cut a connection that stays quiet while the AI is thinking.
    const heartbeat = setInterval(() => send({ type: 'ping' }), 10_000);
    res.on('close', () => clearInterval(heartbeat));
    const person = whoIs(req);
    if (isSyllabus) {
      // The syllabus itself is never saved on disk.
      let giveBack;
      try {
        giveBack = limits?.take(person);
        send({ type: 'progress', message: 'Reading your syllabus' });
        const { ai } = await getServices();
        send({ type: 'syllabus', syllabus: await ai.readSyllabus(request) });
      } catch (error) {
        giveBack?.();
        console.error(error.message);
        send({ type: 'error', message: explain(error) });
      }
      return res.end();
    }

    const key = createHash('sha256').update(JSON.stringify([RULES_VERSION, { ...request, goal: request.goal.toLowerCase() }])).digest('hex');
    const file = path.join(cacheDir, `${key}.json`);
    try {
      let result = await readCache(file);
      if (!result) {
        // Two identical requests share one build instead of paying twice.
        let job = building.get(key);
        if (!job) {
          const giveBack = limits?.take(person);
          job = { listeners: new Set() };
          job.promise = (async () => {
            const built = await buildPath(request, { ...(await getServices()), onProgress: (message) => job.listeners.forEach((l) => l(message)) });
            await mkdir(cacheDir, { recursive: true });
            await writeFile(file, JSON.stringify({ savedAt: Date.now(), path: built }));
            return built;
          })()
            .catch((error) => {
              giveBack?.();
              throw error;
            })
            .finally(() => building.delete(key));
          building.set(key, job);
        }
        const listener = (message) => send({ type: 'progress', message });
        job.listeners.add(listener);
        result = await job.promise.finally(() => job.listeners.delete(listener));
      }
      send({ type: 'path', path: result });
    } catch (error) {
      console.error(error instanceof LimitError ? error.message : error);
      send({ type: 'error', message: explain(error) });
    }
    res.end();
  });
}
