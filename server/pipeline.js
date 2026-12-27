import { assemble, rank, searchLanguage, shortlist } from './rules.js';

const watchUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

const publicVideo = (v) => ({
  id: v.id,
  title: v.title,
  channel: v.channel,
  minutes: Math.max(1, Math.round(v.seconds / 60)),
  year: v.publishedAt?.slice(0, 4),
  url: watchUrl(v.id),
});

const normal = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function recommendationFor(video, recommended) {
  return recommended.find(({ name }) => {
    const wanted = normal(name);
    return wanted.length >= 4 && (normal(video.channel) === wanted || normal(video.title) === wanted);
  });
}

const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

export async function buildPath(request, tools) {
  const path = await choosePath(request, tools);
  if (request.topics) {
    // Every syllabus topic is accounted for: a topic is either covered or listed as a gap.
    const gaps = new Set(path.gaps.map((g) => g.title));
    path.coverage = request.topics.map((title) => ({ title, covered: !gaps.has(title) }));
  }
  return path;
}

async function choosePath(request, { ai, youtube, recommended = [], onProgress = () => {} }) {
  const language = searchLanguage(request.language);

  onProgress(request.topics ? 'Preparing your syllabus topics' : 'Working out what to teach, and in what order');
  const plan = await ai.plan(request);

  onProgress('Checking if one video or playlist is enough');
  const [overall, playlists] = await Promise.all([
    youtube.searchVideos(plan.overallQuery, language),
    plan.size === 'small' ? [] : youtube.searchPlaylists(plan.playlistQuery, language),
  ]);
  // For a syllabus, filling several gaps still costs far fewer searches than searching every topic.
  const maxMissing = request.topics ? Math.max(3, Math.floor(plan.subtopics.length / 2)) : 3;
  const singles = shortlist(overall, { language: request.language, maxAgeYears: plan.maxAgeYears, maxMinutes: 240 }, 8);
  const format = singles.length || playlists.length
    ? await ai.chooseFormat(request, plan, singles, playlists, maxMissing)
    : { choice: 'custom', id: null, reason: '', missing: [] };

  const base = { title: plan.title, level: plan.level, language: request.language, goal: request.goal };
  const known = new Set(plan.subtopics.map((s) => s.id));
  const missing = plan.subtopics.filter((s) => known.has(s.id) && format.missing.includes(s.id));

  // Only accept IDs that YouTube really returned.
  const single = format.choice === 'single' && singles.find((v) => v.id === format.id);
  if (single && !missing.some((s) => !s.skippable)) {
    return {
      ...base,
      format: 'single',
      reason: format.reason,
      steps: [{ id: 'single', stage: 'Watch this', title: plan.title, bridge: '', skippable: false, video: publicVideo(single), why: format.reason, alsoCovers: plan.subtopics.map((s) => s.title), alternates: [] }],
      gaps: [],
    };
  }

  const playlist = format.choice === 'playlist' && playlists.find((p) => p.id === format.id);
  if (playlist && missing.length <= maxMissing) {
    onProgress('Keeping only the playlist videos you need');
    const { onlyThisGoal, picks } = await ai.pickFromPlaylist(request, plan.subtopics, playlist);
    // A playlist for just this chapter is kept whole, because titles like "Lecture 5" do not say what they teach.
    const unfilled = onlyThisGoal ? missing : plan.subtopics.filter((s) => !picks.find((p) => p.id === s.id)?.videos.length);
    // On a closer look the playlist may cover less than it seemed to. Then search topic by topic instead.
    if (unfilled.length <= maxMissing && unfilled.length < plan.subtopics.length) {
      const extra = unfilled.length ? await customSteps(request, plan, unfilled, { ai, youtube, recommended, language, onProgress }) : { steps: [], gaps: [] };
      const title = (id) => plan.subtopics.find((s) => s.id === id).title;
      const topicsOf = (video) => picks.filter((p) => p.videos.includes(video)).map((p) => title(p.id));
      // A syllabus sets the order. Otherwise the teacher's own order is kept.
      const kept = onlyThisGoal ? playlist.videos : request.topics ? [...new Set(picks.flatMap((p) => p.videos))] : playlist.videos.filter((v) => topicsOf(v).length);
      return {
        ...base,
        format: 'playlist',
        reason: format.reason,
        playlist: {
          id: playlist.id,
          title: playlist.title,
          channel: playlist.channel,
          url: `https://www.youtube.com/playlist?list=${playlist.id}`,
          truncated: playlist.truncated,
          total: playlist.videos.length,
          videos: kept.map((v) => ({ ...publicVideo(v), topics: topicsOf(v), url: `${watchUrl(v.id)}&list=${playlist.id}` })),
        },
        ...extra,
      };
    }
  }

  const custom = await customSteps(request, plan, plan.subtopics, { ai, youtube, recommended, language, onProgress });
  if (!custom.steps.length) throw new Error('No video passed the checks. Try a broader goal, another level or another language.');
  if (custom.steps.length === 1 && !custom.gaps.length) {
    return { ...base, format: 'single', reason: 'One video covers everything you need for this.', ...custom };
  }
  return { ...base, format: 'custom', reason: 'No single video or playlist covered everything, so this path combines the best ones.', ...custom };
}

async function customSteps(request, plan, subtopics, { ai, youtube, recommended, language, onProgress }) {
  onProgress(`Searching for ${subtopics.length} subtopic${subtopics.length === 1 ? '' : 's'}`);
  const searched = [];
  for (const group of chunk(subtopics, 4)) {
    searched.push(
      ...(await Promise.all(
        group.map(async (subtopic) => {
          const results = await youtube.searchVideos(subtopic.query, language);
          const candidates = shortlist(results, { language: request.language, maxAgeYears: subtopic.maxAgeYears });
          return { subtopic, candidates, topResult: results[0] };
        }),
      )),
    );
  }

  onProgress('Judging the videos and removing repeats');
  const withCandidates = searched.filter((s) => s.candidates.length);
  const verdicts = [];
  // One at a time, because the free AI tier limits requests per minute.
  for (const group of chunk(withCandidates, 6)) verdicts.push(...(await ai.judge(request, plan.subtopics, group)));

  const ranked = new Map(
    searched.map(({ subtopic, candidates }) => [
      subtopic.id,
      rank(
        candidates.flatMap((video) => {
          const verdict = verdicts.find((v) => v.subtopicId === subtopic.id && v.videoId === video.id);
          return verdict ? [{ video, verdict, recommendation: recommendationFor(video, recommended) }] : [];
        }),
      ),
    ]),
  );
  const { steps, gaps } = assemble(subtopics, ranked);
  const option = ({ video, verdict, recommendation }) => ({
    ...publicVideo(video),
    why: verdict.reason,
    recommendedBy: recommendation?.url ?? null,
  });
  return {
    steps: steps.map(({ subtopic, best, alsoCovers, alternates }) => {
      const { topResult } = searched.find((s) => s.subtopic.id === subtopic.id);
      return {
        id: subtopic.id,
        stage: subtopic.stage,
        title: subtopic.title,
        question: subtopic.question,
        bridge: subtopic.bridge,
        skippable: subtopic.skippable,
        video: option(best),
        why: best.verdict.reason,
        alsoCovers,
        alternates: alternates.map(option),
        youtubeTopResult: publicVideo(topResult), // kept for the blind comparison in eval/
      };
    }),
    gaps: gaps.map(({ title, query }) => ({ title, searchUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}` })),
  };
}
