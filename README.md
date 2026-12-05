# FocusReels

ADHD-friendly web app that turns long YouTube tutorials into scrollable short reels with daily study plans and AI filler filtering.

## Key Features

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

## Checks

```bash
npm run lint
npm run typecheck
npm run test
npm run build
```
