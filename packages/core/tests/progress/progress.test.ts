import { describe, expect, it } from 'vitest';
import type { AppState, DailyActivity, ReelSegment, TutorialRecord } from '../../src/types.js';
import {
  DEFAULT_FILLER_PRESETS,
  XP_DAILY_GOAL_BONUS,
  XP_PER_REEL,
  XP_SET_BONUS,
  addStepBookmark,
  computeStreak,
  createDefaultSettings,
  createInitialState,
  getActivityHeatmap,
  getTutorialProgressStats,
  markReelCompleted,
  removeStepBookmark,
  removeTutorial,
  setActiveVideo,
  unmarkReelCompleted,
  updateAppSettings,
  updatePlaybackPosition,
  updateTutorialSettings,
  upsertTutorial
} from '../../src/progress/index.js';

const TODAY = '2026-12-05';

function makeReel(id: string, startSec: number, endSec: number, index = 0): ReelSegment {
  return {
    id,
    videoId: 'vid1',
    index,
    startSec,
    endSec,
    title: `Reel ${id}`,
    relevance: 'core',
    source: 'fixed'
  };
}

// Reel durations: r1 = 60s, r2 = 120s, r3 = 60s, r4 = 60s.
function makeReels(): ReelSegment[] {
  return [
    makeReel('r1', 0, 60, 0),
    makeReel('r2', 60, 180, 1),
    makeReel('r3', 180, 240, 2),
    makeReel('r4', 240, 300, 3)
  ];
}

function makeTutorial(overrides: Partial<TutorialRecord> = {}): TutorialRecord {
  return {
    metadata: {
      videoId: 'vid1',
      url: 'https://www.youtube.com/watch?v=vid1',
      title: 'Tutorial one',
      durationSec: 300,
      thumbnailUrl: 'https://example.com/thumb.jpg'
    },
    reels: makeReels(),
    planConfig: { mode: 'days', targetDays: 2, reelsPerSet: 3, startDateIso: TODAY },
    completedReelIds: [],
    currentReelIndex: 0,
    currentTimeSec: 0,
    watchMode: 'full',
    reelEndBehavior: 'auto-advance',
    bookmarks: [],
    createdAtIso: '2026-12-01T10:00:00.000Z',
    updatedAtIso: '2026-12-01T10:00:00.000Z',
    ...overrides
  };
}

function stateWithTutorial(tutorial: TutorialRecord = makeTutorial()): AppState {
  return upsertTutorial(createInitialState(), tutorial);
}

function activity(dateIso: string, reelsCompleted: number, minutesWatched = 0): DailyActivity {
  return { dateIso, reelsCompleted, minutesWatched };
}

function logOf(...entries: DailyActivity[]): Record<string, DailyActivity> {
  return Object.fromEntries(entries.map((entry) => [entry.dateIso, entry]));
}

describe('constants and presets', () => {
  it('exposes the three default filler presets', () => {
    expect(DEFAULT_FILLER_PRESETS).toEqual([
      expect.objectContaining({ name: 'Subway Surfers Gameplay', videoId: 'n_Dv4JMiwK8' }),
      expect.objectContaining({ name: 'Minecraft Parkour', videoId: 'intRX7BRA90' }),
      expect.objectContaining({ name: 'Oddly Satisfying Loops', videoId: 'eRXE8Aebp7s' })
    ]);
    for (const preset of DEFAULT_FILLER_PRESETS) {
      expect(preset.description.length).toBeGreaterThan(0);
    }
  });

  it('uses the specified XP values', () => {
    expect(XP_PER_REEL).toBe(10);
    expect(XP_SET_BONUS).toBe(25);
    expect(XP_DAILY_GOAL_BONUS).toBe(50);
  });
});

describe('createDefaultSettings and createInitialState', () => {
  it('returns default settings with the filler panel disabled and AI off', () => {
    const settings = createDefaultSettings();
    expect(settings.fillerPanel.enabled).toBe(false);
    expect(settings.fillerPanel.videoId).toBe('n_Dv4JMiwK8');
    expect(settings.ai.provider).toBe('none');
  });

  it('returns a fresh object on every call', () => {
    const first = createDefaultSettings();
    const second = createDefaultSettings();
    expect(first).not.toBe(second);
    expect(first.fillerPanel).not.toBe(second.fillerPanel);
    first.fillerPanel.enabled = true;
    expect(second.fillerPanel.enabled).toBe(false);
  });

  it('returns an empty initial state', () => {
    expect(createInitialState()).toEqual({
      tutorials: {},
      activeVideoId: null,
      activityLog: {},
      xp: 0,
      settings: createDefaultSettings()
    });
  });
});

describe('upsertTutorial, removeTutorial, setActiveVideo', () => {
  it('adds a tutorial keyed by its videoId', () => {
    const state = upsertTutorial(createInitialState(), makeTutorial());
    expect(Object.keys(state.tutorials)).toEqual(['vid1']);
    expect(state.tutorials.vid1?.metadata.title).toBe('Tutorial one');
  });

  it('replaces an existing tutorial with the same videoId', () => {
    const first = stateWithTutorial();
    const second = upsertTutorial(first, makeTutorial({ completedReelIds: ['r1'] }));
    expect(Object.keys(second.tutorials)).toHaveLength(1);
    expect(second.tutorials.vid1?.completedReelIds).toEqual(['r1']);
  });

  it('does not mutate the input state', () => {
    const before = createInitialState();
    const snapshot = structuredClone(before);
    upsertTutorial(before, makeTutorial());
    expect(before).toEqual(snapshot);
  });

  it('removes a tutorial and keeps activeVideoId when another video is active', () => {
    const base = upsertTutorial(stateWithTutorial(), makeTutorial({ metadata: { ...makeTutorial().metadata, videoId: 'vid2' } }));
    const state = removeTutorial(setActiveVideo(base, 'vid2'), 'vid1');
    expect(Object.keys(state.tutorials)).toEqual(['vid2']);
    expect(state.activeVideoId).toBe('vid2');
  });

  it('clears activeVideoId when the active tutorial is removed', () => {
    const state = removeTutorial(setActiveVideo(stateWithTutorial(), 'vid1'), 'vid1');
    expect(state.tutorials).toEqual({});
    expect(state.activeVideoId).toBeNull();
  });

  it('returns the same state when removing an unknown tutorial', () => {
    const state = stateWithTutorial();
    expect(removeTutorial(state, 'missing')).toBe(state);
  });

  it('does not treat inherited names as tutorials', () => {
    const state = stateWithTutorial();
    expect(removeTutorial(state, 'constructor')).toBe(state);
    const result = markReelCompleted(state, 'constructor', 'r1', TODAY);
    expect(result.newlyCompleted).toBe(false);
    expect(result.xpEarned).toBe(0);
  });

  it('sets and clears activeVideoId', () => {
    const state = setActiveVideo(stateWithTutorial(), 'vid1');
    expect(state.activeVideoId).toBe('vid1');
    expect(setActiveVideo(state, null).activeVideoId).toBeNull();
  });
});

describe('markReelCompleted', () => {
  it('awards base XP and records activity and minutes on the first completion', () => {
    const state = stateWithTutorial();
    const result = markReelCompleted(state, 'vid1', 'r1', TODAY, 5);

    expect(result.newlyCompleted).toBe(true);
    expect(result.setCompleted).toBe(false);
    expect(result.dailyGoalCompleted).toBe(false);
    expect(result.xpEarned).toBe(XP_PER_REEL);
    expect(result.state.xp).toBe(XP_PER_REEL);
    expect(result.state.tutorials.vid1?.completedReelIds).toEqual(['r1']);
    expect(result.state.activityLog[TODAY]).toEqual({
      dateIso: TODAY,
      reelsCompleted: 1,
      minutesWatched: 1
    });
  });

  it('adds the set bonus when the completed count reaches a multiple of reelsPerSet', () => {
    let state = stateWithTutorial();
    state = markReelCompleted(state, 'vid1', 'r1', TODAY).state;
    state = markReelCompleted(state, 'vid1', 'r2', TODAY).state;
    const result = markReelCompleted(state, 'vid1', 'r3', TODAY);

    expect(result.setCompleted).toBe(true);
    expect(result.xpEarned).toBe(XP_PER_REEL + XP_SET_BONUS);
    expect(result.state.xp).toBe(3 * XP_PER_REEL + XP_SET_BONUS);
  });

  it('does not add the set bonus between set boundaries', () => {
    const result = markReelCompleted(stateWithTutorial(), 'vid1', 'r1', TODAY);
    expect(result.setCompleted).toBe(false);
    expect(result.xpEarned).toBe(XP_PER_REEL);
  });

  it('treats reelsPerSet below 1 as 1, so every completion is a set', () => {
    const state = stateWithTutorial(makeTutorial({ planConfig: { mode: 'days', reelsPerSet: 0, startDateIso: TODAY } }));
    const result = markReelCompleted(state, 'vid1', 'r1', TODAY);
    expect(result.setCompleted).toBe(true);
    expect(result.xpEarned).toBe(XP_PER_REEL + XP_SET_BONUS);
  });

  it('adds the daily goal bonus only when today reaches the target exactly', () => {
    let state = stateWithTutorial();
    const first = markReelCompleted(state, 'vid1', 'r1', TODAY, 2);
    expect(first.dailyGoalCompleted).toBe(false);

    state = first.state;
    const second = markReelCompleted(state, 'vid1', 'r2', TODAY, 2);
    expect(second.dailyGoalCompleted).toBe(true);
    expect(second.xpEarned).toBe(XP_PER_REEL + XP_DAILY_GOAL_BONUS);

    // Third completion is a set boundary (reelsPerSet is 3), so only the set bonus applies.
    const third = markReelCompleted(second.state, 'vid1', 'r3', TODAY, 2);
    expect(third.dailyGoalCompleted).toBe(false);
    expect(third.setCompleted).toBe(true);
    expect(third.xpEarned).toBe(XP_PER_REEL + XP_SET_BONUS);
  });

  it('never awards the daily goal bonus when no target is given', () => {
    const result = markReelCompleted(stateWithTutorial(), 'vid1', 'r1', TODAY);
    expect(result.dailyGoalCompleted).toBe(false);
  });

  it('stacks set and daily goal bonuses on the same completion', () => {
    let state = stateWithTutorial();
    state = markReelCompleted(state, 'vid1', 'r1', TODAY, 3).state;
    state = markReelCompleted(state, 'vid1', 'r2', TODAY, 3).state;
    const result = markReelCompleted(state, 'vid1', 'r3', TODAY, 3);

    expect(result.setCompleted).toBe(true);
    expect(result.dailyGoalCompleted).toBe(true);
    expect(result.xpEarned).toBe(XP_PER_REEL + XP_SET_BONUS + XP_DAILY_GOAL_BONUS);
  });

  it('is idempotent for an already completed reel', () => {
    const first = markReelCompleted(stateWithTutorial(), 'vid1', 'r1', TODAY);
    const second = markReelCompleted(first.state, 'vid1', 'r1', TODAY);

    expect(second.newlyCompleted).toBe(false);
    expect(second.xpEarned).toBe(0);
    expect(second.state).toBe(first.state);
    expect(second.state.activityLog[TODAY]?.reelsCompleted).toBe(1);
  });

  it('returns the state unchanged for an unknown tutorial', () => {
    const state = createInitialState();
    const result = markReelCompleted(state, 'missing', 'r1', TODAY);
    expect(result).toEqual({
      state,
      xpEarned: 0,
      newlyCompleted: false,
      setCompleted: false,
      dailyGoalCompleted: false
    });
  });

  it('returns the state unchanged for an unknown reel', () => {
    const state = stateWithTutorial();
    const result = markReelCompleted(state, 'vid1', 'nope', TODAY);
    expect(result.newlyCompleted).toBe(false);
    expect(result.xpEarned).toBe(0);
    expect(result.state).toBe(state);
  });

  it('accumulates minutes and reel counts for the same day', () => {
    let state = stateWithTutorial();
    state = markReelCompleted(state, 'vid1', 'r1', TODAY).state; // 60s
    state = markReelCompleted(state, 'vid1', 'r2', TODAY).state; // 120s
    expect(state.activityLog[TODAY]).toEqual({
      dateIso: TODAY,
      reelsCompleted: 2,
      minutesWatched: 3
    });
  });

  it('keeps activity on other days separate', () => {
    let state = stateWithTutorial();
    state = markReelCompleted(state, 'vid1', 'r1', '2026-12-04').state;
    state = markReelCompleted(state, 'vid1', 'r2', TODAY).state;
    expect(state.activityLog['2026-12-04']?.reelsCompleted).toBe(1);
    expect(state.activityLog[TODAY]?.reelsCompleted).toBe(1);
  });

  it('accumulates XP across tutorials', () => {
    let state = upsertTutorial(stateWithTutorial(), makeTutorial({ metadata: { ...makeTutorial().metadata, videoId: 'vid2' }, reels: [makeReel('x1', 0, 30)] }));
    state = markReelCompleted(state, 'vid1', 'r1', TODAY).state;
    state = markReelCompleted(state, 'vid2', 'x1', TODAY).state;
    expect(state.xp).toBe(2 * XP_PER_REEL);
    expect(state.activityLog[TODAY]?.minutesWatched).toBeCloseTo(1.5);
  });

  it('does not mutate the input state', () => {
    const before = stateWithTutorial();
    const snapshot = structuredClone(before);
    markReelCompleted(before, 'vid1', 'r1', TODAY, 1);
    expect(before).toEqual(snapshot);
  });
});

describe('unmarkReelCompleted', () => {
  it('removes the reel from completedReelIds', () => {
    const marked = markReelCompleted(stateWithTutorial(), 'vid1', 'r1', TODAY).state;
    const state = unmarkReelCompleted(marked, 'vid1', 'r1');
    expect(state.tutorials.vid1?.completedReelIds).toEqual([]);
  });

  it('keeps XP and the activity log unchanged', () => {
    const marked = markReelCompleted(stateWithTutorial(), 'vid1', 'r1', TODAY).state;
    const state = unmarkReelCompleted(marked, 'vid1', 'r1');
    expect(state.xp).toBe(marked.xp);
    expect(state.activityLog).toEqual(marked.activityLog);
  });

  it('returns the same state when the reel is not completed or the tutorial is unknown', () => {
    const state = stateWithTutorial();
    expect(unmarkReelCompleted(state, 'vid1', 'r1')).toBe(state);
    expect(unmarkReelCompleted(state, 'missing', 'r1')).toBe(state);
  });
});

describe('updatePlaybackPosition', () => {
  it('stores the reel index and time', () => {
    const state = updatePlaybackPosition(stateWithTutorial(), 'vid1', 2, 14.5);
    expect(state.tutorials.vid1?.currentReelIndex).toBe(2);
    expect(state.tutorials.vid1?.currentTimeSec).toBe(14.5);
  });

  it('floors fractional indexes and clamps negative or non-finite values to 0', () => {
    const state = updatePlaybackPosition(stateWithTutorial(), 'vid1', 1.9, -5);
    expect(state.tutorials.vid1?.currentReelIndex).toBe(1);
    expect(state.tutorials.vid1?.currentTimeSec).toBe(0);

    const nan = updatePlaybackPosition(stateWithTutorial(), 'vid1', Number.NaN, Number.POSITIVE_INFINITY);
    expect(nan.tutorials.vid1?.currentReelIndex).toBe(0);
    expect(nan.tutorials.vid1?.currentTimeSec).toBe(0);
  });

  it('returns the same state for an unknown tutorial', () => {
    const state = stateWithTutorial();
    expect(updatePlaybackPosition(state, 'missing', 1, 1)).toBe(state);
  });
});

describe('step bookmarks', () => {
  const draft = { reelId: 'r2', timestampSec: 75, title: 'Setup', note: 'Install deps' };

  it('adds a bookmark with a generated id and the given timestamp', () => {
    const state = addStepBookmark(stateWithTutorial(), 'vid1', { videoId: 'vid1', ...draft }, '2026-12-05T08:00:00.000Z');
    const [bookmark] = state.tutorials.vid1?.bookmarks ?? [];
    expect(state.tutorials.vid1?.bookmarks).toHaveLength(1);
    expect(bookmark).toEqual({
      id: expect.any(String),
      videoId: 'vid1',
      reelId: 'r2',
      timestampSec: 75,
      title: 'Setup',
      note: 'Install deps',
      createdAtIso: '2026-12-05T08:00:00.000Z'
    });
    expect(bookmark?.id.length).toBeGreaterThan(0);
  });

  it('uses the current time when no nowIso is given', () => {
    const before = Date.now();
    const state = addStepBookmark(stateWithTutorial(), 'vid1', { videoId: 'vid1', ...draft });
    const created = Date.parse(state.tutorials.vid1?.bookmarks[0]?.createdAtIso ?? '');
    expect(created).toBeGreaterThanOrEqual(before - 1000);
    expect(created).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('gives each bookmark a unique id', () => {
    let state = stateWithTutorial();
    state = addStepBookmark(state, 'vid1', { videoId: 'vid1', ...draft });
    state = addStepBookmark(state, 'vid1', { videoId: 'vid1', ...draft });
    const ids = state.tutorials.vid1?.bookmarks.map((bookmark) => bookmark.id) ?? [];
    expect(new Set(ids).size).toBe(2);
  });

  it('uses the videoId argument over bookmark.videoId', () => {
    const state = addStepBookmark(stateWithTutorial(), 'vid1', { videoId: 'other', ...draft });
    expect(state.tutorials.vid1?.bookmarks[0]?.videoId).toBe('vid1');
  });

  it('removes only the bookmark with the matching id', () => {
    let state = addStepBookmark(stateWithTutorial(), 'vid1', { videoId: 'vid1', ...draft }, TODAY);
    state = addStepBookmark(state, 'vid1', { videoId: 'vid1', ...draft, title: 'Second' }, TODAY);
    const [keep, drop] = state.tutorials.vid1?.bookmarks ?? [];
    const result = removeStepBookmark(state, 'vid1', drop?.id ?? '');
    expect(result.tutorials.vid1?.bookmarks.map((bookmark) => bookmark.id)).toEqual([keep?.id]);
  });

  it('returns the same state for an unknown tutorial', () => {
    const state = stateWithTutorial();
    expect(addStepBookmark(state, 'missing', { videoId: 'missing', ...draft })).toBe(state);
    expect(removeStepBookmark(state, 'missing', 'x')).toBe(state);
  });
});

describe('updateTutorialSettings', () => {
  it('updates watch mode, end behavior, plan, and reels', () => {
    const newReels = [makeReel('z1', 0, 10)];
    const state = updateTutorialSettings(stateWithTutorial(), 'vid1', {
      watchMode: 'essential',
      reelEndBehavior: 'loop',
      planConfig: { mode: 'minutes-per-day', minutesPerDay: 20, reelsPerSet: 4, startDateIso: TODAY },
      reels: newReels
    });
    const tutorial = state.tutorials.vid1;
    expect(tutorial?.watchMode).toBe('essential');
    expect(tutorial?.reelEndBehavior).toBe('loop');
    expect(tutorial?.planConfig.minutesPerDay).toBe(20);
    expect(tutorial?.reels).toEqual(newReels);
  });

  it('ignores keys whose value is undefined', () => {
    const state = updateTutorialSettings(stateWithTutorial(), 'vid1', { watchMode: undefined, reelEndBehavior: 'pause' });
    expect(state.tutorials.vid1?.watchMode).toBe('full');
    expect(state.tutorials.vid1?.reelEndBehavior).toBe('pause');
  });

  it('does not change progress fields', () => {
    const marked = markReelCompleted(stateWithTutorial(), 'vid1', 'r1', TODAY).state;
    const state = updateTutorialSettings(marked, 'vid1', { watchMode: 'smart-speed' });
    expect(state.tutorials.vid1?.completedReelIds).toEqual(['r1']);
  });

  it('returns the same state for an unknown tutorial', () => {
    const state = stateWithTutorial();
    expect(updateTutorialSettings(state, 'missing', { watchMode: 'essential' })).toBe(state);
  });
});

describe('updateAppSettings', () => {
  it('merges top-level fields and keeps the rest', () => {
    const state = updateAppSettings(createInitialState(), { defaultSegmentSec: 90, soundEnabled: false });
    expect(state.settings.defaultSegmentSec).toBe(90);
    expect(state.settings.soundEnabled).toBe(false);
    expect(state.settings.overlapSec).toBe(createDefaultSettings().overlapSec);
  });

  it('deep-merges fillerPanel so unspecified fields are kept', () => {
    const state = updateAppSettings(createInitialState(), { fillerPanel: { enabled: true } as AppState['settings']['fillerPanel'] });
    expect(state.settings.fillerPanel).toEqual({
      enabled: true,
      videoId: 'n_Dv4JMiwK8',
      presetName: 'Subway Surfers Gameplay',
      position: 'bottom'
    });
  });

  it('deep-merges ai so the provider is kept when only the model changes', () => {
    const configured = updateAppSettings(createInitialState(), { ai: { provider: 'ollama', baseUrl: 'http://localhost:11434' } });
    const state = updateAppSettings(configured, { ai: { model: 'llama3' } as AppState['settings']['ai'] });
    expect(state.settings.ai).toEqual({ provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'llama3' });
  });

  it('ignores undefined values inside patches', () => {
    const state = updateAppSettings(createInitialState(), { soundEnabled: undefined, ai: { provider: 'gemini', apiKey: undefined } as AppState['settings']['ai'] });
    expect(state.settings.soundEnabled).toBe(true);
    expect(state.settings.ai.provider).toBe('gemini');
  });

  it('does not mutate the previous settings objects', () => {
    const before = createInitialState();
    const snapshot = structuredClone(before);
    updateAppSettings(before, { fillerPanel: { enabled: true } as AppState['settings']['fillerPanel'], ai: { provider: 'gemini' } as AppState['settings']['ai'] });
    expect(before).toEqual(snapshot);
  });
});

describe('computeStreak', () => {
  it('returns zeros for an empty log', () => {
    expect(computeStreak({}, TODAY)).toEqual({ currentStreak: 0, longestStreak: 0, totalReelsCompleted: 0 });
  });

  it('counts consecutive days ending today', () => {
    const log = logOf(activity(TODAY, 2), activity('2026-12-04', 1), activity('2026-12-03', 1), activity('2026-12-01', 1));
    expect(computeStreak(log, TODAY)).toEqual({ currentStreak: 3, longestStreak: 3, totalReelsCompleted: 5 });
  });

  it('starts from yesterday when today has no completed reels yet', () => {
    const log = logOf(activity('2026-12-04', 1), activity('2026-12-03', 4));
    expect(computeStreak(log, TODAY)).toEqual({ currentStreak: 2, longestStreak: 2, totalReelsCompleted: 5 });
  });

  it('returns a current streak of 0 when neither today nor yesterday has activity', () => {
    const log = logOf(activity('2026-12-01', 1), activity('2026-12-02', 1));
    expect(computeStreak(log, TODAY)).toEqual({ currentStreak: 0, longestStreak: 2, totalReelsCompleted: 2 });
  });

  it('finds the longest run across a gap', () => {
    const log = logOf(
      activity('2026-11-01', 1),
      activity('2026-11-02', 1),
      activity('2026-11-03', 1),
      activity('2026-12-04', 1),
      activity(TODAY, 1)
    );
    expect(computeStreak(log, TODAY)).toEqual({ currentStreak: 2, longestStreak: 3, totalReelsCompleted: 5 });
  });

  it('ignores days with zero completed reels', () => {
    const log = logOf(activity(TODAY, 1), activity('2026-12-04', 0), activity('2026-12-03', 1));
    expect(computeStreak(log, TODAY)).toEqual({ currentStreak: 1, longestStreak: 1, totalReelsCompleted: 2 });
  });

  it('keeps longestStreak at least as large as currentStreak', () => {
    const log = logOf(activity(TODAY, 1), activity('2026-12-04', 1));
    const { currentStreak, longestStreak } = computeStreak(log, TODAY);
    expect(longestStreak).toBeGreaterThanOrEqual(currentStreak);
  });

  it('handles month and year boundaries', () => {
    const log = logOf(activity('2026-12-31', 1), activity('2027-01-01', 1), activity('2027-01-02', 1));
    expect(computeStreak(log, '2027-01-02')).toEqual({ currentStreak: 3, longestStreak: 3, totalReelsCompleted: 3 });
  });
});

describe('getActivityHeatmap', () => {
  it('returns 28 days by default, oldest first, ending at today', () => {
    const cells = getActivityHeatmap({}, TODAY);
    expect(cells).toHaveLength(28);
    expect(cells[0]?.dateIso).toBe('2026-11-08');
    expect(cells[27]?.dateIso).toBe(TODAY);
    const dates = cells.map((cell) => cell.dateIso);
    expect([...dates].sort()).toEqual(dates);
  });

  it('scales levels to the busiest day in the window', () => {
    const log = logOf(
      activity('2026-12-05', 4),
      activity('2026-12-04', 3),
      activity('2026-12-03', 2),
      activity('2026-12-02', 1)
    );
    const cells = getActivityHeatmap(log, TODAY, 7);
    const byDate = Object.fromEntries(cells.map((cell) => [cell.dateIso, cell]));
    expect(byDate['2026-12-05']).toEqual({ dateIso: '2026-12-05', reelsCompleted: 4, level: 4 });
    expect(byDate['2026-12-04']?.level).toBe(3);
    expect(byDate['2026-12-03']?.level).toBe(2);
    expect(byDate['2026-12-02']?.level).toBe(1);
    expect(byDate['2026-12-01']).toEqual({ dateIso: '2026-12-01', reelsCompleted: 0, level: 0 });
  });

  it('returns level 0 everywhere when there is no activity', () => {
    expect(getActivityHeatmap({}, TODAY, 5).every((cell) => cell.level === 0 && cell.reelsCompleted === 0)).toBe(true);
  });

  it('respects a custom day count and returns an empty list for zero days', () => {
    expect(getActivityHeatmap({}, TODAY, 7)).toHaveLength(7);
    expect(getActivityHeatmap({}, TODAY, 0)).toEqual([]);
  });

  it('gives a single active day the highest level', () => {
    const cells = getActivityHeatmap(logOf(activity(TODAY, 1)), TODAY, 3);
    expect(cells[2]?.level).toBe(4);
  });
});

describe('getTutorialProgressStats', () => {
  it('counts completed reels, percent, and watched and remaining seconds', () => {
    const tutorial = makeTutorial({ completedReelIds: ['r2'] });
    expect(getTutorialProgressStats(tutorial)).toEqual({
      completedCount: 1,
      totalCount: 4,
      percent: 25,
      watchedSec: 120,
      remainingSec: 180
    });
  });

  it('rounds the percent to a whole number', () => {
    const tutorial = makeTutorial({ completedReelIds: ['r1', 'r2'] });
    expect(getTutorialProgressStats(tutorial).percent).toBe(50);
    const third = makeTutorial({ reels: [makeReel('a', 0, 10), makeReel('b', 10, 20), makeReel('c', 20, 30)], completedReelIds: ['a', 'b'] });
    expect(getTutorialProgressStats(third).percent).toBe(67);
  });

  it('ignores completed ids that do not match a reel', () => {
    const tutorial = makeTutorial({ completedReelIds: ['r1', 'ghost'] });
    const stats = getTutorialProgressStats(tutorial);
    expect(stats.completedCount).toBe(1);
    expect(stats.percent).toBe(25);
  });

  it('reports full completion with no remaining time', () => {
    const tutorial = makeTutorial({ completedReelIds: ['r1', 'r2', 'r3', 'r4'] });
    expect(getTutorialProgressStats(tutorial)).toEqual({
      completedCount: 4,
      totalCount: 4,
      percent: 100,
      watchedSec: 300,
      remainingSec: 0
    });
  });

  it('returns zeros for a tutorial with no reels', () => {
    expect(getTutorialProgressStats(makeTutorial({ reels: [] }))).toEqual({
      completedCount: 0,
      totalCount: 0,
      percent: 0,
      watchedSec: 0,
      remainingSec: 0
    });
  });
});

describe('PR #3 review regression guards', () => {
  it('uses plan defaults of 5 reels per set and 2.0x filler playback speed', () => {
    const settings = createDefaultSettings();
    expect(settings.defaultReelsPerSet).toBe(5);
    expect(settings.fillerPlaybackRate).toBe(2.0);
  });

  it('prevents XP farming when a reel is unmarked and marked again', () => {
    let state = upsertTutorial(createInitialState(), makeTutorial());
    const first = markReelCompleted(state, 'vid1', 'r1', TODAY);
    expect(first.xpEarned).toBe(XP_PER_REEL);
    state = unmarkReelCompleted(first.state, 'vid1', 'r1');
    const second = markReelCompleted(state, 'vid1', 'r1', TODAY);
    expect(second.xpEarned).toBe(0);
    expect(second.state.xp).toBe(XP_PER_REEL);
    expect(second.state.activityLog[TODAY]?.reelsCompleted).toBe(1);
  });

  it('ignores impossible calendar dates like 2026-02-30 when computing streaks', () => {
    const streak = computeStreak(
      {
        '2026-02-30': activity('2026-02-30', 3),
        '2026-03-02': activity('2026-03-02', 2),
        '2026-03-03': activity('2026-03-03', 1)
      },
      '2026-03-03'
    );
    expect(streak.currentStreak).toBe(2);
    expect(streak.longestStreak).toBe(2);
  });
});
