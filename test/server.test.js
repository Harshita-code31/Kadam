import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { clearOldPaths, createApp, readRequest, readSyllabusRequest } from '../server/app.js';
import { createAi } from '../server/ai.js';
import { createQueue, createYouTube } from '../server/youtube.js';
import { makePairs, parseCsv, scoreRows, CHECKS } from '../eval/blind.js';
import { createLimits, visitor } from '../server/limits.js';
import { fakeAi, request, subtopic, video } from './helpers.js';

const origin = `chrome-extension://${'a'.repeat(32)}`;

test('server: progress, cache, sharing, and who may call it', async (t) => {
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'path-'));
  let builds = 0;
  const app = createApp({
    cacheDir,
    getServices: () => (builds++, { ai: fakeAi({ subtopics: [subtopic('s1')], format: { choice: 'custom' } }), youtube: { searchVideos: async () => [video('v1')], searchCourses: async () => [] } }),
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
      return { ai: fakeAi({ subtopics: [subtopic('s1')], format: { choice: 'custom' } }), youtube: { searchVideos: async () => [video('v1')], searchCourses: async () => [] } };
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
  const privacy = await (await fetch(`${base}/privacy`)).text();
  assert.match(privacy, /Google Gemini/);
  assert.match(privacy, /Apify/);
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

const item = (id, extra = {}) => ({ id, type: 'video', title: id, channelName: 'T', channelId: 'UC1', channelUrl: 'https://www.youtube.com/@t', text: 'about', date: '2025-01-01T00:00:00Z', duration: '00:10:00', viewCount: 9000, numberOfSubscribers: 50, ...extra });
const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });

test('youtube: searches through Apify, hides the token, caps the charge and keeps order', async () => {
  const calls = [];
  const yt = createYouTube('SECRET', async (url, options) => {
    calls.push({ url: String(url), ...options, body: JSON.parse(options.body) });
    return reply(201, [item('b'), item('a', { likes: 7 }), item('b'), item('paid', { isMembersOnly: true }), item('x', { type: 'channel' }), item('live', { duration: null })]);
  });
  const found = await yt.searchVideos('q', 'hi');
  assert.deepEqual(found.map((v) => v.id), ['b', 'a', 'live']);
  assert.deepEqual([found[0].seconds, found[0].likes, found[1].likes, found[0].subscribers, found[2].seconds], [600, null, 7, 50, 0]);
  assert.match(calls[0].url, /^https:\/\/api\.apify\.com\/.*maxTotalChargeUsd=/);
  assert.ok(!calls[0].url.includes('SECRET'));
  assert.equal(calls[0].headers.authorization, 'Bearer SECRET');
  assert.deepEqual([calls[0].body.q, calls[0].body.relevanceLanguage], ['q', 'hi']);
});

test('youtube: explains failures', async () => {
  const failing = (status, type) => createYouTube('k', async () => reply(status, { error: { type } })).searchVideos('q');
  await assert.rejects(failing(401, 'user-or-token-not-found'), /APIFY_TOKEN/);
  await assert.rejects(failing(402, 'not-enough-usage-to-run-paid-actor'), /allowance is used up/);
  await assert.rejects(failing(403, 'platform-feature-disabled-monthly-usage-hard-limit-exceeded'), /allowance is used up/);
  await assert.rejects(failing(500), /failed \(500\)/);
  await assert.rejects(createYouTube('k', async () => { throw new Error('offline'); }).searchVideos('q'), /did not answer/);
});

test('youtube: comments carry no names or addresses, and a failure is not an error', async () => {
  const calls = [];
  const rows = [{ type: 'comment', text: '@someone cleared my\n  semester exam me@mail.com', author: { name: 'Real Name' } }, { type: 'comment', text: '@only' }, { type: 'other', text: 'no' }];
  const yt = createYouTube('SECRET', async (url, options) => (calls.push([String(url), JSON.parse(options.body)]), reply(201, rows)));
  assert.deepEqual(await yt.comments('v', 15), ['cleared my semester exam']);
  assert.match(calls[0][0], /youtube-comments-scraper.*maxTotalChargeUsd=0\.02/);
  assert.deepEqual([calls[0][1].maxItems, calls[0][1].includeReplies], [15, false]);
  assert.deepEqual(await createYouTube('k', async () => reply(402, { error: { type: 'no-credit' } })).comments('v'), []);
  assert.deepEqual(await createYouTube('k', async () => { throw new Error('offline'); }).comments('v'), []);
});

test('youtube: runs wait their turn, and one refused for being too many is tried again', async () => {
  const queue = createQueue(2);
  let active = 0;
  let most = 0;
  const job = async () => {
    most = Math.max(most, ++active);
    await new Promise((r) => setTimeout(r, 2));
    active--;
  };
  await Promise.all([...Array.from({ length: 7 }, () => queue(job)), assert.rejects(queue(async () => { throw new Error('x'); }))]);
  assert.equal(most, 2);
  await queue(job);

  let calls = 0;
  const refused = reply(402, { error: { type: 'concurrent-runs-limit-exceeded' } });
  assert.equal((await createYouTube('k', async () => (++calls < 3 ? refused : reply(201, [item('a')])), 1).searchVideos('q')).length, 1);
  assert.equal(calls, 3);
  await assert.rejects(createYouTube('k', async () => refused, 1).searchVideos('q'), /busy right now/);
});

test('youtube: a course is one proven teacher\'s own videos, oldest first', async () => {
  const queries = [];
  const other = { channelId: 'UC2', channelName: 'Unknown', viewCount: 40 };
  const yt = createYouTube('k', async (_url, { body }) => {
    queries.push(JSON.parse(body).q);
    return reply(201, [item('new', { date: '2025-03-01T00:00:00Z' }), item('old', { date: '2020-01-01T00:00:00Z' }), item('short', { duration: '00:00:40' }), item('o1', other), item('o2', other)]);
  });
  const courses = await yt.searchCourses('deadlock', 'en');
  assert.deepEqual(queries, ['deadlock', 'deadlock T'], 'no search is spent on an unproven teacher');
  assert.deepEqual(courses.map((c) => [c.id, c.channel, c.url, c.videos.map((v) => v.id)]), [['UC1', 'T', 'https://www.youtube.com/@t', ['old', 'new']]]);
  assert.equal(await yt.course('UC9', 'deadlock', 'en', 'Gone'), undefined);
});

test('ai: asks for checked JSON, does not store it, and explains failures', async () => {
  const seen = [];
  const plan = { title: 'X', level: 'Beginner', size: 'small', kind: 'course', overallQuery: 'x', playlistQuery: 'x', maxAgeYears: null, subtopics: [subtopic('s1', { bridge: 'Now that you know' }), subtopic('s1')] };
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
  const answer = { title: 'Y', level: 'Beginner', size: 'small', kind: 'course', overallQuery: 'x', playlistQuery: 'x', maxAgeYears: null, subtopics: [subtopic('s3', { title: 'Renamed', skippable: true }), subtopic('s1'), subtopic('s9')] };
  const plan = await createAi({ interactions: { create: async () => ({ status: 'completed', output_text: JSON.stringify(answer) }) } }).plan({ ...request, topics });
  assert.deepEqual(plan.subtopics.map((s) => s.title), topics);
  assert.equal(plan.subtopics[2].query, 'query s3');
  assert.match(plan.subtopics[1].query, /Moment of inertia/);
  assert.ok(plan.subtopics.every((s) => !s.skippable));
});

test('syllabus: reading cleans up units and refuses things that are not a syllabus', async () => {
  const read = (output, input = { text: 'x' }, seen = []) => createAi({ interactions: { create: async (p) => (seen.push(p), { status: 'completed', output_text: JSON.stringify(output) }) } }).readSyllabus(input);
  const many = Array.from({ length: 23 }, (_, i) => `T${i}`);
  const result = await read({ isSyllabus: true, audience: 'Class 11', title: 'Physics', units: [{ title: 'A', topics: [' Torque ', 'Torque', ''] }, { title: 'Empty', topics: [] }, { title: 'B', topics: many }] });
  assert.deepEqual(result.units.map((u) => [u.title, u.topics.length]), [['A', 1], ['B, part 1', 20], ['B, part 2', 3]]);
  await assert.rejects(read({ isSyllabus: false, audience: '', title: '', units: [] }), /No topics found/);
  const seen = [];
  await read({ isSyllabus: true, audience: '', title: 'P', units: [{ title: 'A', topics: ['x'] }] }, { pdf: 'JVBERi0' }, seen);
  assert.equal(seen[0].input[0].mime_type, 'application/pdf');
  await read({ isSyllabus: true, audience: '', title: 'P', units: [{ title: 'A', topics: ['x'] }] }, { image: { data: '/9j/4A', type: 'image/jpeg' } }, seen);
  assert.deepEqual(seen[1].input[0], { type: 'image', data: '/9j/4A', mime_type: 'image/jpeg' });
});

test('syllabus: requests are checked, and a plain goal still needs no syllabus', () => {
  assert.equal(readRequest(request).topics, undefined);
  assert.deepEqual(readRequest({ ...request, topics: ['A', ' A ', 'B', 4] }).topics, ['A', 'B']);
  assert.throws(() => readRequest({ ...request, topics: [] }), /at least one/);
  assert.throws(() => readRequest({ ...request, topics: Array.from({ length: 26 }, (_, i) => `t${i}`) }), /25 topics/);
  const extra = readRequest({ ...request, audience: ' BTech  student ', choices: ['A to B', 5, '', ...Array(9).fill('C to D')], playlistId: 'UCabcdef_123-4', teacher: ' Gate  Smashers ' });
  assert.equal(extra.teacher, 'Gate Smashers');
  assert.equal(extra.audience, 'BTech student');
  assert.equal(extra.choices.length, 5);
  assert.throws(() => readRequest({ ...request, playlistId: 'x&key=1' }), /cannot be used/);
  assert.throws(() => readSyllabusRequest({ pdf: 'aGVsbG8=' }), /not a PDF/);
  assert.equal(readSyllabusRequest({ image: 'iVBORw0KGgoAAA' }).image.type, 'image/png');
  assert.throws(() => readSyllabusRequest({ image: 'aGVsbG8=' }), /JPG, PNG or WebP/);
  assert.throws(() => readSyllabusRequest({ text: 'hi' }), /Paste your syllabus/);
});

test('ai: a short busy spike is retried once, but running out of requests is not', async () => {
  const plan = { title: 'X', level: 'Beginner', size: 'small', kind: 'course', overallQuery: 'x', playlistQuery: 'x', maxAgeYears: null, subtopics: [subtopic('s1', { bridge: 'Now that you know' }), subtopic('s1')] };
  let calls = 0;
  const failing = (status, times) => ({ interactions: { create: async () => {
    calls += 1;
    if (calls <= times) throw Object.assign(new Error('no'), { status });
    return { status: 'completed', output_text: JSON.stringify(plan) };
  } } });
  await createAi(failing(503, 2), 1000, 1).plan(request);
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(createAi(failing(429, 99), 1000, 1).plan(request));
  assert.equal(calls, 2);
});
