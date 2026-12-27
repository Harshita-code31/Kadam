import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { clearOldPaths, createApp, readRequest, readSyllabusRequest } from '../server/app.js';
import { createAi } from '../server/ai.js';
import { createYouTube } from '../server/youtube.js';
import { makePairs, parseCsv, scoreRows, CHECKS } from '../eval/blind.js';
import { createLimits, visitor } from '../server/limits.js';
import { fakeAi, request, subtopic, video } from './helpers.js';

const origin = `chrome-extension://${'a'.repeat(32)}`;

test('server: progress, cache, sharing, and who may call it', async (t) => {
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'path-'));
  let builds = 0;
  const app = createApp({
    cacheDir,
    getServices: () => (builds++, { ai: fakeAi({ subtopics: [subtopic('s1')], format: { choice: 'custom' } }), youtube: { searchVideos: async () => [video('v1')], searchPlaylists: async () => [] } }),
  });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(async () => (app.close(), await rm(cacheDir, { recursive: true })));
  const call = async (body, headers = { origin }) => {
    const res = await fetch(`http://127.0.0.1:${app.address().port}/path`, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: res.status, events: (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
  };
  const [first, twin] = await Promise.all([call(request), call(request)]);
  assert.equal(first.events[0].type, 'progress');
  assert.equal(first.events.at(-1).path.steps[0].video.id, 'v1');
  assert.equal(twin.events.at(-1).type, 'path');
  assert.equal((await call({ ...request, goal: 'LEARN x' })).events.length, 1, 'served from cache');
  assert.equal(builds, 1);
  assert.equal((await call(request, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call(request, {})).status, 403);
  assert.equal((await call({ ...request, goal: 'x' })).status, 400);
});

test('online: caps each person and the day, never charges for saved paths, and hides setup errors', async (t) => {
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'path-'));
  let broken = false;
  const app = createApp({
    cacheDir, online: true, whoIs: (req) => req.headers['x-forwarded-for'], limits: createLimits({ perPerson: 2, perDay: 3 }, () => 'today'),
    getServices: () => {
      if (broken) throw new Error('No Gemini key found. Add GEMINI_API_KEY to .env');
      return { ai: fakeAi({ subtopics: [subtopic('s1')], format: { choice: 'custom' } }), youtube: { searchVideos: async () => [video('v1')], searchPlaylists: async () => [] } };
    },
  });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(async () => (app.close(), await rm(cacheDir, { recursive: true })));
  const base = `http://127.0.0.1:${app.address().port}`;
  const ask = async (goal, ip) => {
    const res = await fetch(`${base}/path`, { method: 'POST', headers: { origin, 'x-forwarded-for': ip }, body: JSON.stringify({ ...request, goal }) });
    return JSON.parse((await res.text()).trim().split('\n').at(-1));
  };
  broken = true;
  const failed = await ask('goal one', 'a');
  assert.match(failed.message, /problem on its side/);
  assert.doesNotMatch(failed.message, /KEY/);
  broken = false;
  // The failure used one of the day's three, but not one of this person's two.
  assert.equal((await ask('goal one', 'a')).type, 'path');
  assert.equal((await ask('goal two', 'a')).type, 'path');
  assert.match((await ask('goal three', 'a')).message, /your 2 new paths/);
  assert.equal((await ask('goal one', 'a')).type, 'path', 'saved paths are free');
  assert.match((await ask('goal three', 'b')).message, /free limit for today/);
  assert.equal(await (await fetch(`${base}/health`)).text(), 'ok');
  assert.match(await (await fetch(`${base}/privacy`)).text(), /Google Gemini/);
});

test('limits: visitors cannot dodge the cap by faking an address', () => {
  const from = (headers, env) => visitor({ headers, socket: { remoteAddress: '10.0.0.1' } }, env);
  const azure = { WEBSITE_SITE_NAME: 'x' };
  assert.equal(from({ 'x-forwarded-for': '1.1.1.1, 203.0.113.9:51234' }, azure), '203.0.113.9');
  assert.equal(from({ 'x-forwarded-for': '203.0.113.9:60000', 'cf-connecting-ip': '1.1.1.1' }, azure), '203.0.113.9');
  assert.equal(from({ 'x-forwarded-for': '[2001:db8::1]:443' }, azure), '2001:db8::1');
  assert.equal(from({ 'x-forwarded-for': '2001:db8::1' }, azure), '2001:db8::1');
  assert.equal(from({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '1.1.1.1' }, { RENDER: 'true' }), '203.0.113.9');
  assert.equal(from({ 'x-forwarded-for': '1.1.1.1' }, {}), '10.0.0.1');
});

test('saved paths: only those older than a week are deleted', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'old-'));
  t.after(() => rm(dir, { recursive: true }));
  const [old, fresh] = ['a', 'b'].map((c) => `${c.repeat(64)}.json`);
  await writeFile(path.join(dir, old), JSON.stringify({ savedAt: Date.now() - 8 * 86400e3 }));
  await writeFile(path.join(dir, fresh), JSON.stringify({ savedAt: Date.now() }));
  await writeFile(path.join(dir, 'other.json'), '{"savedAt":1}');
  await clearOldPaths(dir);
  assert.deepEqual((await readdir(dir)).sort(), [fresh, 'other.json'].sort());
  await clearOldPaths(path.join(dir, 'missing'));
});

test('limits: start again the next day', () => {
  let day = 1;
  const limits = createLimits({ perPerson: 1, perDay: 1 }, () => day);
  limits.take('a');
  assert.throws(() => limits.take('a'), /new paths for today/);
  day = 2;
  limits.take('a');
});

test('youtube: keeps the key out of the URL, keeps order, explains quota errors', async () => {
  const urls = [];
  const ok = (body) => ({ ok: true, json: async () => body });
  const yt = createYouTube('SECRET', async (url, options) => {
    urls.push(String(url));
    assert.equal(options.headers['X-Goog-Api-Key'], 'SECRET');
    if (url.pathname.endsWith('search')) return ok({ items: [{ id: { videoId: 'b' } }, { id: { videoId: 'a' } }] });
    return ok({ items: ['a', 'b'].map((id) => ({ id, snippet: { title: id, channelTitle: 'c', publishedAt: '2025-01-01', liveBroadcastContent: 'none' }, contentDetails: { duration: 'PT10M' }, statistics: { viewCount: '9' } })) });
  });
  const found = await yt.searchVideos('q', 'en');
  assert.deepEqual(found.map((v) => v.id), ['b', 'a']);
  assert.equal(found[0].likes, null);
  assert.ok(urls.every((u) => !u.includes('SECRET')));
  const blocked = createYouTube('k', async () => ({ ok: false, status: 403, json: async () => ({ error: { errors: [{ reason: 'quotaExceeded' }] } }) }));
  await assert.rejects(blocked.searchVideos('q'), /limit is used up/);
});

test('ai: asks for checked JSON, does not store it, and explains failures', async () => {
  const seen = [];
  const plan = { title: 'X', level: 'Beginner', size: 'small', overallQuery: 'x', playlistQuery: 'x', maxAgeYears: null, subtopics: [subtopic('s1', { bridge: 'Now that you know' }), subtopic('s1')] };
  const reply = (create) => createAi({ interactions: { create } }).plan(request);
  const result = await reply(async (p) => (seen.push(p), { status: 'completed', output_text: JSON.stringify(plan) }));
  assert.equal(result.subtopics.length, 1, 'duplicate IDs are dropped');
  assert.equal(result.subtopics[0].bridge, '', 'the first step has nothing before it');
  assert.equal(seen[0].store, false);
  assert.equal(seen[0].response_format.schema.type, 'object');
  await assert.rejects(reply(async () => { throw Object.assign(new Error('x'), { status: 429 }); }), /free limit/);
  const tried = [];
  const slowFirst = createAi({ interactions: { create: (p) => (tried.push(p.model), tried.length === 1 ? new Promise(() => {}) : Promise.resolve({ status: 'completed', output_text: JSON.stringify(plan) })) } }, 20);
  assert.equal((await slowFirst.plan(request)).title, 'X', 'a model that hangs is replaced by the next one');
  assert.equal(new Set(tried).size, 2);
  await slowFirst.plan(request);
  assert.equal(tried.length, 3, 'the slow model is not tried again straight away');
  await assert.rejects(reply(async () => { throw Object.assign(new Error('400'), { status: 400, body: 'API_KEY_INVALID' }); }), /did not accept the key/);
  await assert.rejects(reply(async () => ({ status: 'completed', output_text: '{"title":' })), /incomplete answer/);
  await assert.rejects(reply(async () => ({ status: 'completed', output_text: '{}' })), /incomplete answer/);
  await assert.rejects(reply(async () => ({ status: 'incomplete' })), /stopped early/);
});

test('blind sheet: hides the source and scores only complete rows', () => {
  const step = (id, top) => ({ question: 'Q, "x"?', video: { id, url: id }, youtubeTopResult: { id: top, url: top } });
  assert.equal(makePairs([step('a', 'b'), step('c', 'c')]).length, 1, 'identical picks are not a comparison');
  assert.equal(makePairs([step('a', 'b')], () => 0)[0].a.who, 'youtube');
  const csv = `id,question,link,${CHECKS.join(',')}\n1a,"Q, ""x""?",u,y,y,y,y,y,y\r\n1b,q,u,y,y,y,n,n,n\n2a,q,u,y,,,,,\n`;
  const rows = parseCsv(csv);
  assert.equal(rows[0].question, 'Q, "x"?');
  assert.deepEqual(scoreRows(rows, { '1a': 'ours', '1b': 'youtube', '2a': 'ours' }), { pairs: 1, ours: 100, youtube: 50, wins: { ours: 1, youtube: 0, tie: 0 } });
});

test('syllabus: a plan keeps every topic in order, whatever the AI returns', async () => {
  const topics = ['Torque', 'Moment of inertia', 'Rolling'];
  const answer = { title: 'Y', level: 'Beginner', size: 'small', overallQuery: 'x', playlistQuery: 'x', maxAgeYears: null, subtopics: [subtopic('s3', { title: 'Renamed', skippable: true }), subtopic('s1'), subtopic('s9')] };
  const plan = await createAi({ interactions: { create: async () => ({ status: 'completed', output_text: JSON.stringify(answer) }) } }).plan({ ...request, topics });
  assert.deepEqual(plan.subtopics.map((s) => s.title), topics);
  assert.equal(plan.subtopics[2].query, 'query s3');
  assert.match(plan.subtopics[1].query, /Moment of inertia/);
  assert.ok(plan.subtopics.every((s) => !s.skippable));
});

test('syllabus: reading cleans up units and refuses things that are not a syllabus', async () => {
  const read = (output, input = { text: 'x' }, seen = []) => createAi({ interactions: { create: async (p) => (seen.push(p), { status: 'completed', output_text: JSON.stringify(output) }) } }).readSyllabus(input);
  const many = Array.from({ length: 23 }, (_, i) => `T${i}`);
  const result = await read({ isSyllabus: true, title: 'Physics', units: [{ title: 'A', topics: [' Torque ', 'Torque', ''] }, { title: 'Empty', topics: [] }, { title: 'B', topics: many }] });
  assert.deepEqual(result.units.map((u) => [u.title, u.topics.length]), [['A', 1], ['B, part 1', 20], ['B, part 2', 3]]);
  await assert.rejects(read({ isSyllabus: false, title: '', units: [] }), /No topics found/);
  const seen = [];
  await read({ isSyllabus: true, title: 'P', units: [{ title: 'A', topics: ['x'] }] }, { pdf: 'JVBERi0' }, seen);
  assert.equal(seen[0].input[0].mime_type, 'application/pdf');
});

test('syllabus: requests are checked, and a plain goal still needs no syllabus', () => {
  assert.equal(readRequest(request).topics, undefined);
  assert.deepEqual(readRequest({ ...request, topics: ['A', ' A ', 'B', 4] }).topics, ['A', 'B']);
  assert.throws(() => readRequest({ ...request, topics: [] }), /at least one/);
  assert.throws(() => readRequest({ ...request, topics: Array.from({ length: 26 }, (_, i) => `t${i}`) }), /25 topics/);
  assert.throws(() => readSyllabusRequest({ pdf: 'aGVsbG8=' }), /not a PDF/);
  assert.throws(() => readSyllabusRequest({ text: 'hi' }), /Paste your syllabus/);
});
