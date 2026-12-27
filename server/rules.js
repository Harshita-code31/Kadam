// The rules that are plain facts live here, as ordinary code.
// The AI only answers questions that need judgment (see ai.js).

export const MIN_SECONDS = 181; // Shorts can run up to 3 minutes
export const MIN_VIEWS = 1000;
const FALLBACK_MIN_VIEWS = 100;
export const MIN_COURSE_VIEWS = 5000; // a whole course asks for more trust, so its typical video must be better proven

// Regional uploads are often mislabelled as English, so that tag is allowed through and the AI checks it.
const LANGUAGE_CODES = {
  English: ['en'],
  Hindi: ['hi', 'en'],
  Hinglish: ['hi', 'en'],
  Bengali: ['bn', 'en'],
  Gujarati: ['gu', 'en'],
  Kannada: ['kn', 'en'],
  Malayalam: ['ml', 'en'],
  Marathi: ['mr', 'en'],
  Punjabi: ['pa', 'en'],
  Tamil: ['ta', 'en'],
  Telugu: ['te', 'en'],
  Urdu: ['ur', 'en'],
  Spanish: ['es', 'en'],
};
export const LANGUAGES = Object.keys(LANGUAGE_CODES);

export const searchLanguage = (language) => LANGUAGE_CODES[language]?.[0];

// "01:02:03" or "15:59". Anything else, such as a live video with no length, counts as 0.
export function parseDuration(clock) {
  if (!/^\d+(:\d{1,2}){1,2}$/.test(clock ?? '')) return 0;
  return clock.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

export const median = (numbers) => [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)];

// "Part 3", "Lecture 12", "Ep. 4": fine inside a playlist, confusing on its own.
export function isMidSeries(title) {
  const m = /\b(?:part|pt|lecture|lec|episode|ep|class|day|chapter)\b[\s.\-#:]*0*(\d{1,3})\b/i.exec(title);
  if (!m || Number(m[1]) < 2) return false;
  // "Class 11" and "Class 12" are school years, not positions in a series.
  return !(/^class/i.test(m[0]) && Number(m[1]) >= 6 && Number(m[1]) <= 12);
}

export function likeRatio(video) {
  return video.likes == null || !video.views ? null : video.likes / video.views;
}

export function rejectReason(video, { language, maxAgeYears, maxMinutes = 90, minViews = MIN_VIEWS, now = Date.now() }) {
  if (video.live) return 'live or upcoming';
  if (video.seconds < MIN_SECONDS) return 'too short to teach the topic';
  if (video.seconds > maxMinutes * 60) return 'too long';
  if (video.views < minViews) return 'too few views to judge';
  if (isMidSeries(video.title)) return 'starts in the middle of a series';
  const allowed = LANGUAGE_CODES[language]; // 'zxx' means no language was set
  const spoken = video.audioLanguage?.split('-')[0].toLowerCase();
  if (allowed && spoken && spoken !== 'zxx' && !allowed.includes(spoken)) return 'wrong language';
  if (maxAgeYears) {
    const years = (now - Date.parse(video.publishedAt)) / (365.25 * 86400e3);
    if (years > maxAgeYears) return 'out of date for this topic';
  }
  return null;
}

// Niche topics may have few popular videos, so the view limit relaxes if needed.
export function shortlist(videos, options, size = 8) {
  // Half are YouTube's best matches. The rest are the most watched of the next ones, so a well-known video is not missed.
  const pick = (list) => {
    const first = list.slice(0, size / 2);
    const watched = list.slice(size / 2, 25).sort((a, b) => b.views - a.views).slice(0, size - first.length);
    return [...first, ...watched];
  };
  const strict = videos.filter((v) => !rejectReason(v, options));
  if (strict.length >= 2) return pick(strict);
  return pick(videos.filter((v) => !rejectReason(v, { ...options, minViews: FALLBACK_MIN_VIEWS })));
}

const MUST_PASS = ['answersQuestion', 'rightLanguage', 'rightLevel', 'standsAlone', 'stillCurrent'];

export function passes(verdict) {
  return MUST_PASS.every((key) => verdict[key]);
}

// 1,000 views: 0 points. 10,000: 1. 100,000: 2. A million or more: 3.
export const popularity = (views) => Math.min(3, Math.max(0, Math.log10((views || 1) / 1000)));

export function score(verdict, isRecommended, views = 0) {
  return popularity(views) + (verdict.credible ? 2 : 0) + (verdict.explainsClearly ? 2 : 0) + (verdict.showsExamples ? 1 : 0) - (verdict.mostlySelling ? 2 : 0) + (isRecommended ? 2 : 0) + ({ strong: 2, weak: -2 }[verdict.fit] ?? 0);
}

// Best first. Like-to-view ratio only breaks ties, then the shorter video wins.
export function rank(entries) {
  return entries
    .filter((e) => passes(e.verdict))
    .sort(
      (a, b) =>
        score(b.verdict, b.recommendation, b.video.views) - score(a.verdict, a.recommendation, a.video.views) ||
        (likeRatio(b.video) ?? 0) - (likeRatio(a.video) ?? 0) ||
        a.video.seconds - b.video.seconds,
    );
}

// Walk the syllabus in order. If a chosen video fully covers a later subtopic,
// that subtopic is not repeated. Subtopics with no good video become honest gaps.
export function assemble(subtopics, rankedById) {
  const covered = new Map();
  const used = new Set();
  const steps = [];
  const gaps = [];
  for (const subtopic of subtopics) {
    if (covered.has(subtopic.id)) continue;
    const options = (rankedById.get(subtopic.id) ?? []).filter((e) => !used.has(e.video.id));
    const [best, ...rest] = options;
    if (!best) {
      gaps.push(subtopic);
      continue;
    }
    used.add(best.video.id);
    covered.set(subtopic.id, best.video.id);
    const alsoCovers = [];
    for (const id of best.verdict.alsoCovers) {
      const later = subtopics.find((s) => s.id === id);
      if (later && !covered.has(id) && !gaps.includes(later)) {
        covered.set(id, best.video.id);
        alsoCovers.push(later.title);
      }
    }
    steps.push({ subtopic, best, alsoCovers, alternates: rest });
  }
  // Never offer a swap that would repeat a video from another step.
  for (const step of steps) step.alternates = step.alternates.filter((e) => !used.has(e.video.id)).slice(0, 2);
  return { steps, gaps };
}
