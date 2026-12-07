const express = require('express');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const helmet = require('helmet');
const { Server } = require('socket.io');
const { setupSocketHandlers } = require('./server/socket');
const { getPublicRooms, ROOM_ID_PATTERN } = require('./server/rooms');
const { createVideoSearchService } = require('./server/video-search');

const app = express();
const server = http.createServer(app);
const publicDirectory = path.join(__dirname, 'public');

// Load a local .env file without requiring an additional dependency. Real
// environment variables always take precedence over values in the file.
function loadLocalEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1] in process.env) continue;
    const value = match[2].replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_all, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted);
    process.env[match[1]] = value;
  }
}
loadLocalEnv();

app.disable('x-powered-by');
app.use(helmet({
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'", 'https://www.youtube.com', 'https://s.ytimg.com'],
      frameSrc: ["'self'", 'https://www.youtube.com', 'https://www.youtube-nocookie.com'],
      imgSrc: ["'self'", 'data:', 'https:'],
      mediaSrc: ["'self'", 'https:', 'blob:'],
      connectSrc: ["'self'", 'ws:', 'wss:', 'https://www.youtube.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      upgradeInsecureRequests: null
    }
  },
  crossOriginEmbedderPolicy: false
}));
app.use(express.static(publicDirectory, { extensions: ['html'], maxAge: '1h' }));

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'MochiWatch' }));
app.get('/api/rooms/public', (_req, res) => res.json({ rooms: getPublicRooms() }));

const searchVideos = createVideoSearchService();
const searchRequests = [];
app.get('/api/search/videos', async (req, res) => {
  const now = Date.now();
  while (searchRequests.length && now - searchRequests[0] >= 60_000) searchRequests.shift();
  if (searchRequests.length >= 50) {
    return res.status(429).json({ error: 'Search is busy. Please wait a moment and try again.' });
  }
  searchRequests.push(now);

  const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (query.length < 2 || query.length > 100) {
    return res.status(400).json({ error: 'Search terms must be between 2 and 100 characters.' });
  }

  try {
    const result = await searchVideos(query);
    res.set('Cache-Control', 'private, max-age=30');
    res.json(result);
  } catch (error) {
    res.status(error.status || 502).json({ error: error.message || 'Video search failed.' });
  }
});
app.get('/room/:roomId', (req, res, next) => {
  if (!ROOM_ID_PATTERN.test(req.params.roomId)) return res.status(404).send('Room not found');
  res.sendFile(path.join(publicDirectory, 'room.html'), (error) => error && next(error));
});
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' });
  res.status(404).send('Not found');
});

const io = new Server(server, {
  maxHttpBufferSize: 64 * 1024,
  pingTimeout: 20_000,
  pingInterval: 10_000,
  cors: { origin: false }
});

setupSocketHandlers(io);

const PORT = Number.parseInt(process.env.PORT || '3000', 10);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🍡 MochiWatch is running at http://localhost:${PORT}`);
  console.log('Press Ctrl+C to stop the server.');
});

function shutdown(signal) {
  console.log(`\n${signal} received. Shutting down MochiWatch...`);
  io.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5_000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
