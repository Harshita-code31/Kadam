// Every YouTube result comes from two Apify Actors, one for videos and one for comments. This file does not use the YouTube Data API.
import { MIN_COURSE_VIEWS, MIN_SECONDS, median, parseDuration } from './rules.js';

const SEARCH = 'grow_media~youtube-search-api';
const COMMENTS = 'apidojo~youtube-comments-scraper';
// Apify charges for each result, so these numbers set what a path costs.
const RESULTS = 20;
const COURSE_RESULTS = 30;
const TEACHERS = 3;
// The most one run may ever cost, in US dollars.
const MAX_SEARCH_CHARGE = 0.05;
const MAX_COMMENTS_CHARGE = 0.02;

// Apify's free plan refuses extra runs when too many go at once, so everyone's requests share a short queue.
const AT_ONCE = 4;
const TRIES = 4;

export class YouTubeError extends Error {}

export function createQueue(size) {
  let active = 0;
  const waiting = [];
  return async (job) => {
    if (active >= size) await new Promise((start) => waiting.push(start)); // the finished job hands over its place
    else active++;
    try {
      return await job();
    } finally {
      if (waiting.length) waiting.shift()();
      else active--;
    }
  };
}
const queue = createQueue(AT_ONCE);

const toVideo = (v) => ({
  id: v.id,
  title: v.title ?? '',
  channel: v.channelName ?? '',
  channelId: v.channelId,
  channelUrl: v.channelUrl,
  description: v.text ?? '',
  publishedAt: v.date,
  seconds: parseDuration(v.duration), // live and upcoming videos have no length, so the rules drop them
  views: Number(v.viewCount ?? 0),
  likes: v.likes == null ? null : Number(v.likes),
  subscribers: v.hiddenSubscriberCount ? undefined : v.numberOfSubscribers,
});

export function createYouTube(token, fetchImpl = fetch, retryWait = 3000) {
  // Gives back { ok, status, body }. A run refused for being one too many is not charged, so it is tried again.
  async function run(actor, input, maxCharge, seconds) {
    for (let attempt = 1; ; attempt++) {
      const result = await queue(async () => {
        const response = await start(actor, input, maxCharge, seconds);
        return { ok: response.ok, status: response.status, body: await response.json().catch(() => null) };
      });
      if (!/concurrent-runs|rate-limit/.test(result.body?.error?.type) || attempt === TRIES) return result;
      await new Promise((done) => setTimeout(done, retryWait * attempt));
    }
  }

  function start(actor, input, maxCharge, seconds) {
    const url = new URL(`https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items`);
    url.searchParams.set('timeout', String(seconds));
    url.searchParams.set('maxTotalChargeUsd', String(maxCharge));
    return fetchImpl(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout((seconds + 10) * 1000),
    });
  }

  async function search(q, language, maxResults = RESULTS) {
    let result;
    try {
      result = await run(SEARCH, { q, maxResults, order: 'relevance', safeSearch: 'moderate', ...(language && { relevanceLanguage: language }) }, MAX_SEARCH_CHARGE, 60);
    } catch {
      throw new YouTubeError('The video search did not answer. Please try again in a minute.');
    }
    const { ok, status, body } = result;
    if (ok && Array.isArray(body)) {
      const seen = new Set();
      return body.filter((v) => v.type === 'video' && v.id && !v.isMembersOnly && !seen.has(v.id) && seen.add(v.id)).map(toVideo);
    }
    const reason = body?.error?.type ?? status;
    if (status === 401) throw new YouTubeError('Apify did not accept the token. Check APIFY_TOKEN in .env, then restart the server.');
    if (/concurrent-runs|rate-limit/.test(reason)) throw new YouTubeError('Kadam is busy right now. Please try again in a minute.');
    if (status === 402 || /usage|limit-exceeded/.test(reason)) throw new YouTubeError('The video search allowance is used up for now. Please try again later.');
    throw new YouTubeError(`The video search failed (${reason}). Please try again in a minute.`);
  }

  // One teacher's own videos on a topic, oldest first. It stands in for a playlist, which the Actor cannot read.
  async function course(channelId, q, language, teacher = '') {
    const found = await search(`${q} ${teacher}`.trim(), language, COURSE_RESULTS);
    const videos = found
      .filter((v) => v.channelId === channelId && v.seconds >= MIN_SECONDS)
      .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
    if (videos.length < 2) return undefined;
    const [{ channel, channelUrl }] = videos;
    return { id: channelId, title: 'Lessons on this topic', channel, url: channelUrl ?? `https://www.youtube.com/channel/${channelId}`, videos, truncated: false };
  }

  // The most watched teachers on a topic. Unproven ones are dropped before a search is spent on them.
  async function searchCourses(q, language) {
    const byTeacher = new Map();
    for (const v of await search(q, language, COURSE_RESULTS)) {
      if (v.channelId && v.seconds >= MIN_SECONDS) byTeacher.set(v.channelId, [...(byTeacher.get(v.channelId) ?? []), v]);
    }
    const total = (videos) => videos.reduce((sum, v) => sum + v.views, 0);
    const teachers = [...byTeacher]
      .filter(([, videos]) => median(videos.map((v) => v.views)) >= MIN_COURSE_VIEWS)
      .sort(([, a], [, b]) => total(b) - total(a))
      .slice(0, TEACHERS);
    return (await Promise.all(teachers.map(([id, [{ channel }]]) => course(id, q, language, channel)))).filter(Boolean);
  }

  // What learners say. Only the words are kept, never who wrote them. A path can be built without them, so failures are only logged.
  async function comments(videoId, count = 15) {
    try {
      const input = { startUrls: [`https://www.youtube.com/watch?v=${videoId}`], sort: 'top', maxItems: count, includeReplies: false };
      const { ok, status, body } = await run(COMMENTS, input, MAX_COMMENTS_CHARGE, 35);
      if (!ok || !Array.isArray(body)) throw new Error(body?.error?.type ?? status);
      return body
        .filter((c) => c.type === 'comment' && typeof c.text === 'string')
        .map((c) => c.text.replace(/\S+@\S+|@\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 180))
        .filter(Boolean)
        .slice(0, count);
    } catch (error) {
      console.error(`Comments were skipped (${error.message}).`);
      return [];
    }
  }

  return { comments, searchVideos: (q, language) => search(q, language), searchCourses, course };
}
