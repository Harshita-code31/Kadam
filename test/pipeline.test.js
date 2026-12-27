import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPath, recommendationFor } from '../server/pipeline.js';
import { fakeAi, good, request, subtopic, video } from './helpers.js';

const subtopics = ['s1', 's2', 's3', 's4', 's5', 's6'].map((id) => subtopic(id));
const playlist = { id: 'PL1', title: 'Full course', channel: 'Teacher', url: 'https://www.youtube.com/@teacher', truncated: false, videos: [video('p1'), video('p2')] };
function fakeYouTube() {
  const searches = [];
  return {
    searches,
    searchVideos: async (q) => (searches.push(q), q === 'all' ? [video('whole')] : [video(`${q}-1`), video(`${q}-2`)]),
    searchCourses: async (q) => (searches.push(q), [playlist]),
  };
}

test('one video when one is enough, without spending more searches', async () => {
  const youtube = fakeYouTube();
  const path = await buildPath(request, { ai: fakeAi({ size: 'small', subtopics, format: { choice: 'single', id: 'whole' } }), youtube });
  assert.equal(path.format, 'single');
  assert.equal(path.steps[0].video.id, 'whole');
  assert.deepEqual(youtube.searches, ['all']);
});

test('a playlist, with only the missing topic searched', async () => {
  const youtube = fakeYouTube();
  const path = await buildPath(request, { ai: fakeAi({ subtopics, format: { choice: 'playlist', id: 'PL1', missing: ['s4', 'made-up'] } }), youtube });
  assert.equal(path.format, 'playlist');
  assert.equal(path.playlist.videos.length, 2);
  assert.equal(path.playlist.url, 'https://www.youtube.com/@teacher');
  assert.equal(path.playlist.videos[0].url, 'https://www.youtube.com/watch?v=p1');
  assert.deepEqual(path.steps.map((s) => s.id), ['s4']);
  assert.deepEqual(youtube.searches, ['all', 'list', 'query s4']);
});

test('a custom path in syllabus order', async () => {
  const ai = fakeAi({ subtopics, format: { choice: 'custom' } });
  const path = await buildPath(request, { ai, youtube: fakeYouTube() });
  assert.equal(path.format, 'custom');
  assert.deepEqual(path.steps.map((s) => s.id), subtopics.map((s) => s.id));
  assert.deepEqual(ai.calls, [6]);
  assert.ok(path.steps[0].youtubeTopResult);
});

test('an invented ID falls back to a custom path', async () => {
  for (const choice of ['single', 'playlist']) {
    const path = await buildPath(request, { ai: fakeAi({ subtopics, format: { choice, id: 'fake' } }), youtube: fakeYouTube() });
    assert.equal(path.format, 'custom');
  }
});

test('says so when nothing passes', async () => {
  const ai = fakeAi({ subtopics, format: { choice: 'custom' }, verdict: () => good({ answersQuestion: false }) });
  await assert.rejects(buildPath(request, { ai, youtube: fakeYouTube() }), /No video passed/);
});

test('matches recommended names exactly, including Hindi', () => {
  const list = [{ name: 'Physics Wallah', url: 'https://a' }, { name: 'भौतिक गुरु', url: 'https://b' }];
  assert.equal(recommendationFor(video('x', { channel: 'physics wallah' }), list).url, 'https://a');
  assert.equal(recommendationFor(video('x', { channel: 'भौतिक गुरु' }), list).url, 'https://b');
  assert.equal(recommendationFor(video('x', { channel: 'Physics Wallah Fans' }), list), undefined);
});

test('a custom path that ends up as one video is shown as a single video', async () => {
  const subtopics = [subtopic('s1'), subtopic('s2')];
  const ai = fakeAi({ subtopics, format: { choice: 'custom' }, verdict: (s) => good({ alsoCovers: s.id === 's1' ? ['s2'] : [] }) });
  const youtube = { searchVideos: async (q) => [video(`v-${q}`)], searchCourses: async () => [] };
  const path = await buildPath(request, { ai, youtube });
  assert.equal(path.format, 'single');
  assert.equal(path.steps.length, 1);
  assert.deepEqual(path.gaps, []);
});

test('syllabus coverage: a playlist may leave gaps, and every topic is accounted for', async () => {
  const topics = subtopics.slice(0, 6).map((s) => s.title);
  const youtube = { ...fakeYouTube(), searchCourses: async () => [playlist] };
  const search = youtube.searchVideos;
  youtube.searchVideos = async (q) => (q === 'query s4' ? [] : search(q));
  const format = { choice: 'playlist', id: 'PL1', missing: ['s2', 's4'] };
  const path = await buildPath({ ...request, topics }, { ai: fakeAi({ subtopics, format }), youtube });
  assert.equal(path.format, 'playlist');
  assert.deepEqual(path.coverage.filter((t) => !t.covered).map((t) => t.title), ['Topic s4']);
  assert.equal(path.coverage.length, 6);
  assert.equal((await buildPath(request, { ai: fakeAi({ subtopics, format }), youtube })).coverage, undefined);
});

test('a course playlist is cut down to the unit, in syllabus order', async () => {
  const course = { id: 'PL1', title: 'Full course', channel: 'Teacher', truncated: false, videos: Array.from({ length: 77 }, (_, i) => video(`c${i + 1}`)) };
  const topics = ['Intro', 'Structures', 'Calls', 'Rare'];
  const subtopics = topics.map((title, i) => subtopic(`s${i + 1}`, { title }));
  const youtube = { ...fakeYouTube(), searchCourses: async () => [course] };
  const format = { choice: 'playlist', id: 'PL1', missing: [] };
  const path = await buildPath({ ...request, topics }, { ai: fakeAi({ subtopics, format, picks: { s1: [1, 2], s2: [13, 2], s3: [9] } }), youtube });
  assert.deepEqual(path.playlist.videos.map((v) => v.id), ['c1', 'c2', 'c13', 'c9']);
  assert.deepEqual(path.playlist.videos[1].topics, ['Intro', 'Structures']);
  assert.equal(path.playlist.total, 77);
  assert.deepEqual(path.steps.map((s) => s.title), ['Rare'], 'a topic the playlist lacks is searched for');
  assert.equal(path.coverage.length, 4);

  const poor = await buildPath({ ...request, topics }, { ai: fakeAi({ subtopics, format, picks: {} }), youtube });
  assert.equal(poor.format, 'custom', 'a playlist that teaches none of it is not used');

  const chapter = await buildPath(request, { ai: fakeAi({ subtopics, format, picks: { s1: [1] }, onlyThisGoal: true }), youtube });
  assert.equal(chapter.playlist.videos.length, 77, 'a playlist for just this chapter stays whole');

  const plain = await buildPath(request, { ai: fakeAi({ subtopics: subtopics.slice(0, 2), format, picks: { s1: [5], s2: [2] } }), youtube });
  assert.deepEqual(plain.playlist.videos.map((v) => v.id), ['c2', 'c5'], "without a syllabus the teacher's order stays");
});

test('ai: playlist picks ignore numbers and topics that do not exist', async () => {
  const seen = [];
  const { createAi } = await import('../server/ai.js');
  const answer = { onlyThisGoal: false, topics: [{ subtopicId: 's1', videos: [2, 1, 2, 99] }, { subtopicId: 'made-up', videos: [1] }] };
  const ai = createAi({ interactions: { create: async (p) => (seen.push(p), { status: 'completed', output_text: JSON.stringify(answer) }) } });
  const { picks } = await ai.pickFromPlaylist(request, [subtopic('s1'), subtopic('s2')], { title: 'x', videos: [video('a'), video('b')] });
  assert.deepEqual(picks.map((p) => p.videos.map((v) => v.id)), [['a', 'b'], []]);
  assert.match(seen[0].input, /Video b/, 'the AI sees the playlist');
});

test('teachers: language and coverage come before the first pick, and others are offered', async () => {
  const list = (id, channel) => ({ ...playlist, id, channel });
  const lists = [list('EN', 'English teacher'), list('HI', 'Hinglish teacher'), list('OK', 'Another'), list('NO', 'Weak')];
  const read = [];
  const youtube = { ...fakeYouTube(), searchCourses: async () => lists, course: async (id) => lists.find((l) => l.id === id), comments: async (id) => (read.push(id), ['nice']) };
  const teacher = (id, extra) => ({ id, teachesIn: 'Hinglish', learnedBy: 'BTech students', why: `${id} fits`, rightLanguage: true, coversGoal: true, fit: 'strong', ...extra });
  const teachers = [teacher('HI'), teacher('OK', { fit: 'fair' }), teacher('EN', { rightLanguage: false }), teacher('NO', { fit: 'weak' })];
  const subtopics = [subtopic('s1')];
  const path = await buildPath(request, { ai: fakeAi({ subtopics, format: { choice: 'playlist', id: 'EN', teachers } }), youtube });
  assert.equal(path.playlist.channel, 'Hinglish teacher', 'a pick in the wrong language is replaced');
  assert.equal(path.reason, 'HI fits');
  assert.deepEqual(path.otherTeachers.map((t) => t.channel), ['Another']);
  assert.ok(read.includes('p1'));
  assert.ok(read.every((id) => id.startsWith('p')), 'comments are read only for teachers');
  assert.ok(!JSON.stringify(path).includes('nice'), 'comments are not kept');

  const switched = await buildPath({ ...request, playlistId: 'OK' }, { ai: fakeAi({ subtopics }), youtube });
  assert.equal(switched.playlist.channel, 'Another');
  await assert.rejects(buildPath({ ...request, playlistId: 'OK' }, { ai: fakeAi({ subtopics, picks: {} }), youtube }), /do not seem to teach/);
  await assert.rejects(buildPath({ ...request, playlistId: 'gone' }, { ai: fakeAi({ subtopics }), youtube }), /Not enough videos/);
});

test('roadmap: open goals get the best video per topic, and unproven courses never win', async () => {
  const subtopics = [subtopic('s1'), subtopic('s2')];
  const format = { choice: 'playlist', id: 'PL' };
  let searched = 0;
  const youtube = (views) => ({ ...fakeYouTube(), searchCourses: async () => (searched++, [{ ...playlist, id: 'PL', videos: [video('p1', { views }), video('p2', { views })] }]) });
  const open = await buildPath(request, { ai: fakeAi({ subtopics, kind: 'open', format }), youtube: youtube(1e6) });
  assert.equal(open.format, 'custom');
  assert.equal(searched, 0, 'no search is spent on playlists for open goals');
  assert.equal((await buildPath(request, { ai: fakeAi({ subtopics, format }), youtube: youtube(45) })).format, 'custom', 'a 45-view course is not trusted');
  assert.equal((await buildPath(request, { ai: fakeAi({ subtopics, format }), youtube: youtube(50_000) })).format, 'playlist');
});
