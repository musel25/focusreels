# FocusReels

FocusReels turns a YouTube video or playlist into a course with lessons, daily study plans, and saved progress.

## Key Features

- **Library** groups courses by progress. Create folders and drag courses into them, or use **Move to folder** in **Manage**. Archive courses with their progress saved.
- **Plan** builds a schedule around a finish date or minutes per day. Finished lessons stay complete when you change pace.
- **Study** shows progress through today's plan, the current module, and the full course. Use the lesson timeline to seek within the lesson. **Full screen** keeps the outline, progress, and playback controls available.
- **Classic reels** are available under **More options**. Existing reel progress counts toward courses that use the same video.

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

Open **Library** and paste a YouTube link, or select **Try a sample course**. A course appears in the Library as soon as its first lessons are ready. Its default plan is 20 minutes per day. Change it under **Plan**. Configure `YOUTUBE_DATA_API_KEY` on the backend to import playlists. When FocusReels cannot get captions, it uses chapters or makes a basic outline from the video duration.

To use your ChatGPT plan for course splitting, start FocusReels on its default local address.

```bash
FOCUSREELS_COURSE_AI_PROVIDER=chatgpt npm run dev
```

Open `http://localhost:5173`. Expand **ChatGPT connection** and select **Continue with ChatGPT**. Complete the sign-in in your browser. FocusReels uses the connected plan for eligible requests. The backend stores the session and import jobs under `~/.local/state/focusreels` by default. Set `FOCUSREELS_STATE_DIR` to use a different location. [ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source)

For a video you also have as a local file, open **Add video frames** in the import form and choose the matching file. FocusReels samples up to 32 timestamped stills in the browser. The original video stays on your device. The local backend holds the stills in memory for that import and sends them to ChatGPT with captions and chapters. **Plan** shows how many frames the analysis used. Imports without usable frames use the caption and chapter path.

#### Link-only video analysis trial

With `GEMINI_API_KEY` configured in the server environment, start the local trial with:

```bash
FOCUSREELS_COURSE_AI_PROVIDER=chatgpt FOCUSREELS_COURSE_GEMINI_VIDEO=1 npm run dev
```

Paste a public YouTube video link and select **Build course**. FocusReels sends the public link and each analysis window to Gemini 3.8 Flash. If video analysis fails, FocusReels uses the configured caption provider or builds a basic outline when captions are unavailable. In this example, ChatGPT is the caption provider. Set `FOCUSREELS_COURSE_VIDEO_MODEL` to try a different Gemini model. The trial applies to single-video imports on the local backend. [Gemini video input](https://aistudio.google.com/docs/video-understanding?generate-content=true#youtube)

For an API provider or Ollama, set `FOCUSREELS_COURSE_AI_PROVIDER` to `gemini`, `openai-compatible`, or `ollama`. Set `GEMINI_API_KEY` or `OPENAI_API_KEY` for the corresponding API. For Ollama, set `FOCUSREELS_COURSE_AI_MODEL` to a model installed on the server. Keep hosted AI endpoints behind access controls before adding a provider key. [Deployment setup](docs/deployment.md)

## Checks

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run e2e
```
