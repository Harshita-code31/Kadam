import { readFile } from 'node:fs/promises';
import { connect } from './ai.js';
import { createYouTube } from './youtube.js';

const LIST = new URL('../recommendations.json', import.meta.url);

let ai; // kept between requests, so it remembers which model is busy

export async function getServices() {
  const { YOUTUBE_API_KEY, GEMINI_API_KEY } = process.env;
  if (!YOUTUBE_API_KEY) throw new Error('No YouTube key found. Add YOUTUBE_API_KEY to .env, then restart the server.');
  if (!GEMINI_API_KEY) throw new Error('No Gemini key found. Add GEMINI_API_KEY to .env, then restart the server.');
  let recommended;
  try {
    recommended = JSON.parse(await readFile(LIST, 'utf8')).filter((r) => r.name && r.url?.startsWith('https://'));
  } catch {
    throw new Error('recommendations.json has a typing mistake. Fix it or replace its contents with [].');
  }
  ai ??= connect(GEMINI_API_KEY);
  return { ai, youtube: createYouTube(YOUTUBE_API_KEY), recommended };
}
