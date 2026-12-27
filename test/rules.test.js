import assert from 'node:assert/strict';
import test from 'node:test';
import { assemble, isMidSeries, parseDuration, rank, rejectReason, shortlist } from '../server/rules.js';
import { good, subtopic, video } from './helpers.js';

const english = { language: 'English', maxAgeYears: null };

test('reads YouTube durations', () => {
  assert.equal(parseDuration('01:02:03'), 3723);
  assert.equal(parseDuration('00:00:45'), 45);
  assert.equal(parseDuration('15:59'), 959);
  assert.equal(parseDuration(undefined), 0);
});

test('spots half-cut series videos but not school classes', () => {
  for (const t of ['Rotation Part 3', 'Lecture 12: Torque', 'Rotational Motion | Lec-04']) assert.ok(isMidSeries(t), t);
  for (const t of ['Rotation Part 1', 'Class 11 Physics Rotation', 'Top 5 PM skills', 'Class 12 Boards']) assert.ok(!isMidSeries(t), t);
});

test('rejects on facts', () => {
  assert.equal(rejectReason(video('a'), english), null);
  assert.match(rejectReason(video('a', { seconds: 60 }), english), /short/);
  assert.match(rejectReason(video('a', { views: 20 }), english), /views/);
  assert.match(rejectReason(video('a', { audioLanguage: 'hi' }), english), /language/);
  assert.equal(rejectReason(video('a', { audioLanguage: 'en-IN' }), { ...english, language: 'Hindi' }), null);
  const old = video('a', { publishedAt: '2017-01-01T00:00:00Z' });
  assert.match(rejectReason(old, { ...english, maxAgeYears: 2 }), /out of date/);
  assert.equal(rejectReason(old, english), null, 'old is fine for stable topics');
});

test('relaxes the view limit only when a topic is niche', () => {
  const small = video('small', { views: 300 });
  assert.deepEqual(shortlist([small], english).map((v) => v.id), ['small']);
  assert.deepEqual(shortlist([small, video('a'), video('b')], english).map((v) => v.id), ['a', 'b']);
});

test('quality beats like ratio, which only breaks ties', () => {
  const loved = { video: video('loved', { likes: 900 }), verdict: good({ showsExamples: false }) };
  const better = { video: video('better', { likes: 10 }), verdict: good() };
  const tied = { video: video('tied', { likes: 500 }), verdict: good() };
  const wrong = { video: video('wrong', { likes: 4000 }), verdict: good({ rightLevel: false }) };
  assert.deepEqual(rank([loved, better, tied, wrong]).map((e) => e.video.id), ['tied', 'better', 'loved']);
});

test('outside recommendations count, hidden likes do not crash', () => {
  const plain = { video: video('plain', { likes: null }), verdict: good() };
  const recommended = { video: video('rec', { likes: null }), verdict: good(), recommendation: { url: 'https://x.org' } };
  assert.equal(rank([plain, recommended])[0].video.id, 'rec');
});

test('never repeats a video or a covered subtopic, and reports gaps', () => {
  const [s1, s2, s3, s4] = ['s1', 's2', 's3', 's4'].map((id) => subtopic(id));
  const a = { video: video('a'), verdict: good({ alsoCovers: ['s2', 'unknown'] }) };
  const b = { video: video('b'), verdict: good() };
  const { steps, gaps } = assemble([s1, s2, s3, s4], new Map([['s1', [a, b]], ['s2', [b]], ['s3', [a, b]], ['s4', []]]));
  assert.deepEqual(steps.map((s) => [s.subtopic.id, s.best.video.id]), [['s1', 'a'], ['s3', 'b']]);
  assert.deepEqual(steps[0].alsoCovers, ['Topic s2']);
  assert.deepEqual(steps[0].alternates, [], 'b is used later, so it is not offered as a swap');
  assert.deepEqual(gaps.map((g) => g.id), ['s4']);
});

test('popularity: a well-known credible video beats a small one, but not when it suits the learner worse', async () => {
  const { rank, shortlist } = await import('../server/rules.js');
  const { video, good } = await import('./helpers.js');
  const entry = (id, views, verdict) => ({ video: video(id, { views }), verdict: good(verdict) });
  const first = (...entries) => rank(entries)[0].video.id;
  assert.equal(first(entry('small', 1600, { credible: false }), entry('known', 600_000, { credible: true })), 'known');
  assert.equal(first(entry('fits', 20_000, { fit: 'strong' }), entry('famous', 2_000_000, { fit: 'weak' })), 'fits');
  assert.equal(first(entry('ok', 2000, {}), entry('wrong', 9_000_000, { answersQuestion: false })), 'ok');
  const many = Array.from({ length: 20 }, (_, i) => video(`v${i}`, { views: i === 15 ? 900_000 : 2000 }));
  assert.ok(shortlist(many, { language: 'English' }).some((v) => v.id === 'v15'), 'a famous video further down is still considered');
});
