// Official YouTube Data API v3 only. No scraping and no transcript downloads.
import { parseDuration } from './rules.js';

const BASE = 'https://www.googleapis.com/youtube/v3/';

export class YouTubeError extends Error {}

export function createYouTube(key, fetchImpl = fetch) {
  async function get(resource, params) {
    const url = new URL(resource, BASE);
    for (const [name, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(name, value);
    const response = await fetchImpl(url, { headers: { 'X-Goog-Api-Key': key }, signal: AbortSignal.timeout(20_000) });
    const body = await response.json().catch(() => ({}));
    if (response.ok) return body;
    const reason = body.error?.errors?.[0]?.reason ?? body.error?.status ?? response.status;
    if (/quota|rateLimit|RESOURCE_EXHAUSTED/i.test(reason)) {
      throw new YouTubeError("Today's YouTube search limit is used up. It resets at midnight Pacific Time.");
    }
    throw new YouTubeError(`YouTube refused the request (${reason}). Check YOUTUBE_API_KEY and that YouTube Data API v3 is enabled.`);
  }

  // 50 results cost the same quota as 15, and many results are Shorts that get removed.
  async function search(type, q, language) {
    const body = await get('search', { part: 'snippet', type, q, maxResults: 50, safeSearch: 'moderate', relevanceLanguage: language });
    return (body.items ?? []).map((item) => item.id?.[`${type}Id`]).filter(Boolean);
  }

  async function videos(ids) {
    const found = new Map();
    for (let i = 0; i < ids.length; i += 50) {
      const body = await get('videos', { part: 'snippet,contentDetails,statistics', id: ids.slice(i, i + 50).join(',') });
      for (const v of body.items ?? []) {
        found.set(v.id, {
          id: v.id,
          title: v.snippet.title,
          channel: v.snippet.channelTitle,
          description: v.snippet.description ?? '',
          publishedAt: v.snippet.publishedAt,
          audioLanguage: v.snippet.defaultAudioLanguage,
          live: v.snippet.liveBroadcastContent !== 'none',
          seconds: parseDuration(v.contentDetails?.duration),
          views: Number(v.statistics?.viewCount ?? 0),
          likes: v.statistics?.likeCount == null ? null : Number(v.statistics.likeCount),
        });
      }
    }
    return ids.map((id) => found.get(id)).filter(Boolean); // keep YouTube's order
  }

  async function playlistVideoIds(playlistId) {
    const ids = [];
    let pageToken;
    do {
      const body = await get('playlistItems', { part: 'contentDetails', playlistId, maxResults: 50, pageToken });
      ids.push(...(body.items ?? []).map((item) => item.contentDetails.videoId));
      pageToken = body.nextPageToken;
    } while (pageToken && ids.length < 150);
    return { ids: [...new Set(ids)], truncated: Boolean(pageToken) };
  }

  return {
    searchVideos: async (q, language) => videos(await search('video', q, language)),
    async searchPlaylists(q, language, limit = 5) {
      const ids = (await search('playlist', q, language)).slice(0, limit);
      if (!ids.length) return [];
      const body = await get('playlists', { part: 'snippet', id: ids.join(',') });
      const details = new Map((body.items ?? []).map((p) => [p.id, p.snippet]));
      const lists = await Promise.all(
        ids.filter((id) => details.has(id)).map(async (id) => {
          const { ids: videoIds, truncated } = await playlistVideoIds(id);
          return {
            id,
            title: details.get(id).title,
            channel: details.get(id).channelTitle,
            videos: await videos(videoIds),
            truncated,
          };
        }),
      );
      return lists.filter((list) => list.videos.length >= 2);
    },
  };
}
