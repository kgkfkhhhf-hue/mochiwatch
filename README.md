# MochiWatch — by Nephyx0

A self-hosted, dark-only watch-party app for sharing videos with friends. The interface is built around a focused video stage, title-based video search, a shared queue, and live room chat.

## Features

- Private or public watch rooms with random 16-character room codes
- Dark-only responsive interface with a compact, search-first layout
- Search videos by title and browse thumbnail, channel, duration, and view information
- Paste a YouTube link or a direct HTTPS `.mp4` / `.webm` link instead of searching
- Official YouTube IFrame Player API playback and HTML5 video playback
- Synchronized play, pause, seeking, late joins, and periodic drift correction
- Shared playlist with add, play, remove, reorder, and automatic next-video handling
- Real-time chat with emoji shortcuts and safe text rendering
- Host-only or shared playback and playlist permissions
- Server-side room membership checks, validation, and rate limiting
- One-command Linux launcher for local use and Cloudflare Quick Tunnel sharing

## Requirements

- Node.js 22–26 (Node.js 24 is the deployment target; see `.node-version`)
- npm
- A modern browser
- Optional: `cloudflared` for sharing the site with friends
- Optional: YouTube Data API v3 key for more reliable title search

## Install and run

```bash
npm install
npm start
```

Open <http://localhost:3000>.

For a different port:

```bash
PORT=8080 npm start
```

## Deploy to a hosting provider

MochiWatch is ready for a Node.js host that supports WebSockets. It reads the provider-assigned `PORT`, binds to `0.0.0.0`, and serves Socket.IO and the website from the same domain. A Render Blueprint is included as `render.yaml`; Cloudzyro setup is documented in [DEPLOYMENT.md](DEPLOYMENT.md).

Use `npm install` as the install/build command and `npm start` as the start command. Set `NODE_ENV=production`. The optional `YOUTUBE_API_KEY` belongs in the provider's server-side environment settings, never in browser code.

**Free-hosting note:** room data and chat are stored in memory. Host sleeps, restarts, and redeploys clear active rooms. See [DEPLOYMENT.md](DEPLOYMENT.md) for provider steps and verification.

## Video title search

The search bar in a room accepts either a video title or a direct video URL. Title searches show results while you type; selecting **Add to queue** puts that video into the shared playlist.

MochiWatch first uses the official YouTube Data API when `YOUTUBE_API_KEY` is configured. Without a key, it tries a small set of public Invidious search instances server-side. Public instances can be intermittent, so the no-key search path is best-effort rather than guaranteed. Direct YouTube and MP4/WebM links remain available even when search is down.

To configure the official API:

1. Enable **YouTube Data API v3** for a Google Cloud project and create an API key.
2. Copy the example environment file:

   ```bash
   cp .env.example .env
   ```

3. Add your key to `.env`:

   ```env
   YOUTUBE_API_KEY=your_key_here
   ```

4. Restart MochiWatch.

The key stays on the server and is not sent to visitors' browsers. Restrict the API key to the YouTube Data API in Google Cloud. You can also provide it inline without a `.env` file:

```bash
YOUTUBE_API_KEY='your_key_here' npm start
```

## Share with friends using Cloudflare Tunnel

Keep MochiWatch running. In another terminal, from the project folder, run:

```bash
cloudflared tunnel --url http://127.0.0.1:3000
```

Cloudflare prints a temporary `https://…trycloudflare.com` URL. Share that URL or the room's invite link with your friends. The Quick Tunnel URL changes when a new tunnel is created.

## One-command launcher (Linux Mint)

```bash
chmod +x start-and-share.sh
./start-and-share.sh
```

The launcher installs dependencies if needed, starts the local server, waits for its health endpoint, and opens a Cloudflare Quick Tunnel when `cloudflared` is installed. Press `Ctrl+C` to stop it.

A local `.env` file is loaded automatically by the server. Keep it private; it is excluded from the ZIP's `.gitignore` rules.

## Checks

```bash
npm test
npm run check
bash -n start-and-share.sh
```

## Video compatibility notes

- A YouTube video must allow embedding. Some videos are blocked by their owners, region restrictions, age checks, or YouTube policy.
- Direct video links must be publicly reachable over HTTPS and serve a browser-playable MP4 or WebM file. Some hosts block hotlinking or do not support byte-range requests.
- Each viewer's browser must be allowed to play the selected video. Browser autoplay restrictions may require a viewer to press Play once.
- This is synchronized playback, not frame-accurate streaming. Network latency, buffering, and device differences can cause small timing differences.
- DRM-protected services such as Netflix and Disney+ are not supported.

## Runtime limitations

Room data and chat history are stored in server memory. Restarting the Node.js process clears rooms and active sessions. This project is intended for small private groups, not as a hardened public multi-tenant service.

**Made by Nephyx0.**
