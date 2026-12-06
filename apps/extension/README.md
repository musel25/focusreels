# FocusReels Chrome Extension

Manifest V3 adapter scaffold. It runs FocusReels on YouTube watch pages.
It reuses `@focusreels/core` for state and playback rules. It does not copy them.

## What this package provides

| Export | Implements or does | Core contract |
| --- | --- | --- |
| `createChromeStorageAdapter(area?)` | Stores app state in `chrome.storage.local` | `StorageAdapter` |
| `HtmlVideoPlayerAdapter` | Controls YouTube's native `<video>` element | `PlayerAdapter` |
| `readWatchPageMetadata(doc, url)` | Reads video ID, title, duration and thumbnail from a watch page | `VideoMetadata` |
| `findMainVideoElement(doc)` | Finds the player's `<video>` element | (DOM helper) |

## How it reuses `@focusreels/core`

Storage: pass the adapter to the core load and save functions.

```ts
import { loadAppState, saveAppState } from '@focusreels/core';
import { createChromeStorageAdapter } from './src/index.js'; // adapters in this package

const storage = createChromeStorageAdapter(); // uses chrome.storage.local
const state = await loadAppState(storage);
await saveAppState(storage, state);
```

`saveAppState` removes `settings.ai.apiKey` before it writes. The API key
never reaches `chrome.storage`.

Playback: the content script wraps the page's video element. It passes the
adapter to the same core rules that the web app uses.

```ts
import { getPlaybackRateForReel } from '@focusreels/core';
import { HtmlVideoPlayerAdapter, findMainVideoElement, readWatchPageMetadata } from './src/index.js';

const video = findMainVideoElement(document);
if (video) {
  const player = new HtmlVideoPlayerAdapter(video);
  const rate = getPlaybackRateForReel(reel, tutorial.watchMode, 1, settings.fillerPlaybackRate);
  player.setPlaybackRate(rate);
  const unsubscribe = player.onStateChange((state) => console.log(state.currentTimeSec));
  // Later: unsubscribe(); player.destroy();
}

const metadata = readWatchPageMetadata(document, location.href);
```

`HtmlVideoPlayerAdapter` clamps playback rates to `[0.25, 4]`.
`loadVideo` works only for the video that the page shows. It rejects for any other ID.

## `@focusreels/ui`

`apps/extension/tsconfig.json` maps `@focusreels/ui` to its source, as the web app does.
The current source does not import `@focusreels/ui`. The UI package uses React.
Add React to the content script only when the extension renders UI.

## Scripts

Run these from the repository root:

```sh
npx vitest run apps/extension/tests
npx eslint apps/extension
npm run typecheck --workspace=@focusreels/extension
```

`npm run build` runs the same type check. It does not bundle the extension.

## Manifest

`manifest.json` declares MV3, the `storage` permission, and the
`https://www.youtube.com/*` host permission.

When you add a bundler step (for example, Vite or esbuild emitting `content.js`),
register `content_scripts` matching `https://www.youtube.com/*` and listen for
YouTube's `yt-navigate-finish` SPA event so navigating from the home page to `/watch`
activates FocusReels reliably.
