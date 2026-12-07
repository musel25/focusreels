# FocusReels

FocusReels turns a YouTube video or playlist into a course with lessons, daily study plans, and saved progress. The Watch tab also supports short reels for imported tutorials.

## Key Features

- **Courses:** Build modules and timestamped lessons automatically. Choose a finish date or minutes per day. Resume a lesson where you left it.
- **Daily progress:** See the work planned for today and stop when it is complete. Finished lessons stay complete when you change pace.
- **Virtual Short Reels:** Splits any long YouTube video into sequential short segments without downloading or re-encoding files.
- **Instant Reel Switching:** Reuses one persistent video player (`seekTo`) for fast vertical scroll-snap navigation.
- **Three-Level Progress:** Tracks the current reel, today's daily goal, and full tutorial completion.
- **Multi-Day Study Planner:** Divides long tutorials into daily missions and 5-to-10-reel sets with automatic guilt-free replanning.
- **Optional AI Relevance Filter:** Tags reels as `Core`, `Example`, or `Filler` from YouTube captions, with `Full`, `Smart Speed` (auto-2x on filler), and `Essential` modes.
- **Optional Background Stimulation:** Toggle a muted side or bottom video (such as Subway Surfers or satisfying loops).
- **Extension-Ready Architecture:** Keeps core logic and React UI decoupled from web-only APIs through `PlayerAdapter` and `StorageAdapter`.

## Workspace Layout

- `packages/core`: Framework-agnostic TypeScript engine (segmenter, planner, progress/rewards, AI analyzer, adapters).
- `packages/ui`: Reusable React + TypeScript + Tailwind UI components.
- `apps/web`: Vite + React PWA and Hono API server for YouTube caption fetching and optional AI analysis.
- `apps/extension`: Chrome Manifest V3 adapter scaffold for future browser extension packaging.

## Development

```bash
npm install
npm run dev
```

### Course imports on your computer

Open **Courses** and paste a YouTube link. Configure `YOUTUBE_DATA_API_KEY` on the backend to import playlists. When FocusReels cannot get captions, it uses chapters or makes a basic outline from the video duration.

To use your ChatGPT plan for course splitting, start FocusReels on its default local address.

```bash
FOCUSREELS_COURSE_AI_PROVIDER=chatgpt npm run dev
```

Open `http://localhost:5173`. Expand **ChatGPT connection** and select **Continue with ChatGPT**. Complete the sign-in in your browser. FocusReels uses the connected plan for eligible requests. The backend stores the session and import jobs under `~/.local/state/focusreels` by default. Set `FOCUSREELS_STATE_DIR` to use a different location. [ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source)

For an API provider or Ollama, set `FOCUSREELS_COURSE_AI_PROVIDER` to `gemini`, `openai-compatible`, or `ollama`. Set `GEMINI_API_KEY` or `OPENAI_API_KEY` for the corresponding API. For Ollama, set `FOCUSREELS_COURSE_AI_MODEL` to a model installed on the server. Keep hosted AI endpoints behind access controls before adding a provider key. [Deployment setup](docs/deployment.md)

## Checks

```bash
npm run lint
npm run typecheck
npm run test
npm run build
```
