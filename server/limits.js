// Everyone online shares one YouTube and one Gemini allowance, so each person and each day has a cap.
// Counts live in memory: a restart clears them, and the YouTube and Gemini limits still apply after that.
const pacificDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }); // when YouTube resets

export class LimitError extends Error {}

export function createLimits({ perPerson, perDay }, today = pacificDay) {
  let day;
  let total;
  let people;
  return {
    // Counts one use and returns a function that gives it back to the person if our side failed.
    take(person) {
      if (day !== today()) [day, total, people] = [today(), 0, new Map()];
      const used = people.get(person) ?? 0;
      if (used >= perPerson) throw new LimitError(`You have used your ${perPerson} new paths for today. Your saved paths still work.`);
      if (total >= perDay) throw new LimitError('Learning Path has reached its free limit for today. Please try again tomorrow. Your saved paths still work.');
      total++;
      people.set(person, used + 1);
      const counted = people;
      return () => counted.set(person, Math.max(0, counted.get(person) - 1));
    },
  };
}

// Who is asking, for the per-person cap. Visitors can write their own forwarding headers,
// so only trust the part that the hosting provider itself adds.
export function visitor(req, env = process.env) {
  const direct = req.socket?.remoteAddress ?? 'unknown';
  if (env.RENDER) return req.headers['cf-connecting-ip'] ?? direct;
  if (env.WEBSITE_SITE_NAME) {
    // Azure adds the real address last, often with a port that changes on every connection.
    const last = req.headers['x-forwarded-for']?.split(',').at(-1).trim();
    return last ? last.replace(/^\[(.+)\](:\d+)?$/, '$1').replace(/^(\d+(?:\.\d+){3}):\d+$/, '$1') : direct;
  }
  return direct;
}
