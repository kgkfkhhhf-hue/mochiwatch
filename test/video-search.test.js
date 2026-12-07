'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeInvidiousResults,
  normalizeYouTubeResults,
  formatDuration
} = require('../server/video-search');

test('formats video durations consistently', () => {
  assert.equal(formatDuration(72), '1:12');
  assert.equal(formatDuration(3672), '1:01:12');
  assert.equal(formatDuration(0), '');
});

test('normalizes only valid Invidious video search results', () => {
  const results = normalizeInvidiousResults([
    {
      type: 'video', videoId: 'abcdefghijk', title: 'A title', author: 'Creator',
      lengthSeconds: 90, viewCount: 1200,
      videoThumbnails: [{ quality: 'medium', url: 'https://img.example/thumb.jpg', width: 320 }]
    },
    { type: 'channel', author: 'Not a video' },
    { type: 'video', videoId: 'invalid', title: 'Bad ID' }
  ]);
  assert.equal(results.length, 1);
  assert.equal(results[0].videoId, 'abcdefghijk');
  assert.equal(results[0].duration, '1:30');
  assert.equal(results[0].thumbnail, 'https://img.example/thumb.jpg');
});

test('normalizes official YouTube Data API search results', () => {
  const results = normalizeYouTubeResults({ items: [{
    id: { videoId: 'abcdefghijk' },
    snippet: {
      title: 'A title', channelTitle: 'Creator',
      thumbnails: { medium: { url: 'https://img.example/thumb.jpg' } }
    }
  }] });
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'A title');
  assert.equal(results[0].author, 'Creator');
});

test('uses the official YouTube Data API when a server-side key is configured', async () => {
  const { createVideoSearchService } = require('../server/video-search');
  let requestedUrl = '';
  const search = createVideoSearchService({
    apiKey: 'server-only-test-key',
    fetchImpl: async (url) => {
      requestedUrl = String(url);
      return new Response(JSON.stringify({ items: [{
        id: { videoId: 'abcdefghijk' },
        snippet: { title: 'Search test result', channelTitle: 'Channel' }
      }] }), { headers: { 'content-type': 'application/json' } });
    }
  });
  const result = await search('mochiwatch official provider test');
  const parsed = new URL(requestedUrl);
  assert.equal(parsed.hostname, 'www.googleapis.com');
  assert.equal(parsed.searchParams.get('key'), 'server-only-test-key');
  assert.equal(result.provider, 'YouTube Data API');
  assert.equal(result.results[0].title, 'Search test result');
});

test('falls back to a listed Invidious API instance when no YouTube key is set', async () => {
  const { createVideoSearchService } = require('../server/video-search');
  const search = createVideoSearchService({
    apiKey: '',
    fetchImpl: async (url) => {
      const target = String(url);
      if (target.startsWith('https://api.invidious.io/instances.json')) {
        return new Response(JSON.stringify([
          ['search-test.example', { api: true, uri: 'https://search-test.example' }]
        ]), { headers: { 'content-type': 'application/json' } });
      }
      if (target.startsWith('https://search-test.example/api/v1/search')) {
        return new Response(JSON.stringify([{
          type: 'video', videoId: 'abcdefghijk', title: 'Fallback result', author: 'Test creator',
          lengthSeconds: 45, videoThumbnails: []
        }]), { headers: { 'content-type': 'application/json' } });
      }
      throw new Error('Unexpected test endpoint');
    }
  });
  const result = await search('mochiwatch no-key fallback unique test');
  assert.equal(result.provider, 'Invidious');
  assert.equal(result.results[0].title, 'Fallback result');
});
