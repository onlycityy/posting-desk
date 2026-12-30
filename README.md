# Content HQ

A private home for a creator's work: ideas, daily plan, hook bank, grid preview, brand deals and income, plus a scheduler that uploads a video once and posts it to Instagram Reels, Facebook Page Reels, TikTok and YouTube Shorts. It grew out of Posting Desk, and the setup guide still uses that name.

- **Setup (developer apps, hosting, connecting accounts):** see [SETUP.md](SETUP.md).
- **Run locally:** `npm install && npm start`, then open http://localhost:3000. Settings go in `.env` (copy `.env.example`).
- **Test:** `npm test` runs a full schedule-and-post flow against fake platform APIs (no real accounts needed).
- **Deploy:** the Dockerfile runs anywhere; mount a volume at `/data`.

Needs Node 22.13 or newer (uses the built-in `node:sqlite`). Only two dependencies: express and multer.

## How it works

- `src/server.js`: login, web UI, API, OAuth connect flows.
- `src/studio.js`: ideas, tasks, hooks, deals, income and streak. A paid deal adds its own income row.
- `src/scheduler.js`: every 20 seconds, picks up due posts and publishes each platform in parallel. A post is marked before upload starts so it can never go out twice; if the app restarts mid-upload, that platform is flagged for a manual retry instead of re-posting blindly.
- `src/platforms/`: one file per API. Meta (Instagram resumable upload + Facebook `video_reels`), TikTok Content Posting API (Direct Post or inbox, chunked upload), YouTube Data API v3 (resumable upload). Tokens refresh automatically.
- Data: SQLite + uploaded files in `DATA_DIR`. Videos are deleted `MEDIA_KEEP_DAYS` (default 7) after they've posted everywhere.
