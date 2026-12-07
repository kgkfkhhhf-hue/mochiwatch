# Deployment guide

MochiWatch is a single Node.js web service. Express serves the website and Socket.IO is attached to the same HTTP server, so the browser connects to the same host for both HTTP and real-time room events. No separate frontend host or WebSocket URL is required.

## Before deploying

- Use Node.js 24 (the included `.node-version` pins `24.22.1`; the package also supports Node.js 22 through 26).
- The host must support long-lived Node.js processes and inbound WebSocket connections.
- The platform must provide its listening port through the `PORT` environment variable. The server already reads that variable and binds to `0.0.0.0`.
- `YOUTUBE_API_KEY` is optional. Without it, title search uses public Invidious instances and can be intermittent. Direct YouTube and HTTPS MP4/WebM links remain available.

## Render

A `render.yaml` Blueprint is included. Push this project to a GitHub/GitLab repository, then create a new Blueprint on Render and select that repository. The Blueprint configures:

| Setting | Value |
|---|---|
| Runtime | Node |
| Build command | `npm install --no-audit --no-fund` |
| Start command | `npm start` |
| Health check | `/api/health` |
| Environment | `NODE_ENV=production` |

Alternatively, create a Web Service manually with the same settings. Add `YOUTUBE_API_KEY` in the service's Environment settings only if you have a YouTube Data API key. Do not put the key in frontend JavaScript or commit it to the repository.

The included `.node-version` selects Node.js `24.22.1` on Render.

## Cloudzyro

Create a Node.js app from the project repository or upload the project files using the provider's supported workflow. Choose Node.js 24 and configure the app with:

- Install/build command: `npm install --no-audit --no-fund`
- Start command: `npm start`
- Environment variable: `NODE_ENV=production`
- Optional environment variable: `YOUTUBE_API_KEY`
- Health-check path, if the panel supports one: `/api/health`

Do not hardcode a port in the hosting dashboard or source code. The host supplies `PORT` automatically and MochiWatch uses it. Keep WebSocket support enabled.

## Verify after deployment

1. Open the deployed site and confirm the homepage loads.
2. Open `https://YOUR-DOMAIN/api/health`; it should return JSON with `"ok": true`.
3. Create a room in one browser and join it from a second browser or private window.
4. Test chat, play/pause, seeking, queue changes, and reconnecting after a short network interruption.
5. Check the browser console and host logs for Socket.IO connection errors.

## Important free-hosting limitation

Room state, participant sessions, playlists, and chat history are held in server memory. They are cleared whenever the process restarts, redeploys, or is stopped/suspended by the host. A sleeping free instance can therefore make active rooms disappear. The app currently has no database or multi-instance Socket.IO adapter, so deploy it as **one service instance** and treat rooms as temporary. Persistent rooms would require a database and additional session/state handling.

Free hosting may also sleep when unused, so the first visit after inactivity can be slower. Test a full two-browser watch session on the selected host before sharing the public URL widely.

## Local verification

From the project directory:

```bash
npm install
npm run check
npm test
npm start
```

Then open `http://localhost:3000`. The server also exposes `http://localhost:3000/api/health`.
