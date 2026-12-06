import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createInitialState,
  getPlaybackRateForReel,
  loadAppState,
  saveAppState,
  STATE_STORAGE_KEY,
  upsertTutorial,
  type AppState,
  type ReelSegment,
  type TutorialRecord
} from '@focusreels/core';
import {
  createChromeStorageAdapter,
  findMainVideoElement,
  HtmlVideoPlayerAdapter,
  MAX_PLAYBACK_RATE,
  MIN_PLAYBACK_RATE,
  readWatchPageMetadata,
  type ChromeStorageAreaLike,
  type ChromeStorageItems
} from '../src/index.js';
import manifest from '../manifest.json';

const VIDEO_ID = 'dQw4w9WgXcQ';
const WATCH_URL = `https://www.youtube.com/watch?v=${VIDEO_ID}`;

// ---------------------------------------------------------------------------
// Chrome storage mocks
// ---------------------------------------------------------------------------

type MockArea = ChromeStorageAreaLike & { data: ChromeStorageItems };

/** MV3 style: each call returns a promise and ignores the callback. */
function createPromiseArea(): MockArea {
  const data: ChromeStorageItems = {};
  return {
    data,
    async get(keys) {
      const list = keys === null ? Object.keys(data) : Array.isArray(keys) ? keys : [keys];
      const out: ChromeStorageItems = {};
      for (const key of list) {
        if (key in data) {
          out[key] = data[key];
        }
      }
      return out;
    },
    async set(items) {
      Object.assign(data, items);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        delete data[key];
      }
    }
  };
}

/** Callback style: each call returns nothing and runs the callback later. */
function createCallbackArea(): MockArea {
  const data: ChromeStorageItems = {};
  return {
    data,
    get(keys, callback) {
      const list = keys === null ? Object.keys(data) : Array.isArray(keys) ? keys : [keys];
      const out: ChromeStorageItems = {};
      for (const key of list) {
        if (key in data) {
          out[key] = data[key];
        }
      }
      setTimeout(() => callback?.(out), 0);
    },
    set(items, callback) {
      Object.assign(data, items);
      setTimeout(() => callback?.(), 0);
    },
    remove(keys, callback) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        delete data[key];
      }
      setTimeout(() => callback?.(), 0);
    }
  };
}

function setGlobalChrome(value: unknown): void {
  Object.assign(globalThis, { chrome: value });
}

function clearGlobalChrome(): void {
  Reflect.deleteProperty(globalThis, 'chrome');
}

function buildTutorial(): TutorialRecord {
  const reel: ReelSegment = {
    id: 'r1',
    videoId: VIDEO_ID,
    index: 0,
    startSec: 0,
    endSec: 90,
    title: 'Setup',
    summary: 'Install the tools.',
    relevance: 'core',
    source: 'fixed'
  };
  return {
    metadata: {
      videoId: VIDEO_ID,
      url: WATCH_URL,
      title: 'Crash course',
      channelTitle: 'Example Channel',
      durationSec: 613.4,
      thumbnailUrl: `https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg`,
      chapters: [{ title: 'Intro', startSec: 0, endSec: 60 }]
    },
    reels: [reel],
    planConfig: { mode: 'days', targetDays: 7, reelsPerSet: 3, startDateIso: '2026-01-05' },
    completedReelIds: ['r1'],
    currentReelIndex: 0,
    currentTimeSec: 42.5,
    watchMode: 'smart-speed',
    reelEndBehavior: 'loop',
    bookmarks: [
      {
        id: 'b1',
        videoId: VIDEO_ID,
        reelId: 'r1',
        timestampSec: 12,
        title: 'Install step',
        note: 'Check the version',
        createdAtIso: '2026-01-05T10:00:00.000Z'
      }
    ],
    createdAtIso: '2026-01-05T09:00:00.000Z',
    updatedAtIso: '2026-01-05T10:00:00.000Z'
  };
}

function buildFullState(): AppState {
  const base = upsertTutorial(createInitialState(), buildTutorial());
  return {
    ...base,
    activeVideoId: VIDEO_ID,
    activityLog: { '2026-01-05': { dateIso: '2026-01-05', reelsCompleted: 2, minutesWatched: 14 } },
    xp: 120,
    settings: {
      ...base.settings,
      soundEnabled: false,
      fillerPlaybackRate: 2,
      fillerPanel: { enabled: true, videoId: VIDEO_ID, presetName: 'Default', position: 'side' },
      ai: { provider: 'gemini', model: 'gemini-test', apiKey: 'secret-key-123' }
    }
  };
}

afterEach(() => {
  clearGlobalChrome();
  vi.restoreAllMocks();
});

describe.each([
  ['Promise-style (MV3)', createPromiseArea],
  ['callback-style', createCallbackArea]
] as const)('createChromeStorageAdapter with %s area', (_label, createArea) => {
  it('round-trips a full AppState through loadAppState and saveAppState', async () => {
    const area = createArea();
    const adapter = createChromeStorageAdapter(area);
    const state = buildFullState();

    await saveAppState(adapter, state);
    const loaded = await loadAppState(adapter);

    const expected: AppState = {
      ...state,
      settings: { ...state.settings, ai: { provider: 'gemini', model: 'gemini-test' } }
    };
    expect(loaded).toEqual(expected);
  });

  it('never writes the AI API key to chrome.storage', async () => {
    const area = createArea();
    await saveAppState(createChromeStorageAdapter(area), buildFullState());

    const raw = area.data[STATE_STORAGE_KEY];
    expect(typeof raw).toBe('string');
    expect(raw).not.toContain('secret-key-123');
  });

  it('loads initial state when the key is missing', async () => {
    const adapter = createChromeStorageAdapter(createArea());
    expect(await loadAppState(adapter)).toEqual(createInitialState());
  });

  it('getItem returns null for missing keys and for non-string values', async () => {
    const area = createArea();
    area.data['non-string'] = 42;
    const adapter = createChromeStorageAdapter(area);

    expect(await adapter.getItem('missing')).toBeNull();
    expect(await adapter.getItem('non-string')).toBeNull();
  });

  it('setItem and removeItem write and delete one key', async () => {
    const area = createArea();
    const adapter = createChromeStorageAdapter(area);

    await adapter.setItem('a', 'one');
    expect(await adapter.getItem('a')).toBe('one');

    await adapter.removeItem('a');
    expect(await adapter.getItem('a')).toBeNull();
    expect(area.data).not.toHaveProperty('a');
  });

  it('rejects an empty or non-string key', async () => {
    const adapter = createChromeStorageAdapter(createArea());

    await expect(adapter.getItem('')).rejects.toThrow(TypeError);
    await expect(adapter.setItem(undefined as unknown as string, 'v')).rejects.toThrow(TypeError);
    await expect(adapter.removeItem('')).rejects.toThrow(TypeError);
  });

  it('rejects a non-string value in setItem', async () => {
    const adapter = createChromeStorageAdapter(createArea());
    await expect(adapter.setItem('k', 5 as unknown as string)).rejects.toThrow(TypeError);
  });
});

describe('createChromeStorageAdapter error handling', () => {
  it('rejects when a Promise-style call fails', async () => {
    const area = createPromiseArea();
    area.set = async () => {
      throw new Error('QUOTA_BYTES exceeded');
    };
    const adapter = createChromeStorageAdapter(area);

    await expect(adapter.setItem('k', 'v')).rejects.toThrow('QUOTA_BYTES exceeded');
  });

  it('rejects when chrome.runtime.lastError is set during a callback-style call', async () => {
    setGlobalChrome({ runtime: { lastError: { message: 'quota exceeded' } } });
    const adapter = createChromeStorageAdapter(createCallbackArea());

    await expect(adapter.setItem('k', 'v')).rejects.toThrow('quota exceeded');
  });

  it('rejects when the area throws synchronously', async () => {
    const area = createCallbackArea();
    area.get = () => {
      throw new Error('storage disabled');
    };
    const adapter = createChromeStorageAdapter(area);

    await expect(adapter.getItem('k')).rejects.toThrow('storage disabled');
  });

  it('loadAppState falls back to initial state when storage fails', async () => {
    const area = createPromiseArea();
    area.get = async () => {
      throw new Error('storage disabled');
    };
    expect(await loadAppState(createChromeStorageAdapter(area))).toEqual(createInitialState());
  });
});

describe('createChromeStorageAdapter default area', () => {
  it('uses chrome.storage.local when no area is passed', async () => {
    const area = createPromiseArea();
    setGlobalChrome({ storage: { local: area } });

    const adapter = createChromeStorageAdapter();
    await adapter.setItem('k', 'from-global');

    expect(area.data['k']).toBe('from-global');
  });

  it('throws when no area is passed and chrome.storage.local is missing', () => {
    expect(() => createChromeStorageAdapter()).toThrow(/chrome\.storage\.local is not available/);
  });
});

// ---------------------------------------------------------------------------
// HtmlVideoPlayerAdapter
// ---------------------------------------------------------------------------

interface FakeMedia {
  currentTime: number;
  duration: number;
  paused: boolean;
  ended: boolean;
  playbackRate: number;
  muted: boolean;
  readyState: number;
}

/**
 * Creates a `<video>` whose media properties read and write a plain object.
 * jsdom does not implement playback, so tests drive these values directly.
 */
function createVideo(overrides: Partial<FakeMedia> = {}): { video: HTMLVideoElement; media: FakeMedia } {
  const video = document.createElement('video');
  const media: FakeMedia = {
    currentTime: 0,
    duration: Number.NaN,
    paused: true,
    ended: false,
    playbackRate: 1,
    muted: false,
    readyState: 0,
    ...overrides
  };
  const store = media as unknown as Record<string, unknown>;
  for (const key of Object.keys(media)) {
    Object.defineProperty(video, key, {
      configurable: true,
      get: () => store[key],
      set: (value: unknown) => {
        store[key] = value;
      }
    });
  }
  return { video, media };
}

function createAdapter(video: HTMLVideoElement): HtmlVideoPlayerAdapter {
  return new HtmlVideoPlayerAdapter(video, { currentVideoId: () => VIDEO_ID });
}

describe('HtmlVideoPlayerAdapter commands', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('seekTo moves the playhead', () => {
    const { video, media } = createVideo({ duration: 300 });
    createAdapter(video).seekTo(42);
    expect(media.currentTime).toBe(42);
  });

  it('seekTo clamps to [0, duration]', () => {
    const { video, media } = createVideo({ duration: 100 });
    const adapter = createAdapter(video);

    adapter.seekTo(-5);
    expect(media.currentTime).toBe(0);

    adapter.seekTo(250);
    expect(media.currentTime).toBe(100);
  });

  it('seekTo ignores non-finite values', () => {
    const { video, media } = createVideo({ duration: 100, currentTime: 7 });
    createAdapter(video).seekTo(Number.NaN);
    expect(media.currentTime).toBe(7);
  });

  it('seekTo does not clamp the upper bound while duration is unknown', () => {
    const { video, media } = createVideo({ duration: Number.NaN });
    createAdapter(video).seekTo(500);
    expect(media.currentTime).toBe(500);
  });

  it('loadVideo seeks to startSec when the page already shows the video', async () => {
    const { video, media } = createVideo({ duration: 300 });
    await createAdapter(video).loadVideo(VIDEO_ID, 95);
    expect(media.currentTime).toBe(95);
  });

  it('loadVideo keeps the playhead when no startSec is given', async () => {
    const { video, media } = createVideo({ duration: 300, currentTime: 12 });
    await createAdapter(video).loadVideo(VIDEO_ID);
    expect(media.currentTime).toBe(12);
  });

  it('loadVideo rejects an ID that the page does not show', async () => {
    const { video } = createVideo();
    await expect(createAdapter(video).loadVideo('aaaaaaaaaaa', 10)).rejects.toThrow(
      /can only control the video on this page/
    );
  });

  it('loadVideo rejects an empty ID', async () => {
    const { video } = createVideo();
    await expect(createAdapter(video).loadVideo('')).rejects.toThrow(TypeError);
  });

  it('derives the current video ID from the page URL by default', async () => {
    const { video, media } = createVideo({ duration: 300 });
    Object.defineProperty(video, 'ownerDocument', {
      configurable: true,
      value: { defaultView: { location: { href: WATCH_URL } } }
    });

    const adapter = new HtmlVideoPlayerAdapter(video);
    await adapter.loadVideo(VIDEO_ID, 30);

    expect(media.currentTime).toBe(30);
  });

  it('play calls the video element and reflects the new state', () => {
    const { video, media } = createVideo();
    const playSpy = vi.spyOn(video, 'play').mockImplementation(() => {
      media.paused = false;
      return Promise.resolve();
    });

    createAdapter(video).play();

    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(media.paused).toBe(false);
  });

  it('play publishes the paused state when the browser rejects playback', async () => {
    const { video, media } = createVideo();
    vi.spyOn(video, 'play').mockImplementation(() => Promise.reject(new Error('NotAllowedError')));
    const adapter = createAdapter(video);
    const listener = vi.fn();
    adapter.onStateChange(listener);

    adapter.play();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ isPlaying: false }));
    expect(media.paused).toBe(true);
  });

  it('pause calls the video element', () => {
    const { video, media } = createVideo({ paused: false });
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {
      media.paused = true;
    });

    createAdapter(video).pause();

    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(media.paused).toBe(true);
  });

  it('setPlaybackRate applies Smart Speed 2x to a filler reel from core', () => {
    const { video, media } = createVideo();
    const fillerReel: ReelSegment = {
      id: 'filler-1',
      videoId: VIDEO_ID,
      index: 1,
      startSec: 60,
      endSec: 90,
      title: 'Small talk',
      relevance: 'filler',
      source: 'fixed'
    };

    const rate = getPlaybackRateForReel(fillerReel, 'smart-speed');
    createAdapter(video).setPlaybackRate(rate);

    expect(rate).toBe(2);
    expect(media.playbackRate).toBe(2);
  });

  it('setPlaybackRate clamps to [0.25, 4]', () => {
    const { video, media } = createVideo();
    const adapter = createAdapter(video);

    adapter.setPlaybackRate(0);
    expect(media.playbackRate).toBe(MIN_PLAYBACK_RATE);

    adapter.setPlaybackRate(10);
    expect(media.playbackRate).toBe(MAX_PLAYBACK_RATE);

    adapter.setPlaybackRate(-3);
    expect(media.playbackRate).toBe(MIN_PLAYBACK_RATE);
  });

  it('setPlaybackRate ignores non-finite values', () => {
    const { video, media } = createVideo({ playbackRate: 1.5 });
    const adapter = createAdapter(video);

    adapter.setPlaybackRate(Number.NaN);
    adapter.setPlaybackRate(Number.POSITIVE_INFINITY);

    expect(media.playbackRate).toBe(1.5);
  });

  it('setMuted updates the element', () => {
    const { video, media } = createVideo();
    const adapter = createAdapter(video);

    adapter.setMuted(true);
    expect(media.muted).toBe(true);

    adapter.setMuted(false);
    expect(media.muted).toBe(false);
  });

  it('getCurrentTime and getDuration return finite numbers', () => {
    const known = createAdapter(createVideo({ currentTime: 33, duration: 120 }).video);
    expect(known.getCurrentTime()).toBe(33);
    expect(known.getDuration()).toBe(120);

    const unknown = createAdapter(createVideo({ currentTime: 0, duration: Number.POSITIVE_INFINITY }).video);
    expect(unknown.getDuration()).toBe(0);
  });
});

describe('HtmlVideoPlayerAdapter state events', () => {
  it('emits a snapshot on timeupdate', () => {
    const { video, media } = createVideo({ duration: 120, readyState: 4 });
    const listener = vi.fn();
    createAdapter(video).onStateChange(listener);

    media.currentTime = 30.5;
    video.dispatchEvent(new Event('timeupdate'));

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith({
      isReady: true,
      isPlaying: false,
      currentTimeSec: 30.5,
      durationSec: 120,
      playbackRate: 1,
      isMuted: false
    });
  });

  it('emits isPlaying true on play and false on pause', () => {
    const { video, media } = createVideo({ duration: 60, readyState: 4 });
    const listener = vi.fn();
    createAdapter(video).onStateChange(listener);

    media.paused = false;
    video.dispatchEvent(new Event('play'));
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ isPlaying: true }));

    media.paused = true;
    video.dispatchEvent(new Event('pause'));
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ isPlaying: false }));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('emits on ratechange, volumechange and loadedmetadata', () => {
    const { video, media } = createVideo({ duration: 60 });
    const listener = vi.fn();
    const adapter = createAdapter(video);
    adapter.onStateChange(listener);

    adapter.setPlaybackRate(2);
    video.dispatchEvent(new Event('ratechange'));
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ playbackRate: 2 }));

    adapter.setMuted(true);
    video.dispatchEvent(new Event('volumechange'));
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ isMuted: true }));

    media.readyState = 1;
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ isReady: true }));
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('stops calling a listener after it unsubscribes', () => {
    const { video } = createVideo();
    const listener = vi.fn();
    const unsubscribe = createAdapter(video).onStateChange(listener);

    unsubscribe();
    video.dispatchEvent(new Event('timeupdate'));

    expect(listener).not.toHaveBeenCalled();
  });

  it('adds DOM listeners only while a subscriber exists', () => {
    const { video } = createVideo();
    const addSpy = vi.spyOn(video, 'addEventListener');
    const removeSpy = vi.spyOn(video, 'removeEventListener');
    const adapter = createAdapter(video);

    expect(addSpy).not.toHaveBeenCalled();

    const unsubscribe = adapter.onStateChange(() => {});
    expect(addSpy.mock.calls.map(([type]) => type)).toEqual([
      'timeupdate',
      'play',
      'pause',
      'ratechange',
      'volumechange',
      'loadedmetadata'
    ]);

    unsubscribe();
    expect(removeSpy).toHaveBeenCalledTimes(6);
  });

  it('removes every listener it added when destroy is called', () => {
    const { video } = createVideo();
    const addSpy = vi.spyOn(video, 'addEventListener');
    const removeSpy = vi.spyOn(video, 'removeEventListener');
    const adapter = createAdapter(video);

    adapter.onStateChange(() => {});
    adapter.onStateChange(() => {});
    adapter.destroy();

    expect(addSpy).toHaveBeenCalledTimes(6);
    expect(removeSpy).toHaveBeenCalledTimes(6);
    for (const [type, handler] of addSpy.mock.calls) {
      expect(removeSpy).toHaveBeenCalledWith(type, handler);
    }
  });

  it('stops emitting after destroy and ignores new subscriptions', () => {
    const { video } = createVideo();
    const addSpy = vi.spyOn(video, 'addEventListener');
    const adapter = createAdapter(video);
    const before = vi.fn();
    adapter.onStateChange(before);

    adapter.destroy();
    video.dispatchEvent(new Event('timeupdate'));
    expect(before).not.toHaveBeenCalled();

    const after = vi.fn();
    const unsubscribe = adapter.onStateChange(after);
    video.dispatchEvent(new Event('timeupdate'));
    unsubscribe();

    expect(after).not.toHaveBeenCalled();
    expect(addSpy).toHaveBeenCalledTimes(6);
  });
});

// ---------------------------------------------------------------------------
// YouTube DOM helpers
// ---------------------------------------------------------------------------

function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

const WATCH_PAGE_HTML = `<!doctype html>
<html>
  <head><title>Vite Crash Course - YouTube</title></head>
  <body>
    <ytd-app>
      <div id="player">
        <video class="html5-main-video" src="https://example.test/video.mp4"></video>
      </div>
      <h1 class="ytd-watch-metadata">
        <yt-formatted-string>  Vite Crash Course  </yt-formatted-string>
      </h1>
    </ytd-app>
  </body>
</html>`;

describe('readWatchPageMetadata', () => {
  it('reads videoId, url, title, duration and thumbnail from a watch page', () => {
    const doc = parseHtml(WATCH_PAGE_HTML);
    const video = doc.querySelector('video');
    Object.defineProperty(video, 'duration', { configurable: true, value: 613.4 });

    const metadata = readWatchPageMetadata(doc, `${WATCH_URL}&t=95`);

    expect(metadata).toEqual({
      videoId: VIDEO_ID,
      url: expect.stringContaining(`watch?v=${VIDEO_ID}`),
      title: 'Vite Crash Course',
      durationSec: 613.4,
      thumbnailUrl: `https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg`
    });
  });

  it('falls back to document.title without the " - YouTube" suffix when there is no h1', () => {
    const doc = parseHtml('<html><head><title>Fallback Title - YouTube</title></head><body><video></video></body></html>');

    const metadata = readWatchPageMetadata(doc, WATCH_URL);

    expect(metadata?.title).toBe('Fallback Title');
  });

  it('uses 0 as duration when the video duration is unknown or missing', () => {
    const unknown = parseHtml(WATCH_PAGE_HTML);
    expect(readWatchPageMetadata(unknown, WATCH_URL)?.durationSec).toBe(0);

    const none = parseHtml('<html><head><title>x</title></head><body></body></html>');
    expect(readWatchPageMetadata(none, WATCH_URL)?.durationSec).toBe(0);
  });

  it('returns null for URLs that are not YouTube video references', () => {
    const doc = parseHtml(WATCH_PAGE_HTML);

    expect(readWatchPageMetadata(doc, 'https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(readWatchPageMetadata(doc, 'https://www.youtube.com/')).toBeNull();
  });
});

describe('findMainVideoElement', () => {
  it('prefers video.html5-main-video over earlier video elements', () => {
    const doc = parseHtml(`<body>
      <video class="ad-video"></video>
      <video class="html5-main-video" id="main"></video>
    </body>`);

    expect(findMainVideoElement(doc)?.id).toBe('main');
  });

  it('falls back to the first video element when no main class exists', () => {
    const doc = parseHtml('<body><video id="first"></video><video id="second"></video></body>');

    expect(findMainVideoElement(doc)?.id).toBe('first');
  });

  it('returns null when the page has no video element', () => {
    expect(findMainVideoElement(parseHtml('<body><div></div></body>'))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

describe('manifest.json', () => {
  it('declares a Manifest V3 extension with storage and YouTube host permissions', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toBe('FocusReels');
    expect(manifest.permissions).toEqual(['storage']);
    expect(manifest.host_permissions).toEqual(['https://www.youtube.com/*']);
  });
});

describe('PR #10 review regression guards', () => {
  it('returns durationSec 0 when a YouTube ad is showing', () => {
    const doc = parseHtml(
      '<body><div id="movie_player" class="ad-showing"><video class="html5-main-video"></video></div><h1 class="ytd-watch-metadata">Real Video Title</h1></body>'
    );
    const video = doc.querySelector<HTMLVideoElement>('video.html5-main-video');
    if (video) {
      Object.defineProperty(video, 'duration', { value: 15, configurable: true });
    }
    const meta = readWatchPageMetadata(doc, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(meta?.durationSec).toBe(0);
    expect(meta?.title).toBe('Real Video Title');
  });

  it('prefers h1.ytd-watch-metadata over earlier generic h1 tags', () => {
    const doc = parseHtml(
      '<body><h1>Sidebar Header</h1><h1 class="ytd-watch-metadata">Actual Tutorial</h1></body>'
    );
    const meta = readWatchPageMetadata(doc, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(meta?.title).toBe('Actual Tutorial');
  });
});
