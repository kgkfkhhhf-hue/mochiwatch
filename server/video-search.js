'use strict';

const INVIDIOUS_INSTANCES_URL = 'https://api.invidious.io/instances.json?sort_by=api';
const TRUSTED_FALLBACKS = [
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://yt.chocolatemoo53.com',
  'https://invidious.tiekoetter.com'
];
const RESULT_LIMIT = 12;
const CACHE_TTL_MS = 60_000;
const cache = new Map();
let instanceCache = { expiresAt: 0, urls: [] };

function safeHttpsUrl(value) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

function cleanText(value, maxLength = 180) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim().slice(0, maxLength)
    : '';
}

function formatDuration(seconds) {
  if (!Number.isFinite(Number(seconds)) || Number(seconds) <= 0) return '';
  const total = Math.floor(Number(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${minutes}:${String(secs).padStart(2, '0')}`;
}

function normalizeInvidiousResults(payload) {
  if (!Array.isArray(payload)) return [];
  return payload
    .filter((item) => item && item.type === 'video' && typeof item.videoId === 'string')
    .slice(0, RESULT_LIMIT)
    .map((item) => {
      const thumbnails = Array.isArray(item.videoThumbnails) ? item.videoThumbnails : [];
      const thumbnail = safeHttpsUrl(
        [...thumbnails].sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || ''
      );
      return {
        videoId: cleanText(item.videoId, 32),
        title: cleanText(item.title, 180) || 'Untitled video',
        author: cleanText(item.author, 100) || 'YouTube creator',
        thumbnail,
        lengthSeconds: Number.isFinite(Number(item.lengthSeconds)) ? Number(item.lengthSeconds) : 0,
        duration: formatDuration(item.lengthSeconds),
        viewCount: Number.isFinite(Number(item.viewCount)) ? Number(item.viewCount) : 0,
        publishedText: cleanText(item.publishedText, 60)
      };
    })
    .filter((item) => /^[a-zA-Z0-9_-]{11}$/.test(item.videoId));
}

function normalizeYouTubeResults(payload) {
  if (!Array.isArray(payload?.items)) return [];
  return payload.items
    .filter((item) => typeof item?.id?.videoId === 'string')
    .slice(0, RESULT_LIMIT)
    .map((item) => {
      const thumbs = item.snippet?.thumbnails || {};
      const thumbnail = safeHttpsUrl(thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url || '');
      return {
        videoId: cleanText(item.id.videoId, 32),
        title: cleanText(item.snippet?.title, 180) || 'Untitled video',
        author: cleanText(item.snippet?.channelTitle, 100) || 'YouTube creator',
        thumbnail,
        lengthSeconds: 0,
        duration: '',
        viewCount: 0,
        publishedText: ''
      };
    })
    .filter((item) => /^[a-zA-Z0-9_-]{11}$/.test(item.videoId));
}

async function fetchJson(url, fetchImpl, timeoutMs = 6500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'MochiWatch/1.2 (+self-hosted watch party)' },
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`Search provider returned HTTP ${response.status}.`);
    const contentType = response.headers?.get?.('content-type') || '';
    if (contentType && !contentType.includes('json')) throw new Error('Search provider did not return JSON.');
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function discoverInvidiousInstances(fetchImpl) {
  if (instanceCache.expiresAt > Date.now() && instanceCache.urls.length) return instanceCache.urls;
  let discovered = [];
  try {
    const payload = await fetchJson(INVIDIOUS_INSTANCES_URL, fetchImpl, 5000);
    if (Array.isArray(payload)) {
      discovered = payload.flatMap((entry) => {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string') return [];
        const details = entry[1] || {};
        const uri = safeHttpsUrl(details.uri || `https://${entry[0]}`);
        return details.api === true && uri ? [uri.replace(/\/$/, '')] : [];
      });
    }
  } catch {
    // The public directory may be unavailable. Try the currently documented instances below.
  }

  const urls = [...new Set([...discovered, ...TRUSTED_FALLBACKS])].slice(0, 6);
  instanceCache = { expiresAt: Date.now() + 10 * 60_000, urls };
  return urls;
}

async function searchViaInvidious(query, fetchImpl) {
  const instances = await discoverInvidiousInstances(fetchImpl);
  const attempts = instances.map(async (baseUrl) => {
    const url = new URL(`${baseUrl}/api/v1/search`);
    url.searchParams.set('q', query);
    url.searchParams.set('type', 'video');
    url.searchParams.set('page', '1');
    const results = normalizeInvidiousResults(await fetchJson(url, fetchImpl));
    if (!results.length) throw new Error('No video results from this instance.');
    return { results, provider: 'Invidious' };
  });
  return Promise.any(attempts);
}

async function searchViaYouTube(query, apiKey, fetchImpl) {
  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('type', 'video');
  url.searchParams.set('maxResults', String(RESULT_LIMIT));
  url.searchParams.set('safeSearch', 'moderate');
  url.searchParams.set('q', query);
  url.searchParams.set('key', apiKey);
  const payload = await fetchJson(url, fetchImpl, 8000);
  const results = normalizeYouTubeResults(payload);
  return { results, provider: 'YouTube Data API' };
}

function createVideoSearchService({ apiKey = process.env.YOUTUBE_API_KEY || '', fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('This Node.js version does not provide fetch().');

  return async function searchVideos(rawQuery) {
    const query = cleanText(rawQuery, 100);
    if (query.length < 2) {
      const error = new Error('Type at least two characters to search.');
      error.status = 400;
      throw error;
    }

    const key = query.toLocaleLowerCase();
    const cached = cache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    cache.delete(key);

    let result;
    let officialError = null;
    if (apiKey) {
      try {
        result = await searchViaYouTube(query, apiKey, fetchImpl);
      } catch (error) {
        officialError = error;
      }
    }

    if (!result) {
      try {
        result = await searchViaInvidious(query, fetchImpl);
      } catch {
        const error = new Error(apiKey
          ? 'Video search is temporarily unavailable. Check the YouTube API key and quota, then try again.'
          : 'Video search is temporarily unavailable. You can still paste a YouTube video link. For more reliable search, configure YOUTUBE_API_KEY in the server environment.');
        error.status = 503;
        error.cause = officialError || undefined;
        throw error;
      }
    }

    const value = { query, provider: result.provider, results: result.results };
    cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value });
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    return value;
  };
}

module.exports = {
  createVideoSearchService,
  normalizeInvidiousResults,
  normalizeYouTubeResults,
  formatDuration
};
