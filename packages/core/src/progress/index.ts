import type {
  AppSettings,
  AppState,
  DailyActivity,
  ReelSegment,
  StepBookmark,
  TutorialRecord
} from '../types.js';
import {
  addWatchedRange,
  awardedRangesOfTutorial,
  COMPLETION_THRESHOLD,
  computeRangeCoverage,
  rangeOfReel,
  removeWatchedRange,
  watchedRangesOfTutorial
} from './ranges.js';

export * from './ranges.js';
export * from './resplit.js';

// ---------------------------------------------------------------------------
// Filler presets and XP rules
// ---------------------------------------------------------------------------

export interface FillerPreset {
  name: string;
  videoId: string;
  description: string;
}

const SUBWAY_SURFERS: FillerPreset = {
  name: 'Subway Surfers Gameplay',
  videoId: 'n_Dv4JMiwK8',
  description: 'Endless runner gameplay shown as filler while the tutorial is skipped.'
};

const MINECRAFT_PARKOUR: FillerPreset = {
  name: 'Minecraft Parkour',
  videoId: 'intRX7BRA90',
  description: 'Parkour gameplay shown as calm background filler.'
};

const ODDLY_SATISFYING: FillerPreset = {
  name: 'Oddly Satisfying Loops',
  videoId: 'eRXE8Aebp7s',
  description: 'Looping visuals shown as low-effort background filler.'
};

export const DEFAULT_FILLER_PRESETS: ReadonlyArray<FillerPreset> = Object.freeze([
  SUBWAY_SURFERS,
  MINECRAFT_PARKOUR,
  ODDLY_SATISFYING
]);

export const XP_PER_REEL = 10;
export const XP_SET_BONUS = 25;
export const XP_DAILY_GOAL_BONUS = 50;

const MS_PER_DAY = 86_400_000;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

// ---------------------------------------------------------------------------
// Result and output types
// ---------------------------------------------------------------------------

export interface ReelCompletionResult {
  state: AppState;
  xpEarned: number;
  newlyCompleted: boolean;
  setCompleted: boolean;
  dailyGoalCompleted: boolean;
}

export interface StreakSummary {
  currentStreak: number;
  longestStreak: number;
  totalReelsCompleted: number;
}

export type ActivityHeatmapLevel = 0 | 1 | 2 | 3 | 4;

export interface ActivityHeatmapCell {
  dateIso: string;
  reelsCompleted: number;
  level: ActivityHeatmapLevel;
}

export interface TutorialProgressStats {
  completedCount: number;
  totalCount: number;
  percent: number;
  remainingSec: number;
  watchedSec: number;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

export function createDefaultSettings(): AppSettings {
  return {
    defaultSegmentSec: 60,
    overlapSec: 0,
    defaultReelsPerSet: 5,
    soundEnabled: true,
    fillerPlaybackRate: 2.0,
    fillerPanel: {
      enabled: false,
      videoId: SUBWAY_SURFERS.videoId,
      presetName: SUBWAY_SURFERS.name,
      position: 'bottom'
    },
    ai: { provider: 'none' }
  };
}

export function createInitialState(): AppState {
  return {
    tutorials: {},
    activeVideoId: null,
    activityLog: {},
    xp: 0,
    settings: createDefaultSettings()
  };
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Reads an own tutorial. Inherited names such as `constructor` return undefined. */
function getTutorial(state: AppState, videoId: string): TutorialRecord | undefined {
  return Object.hasOwn(state.tutorials, videoId) ? state.tutorials[videoId] : undefined;
}

function replaceTutorial(state: AppState, videoId: string, tutorial: TutorialRecord): AppState {
  return {
    ...state,
    tutorials: { ...state.tutorials, [videoId]: tutorial }
  };
}

/** Returns a copy of `patch` without keys whose value is `undefined`. */
function definedOnly<T extends object>(patch: Partial<T>): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(patch) as Array<keyof T>) {
    if (patch[key] !== undefined) {
      out[key] = patch[key];
    }
  }
  return out;
}

function reelDurationSec(reel: ReelSegment): number {
  return Math.max(0, reel.endSec - reel.startSec);
}

function nonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function createId(prefix: string): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  const suffix = uuid ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${suffix}`;
}

/** Converts `YYYY-MM-DD` to a whole-day number (UTC). Returns NaN for other input. */
function isoDateToDayNumber(iso: string): number {
  const match = ISO_DATE_PATTERN.exec(iso);
  if (!match) {
    return Number.NaN;
  }
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(ms)) {
    return Number.NaN;
  }
  const day = ms / MS_PER_DAY;
  return dayNumberToIso(day) === iso ? day : Number.NaN;
}

function dayNumberToIso(dayNumber: number): string {
  return new Date(dayNumber * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Returns the completed reel count for a day, or 0 when the day has no valid activity. */
function reelsOnDay(activityLog: Record<string, DailyActivity>, dayNumber: number): number {
  if (!Number.isFinite(dayNumber)) {
    return 0;
  }
  const value = activityLog[dayNumberToIso(dayNumber)]?.reelsCompleted;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

// ---------------------------------------------------------------------------
// Tutorial and active video reducers
// ---------------------------------------------------------------------------

/** Adds or replaces a tutorial, keyed by `tutorial.metadata.videoId`. */
export function upsertTutorial(state: AppState, tutorial: TutorialRecord): AppState {
  return replaceTutorial(state, tutorial.metadata.videoId, tutorial);
}

/** Removes a tutorial. Clears `activeVideoId` when it pointed at the removed tutorial. */
export function removeTutorial(state: AppState, videoId: string): AppState {
  if (!Object.hasOwn(state.tutorials, videoId)) {
    return state;
  }
  const { [videoId]: _removed, ...remaining } = state.tutorials;
  return {
    ...state,
    tutorials: remaining,
    activeVideoId: state.activeVideoId === videoId ? null : state.activeVideoId
  };
}

export function setActiveVideo(state: AppState, videoId: string | null): AppState {
  return { ...state, activeVideoId: videoId };
}

// ---------------------------------------------------------------------------
// Reel completion reducers
// ---------------------------------------------------------------------------

/**
 * Marks a reel as completed and awards XP.
 *
 * - Idempotent: a reel that is already completed earns nothing.
 * - Unknown tutorial or unknown reel: returns the state unchanged with zero XP.
 * - Adds the reel duration to `minutesWatched` and one to `reelsCompleted` for `todayIso`.
 * - Grants `XP_SET_BONUS` when the completed count is a multiple of `reelsPerSet`.
 * - Grants `XP_DAILY_GOAL_BONUS` when today's count equals `dailyTargetCount` exactly.
 */
export function markReelCompleted(
  state: AppState,
  videoId: string,
  reelId: string,
  todayIso: string,
  dailyTargetCount?: number
): ReelCompletionResult {
  const unchanged: ReelCompletionResult = {
    state,
    xpEarned: 0,
    newlyCompleted: false,
    setCompleted: false,
    dailyGoalCompleted: false
  };

  const tutorial = getTutorial(state, videoId);
  if (!tutorial || tutorial.completedReelIds.includes(reelId)) {
    return unchanged;
  }
  const reel = tutorial.reels.find((candidate) => candidate.id === reelId);
  if (!reel) {
    return unchanged;
  }

  const completedReelIds = [...tutorial.completedReelIds, reelId];
  const reelSpan = rangeOfReel(reel);
  const watchedRanges = addWatchedRange(watchedRangesOfTutorial(tutorial), reelSpan);
  const priorAwardedIds = tutorial.awardedReelIds ?? tutorial.completedReelIds;
  const priorAwardedRanges = awardedRangesOfTutorial(tutorial);
  const alreadyAwardedById = priorAwardedIds.includes(reelId);
  const freshFraction = 1 - computeRangeCoverage(priorAwardedRanges, reelSpan);
  const alreadyAwardedByRange =
    reelSpan.endSec > reelSpan.startSec && freshFraction < COMPLETION_THRESHOLD;
  const alreadyAwarded = alreadyAwardedById || alreadyAwardedByRange;
  const awardedReelIds = alreadyAwardedById ? priorAwardedIds : [...priorAwardedIds, reelId];
  const awardedRanges = alreadyAwarded
    ? priorAwardedRanges
    : addWatchedRange(priorAwardedRanges, reelSpan);

  if (alreadyAwarded) {
    return {
      state: replaceTutorial(state, videoId, {
        ...tutorial,
        completedReelIds,
        awardedReelIds,
        watchedRanges,
        awardedRanges
      }),
      xpEarned: 0,
      newlyCompleted: true,
      setCompleted: false,
      dailyGoalCompleted: false
    };
  }

  const setSize = Math.max(1, tutorial.planConfig.reelsPerSet);
  const setCompleted = awardedReelIds.length % setSize === 0;

  const previous: DailyActivity = state.activityLog[todayIso] ?? {
    dateIso: todayIso,
    reelsCompleted: 0,
    minutesWatched: 0
  };
  const todayReels = previous.reelsCompleted + 1;
  const dailyGoalCompleted = dailyTargetCount !== undefined && todayReels === dailyTargetCount;

  const xpEarned =
    XP_PER_REEL + (setCompleted ? XP_SET_BONUS : 0) + (dailyGoalCompleted ? XP_DAILY_GOAL_BONUS : 0);

  const activity: DailyActivity = {
    dateIso: todayIso,
    reelsCompleted: todayReels,
    minutesWatched: previous.minutesWatched + reelDurationSec(reel) / 60
  };

  const nextState: AppState = {
    ...replaceTutorial(state, videoId, {
      ...tutorial,
      completedReelIds,
      awardedReelIds,
      watchedRanges,
      awardedRanges
    }),
    activityLog: { ...state.activityLog, [todayIso]: activity },
    xp: state.xp + xpEarned
  };

  return {
    state: nextState,
    xpEarned,
    newlyCompleted: true,
    setCompleted,
    dailyGoalCompleted
  };
}

/**
 * Removes a reel from `completedReelIds`.
 * Does not reverse XP or the activity log (the completion date is not stored per reel).
 */
export function unmarkReelCompleted(state: AppState, videoId: string, reelId: string): AppState {
  const tutorial = getTutorial(state, videoId);
  if (!tutorial || !tutorial.completedReelIds.includes(reelId)) {
    return state;
  }
  const awardedReelIds = tutorial.awardedReelIds ?? [...tutorial.completedReelIds];
  const awardedRanges = awardedRangesOfTutorial(tutorial);
  const reel = tutorial.reels.find((candidate) => candidate.id === reelId);
  const watchedRanges = reel
    ? removeWatchedRange(watchedRangesOfTutorial(tutorial), rangeOfReel(reel))
    : watchedRangesOfTutorial(tutorial);

  return replaceTutorial(state, videoId, {
    ...tutorial,
    awardedReelIds,
    awardedRanges,
    watchedRanges,
    completedReelIds: tutorial.completedReelIds.filter((id) => id !== reelId)
  });
}

// ---------------------------------------------------------------------------
// Playback and bookmark reducers
// ---------------------------------------------------------------------------

export function updatePlaybackPosition(
  state: AppState,
  videoId: string,
  reelIndex: number,
  timeSec: number
): AppState {
  const tutorial = getTutorial(state, videoId);
  if (!tutorial) {
    return state;
  }
  return replaceTutorial(state, videoId, {
    ...tutorial,
    currentReelIndex: Math.floor(nonNegative(reelIndex)),
    currentTimeSec: nonNegative(timeSec)
  });
}

/**
 * Adds a bookmark with a generated `id`. `createdAtIso` defaults to the current time.
 * The `videoId` argument wins over `bookmark.videoId`.
 */
export function addStepBookmark(
  state: AppState,
  videoId: string,
  bookmark: Omit<StepBookmark, 'id' | 'createdAtIso'>,
  nowIso?: string
): AppState {
  const tutorial = getTutorial(state, videoId);
  if (!tutorial) {
    return state;
  }
  const created: StepBookmark = {
    ...bookmark,
    videoId,
    id: createId('bm'),
    createdAtIso: nowIso ?? new Date().toISOString()
  };
  return replaceTutorial(state, videoId, {
    ...tutorial,
    bookmarks: [...tutorial.bookmarks, created]
  });
}

export function removeStepBookmark(state: AppState, videoId: string, bookmarkId: string): AppState {
  const tutorial = getTutorial(state, videoId);
  if (!tutorial) {
    return state;
  }
  return replaceTutorial(state, videoId, {
    ...tutorial,
    bookmarks: tutorial.bookmarks.filter((bookmark) => bookmark.id !== bookmarkId)
  });
}

// ---------------------------------------------------------------------------
// Settings reducers
// ---------------------------------------------------------------------------

/** Replaces the watch mode, end behavior, plan, or reel list of one tutorial. Keys set to `undefined` are ignored. */
export function updateTutorialSettings(
  state: AppState,
  videoId: string,
  patch: Partial<Pick<TutorialRecord, 'watchMode' | 'reelEndBehavior' | 'planConfig' | 'reels' | 'segmentConfig'>>
): AppState {
  const tutorial = getTutorial(state, videoId);
  if (!tutorial) {
    return state;
  }
  return replaceTutorial(state, videoId, { ...tutorial, ...definedOnly(patch) });
}

/**
 * Merges app settings. `fillerPanel` and `ai` are merged field by field.
 * Keys set to `undefined` are ignored. To clear a string field, set it to `''`.
 */
export function updateAppSettings(state: AppState, patch: Partial<AppSettings>): AppState {
  const settings: AppSettings = {
    ...state.settings,
    ...definedOnly(patch),
    fillerPanel: {
      ...state.settings.fillerPanel,
      ...definedOnly(patch.fillerPanel ?? {})
    },
    ai: {
      ...state.settings.ai,
      ...definedOnly(patch.ai ?? {})
    }
  };
  return { ...state, settings };
}

// ---------------------------------------------------------------------------
// Analytics and streaks
// ---------------------------------------------------------------------------

/**
 * Computes streaks and totals from the activity log.
 *
 * - `currentStreak`: consecutive active days ending at `todayIso`. If today has no
 *   completed reels yet, the streak ends at yesterday.
 * - `longestStreak`: the longest run of consecutive active days in the whole log.
 * - `totalReelsCompleted`: the sum of `reelsCompleted` over all days.
 */
export function computeStreak(
  activityLog: Record<string, DailyActivity>,
  todayIso: string
): StreakSummary {
  const today = isoDateToDayNumber(todayIso);

  let cursor = reelsOnDay(activityLog, today) > 0 ? today : today - 1;
  let currentStreak = 0;
  while (reelsOnDay(activityLog, cursor) > 0) {
    currentStreak += 1;
    cursor -= 1;
  }

  let totalReelsCompleted = 0;
  const activeDayNumbers: number[] = [];
  for (const [dateIso, entry] of Object.entries(activityLog)) {
    const reels = entry.reelsCompleted;
    if (typeof reels === 'number' && Number.isFinite(reels) && reels > 0) {
      totalReelsCompleted += reels;
      const dayNumber = isoDateToDayNumber(dateIso);
      if (Number.isFinite(dayNumber)) {
        activeDayNumbers.push(dayNumber);
      }
    }
  }

  activeDayNumbers.sort((a, b) => a - b);
  let longestStreak = 0;
  let run = 0;
  let previous = Number.NaN;
  for (const dayNumber of activeDayNumbers) {
    run = dayNumber - previous === 1 ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
    previous = dayNumber;
  }

  return { currentStreak, longestStreak, totalReelsCompleted };
}

/**
 * Returns one cell per day for the `days` days ending at `todayIso`, oldest first.
 * `level` is 0 for no activity. For other days it is 1 to 4, scaled to the busiest day in the window.
 */
export function getActivityHeatmap(
  activityLog: Record<string, DailyActivity>,
  todayIso: string,
  days = 28
): ActivityHeatmapCell[] {
  const end = isoDateToDayNumber(todayIso);
  const length = Number.isFinite(days) ? Math.max(0, Math.floor(days)) : 0;
  if (!Number.isFinite(end) || length === 0) {
    return [];
  }

  const counts = Array.from({ length }, (_, index) => {
    const dayNumber = end - (length - 1 - index);
    return {
      dateIso: dayNumberToIso(dayNumber),
      reelsCompleted: reelsOnDay(activityLog, dayNumber)
    };
  });

  const maxCount = counts.reduce((max, cell) => Math.max(max, cell.reelsCompleted), 0);

  return counts.map((cell) => ({
    dateIso: cell.dateIso,
    reelsCompleted: cell.reelsCompleted,
    level: heatmapLevel(cell.reelsCompleted, maxCount)
  }));
}

function heatmapLevel(count: number, maxCount: number): ActivityHeatmapLevel {
  if (count <= 0 || maxCount <= 0) {
    return 0;
  }
  return Math.min(4, Math.ceil((count / maxCount) * 4)) as ActivityHeatmapLevel;
}

/**
 * Counts completed reels and their durations for one tutorial.
 * Completed IDs that do not match a reel are ignored. `percent` is rounded to a whole number.
 * `watchedSec` and `remainingSec` are the summed durations of completed and incomplete reels.
 */
export function getTutorialProgressStats(tutorial: TutorialRecord): TutorialProgressStats {
  const completed = new Set(tutorial.completedReelIds);
  let completedCount = 0;
  let watchedSec = 0;
  let remainingSec = 0;

  for (const reel of tutorial.reels) {
    const duration = reelDurationSec(reel);
    if (completed.has(reel.id)) {
      completedCount += 1;
      watchedSec += duration;
    } else {
      remainingSec += duration;
    }
  }

  const totalCount = tutorial.reels.length;
  const percent = totalCount === 0 ? 0 : Math.round((completedCount / totalCount) * 100);

  return { completedCount, totalCount, percent, remainingSec, watchedSec };
}
