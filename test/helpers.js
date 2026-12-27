export const video = (id, extra = {}) => ({
  id, title: `Video ${id}`, channel: 'Channel', description: '', publishedAt: new Date(Date.now() - 86400e3 * 200).toISOString(),
  audioLanguage: 'en', live: false, seconds: 600, views: 5000, likes: 200, ...extra,
});
export const good = (extra = {}) => ({
  answersQuestion: true, rightLanguage: true, rightLevel: true, standsAlone: true, stillCurrent: true,
  explainsClearly: true, showsExamples: true, mostlySelling: false, alsoCovers: [], reason: 'Clear', ...extra,
});
export const subtopic = (id, extra = {}) => ({ id, stage: 'Start', title: `Topic ${id}`, question: `Q ${id}?`, bridge: '', query: `query ${id}`, skippable: false, maxAgeYears: null, ...extra });
export const request = { goal: 'Learn X', language: 'English', level: 'Beginner', known: '' };
export function fakeAi({ size = 'large', kind = 'course', subtopics, format, picks, onlyThisGoal = false, verdict = () => good() }) {
  const calls = [];
  return {
    calls,
    plan: async () => ({ title: 'X', level: 'Beginner', size, kind, overallQuery: 'all', playlistQuery: 'list', maxAgeYears: null, subtopics }),
    chooseFormat: async () => ({ reason: 'Because', missing: [], id: null, ...format }),
    pickFromPlaylist: async (_r, list, p) => ({ onlyThisGoal, picks: list.map((s) => ({ id: s.id, videos: picks ? (picks[s.id] ?? []).map((n) => p.videos[n - 1]) : (format?.missing ?? []).includes(s.id) ? [] : p.videos })) }),
    judge: async (_r, _s, group) => {
      calls.push(group.length);
      return group.flatMap(({ subtopic: s, candidates }) => candidates.map((v) => ({ subtopicId: s.id, videoId: v.id, ...verdict(s, v) })));
    },
  };
}
