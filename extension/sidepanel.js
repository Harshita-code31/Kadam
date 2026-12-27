import { SERVER } from './config.js';
import { createPen, word } from './word.js';

const LOCAL = SERVER.startsWith('http://127.0.0.1');
const $ = (id) => document.getElementById(id);

// Newest first. A goal is { key, path, done: [stepId] }.
// A syllabus is { key, syllabus: { title, units: [{ title, topics, entry }] }, language, level, known }.
let saved = [];
let current = null; // the open path
let course = null; // the open syllabus, if any
let listOpen = false; // whether every saved path is showing on the first screen
let watchTab = null;
let file = null; // the attached syllabus: { name, body } where body is what the server gets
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

// The path as sections of numbered steps, in the order they are shown.
function sections(path) {
  const fromVideo = (v) => ({ id: v.id, title: v.title, video: v });
  const fromStep = (step) => ({ id: step.id, title: step.title, video: step.video, step });
  const videos = path.playlist?.videos ?? [];
  // A syllabus unit taught from a playlist: every topic in syllabus order, with its own videos.
  if (path.coverage && path.playlist && videos.every((v) => v.topics?.length)) {
    return path.coverage.filter((t) => t.covered).map(({ title }) => {
      const step = path.steps.find((s) => s.title === title);
      const earlier = [...videos.filter((v) => v.topics.slice(1).includes(title)), ...path.steps.filter((s) => s.alsoCovers.includes(title)).map((s) => s.video)];
      return {
        title,
        note: earlier.length ? `Also taught in: ${earlier.map((v) => v.title).join(', ')}` : '',
        items: [...videos.filter((v) => v.topics[0] === title).map(fromVideo), ...(step ? [fromStep(step)] : [])],
      };
    });
  }
  const list = [];
  if (path.playlist) {
    list.push({ title: `${path.playlist.title}, by ${path.playlist.channel}`, note: path.playlist.truncated ? 'This is a very long playlist, so only the first part is listed here.' : '', items: videos.map(fromVideo) });
    if (path.steps.length) list.push({ title: 'Not covered by this teacher', items: path.steps.map(fromStep) });
    return list;
  }
  for (const step of path.steps) {
    if (list.at(-1)?.title !== step.stage) list.push({ title: step.stage, items: [] });
    list.at(-1).items.push(fromStep(step));
  }
  return list;
}

function setDone(id, isDone) {
  current.done = isDone ? [...current.done.filter((d) => d !== id), id] : current.done.filter((d) => d !== id);
  store();
  renderPath();
}

// The next video is shown large. The others are rows where the text is as tall as the picture.
function videoButton(video, large) {
  const facts = [video.year, video.views && views(video.views)].filter(Boolean);
  const button = el(
    'button',
    { type: 'button', className: `video${large ? ' large' : ''}`, title: [video.title, ...facts].join(', ') },
    el('img', { src: `https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`, alt: '', loading: 'lazy' }),
    el(
      'span',
      { className: 'about' },
      el('strong', { textContent: video.title }),
      el('span', { className: 'muted small facts' }, el('span', { textContent: video.channel }), el('span', { textContent: [time(video.minutes), ...(large ? facts : [])].join(', ') })),
    ),
  );
  button.addEventListener('click', () => watch(video.url));
  return button;
}

function alternatives(step) {
  if (!step.alternates.length) return null;
  return el(
    'details',
    {},
    el('summary', { textContent: 'Other teachers for this step' }),
    ...step.alternates.map((next) => {
      const use = el('button', { type: 'button', className: 'link', textContent: `Switch to ${next.channel}` });
      use.addEventListener('click', () => {
        remember(step.video.channel, next.channel);
        step.alternates = [...step.alternates.filter((v) => v !== next), step.video];
        step.video = next;
        step.why = next.why;
        store();
        renderPath();
        focusOn(`[data-id="${step.id}"] .video`);
      });
      return el('div', { className: 'teacher' }, el('p', { textContent: next.title }), el('p', { className: 'small muted', textContent: [time(next.minutes), next.year, next.views && views(next.views)].filter(Boolean).join(', ') }), use);
    }),
  );
}

const focusOn = (selector) => document.querySelector(selector)?.focus();

// One stop on the line. A video from a playlist has no separate step title, so its own title is enough.
function stepItem({ id, title, video, step }, isNext) {
  const done = current.done.includes(id);
  const box = el('input', { type: 'checkbox', className: 'mark stop', checked: done, ariaLabel: `Mark "${title}" as done` });
  box.addEventListener('change', () => {
    setDone(id, box.checked);
    focusOn(`[data-id="${id}"] .mark`);
  });
  if (step) step.firstVideo ??= step.video.id;
  const li = el(
    'li',
    { className: `step${done ? ' done' : ''}${isNext ? ' next' : ''}` },
    box,
    step && el('h3', { textContent: title }, step.skippable && el('span', { className: 'muted small', textContent: ' (you can skip this)' })),
    step?.bridge && el('p', { className: 'muted', textContent: step.bridge }),
    videoButton(video, isNext),
    step?.why && step.why !== current.path.reason && el('p', { className: 'small', textContent: step.why }),
    step?.alsoCovers.length > 0 && current.path.format !== 'single' && el('p', { className: 'small muted', textContent: `${video.id === step.firstVideo ? 'Also covers' : 'The first video also covered these, but this one may not'}: ${step.alsoCovers.join(', ')}` }),
    video.recommendedBy && el('a', { href: video.recommendedBy, target: '_blank', rel: 'noreferrer', className: 'small', textContent: 'Recommended here' }),
    step && alternatives(step),
  );
  li.dataset.id = id;
  return li;
}

function setHeading({ title, note, back }) {
  const button = el('button', { type: 'button', className: 'back', ariaLabel: back.label, title: back.label }, $(back.icon).content.cloneNode(true));
  button.addEventListener('click', back.go);
  $('heading').replaceChildren(button, el('h1', { textContent: title }), el('p', { className: 'muted', textContent: note }));
}

// Runs the line from the word down to the last stop, and fills it as far as the learner has got.
// offsetTop ignores the steps' own animation, so this is right even while they are arriving.
function drawRail() {
  const stops = [...document.querySelectorAll('#path .stop, #syllabus .stop')].filter((s) => s.offsetParent);
  if (!stops.length) return;
  const middle = (stop) => {
    let top = stop.offsetHeight / 2;
    for (let node = stop; node; node = node.offsetParent) top += node.offsetTop;
    return top - $('rail').offsetTop;
  };
  const isDone = (stop) => stop.checked || stop.classList.contains('checked');
  const next = stops.findIndex((stop) => !isDone(stop));
  $('rail').style.height = `${middle(stops.at(-1))}px`;
  $('rail').firstElementChild.style.height = next === 0 ? 0 : `${middle(stops.at(next))}px`;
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
      const button = el('button', { type: 'button', className: 'link', textContent: `Switch to ${teacher.channel}` });
      const box = el('div', { className: 'teacher' }, about(teacher) && el('p', { className: 'small muted', textContent: about(teacher) }), el('p', { className: 'small', textContent: teacher.why }), button);
      button.addEventListener('click', () =>
        working(button, button, `Switching to ${teacher.channel}`, async () => {
          const { path: next } = await ask('/path', { ...entry.request, playlistId: teacher.id, teacher: teacher.channel });
          const before = path.playlist && { id: path.playlist.id, channel: path.playlist.channel, teachesIn: path.playlist.teachesIn, learnedBy: path.playlist.learnedBy, why: 'The teacher you had before.' };
          next.otherTeachers = [before, ...path.otherTeachers.filter((t) => t.id !== teacher.id)].filter(Boolean);
          Object.assign(next.playlist ?? {}, { teachesIn: teacher.teachesIn, learnedBy: teacher.learnedBy });
          if (path.playlist) remember(path.playlist.channel, teacher.channel);
          entry.path = next;
          entry.done = [];
          await store();
          if (current === entry) showPath(true);
        }),
      );
      return box;
    }),
  );
}

function showPath(isNew) {
  renderPath();
  if (isNew === true) $('path').classList.add('new');
  show('path');
  scrollTo(0, 0);
}

function renderPath() {
  const { path } = current;
  $('form').after($('error')); // keep them when the path below is replaced
  const parts = sections(path);
  const all = parts.flatMap((p) => p.items);
  const done = all.filter((i) => current.done.includes(i.id));
  const left = all.filter((i) => !done.includes(i)).reduce((sum, i) => sum + i.video.minutes, 0);
  const next = all.find((i) => !done.includes(i));
  setHeading({
    title: path.title,
    note: !next ? 'All done' : all.length === 1 ? `One video, ${time(left)}` : `${done.length} of ${all.length} done, ${time(left)} left`,
    back: { label: course ? 'Back to syllabus' : 'Home', icon: course ? 'arrow' : 'house', go: () => (course ? showSyllabus() : showForm()) },
  });
  const nodes = [
    el('p', { textContent: path.reason }),
    path.playlist && about(path.playlist) && el('p', { className: 'small muted', textContent: about(path.playlist) }),
    teacherChoices(path),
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
  for (const { title, note, items } of parts) {
    nodes.push(el('h2', { textContent: title }), note && el('p', { className: 'small muted', textContent: note }), items.length > 0 && el('ol', { className: 'steps' }, ...items.map((i) => stepItem(i, i === next))));
  }
  if (path.gaps.length) {
    nodes.push(
      el('h2', { textContent: 'No good video found' }),
      el('p', { className: 'muted', textContent: 'Nothing passed the checks for these, so look for them yourself.' }),
      el('ul', {}, ...path.gaps.map((g) => el('li', {}, el('a', { href: g.searchUrl, target: '_blank', rel: 'noreferrer', textContent: g.title })))),
    );
  }
  $('path').classList.remove('new'); // steps only arrive one by one the first time
  $('path').replaceChildren(...nodes.filter(Boolean));
  document.querySelectorAll('#path .step').forEach((step, i) => step.style.setProperty('--n', Math.min(i, 7)));
  drawRail();
}

// Each stage of the work writes one more part of the word: the line, then the three letters.
// The last letter is only finished when the job is.
let stage = 0;
$('word').innerHTML = word(); // a fixed drawing, no outside text
const pen = createPen($('bar').firstElementChild, $('word').firstElementChild);

function say(message) {
  if ($('status').textContent !== message) $('status').replaceChildren(el('span', { textContent: message }));
}

function progress(message) {
  if ($('status').textContent === message) return;
  say(message);
  stage += 1;
  pen.writeTo(Math.min(stage, 3));
}

function show(view) {
  for (const id of ['form', 'saved', 'error', 'syllabus', 'path']) $(id).hidden = id !== view;
  $('heading').hidden = view === 'form';
  $('idea').hidden = view !== 'form';
  document.body.dataset.view = view;
  drawRail();
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The word grows and writes itself until the job is done. The screen underneath stays as it was.
async function working(button, place, title, job) {
  const from = scrollY;
  place.after($('error')); // show a problem beside the button that was pressed
  button.disabled = true;
  $('error').hidden = true;
  stage = 0;
  say(title);
  scrollTo(0, 0);
  document.body.classList.add('busy');
  pen.start();
  pen.writeTo(0);
  try {
    await job();
    await pen.finish();
    await pause(350); // a moment to see the whole word before it moves
  } catch (error) {
    showError(error.message);
  }
  button.disabled = false;
  pen.stop();
  document.body.classList.remove('busy');
  $('status').replaceChildren();
  drawRail();
  if (!$('error').hidden) {
    scrollTo(0, from);
    button.focus({ preventScroll: true });
  }
  ready();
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
    working(build, build, `Finding videos for ${unit.title}`, async () => {
      const goal = `${unit.title} (${opened.syllabus.title})`.slice(0, 300);
      const request = { goal, topics: unit.topics, language: opened.language, level: opened.level, known: opened.known, audience: opened.syllabus.audience };
      const { path } = await ask('/path', { ...request, choices });
      unit.entry = { path, done: [], request };
      await store();
      if (course !== opened || current) return; // the learner moved on, and it is saved
      current = unit.entry;
      showPath(true);
    }),
  );
  const summary = () => {
    const found = unit.entry?.path.coverage;
    const topicCount = `${unit.topics.length} topic${unit.topics.length === 1 ? '' : 's'}`;
    return found ? `${found.filter((t) => t.covered).length} of ${found.length} topics appear covered` : topicCount;
  };
  const count = el('span', { className: 'muted small', textContent: summary() });
  const open = unit.entry && el('button', { type: 'button', className: 'link', textContent: 'Open videos' });
  open?.addEventListener('click', () => ((current = unit.entry), showPath()));
  return el('section', { className: 'unit' }, el('span', { className: `mark stop${unit.entry ? ' checked' : ''}`, ariaHidden: 'true' }), el('h2', { textContent: unit.title }), count, open && el('div', {}, open), el('details', { open: !unit.entry && index === 0 }, el('summary', { textContent: 'Check topics and find videos' }), el('label', { htmlFor: id, textContent: 'One topic per line' }), topics, build));
}

function showSyllabus() {
  current = null;
  const { syllabus } = course;
  $('form').after($('error')); // keep them when the list below is replaced
  const ready = syllabus.units.filter((u) => u.entry).length;
  setHeading({ title: syllabus.title, note: `${ready} of ${syllabus.units.length} units have videos`, back: { label: 'Home', icon: 'house', go: showForm } });
  $('syllabus').replaceChildren(
    el('p', { textContent: 'Check that the topics match your syllabus, and fix any that were misread. Then find videos one unit at a time, because every search uses part of a shared allowance.' }),
    ...syllabus.units.map(unitBox),
  );
  show('syllabus');
  scrollTo(0, 0);
}

function openEntry(entry) {
  if (entry.syllabus) {
    course = entry;
    showSyllabus();
  } else {
    current = entry;
    showPath();
  }
}

const titleOf = (entry) => entry.syllabus?.title ?? entry.path.title;

function progressOf(entry) {
  const all = entry.syllabus ? entry.syllabus.units : sections(entry.path).flatMap((p) => p.items);
  const done = all.filter((item) => (entry.syllabus ? item.entry : entry.done.includes(item.id))).length;
  return { done, all: all.length, finished: !entry.syllabus && done === all.length };
}

function savedRow(entry) {
  const { done, all, finished } = progressOf(entry);
  const open = el('button', { type: 'button', textContent: titleOf(entry) });
  open.addEventListener('click', () => openEntry(entry));
  const remove = el('button', { type: 'button', className: 'icon-button', ariaLabel: `Remove ${titleOf(entry)}`, title: 'Remove' });
  remove.append($('file-remove').firstElementChild.cloneNode(true));
  remove.addEventListener('click', () => {
    saved = saved.filter((s) => s !== entry);
    listOpen = saved.length > 0;
    store();
    renderSaved();
    ($('saved').querySelector('button') ?? $('goal')).focus();
  });
  return el('li', {}, open, el('span', { className: 'muted', textContent: finished ? 'Finished' : `${done} of ${all}${entry.syllabus ? ' units' : ''}` }), remove);
}

// The path to go on with: its next video, or its next unit.
function resumeButton(entry) {
  const { done, all } = progressOf(entry);
  const next = entry.syllabus ? null : sections(entry.path).flatMap((p) => p.items).find((item) => !entry.done.includes(item.id));
  const button = el(
    'button',
    { type: 'button', className: `video${next ? ' large' : ''}` },
    next && el('img', { src: `https://i.ytimg.com/vi/${next.video.id}/mqdefault.jpg`, alt: '' }),
    el(
      'span',
      { className: 'about' },
      el('strong', { textContent: titleOf(entry) }),
      el('span', { className: 'muted small', textContent: next ? `Next: ${next.title}` : '' }),
      el('span', { className: 'muted small', textContent: entry.syllabus ? `${done} of ${all} units have videos` : `${done} of ${all} done` }),
    ),
  );
  button.addEventListener('click', () => openEntry(entry));
  return button;
}

// An exam topic, a career and a quick question, to show the range of what works.
// One idea at a time, taken from each group in turn, so it is clear that Kadam is not only for exams.
const IDEAS = [
  ['Thermodynamics for JEE', 'Operating systems for my exam', 'Organic chemistry for NEET'],
  ['Bharatanatyam for a beginner', 'Guitar chords for my first song', 'Watercolour from scratch'],
  ['SQL for a data analyst job', 'Excel for my first office job', 'SAP for a consulting job'],
  ['How does a fixed deposit work?', 'Sourdough bread at home', 'Spoken Tamil for daily life', 'Chess openings for beginners'],
].map((group) => group.sort(() => Math.random() - 0.5));
let turn = Math.floor(Math.random() * 12);

function nextIdea() {
  const group = IDEAS[turn % IDEAS.length];
  $('idea').lastElementChild.textContent = group[Math.floor(turn / IDEAS.length) % group.length];
  turn += 1;
}
nextIdea();

// It waits while someone is pointing at it, so it never changes under a click.
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  setInterval(() => {
    const idea = $('idea');
    const resting = () => idea.hidden || document.hidden || document.body.classList.contains('busy') || idea.matches('.away, :hover, :focus-visible');
    if (resting()) return;
    idea.classList.add('changing');
    setTimeout(() => {
      if (!resting()) nextIdea();
      idea.classList.remove('changing');
    }, 400);
  }, 4200);
}
$('idea').addEventListener('click', () => {
  $('goal').value = $('idea').lastElementChild.textContent;
  ready();
  $('goal').focus();
});

function renderSaved() {
  $('saved').hidden = !saved.length && !choices.length;
  document.body.classList.toggle('fresh', $('saved').hidden);
  const latest = saved.find((entry) => !progressOf(entry).finished);
  const list = listOpen || !latest; // with nothing to continue, the finished paths are shown straight away
  const toggle = latest && el('button', { type: 'button', className: 'muted toggle', ariaExpanded: String(listOpen), textContent: listOpen ? 'Close' : 'All paths' });
  toggle && toggle.addEventListener('click', () => {
    listOpen = !listOpen;
    renderSaved();
    focusOn('#saved .toggle');
  });
  const nodes = saved.length === 0 ? [] : [
    el('div', { className: 'bar-row' }, el('h2', { textContent: list ? 'Your paths' : 'Continue' }), toggle),
    list ? el('ul', { className: 'paths' }, ...saved.map(savedRow)) : resumeButton(latest),
  ];
  if (choices.length && list) {
    const forget = el('button', { type: 'button', className: 'link', textContent: 'Forget my teacher switches' });
    forget.addEventListener('click', () => {
      choices = [];
      store();
      renderSaved();
      ($('saved').querySelector('button') ?? $('goal')).focus();
    });
    nodes.push(el('div', { className: 'small muted' }, el('p', { textContent: 'Kadam uses your last teacher switches to match you better.' }), forget));
  }
  $('saved').replaceChildren(...nodes);
}

function showForm() {
  current = course = null;
  listOpen = false;
  $('form').after($('error'));
  show('form');
  renderSaved();
  scrollTo(0, 0);
}

async function ask(endpoint, request) {
  let response;
  // A free host pauses the server when nobody is using it.
  const waking = setTimeout(() => !LOCAL && say('Waking up the server. This can take a minute'), 4000);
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
      if (event.type === 'progress') progress(event.message);
      if (event.type === 'error') throw new Error(event.message);
      if (event.type === 'path' || event.type === 'syllabus') return event;
    }
    if (done) throw new Error('The connection closed early. Please try again.');
  }
}

const HINT = 'What do you want to learn?';
const MAX_GOAL = 300;

// The send button only works once there is something to send.
function ready() {
  $('build').disabled = !file && !$('goal').value.trim();
  $('idea').classList.toggle('away', !$('build').disabled); // no ideas once they have their own
}

function attach(next) {
  file = next;
  $('file').hidden = $('file-note').hidden = !file;
  $('file-name').textContent = file?.name ?? '';
  $('goal').placeholder = file ? 'Anything to add? For example, only unit 3.' : HINT;
  $('build').ariaLabel = $('build').title = file ? 'Read my syllabus' : 'Build my path';
  $('error').hidden = true;
  ready();
}

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = false;
}

async function attachFile(chosen) {
  if (!chosen || document.body.classList.contains('busy')) return;
  try {
    if (chosen.size > 10 * 1024 * 1024) throw new Error('That file is too big. Use one under 10 MB.');
    const name = chosen.name || 'Syllabus';
    if (chosen.type === 'application/pdf' || /\.pdf$/i.test(name)) attach({ name, body: { pdf: await base64(chosen) } });
    else if (['image/jpeg', 'image/png', 'image/webp'].includes(chosen.type)) attach({ name, body: { image: await base64(chosen) } });
    else if (chosen.type === 'text/plain') attach({ name, body: { text: await chosen.text() } });
    else throw new Error('Kadam can read a PDF, a JPG, PNG or WebP photo, or a text file.');
  } catch (error) {
    showError(error.message);
  }
  $('goal').focus();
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

attach(null);
$('attach').addEventListener('click', () => $('picker').click());
$('picker').addEventListener('change', () => {
  attachFile($('picker').files[0]);
  $('picker').value = ''; // so the same file can be chosen again
});
$('file-remove').addEventListener('click', () => {
  attach(null);
  $('goal').focus();
});

// A file can be dropped anywhere on the first screen. Elsewhere, dropping does nothing instead of leaving the panel.
const hasFile = (event) => event.dataTransfer?.types.includes('Files');
document.addEventListener('dragover', (event) => {
  if (!hasFile(event)) return;
  event.preventDefault();
  if (!$('form').hidden) document.body.classList.add('dropping');
});
document.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) document.body.classList.remove('dropping');
});
document.addEventListener('drop', (event) => {
  if (!hasFile(event)) return;
  event.preventDefault();
  document.body.classList.remove('dropping');
  if (!$('form').hidden) attachFile(event.dataTransfer.files[0]);
});

// Pasting a screenshot attaches it. So does text too long to be a goal, because it is almost always a syllabus.
$('goal').addEventListener('paste', (event) => {
  const [pasted] = event.clipboardData.files;
  const text = event.clipboardData.getData('text/plain');
  if (!pasted && text.length <= MAX_GOAL) return;
  event.preventDefault();
  if (text.length > MAX_GOAL) attach({ name: 'Pasted text', body: { text } });
  else attachFile(pasted);
});
// Like a logo on a website, the small word also leads home. The house icon does the same for the keyboard.
$('word').addEventListener('click', () => $('form').hidden && showForm());
$('goal').addEventListener('input', ready);
$('composer').addEventListener('click', (event) => {
  if (!event.target.closest('button, select, #file')) $('goal').focus();
});
$('goal').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  if (!$('build').disabled) $('form').requestSubmit();
});

$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  const goal = $('goal').value.trim();
  // The goal can say otherwise, such as "advanced React", and the server is told to trust that first.
  const learner = { language: $('language').value, level: 'Beginner', known: '' };
  const attached = file;
  working($('build'), $('form'), attached ? 'Reading your syllabus' : 'Finding your path', async () => {
    if (goal.length > MAX_GOAL) throw new Error(`Keep it under ${MAX_GOAL} characters, or paste a long syllabus in one go to attach it.`);
    if (!attached && goal.length < 3) throw new Error('Type what you want to learn, or add a syllabus.');
    chrome.storage.local.set({ language: learner.language });
    if (attached) {
      const { syllabus } = await ask('/syllabus', { focus: goal, ...attached.body });
      const entry = { key: crypto.randomUUID(), syllabus, ...learner };
      await save(entry);
      attach(null);
      $('goal').value = '';
      course = entry;
      showSyllabus();
    } else {
      const request = { goal, ...learner };
      const { path } = await ask('/path', { ...request, choices });
      current = { key: crypto.randomUUID(), path, done: [], request };
      await save(current);
      $('goal').value = '';
      showPath(true);
    }
  });
});

// On the first screen the blue ends just below the idea, however tall the chat box grows.
function fitHero() {
  if ($('idea').hidden || document.body.classList.contains('busy')) return;
  document.body.style.setProperty('--hero-end', `${$('idea').offsetTop + $('idea').offsetHeight + 24}px`);
}
const sizes = new ResizeObserver(() => {
  drawRail();
  fitHero();
});
for (const part of [document.querySelector('main'), $('form'), $('error')]) sizes.observe(part);
$('privacy').href = `${SERVER}/privacy`;
if (!LOCAL) fetch(`${SERVER}/health`, { mode: 'no-cors' }).catch(() => {}); // start waking it while the learner types

const stored = await chrome.storage.local.get(['saved', 'language', 'choices']);
saved = stored.saved ?? [];
choices = stored.choices ?? [];
if (stored.language) $('language').value = stored.language;
showForm();
fitHero();
setTimeout(() => document.body.classList.add('ready'), 100);
