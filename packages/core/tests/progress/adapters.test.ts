import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState, TutorialRecord } from '../../src/types.js';
import {
  STATE_STORAGE_KEY,
  createMemoryStorageAdapter,
  createWebLocalStorageAdapter,
  loadAppState,
  saveAppState
} from '../../src/adapters/index.js';
import type { KeyValueStorage } from '../../src/adapters/index.js';
import {
  addStepBookmark,
  createDefaultSettings,
  createInitialState,
  markReelCompleted,
  setActiveVideo,
  updateAppSettings,
  upsertTutorial
} from '../../src/progress/index.js';

function makeTutorial(): TutorialRecord {
  return {
    metadata: {
      videoId: 'vid1',
      url: 'https://www.youtube.com/watch?v=vid1',
      title: 'Tutorial one',
      channelTitle: 'Channel',
      durationSec: 300,
      thumbnailUrl: 'https://example.com/thumb.jpg',
      chapters: [{ title: 'Intro', startSec: 0, endSec: 60 }]
    },
    reels: [
      { id: 'r1', videoId: 'vid1', index: 0, startSec: 0, endSec: 60, title: 'Reel 1', summary: 'Intro', relevance: 'core', source: 'chapters' },
      { id: 'r2', videoId: 'vid1', index: 1, startSec: 60, endSec: 180, title: 'Reel 2', relevance: 'filler', source: 'ai' }
    ],
    planConfig: { mode: 'days', targetDays: 3, reelsPerSet: 2, startDateIso: '2026-12-05' },
    completedReelIds: [],
    currentReelIndex: 1,
    currentTimeSec: 12.5,
    watchMode: 'smart-speed',
    reelEndBehavior: 'loop',
    bookmarks: [],
    createdAtIso: '2026-12-01T10:00:00.000Z',
    updatedAtIso: '2026-12-02T10:00:00.000Z'
  };
}

function makeRichState(): AppState {
  let state = upsertTutorial(createInitialState(), makeTutorial());
  state = markReelCompleted(state, 'vid1', 'r1', '2026-12-05', 2).state;
  state = addStepBookmark(state, 'vid1', { videoId: 'vid1', reelId: 'r2', timestampSec: 90, title: 'Setup', note: 'Install' }, '2026-12-05T09:00:00.000Z');
  state = setActiveVideo(state, 'vid1');
  return updateAppSettings(state, {
    defaultSegmentSec: 45,
    fillerPanel: { enabled: true, videoId: 'eRXE8Aebp7s', presetName: 'Oddly Satisfying Loops', position: 'side' },
    ai: { provider: 'openai-compatible', baseUrl: 'https://llm.example.com/v1', model: 'small', apiKey: 'token' }
  });
}

/** Fake synchronous storage with the same shape as the Web Storage API. */
function createFakeStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    }
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.localStorage?.clear();
});

describe('STATE_STORAGE_KEY', () => {
  it('uses the versioned key', () => {
    expect(STATE_STORAGE_KEY).toBe('focusreels:state:v1');
  });
});

describe('createMemoryStorageAdapter', () => {
  it('returns null for a missing key', async () => {
    const adapter = createMemoryStorageAdapter();
    await expect(adapter.getItem('missing')).resolves.toBeNull();
  });

  it('stores, overwrites, and removes values', async () => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem('k', 'one');
    await expect(adapter.getItem('k')).resolves.toBe('one');
    await adapter.setItem('k', 'two');
    await expect(adapter.getItem('k')).resolves.toBe('two');
    await adapter.removeItem('k');
    await expect(adapter.getItem('k')).resolves.toBeNull();
  });

  it('keeps separate adapters isolated from each other', async () => {
    const first = createMemoryStorageAdapter();
    const second = createMemoryStorageAdapter();
    await first.setItem('k', 'value');
    await expect(second.getItem('k')).resolves.toBeNull();
  });
});

describe('createWebLocalStorageAdapter', () => {
  it('reads and writes through a provided storage object', async () => {
    const storage = createFakeStorage();
    const adapter = createWebLocalStorageAdapter(storage);

    await adapter.setItem('k', 'value');
    expect(storage.data.get('k')).toBe('value');
    await expect(adapter.getItem('k')).resolves.toBe('value');

    await adapter.removeItem('k');
    await expect(adapter.getItem('k')).resolves.toBeNull();
  });

  it('defaults to globalThis.localStorage when no storage is given', async () => {
    const adapter = createWebLocalStorageAdapter();
    await adapter.setItem('shared-key', 'from-adapter');
    expect(globalThis.localStorage.getItem('shared-key')).toBe('from-adapter');
    globalThis.localStorage.setItem('other-key', 'from-storage');
    await expect(adapter.getItem('other-key')).resolves.toBe('from-storage');
  });

  it('throws when no storage is given and localStorage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(() => createWebLocalStorageAdapter()).toThrow(/localStorage is not available/);
  });

  it('works with a provided storage even when localStorage is unavailable', async () => {
    vi.stubGlobal('localStorage', undefined);
    const adapter = createWebLocalStorageAdapter(createFakeStorage());
    await adapter.setItem('k', 'v');
    await expect(adapter.getItem('k')).resolves.toBe('v');
  });
});

describe('loadAppState', () => {
  it('returns the initial state when the key is missing', async () => {
    const state = await loadAppState(createMemoryStorageAdapter());
    expect(state).toEqual(createInitialState());
  });

  it('returns the initial state when the stored JSON is corrupt', async () => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem(STATE_STORAGE_KEY, '{"tutorials": {');
    await expect(loadAppState(adapter)).resolves.toEqual(createInitialState());
  });

  it.each(['null', '42', '"text"', '[]', 'true'])('returns the initial state when the root value is %s', async (raw) => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem(STATE_STORAGE_KEY, raw);
    await expect(loadAppState(adapter)).resolves.toEqual(createInitialState());
  });

  it('fills missing top-level fields with defaults', async () => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem(STATE_STORAGE_KEY, JSON.stringify({ xp: 50 }));
    const state = await loadAppState(adapter);
    expect(state).toEqual({ ...createInitialState(), xp: 50 });
  });

  it('merges partial settings with defaults', async () => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem(STATE_STORAGE_KEY, JSON.stringify({ settings: { defaultSegmentSec: 90, fillerPanel: { enabled: true } } }));
    const state = await loadAppState(adapter);
    expect(state.settings.defaultSegmentSec).toBe(90);
    expect(state.settings.soundEnabled).toBe(createDefaultSettings().soundEnabled);
    expect(state.settings.fillerPanel).toEqual({ ...createDefaultSettings().fillerPanel, enabled: true });
    expect(state.settings.ai).toEqual({ provider: 'none' });
  });

  it('replaces mistyped or invalid fields with defaults', async () => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem(
      STATE_STORAGE_KEY,
      JSON.stringify({
        xp: 'lots',
        activeVideoId: 42,
        activityLog: 'nope',
        settings: {
          soundEnabled: 'yes',
          fillerPlaybackRate: Number.NaN,
          fillerPanel: { position: 'floating', enabled: 'true' },
          ai: { provider: 'bogus', apiKey: 'secret' }
        }
      })
    );
    const state = await loadAppState(adapter);
    const defaults = createDefaultSettings();
    expect(state.xp).toBe(0);
    expect(state.activeVideoId).toBeNull();
    expect(state.activityLog).toEqual({});
    expect(state.settings.soundEnabled).toBe(defaults.soundEnabled);
    expect(state.settings.fillerPlaybackRate).toBe(defaults.fillerPlaybackRate);
    expect(state.settings.fillerPanel).toEqual(defaults.fillerPanel);
    expect(state.settings.ai).toEqual({ provider: 'none', apiKey: 'secret' });
  });

  it('fills missing nested tutorial fields and drops invalid reels and bookmarks', async () => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem(
      STATE_STORAGE_KEY,
      JSON.stringify({
        tutorials: {
          vid1: {
            metadata: { videoId: 'vid1', title: 'Partial' },
            reels: [
              { id: 'r1', startSec: 0, endSec: 60 },
              { startSec: 60, endSec: 120 },
              'not-a-reel'
            ],
            bookmarks: [{ id: 'b1', reelId: 'r1', timestampSec: 5 }, { note: 'no id' }]
          }
        }
      })
    );
    const state = await loadAppState(adapter);
    const tutorial = state.tutorials.vid1;

    expect(tutorial?.metadata.title).toBe('Partial');
    expect(tutorial?.metadata.durationSec).toBe(0);
    expect(tutorial?.reels).toEqual([
      expect.objectContaining({ id: 'r1', startSec: 0, endSec: 60, relevance: 'core', source: 'fixed', title: '' })
    ]);
    expect(tutorial?.bookmarks).toEqual([expect.objectContaining({ id: 'b1', videoId: 'vid1', reelId: 'r1', timestampSec: 5 })]);
    expect(tutorial?.completedReelIds).toEqual([]);
    expect(tutorial?.currentReelIndex).toBe(0);
    expect(tutorial?.currentTimeSec).toBe(0);
    expect(tutorial?.watchMode).toBe('full');
    expect(tutorial?.reelEndBehavior).toBe('auto-advance');
    expect(tutorial?.planConfig).toEqual(expect.objectContaining({ mode: 'days', reelsPerSet: 5 }));
  });

  it('drops tutorials without a valid metadata.videoId', async () => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem(
      STATE_STORAGE_KEY,
      JSON.stringify({
        tutorials: {
          a: { reels: [] },
          b: { metadata: { title: 'no id' } },
          c: { metadata: { videoId: '' } }
        }
      })
    );
    const state = await loadAppState(adapter);
    expect(state.tutorials).toEqual({});
  });

  it('clears activeVideoId when it points to a missing tutorial', async () => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem(STATE_STORAGE_KEY, JSON.stringify({ activeVideoId: 'ghost' }));
    const state = await loadAppState(adapter);
    expect(state.activeVideoId).toBeNull();
  });

  it('does not treat inherited names as tutorials', async () => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem(STATE_STORAGE_KEY, JSON.stringify({ activeVideoId: 'constructor' }));
    const state = await loadAppState(adapter);
    expect(state.activeVideoId).toBeNull();
    expect(Object.getPrototypeOf(state.tutorials)).toBe(Object.prototype);
  });

  it('keeps well-formed activity entries and drops non-object ones', async () => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem(
      STATE_STORAGE_KEY,
      JSON.stringify({
        activityLog: {
          '2026-12-05': { reelsCompleted: 3, minutesWatched: 4.5 },
          '2026-12-04': 'bad',
          '2026-12-03': { reelsCompleted: -2 }
        }
      })
    );
    const state = await loadAppState(adapter);
    expect(state.activityLog).toEqual({
      '2026-12-05': { dateIso: '2026-12-05', reelsCompleted: 3, minutesWatched: 4.5 },
      '2026-12-03': { dateIso: '2026-12-03', reelsCompleted: 0, minutesWatched: 0 }
    });
  });

  it('reads from a custom key only when that key is passed', async () => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem('custom', JSON.stringify({ xp: 7 }));
    await expect(loadAppState(adapter)).resolves.toEqual(createInitialState());
    await expect(loadAppState(adapter, 'custom')).resolves.toEqual({ ...createInitialState(), xp: 7 });
  });
});

describe('saveAppState', () => {
  it('writes JSON under the default key and strips settings.ai.apiKey', async () => {
    const adapter = createMemoryStorageAdapter();
    const state = makeRichState();
    await saveAppState(adapter, state);
    const raw = await adapter.getItem(STATE_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const expected = JSON.parse(JSON.stringify(state));
    delete expected.settings.ai.apiKey;
    expect(JSON.parse(raw ?? '')).toEqual(expected);
  });

  it('writes under a custom key', async () => {
    const adapter = createMemoryStorageAdapter();
    await saveAppState(adapter, createInitialState(), 'custom');
    await expect(adapter.getItem('custom')).resolves.not.toBeNull();
    await expect(adapter.getItem(STATE_STORAGE_KEY)).resolves.toBeNull();
  });
});

describe('save and load round trip', () => {
  it('restores a full state without persisting secret apiKey', async () => {
    const adapter = createWebLocalStorageAdapter(createFakeStorage());
    const state = makeRichState();
    await saveAppState(adapter, state);
    const expected = structuredClone(state);
    delete expected.settings.ai.apiKey;
    await expect(loadAppState(adapter)).resolves.toEqual(expected);
  });

  it('round-trips through the browser localStorage adapter without apiKey', async () => {
    const adapter = createWebLocalStorageAdapter();
    const state = makeRichState();
    await saveAppState(adapter, state);
    const expected = structuredClone(state);
    delete expected.settings.ai.apiKey;
    await expect(loadAppState(adapter)).resolves.toEqual(expected);
  });

  it('backs up corrupt JSON and recovers cleanly when storage throws', async () => {
    const adapter = createMemoryStorageAdapter();
    await adapter.setItem(STATE_STORAGE_KEY, '{broken json');
    const recovered = await loadAppState(adapter);
    expect(recovered).toEqual(createInitialState());
    await expect(adapter.getItem(`${STATE_STORAGE_KEY}:corrupt`)).resolves.toBe('{broken json');

    const throwingAdapter = {
      getItem: async () => {
        throw new Error('storage blocked');
      },
      setItem: async () => undefined,
      removeItem: async () => undefined
    };
    await expect(loadAppState(throwingAdapter)).resolves.toEqual(createInitialState());
  });

  it('keeps the active tutorial and its progress after a reload', async () => {
    const adapter = createMemoryStorageAdapter();
    const state = makeRichState();
    await saveAppState(adapter, state);
    const loaded = await loadAppState(adapter);
    expect(loaded.activeVideoId).toBe('vid1');
    expect(loaded.tutorials.vid1?.completedReelIds).toEqual(['r1']);
    expect(loaded.xp).toBe(state.xp);
  });
});
