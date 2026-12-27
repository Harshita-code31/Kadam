import { SERVER } from './config.js';

const LOCAL = SERVER.startsWith('http://127.0.0.1');
const $ = (id) => document.getElementById(id);

// Newest first. A goal is { key, path, done: [stepId] }.
// A syllabus is { key, syllabus: { title, units: [{ title, topics, entry }] }, language, level, known }.
let saved = [];
let current = null; // the open path
let course = null; // the open syllabus, if any
let watchTab = null;
// The last few times the learner switched teacher, such as "Neso Academy to Gate Smashers". Kept in this browser.
let choices = [];

// Everything shown is set as text, never as HTML, because titles come from strangers.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}

const store = () => chrome.storage.local.set({ saved, choices });

function remember(from, to) {
  choices = [`Switched from ${from} to ${to}`, ...choices].slice(0, 5);
}

async function watch(url) {
  // Keep reusing one tab so a long path does not leave twenty open.
  if (watchTab != null) {
    try {
      await chrome.tabs.update(watchTab, { url, active: true });
      return;
    } catch {
      watchTab = null; // the learner closed it
    }
  }
  watchTab = (await chrome.tabs.create({ url })).id;
}

function time(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} hr${m ? ` ${m} min` : ''}` : `${m} min`;
}

function entries({ path }) {
  const videos = path.playlist?.videos.map((v) => ({ id: v.id, minutes: v.minutes })) ?? [];
  return [...videos, ...path.steps.map((s) => ({ id: s.id, minutes: s.video.minutes }))];
}

function doneBox(id, title) {
  const box = el('input', { type: 'checkbox', checked: current.done.includes(id), ariaLabel: `Mark "${title}" as done` });
  box.addEventListener('change', () => {
    current.done = box.checked ? [...current.done, id] : current.done.filter((d) => d !== id);
    store();
    updateProgress();
  });
  return box;
}

function updateProgress() {
  const all = entries(current);
  const done = all.filter((e) => current.done.includes(e.id));
  const left = all.reduce((sum, e) => sum + e.minutes, 0) - done.reduce((sum, e) => sum + e.minutes, 0);
  $('progress-text').textContent = done.length === all.length ? 'All done' : `${done.length} of ${all.length} done, ${time(left)} left`;
  $('progress-bar').max = all.length;
  $('progress-bar').value = done.length;
}

function videoButton(video) {
  const button = el(
    'button',
    { type: 'button', className: 'video' },
    el('img', { src: `https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`, alt: '', loading: 'lazy' }),
    el('span', {}, el('strong', { textContent: video.title }), el('span', { className: 'muted small', textContent: `${video.channel}, ${time(video.minutes)}, ${video.year}${video.views ? `, ${views(video.views)}` : ''}` })),
  );
  button.addEventListener('click', () => watch(video.url));
  return button;
}

function stepItem(step) {
  step.firstVideo ??= step.video.id;
  const actions = el('div', { className: 'actions' });
  if (step.alternates.length) {
    const swap = el('button', { type: 'button', textContent: 'Try another teacher' });
    swap.addEventListener('click', () => {
      const [next, ...rest] = step.alternates;
      remember(step.video.channel, next.channel);
      step.alternates = [...rest, step.video];
      step.video = next;
      step.why = next.why;
      store();
      const fresh = stepItem(step);
      item.replaceWith(fresh);
      updateProgress();
      [...fresh.querySelectorAll('.actions button')].at(0)?.focus();
    });
    actions.append(swap);
  }
  if (step.video.recommendedBy) actions.append(el('a', { href: step.video.recommendedBy, target: '_blank', rel: 'noreferrer', className: 'small', textContent: 'Recommended here' }));
  const item = el(
    'li',
    { className: 'step' },
    doneBox(step.id, step.title),
    el('h3', { textContent: step.title }, step.skippable && el('span', { className: 'muted small', textContent: ' (you can skip this)' })),
    step.bridge && el('p', { className: 'bridge', textContent: step.bridge }),
    videoButton(step.video),
    step.why && el('p', { className: 'small', textContent: step.why }),
    step.alsoCovers.length > 0 && current.path.format !== 'single' && el('p', { className: 'small muted', textContent: `${step.video.id === step.firstVideo ? 'Also covers' : 'The first video also covered these, but this one may not'}: ${step.alsoCovers.join(', ')}` }),
    actions,
  );
  return item;
}

// A syllabus unit taught from a playlist: every topic in syllabus order, with its own videos.
function topicSections(path) {
  const { videos } = path.playlist;
  return path.coverage.filter((t) => t.covered).flatMap(({ title }) => {
    const own = videos.filter((v) => v.topics[0] === title);
    const step = path.steps.find((s) => s.title === title);
    const earlier = [...videos.filter((v) => v.topics.slice(1).includes(title)), ...path.steps.filter((s) => s.alsoCovers.includes(title)).map((s) => s.video)];
    return [
      el('h2', { textContent: title }),
      earlier.length > 0 && el('p', { className: 'small muted', textContent: `Also taught in: ${earlier.map((v) => v.title).join(', ')}` }),
      (own.length > 0 || step) && el('ol', { className: 'steps' }, ...own.map((v) => el('li', { className: 'step' }, doneBox(v.id, v.title), videoButton(v))), step && stepItem(step)),
    ].filter(Boolean);
  });
}

const views = (n) => `${new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)} views`;
const about = (t) => [t.teachesIn && `Teaches in ${t.teachesIn}`, t.learnedBy && `learned by ${t.learnedBy}`].filter(Boolean).join(', ');

// Other teachers who also fit. Switching rebuilds the path from their videos.
function teacherChoices(path) {
  const entry = current;
  if (!path.otherTeachers?.length || !entry.request) return null;
  return el(
    'details',
    { className: 'teachers' },
    el('summary', { textContent: 'Other teachers who may suit you' }),
    ...path.otherTeachers.map((teacher) => {
      const button = el('button', { type: 'button', textContent: `Switch to ${teacher.channel}` });
      const box = el('div', { className: 'teacher' }, about(teacher) && el('p', { className: 'small muted', textContent: about(teacher) }), el('p', { className: 'small', textContent: teacher.why }), button);
      button.addEventListener('click', () =>
        working(button, button, async () => {
          const { path: next } = await ask('/path', { ...entry.request, playlistId: teacher.id, teacher: teacher.channel });
          const before = path.playlist && { id: path.playlist.id, channel: path.playlist.channel, teachesIn: path.playlist.teachesIn, learnedBy: path.playlist.learnedBy, why: 'The teacher you had before.' };
          next.otherTeachers = [before, ...path.otherTeachers.filter((t) => t.id !== teacher.id)].filter(Boolean);
          Object.assign(next.playlist ?? {}, { teachesIn: teacher.teachesIn, learnedBy: teacher.learnedBy });
          if (path.playlist) remember(path.playlist.channel, teacher.channel);
          entry.path = next;
          entry.done = [];
          await store();
          if (current === entry) showPath();
        }),
      );
      return box;
    }),
  );
}

function showPath() {
  const { path } = current;
  $('form').after($('status'), $('error')); // keep them when the path below is replaced
  const back = el('button', { type: 'button', textContent: course ? 'Back to syllabus' : 'New path' });
  back.addEventListener('click', () => (course ? showSyllabus() : showForm()));
  const nodes = [
    el('div', { className: 'bar' }, back),
    el('h1', { textContent: path.title }),
    el('p', { className: 'muted', textContent: path.reason }),
    path.playlist && about(path.playlist) && el('p', { className: 'small muted', textContent: about(path.playlist) }),
    teacherChoices(path),
    el('p', { id: 'progress-text' }),
    el('progress', { id: 'progress-bar', ariaLabel: 'Path progress' }),
  ];
  if (path.coverage) {
    const covered = path.coverage.filter((t) => t.covered).length;
    nodes.push(
      el(
        'details',
        {},
        el('summary', { textContent: `${covered} of ${path.coverage.length} syllabus topics appear covered` }),
        el('ul', { className: 'small' }, ...path.coverage.map((t) => el('li', { textContent: `${t.title}${t.covered ? '' : ' (no good video found)'}` }))),
      ),
    );
  }
  if (path.playlist?.total > path.playlist?.videos.length) {
    nodes.push(
      el('p', { className: 'small muted' }, `Showing the ${path.playlist.videos.length} videos you need out of ${path.playlist.total} in `, el('a', { href: path.playlist.url, target: '_blank', rel: 'noreferrer', textContent: path.playlist.title }), `, by ${path.playlist.channel}.`),
    );
  }
  const byTopic = Boolean(path.coverage && path.playlist?.videos.every((v) => v.topics?.length));
  if (byTopic) nodes.push(...topicSections(path));
  if (path.playlist && !byTopic) {
    nodes.push(el('h2', { textContent: `${path.playlist.title}, by ${path.playlist.channel}` }));
    if (path.playlist.truncated) nodes.push(el('p', { className: 'small muted', textContent: 'This is a very long playlist, so only the first part is listed here.' }));
    nodes.push(el('ol', { className: 'steps' }, ...path.playlist.videos.map((v) => el('li', { className: 'step' }, doneBox(v.id, v.title), videoButton(v)))));
    if (path.steps.length) nodes.push(el('h2', { textContent: 'Not covered by this teacher' }));
  }
  let stage = null;
  let list;
  for (const step of byTopic ? [] : path.steps) {
    if (step.stage !== stage || !list) {
      stage = step.stage;
      if (!path.playlist) nodes.push(el('h2', { textContent: stage }));
      list = el('ol', { className: 'steps' });
      nodes.push(list);
    }
    list.append(stepItem(step));
  }
  if (path.gaps.length) {
    nodes.push(
      el('h2', { textContent: 'No good video found' }),
      el('p', { className: 'muted', textContent: 'Nothing passed the checks for these, so look for them yourself.' }),
      el('ul', {}, ...path.gaps.map((g) => el('li', {}, el('a', { href: g.searchUrl, target: '_blank', rel: 'noreferrer', textContent: g.title })))),
    );
  }
  $('path').replaceChildren(...nodes.filter(Boolean));
  show('path');
  updateProgress();
  scrollTo(0, 0);
}

function show(view) {
  for (const id of ['form', 'saved', 'status', 'error', 'syllabus', 'path']) $(id).hidden = id !== view;
}

async function working(button, place, job) {
  place.after($('status'), $('error')); // show messages beside the button that was pressed
  button.disabled = true;
  $('error').hidden = true;
  $('status').textContent = 'Starting…';
  $('status').hidden = false;
  try {
    await job();
  } catch (error) {
    $('error').textContent = error.message;
    $('error').hidden = false;
  } finally {
    $('status').hidden = true;
    button.disabled = false;
  }
}

function unitBox(unit, index) {
  const opened = course;
  const id = `unit-${index}`;
  const topics = el('textarea', { id, rows: Math.min(10, unit.topics.length + 1), value: unit.topics.join('\n') });
  const build = el('button', { type: 'button', className: 'primary', textContent: unit.entry ? 'Find videos again' : 'Find videos' });
  topics.addEventListener('input', () => {
    unit.topics = topics.value.split('\n').map((t) => t.trim()).filter(Boolean);
    count.textContent = summary();
  });
  topics.addEventListener('change', store);
  build.addEventListener('click', () =>
    working(build, build, async () => {
      const goal = `${unit.title} (${opened.syllabus.title})`.slice(0, 300);
      const request = { goal, topics: unit.topics, language: opened.language, level: opened.level, known: opened.known, audience: opened.syllabus.audience };
      const { path } = await ask('/path', { ...request, choices });
      unit.entry = { path, done: [], request };
      await store();
      if (course !== opened || current) return; // the learner moved on, and it is saved
      current = unit.entry;
      showPath();
    }),
  );
  const summary = () => {
    const found = unit.entry?.path.coverage;
    const topicCount = `${unit.topics.length} topic${unit.topics.length === 1 ? '' : 's'}`;
    return found ? `${found.filter((t) => t.covered).length} of ${found.length} topics appear covered` : topicCount;
  };
  const count = el('span', { className: 'muted small', textContent: summary() });
  const open = unit.entry && el('button', { type: 'button', textContent: 'Open videos' });
  open?.addEventListener('click', () => ((current = unit.entry), showPath()));
  return el('section', { className: 'unit' }, el('h2', { textContent: unit.title }), count, open && el('div', {}, open), el('details', { open: !unit.entry && index === 0 }, el('summary', { textContent: 'Check topics and find videos' }), el('label', { htmlFor: id, textContent: 'One topic per line' }), topics, build));
}

function showSyllabus() {
  current = null;
  const { syllabus } = course;
  const back = el('button', { type: 'button', textContent: 'New path' });
  back.addEventListener('click', showForm);
  $('form').after($('status'), $('error')); // keep them when the list below is replaced
  $('syllabus').replaceChildren(
    el('div', { className: 'bar' }, back),
    el('h1', { textContent: syllabus.title }),
    el('p', { className: 'muted', textContent: 'Check that the topics match your syllabus, and fix any that were misread. Then find videos one unit at a time, because every search uses part of a shared allowance.' }),
    ...syllabus.units.map(unitBox),
  );
  show('syllabus');
  scrollTo(0, 0);
}

function showForm() {
  current = course = null;
  $('form').after($('status'), $('error'));
  show('form');
  $('saved').hidden = !saved.length;
  $('saved').replaceChildren(
    el('h2', { textContent: 'Your paths' }),
    ...saved.map((entry) => {
      const title = entry.syllabus ? `${entry.syllabus.title} (syllabus)` : entry.path.title;
      const open = el('button', { type: 'button', textContent: title });
      open.addEventListener('click', () => {
        if (entry.syllabus) {
          course = entry;
          showSyllabus();
        } else {
          current = entry;
          showPath();
        }
      });
      const remove = el('button', { type: 'button', textContent: 'Remove', ariaLabel: `Remove ${title}` });
      remove.addEventListener('click', () => {
        saved = saved.filter((s) => s !== entry);
        store();
        showForm();
      });
      return el('div', { className: 'saved-row' }, open, remove);
    }),
  );
  if (choices.length) {
    const forget = el('button', { type: 'button', textContent: 'Forget my teacher switches' });
    forget.addEventListener('click', () => {
      choices = [];
      store();
      showForm();
    });
    $('saved').append(el('p', { className: 'small muted', textContent: 'Kadam uses your last teacher switches to match you better.' }), forget);
  }
}

async function ask(endpoint, request) {
  let response;
  // A free host pauses the server when nobody is using it.
  const waking = setTimeout(() => !LOCAL && ($('status').textContent = 'Waking up the server. This can take a minute…'), 4000);
  try {
    response = await fetch(`${SERVER}${endpoint}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request) });
  } catch {
    throw new Error(LOCAL ? 'The server is not running. Start it with "npm start", then try again.' : 'Could not reach Kadam. Check your internet, wait a minute, then try again.');
  } finally {
    clearTimeout(waking);
  }
  if (!LOCAL && !response.headers.get('content-type')?.includes('ndjson')) throw new Error('Kadam is not available right now. Please try again in a minute.');
  if (response.status === 404) throw new Error('The server is an older version. Stop it with Ctrl + C, then run "npm start" again.');
  if (!response.body || response.status === 403) throw new Error('Something else is using the server address. Close whatever is using port 8787.');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    buffer += value ?? '';
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines.filter(Boolean)) {
      const event = JSON.parse(line);
      if (event.type === 'progress') $('status').textContent = `${event.message}…`;
      if (event.type === 'error') throw new Error(event.message);
      if (event.type === 'path' || event.type === 'syllabus') return event;
    }
    if (done) throw new Error('The connection closed early. Please try again.');
  }
}

const hasSyllabus = () => Boolean($('syllabus-text').value.trim() || $('syllabus-file').files.length);

function syllabusChanged() {
  $('build').textContent = hasSyllabus() ? 'Read my syllabus' : 'Build my path';
  $('syllabus-clear').hidden = !hasSyllabus();
}

function clearSyllabus() {
  $('syllabus-text').value = $('syllabus-file').value = '';
  syllabusChanged();
}

function base64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Could not open that file.'));
    reader.readAsDataURL(file);
  });
}

async function save(entry) {
  saved = [entry, ...saved].slice(0, 20);
  await store();
}

$('syllabus-text').addEventListener('input', syllabusChanged);
$('syllabus-file').addEventListener('change', syllabusChanged);
$('syllabus-clear').addEventListener('click', clearSyllabus);

$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  const goal = $('goal').value.trim();
  const learner = { language: $('language').value, level: $('level').value, known: $('known').value };
  working($('build'), $('form'), async () => {
    chrome.storage.local.set({ language: learner.language });
    if (hasSyllabus()) {
      const [file] = $('syllabus-file').files;
      if (file?.size > 10 * 1024 * 1024) throw new Error('That file is too big. Use a PDF under 10 MB.');
      const { syllabus } = await ask('/syllabus', { focus: goal, ...(file ? { pdf: await base64(file) } : { text: $('syllabus-text').value }) });
      const entry = { key: crypto.randomUUID(), syllabus, ...learner };
      await save(entry);
      clearSyllabus();
      course = entry;
      showSyllabus();
    } else {
      if (goal.length < 3) throw new Error('Type what you want to learn, or add a syllabus.');
      const request = { goal, ...learner };
      const { path } = await ask('/path', { ...request, choices });
      current = { key: crypto.randomUUID(), path, done: [], request };
      await save(current);
      showPath();
    }
  });
});

$('privacy').href = `${SERVER}/privacy`;
if (!LOCAL) fetch(`${SERVER}/health`, { mode: 'no-cors' }).catch(() => {}); // start waking it while the learner types

const stored = await chrome.storage.local.get(['saved', 'language', 'choices']);
saved = stored.saved ?? [];
choices = stored.choices ?? [];
if (stored.language) $('language').value = stored.language;
showForm();
