const test = require('node:test');
const assert = require('node:assert/strict');
const { setupSocketHandlers } = require('../server/socket');
const { getRoom, deleteRoom } = require('../server/rooms');

class FakeSocket {
  constructor(io, id) {
    this.io = io;
    this.id = id;
    this.handlers = new Map();
    this.outbound = [];
    this.rooms = new Set();
  }
  on(event, handler) { this.handlers.set(event, handler); }
  join(room) { this.rooms.add(room); }
  leave(room) { this.rooms.delete(room); }
  emit(event, payload) { this.outbound.push({ event, payload }); }
  to(room) {
    return { emit: (event, payload) => this.io.broadcasts.push({ from: this.id, room, event, payload }) };
  }
  trigger(event, payload, callback) {
    const handler = this.handlers.get(event);
    assert.ok(handler, `No handler registered for ${event}`);
    return handler(payload, callback);
  }
}

class FakeIo {
  constructor() {
    this.connectionHandler = null;
    this.broadcasts = [];
    this.rooms = [];
    this.sockets = { sockets: new Map() };
  }
  on(event, handler) {
    if (event === 'connection') this.connectionHandler = handler;
  }
  to(room) {
    return { emit: (event, payload) => this.broadcasts.push({ room, event, payload }) };
  }
  connect(id) {
    const socket = new FakeSocket(this, id);
    this.sockets.sockets.set(id, socket);
    this.connectionHandler(socket);
    return socket;
  }
}

function ack(socket, event, payload) {
  let response;
  socket.trigger(event, payload, (value) => { response = value; });
  return response;
}

test('host-only permissions are enforced and duplicate video-ended events do not skip the queue', () => {
  const io = new FakeIo();
  setupSocketHandlers(io);

  const host = io.connect('host-socket');
  const created = ack(host, 'room:create', {
    username: 'Host', roomName: 'Test Room', controlMode: 'host-only', isPublic: false
  });
  assert.equal(created.ok, true);

  const hostJoin = ack(host, 'room:join', {
    roomId: created.roomId, username: 'Host', userToken: created.userToken
  });
  assert.equal(hostJoin.ok, true);
  assert.equal(hostJoin.isHost, true);

  const guest = io.connect('guest-socket');
  const guestJoin = ack(guest, 'room:join', { roomId: created.roomId, username: 'Guest' });
  assert.equal(guestJoin.ok, true);
  assert.equal(guestJoin.isHost, false);

  const denied = ack(guest, 'playlist:add', { url: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.equal(denied.ok, false);

  const first = ack(host, 'playlist:add', { url: 'https://youtu.be/dQw4w9WgXcQ' });
  const second = ack(host, 'playlist:add', { url: 'https://youtu.be/9bZkp7q19f0' });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);

  host.trigger('playback:sync', {
    type: 'ended', itemId: first.item.id, currentTime: 180
  });

  const room = getRoom(created.roomId);
  assert.equal(room.currentVideo.id, second.item.id);

  // A late duplicate from another player still refers to the previous item and must be ignored.
  host.trigger('playback:sync', {
    type: 'ended', itemId: first.item.id, currentTime: 180
  });
  assert.equal(room.currentVideo.id, second.item.id);

  deleteRoom(created.roomId);
});

test('everyone mode grants guests playlist control only after host changes the setting', () => {
  const io = new FakeIo();
  setupSocketHandlers(io);
  const host = io.connect('host-2');
  const created = ack(host, 'room:create', { username: 'Host' });
  ack(host, 'room:join', { roomId: created.roomId, username: 'Host', userToken: created.userToken });
  const guest = io.connect('guest-2');
  ack(guest, 'room:join', { roomId: created.roomId, username: 'Guest' });

  const denied = ack(guest, 'playlist:add', { url: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.equal(denied.ok, false);

  const setting = ack(host, 'room:settings', { controlMode: 'everyone' });
  assert.equal(setting.ok, true);
  const allowed = ack(guest, 'playlist:add', { url: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.equal(allowed.ok, true);

  deleteRoom(created.roomId);
});
