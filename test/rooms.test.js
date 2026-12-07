const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createRoom,
  getRoom,
  deleteRoom,
  sanitizeText,
  parseAndValidateVideoUrl,
  getAuthoritativeTime,
  serializeRoomState
} = require('../server/rooms');

test('room IDs are random, URL-safe hexadecimal strings', () => {
  const created = createRoom({ hostName: 'Host' });
  assert.ok(created);
  assert.match(created.room.id, /^[a-f0-9]{16}$/i);
  assert.equal(getRoom(created.room.id), created.room);
  deleteRoom(created.room.id);
});

test('room creation sanitizes names and normalizes settings', () => {
  const created = createRoom({
    roomName: '  Cozy\n Room  ',
    hostName: 'Friend',
    isPublic: 'true',
    controlMode: 'invalid'
  });
  assert.equal(created.room.name, 'Cozy Room');
  assert.equal(created.room.isPublic, false);
  assert.equal(created.room.controlMode, 'host-only');
  deleteRoom(created.room.id);
});

test('sanitizeText removes control characters and limits length', () => {
  assert.equal(sanitizeText('  hello\u0000\nworld  ', 20), 'helloworld');
  assert.equal(sanitizeText('abcdef', 3), 'abc');
  assert.equal(sanitizeText(12), '');
});

test('YouTube watch, short, and youtu.be URLs are parsed', () => {
  for (const url of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ'
  ]) {
    const parsed = parseAndValidateVideoUrl(url);
    assert.equal(parsed.provider, 'youtube');
    assert.equal(parsed.videoId, 'dQw4w9WgXcQ');
  }
});

test('only HTTPS direct MP4 and WebM links are accepted', () => {
  assert.equal(parseAndValidateVideoUrl('http://cdn.example/video.mp4'), null);
  assert.equal(parseAndValidateVideoUrl('https://cdn.example/video.mp4?token=abc').provider, 'html5');
  assert.equal(parseAndValidateVideoUrl('https://cdn.example/video.webm').provider, 'html5');
  assert.equal(parseAndValidateVideoUrl('https://cdn.example/video.mkv'), null);
  assert.equal(parseAndValidateVideoUrl('javascript:alert(1)'), null);
});

test('authoritative playback time advances while playing and freezes while paused', () => {
  const room = {
    currentVideo: { id: 'one' },
    playback: { isPlaying: true, currentTime: 12, lastUpdatedAt: 1_000, playbackRate: 1 }
  };
  assert.equal(getAuthoritativeTime(room, 3_500), 14.5);
  room.playback.isPlaying = false;
  assert.equal(getAuthoritativeTime(room, 5_000), 12);
});

test('serialized state returns detached playlist/video objects and server time', () => {
  const created = createRoom({ hostName: 'Host' });
  created.room.playlist.push({ id: 'entry', provider: 'youtube', title: 'Video' });
  created.room.currentVideo = { ...created.room.playlist[0] };
  const state = serializeRoomState(created.room);
  state.playlist[0].title = 'mutated';
  state.currentVideo.title = 'mutated';
  assert.equal(created.room.playlist[0].title, 'Video');
  assert.equal(created.room.currentVideo.title, 'Video');
  assert.ok(Number.isFinite(state.playback.serverTime));
  deleteRoom(created.room.id);
});
