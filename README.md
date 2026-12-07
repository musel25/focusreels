# FocusReels

FocusReels turns a YouTube video or playlist into a course with lessons, daily study plans, and saved progress.

## Key Features

- **Library** shows today's study progress for each active course. Select **View plan** on a course card to see its target and schedule. Create folders and move courses by dragging them or by selecting **Move to folder** in **Manage**. Archive courses with their progress saved.
- **Plan** builds a schedule around a finish date or minutes per day. In minutes-per-day mode, today's target can be shorter so you can stop at the end of a lesson. Finished lessons stay complete when you change pace.
- **Study** shows progress through today's plan, the current module, and the full course. Use the lesson timeline to seek within the lesson. Select **Full screen** on the video to fill the screen. Exit full screen to return to the progress and outline.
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

Open **Library** and paste a YouTube link, or select **Try a sample course**. An imported course appears in the Library as soon as its first lessons are ready. Its default pace is 20 minutes per day. To change the pace, select **View plan** and then **Adjust plan**. Configure `YOUTUBE_DATA_API_KEY` on the backend to import playlists. When FocusReels cannot get captions, it uses chapters or makes a basic outline from the video duration.

To use your ChatGPT plan for course splitting, start FocusReels on its default local address.

```bash
FOCUSREELS_COURSE_AI_PROVIDER=chatgpt npm run dev
```

Open `http://localhost:5173`. Expand **ChatGPT connection** and select **Continue with ChatGPT**. Complete the sign-in in your browser. FocusReels uses the connected plan for eligible requests. The backend stores the session and import jobs under `~/.local/state/focusreels` by default. Set `FOCUSREELS_STATE_DIR` to use a different location. [ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source)

For a video you also have as a local file, open **Add video frames** in the import form and choose the matching file. FocusReels samples up to 32 timestamped stills in the browser. The original video stays on your device. The local backend holds the stills in memory for that import and sends them to ChatGPT with captions and chapters. **Plan** shows how many frames the analysis used. Imports without usable frames use the caption and chapter path.

#### YouTube hover preview trial

With `yt-dlp` and ImageMagick's `magick` command on your local path, start FocusReels with:

```bash
FOCUSREELS_COURSE_AI_PROVIDER=chatgpt FOCUSREELS_COURSE_STORYBOARDS=1 npm run dev
```

Paste a YouTube video link and select **Build course**. FocusReels gets up to 32 timestamped stills from the hover previews and sends them through the local ChatGPT connection. The trial requests thumbnail sheets only. If previews are unavailable, the import uses captions or a basic outline. The trial applies to single videos and depends on undocumented YouTube player data. Use it with sources you have permission to process.

For an API provider or Ollama, set `FOCUSREELS_COURSE_AI_PROVIDER` to `gemini`, `openai-compatible`, or `ollama`. Set `GEMINI_API_KEY` or `OPENAI_API_KEY` for the corresponding API. For Ollama, set `FOCUSREELS_COURSE_AI_MODEL` to a model installed on the server. Keep hosted AI endpoints behind access controls before adding a provider key. [Deployment setup](docs/deployment.md)

## Checks

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run e2e
```
