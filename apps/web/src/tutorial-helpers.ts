import {
  buildThumbnailUrl,
  createStudyPlan,
  filterReelsByWatchMode,
  generateReels,
  parseYouTubeUrl,
  type ReelSegment,
  type StepBookmark,
  type StudyPlanConfig,
  type TranscriptCue,
  type TutorialRecord,
  type VideoMetadata,
  type WatchMode
} from '@focusreels/core';
import type { ImportTutorialInput } from '@focusreels/ui';
import type { FetchedVideo } from './api.js';

/** Length used when the API cannot supply a video duration and the user gave none. */
export const FALLBACK_DURATION_MIN = 60;

export function clampIndex(index: number, count: number): number {
  if (count <= 0 || !Number.isFinite(index)) {
    return 0;
  }
  return Math.min(Math.max(0, Math.trunc(index)), count - 1);
}

/** Reels that the feed shows for the current watch mode. */
export function visibleReelsOf(reels: ReelSegment[], watchMode: WatchMode): ReelSegment[] {
  return filterReelsByWatchMode(reels, watchMode);
}

/**
 * Maps a full-list reel index to a feed index for the watch mode.
 * When the reel is hidden (for example, filler in Essential mode), returns the next visible reel.
 */
export function visibleIndexOf(reels: ReelSegment[], watchMode: WatchMode, fullIndex: number): number {
  const visible = visibleReelsOf(reels, watchMode);
  if (visible.length === 0) {
    return 0;
  }
  const positions = new Map<string, number>();
  reels.forEach((reel, index) => positions.set(reel.id, index));

  const exact = visible.findIndex((reel) => positions.get(reel.id) === fullIndex);
  if (exact >= 0) {
    return exact;
  }
  const next = visible.findIndex((reel) => (positions.get(reel.id) ?? -1) > fullIndex);
  return next >= 0 ? next : visible.length - 1;
}

/** Maps a feed index to the full-list index that the state stores. */
export function fullIndexOf(reels: ReelSegment[], watchMode: WatchMode, visibleIndex: number): number {
  const visible = visibleReelsOf(reels, watchMode);
  const reel = visible[clampIndex(visibleIndex, visible.length)];
  if (!reel) {
    return 0;
  }
  return Math.max(0, reels.findIndex((candidate) => candidate.id === reel.id));
}

/** Reel index to open for a saved bookmark. Matches by reel ID first, then by timestamp. */
export function reelIndexForBookmark(reels: ReelSegment[], bookmark: StepBookmark): number {
  const byId = reels.findIndex((reel) => reel.id === bookmark.reelId);
  if (byId >= 0) {
    return byId;
  }
  const byTime = reels.findIndex(
    (reel) => bookmark.timestampSec >= reel.startSec && bookmark.timestampSec < reel.endSec
  );
  return byTime >= 0 ? byTime : 0;
}

/**
 * The number of reels planned for today, from a fresh plan that has no completions.
 * Stays the same during the day, so the daily goal does not move as reels are completed.
 */
export function dailyTargetCount(tutorial: TutorialRecord, todayIso: string): number {
  const plan = createStudyPlan({
    videoId: tutorial.metadata.videoId,
    reels: tutorial.reels,
    completedReelIds: [],
    config: tutorial.planConfig,
    todayIso
  });
  return Math.max(1, plan.missions[0]?.totalCount ?? 1);
}

/**
 * Builds a tutorial from the import form. Uses API metadata and captions when they are valid.
 * Falls back to the URL, the optional title, and `fallbackDurationMin` (or 60 minutes) otherwise.
 */
export function buildImportedTutorial(
  input: ImportTutorialInput,
  fetched: FetchedVideo | null,
  todayIso: string,
  nowIso: string
): { tutorial: TutorialRecord; cues: TranscriptCue[] } {
  const videoId = input.videoId;
  const apiMeta = fetched?.metadata;
  const apiDurationSec = apiMeta?.durationSec ?? 0;
  const hasApiDuration = apiDurationSec > 0;
  const durationSec = hasApiDuration
    ? apiDurationSec
    : (input.fallbackDurationMin ?? FALLBACK_DURATION_MIN) * 60;
  const cues = fetched?.cues ?? [];

  const metadata: VideoMetadata = {
    videoId,
    url: apiMeta?.url || parseYouTubeUrl(input.url)?.normalizedUrl || `https://www.youtube.com/watch?v=${videoId}`,
    title: apiMeta?.title.trim() ? apiMeta.title : (input.fallbackTitle ?? `YouTube video ${videoId}`),
    durationSec,
    thumbnailUrl: apiMeta?.thumbnailUrl || buildThumbnailUrl(videoId)
  };
  if (apiMeta?.channelTitle) {
    metadata.channelTitle = apiMeta.channelTitle;
  }
  if (hasApiDuration && apiMeta?.chapters) {
    metadata.chapters = apiMeta.chapters;
  }

  const reels = generateReels({
    videoId,
    durationSec,
    targetSegmentSec: input.segmentSec,
    overlapSec: input.overlapSec,
    chapters: metadata.chapters,
    cues
  });
  if (reels.length === 0) {
    throw new Error('No reels could be created for this video.');
  }

  const planConfig: StudyPlanConfig = {
    mode: input.planMode,
    targetDays: input.targetDays,
    minutesPerDay: input.minutesPerDay,
    reelsPerSet: input.reelsPerSet,
    startDateIso: todayIso
  };

  const tutorial: TutorialRecord = {
    metadata,
    reels,
    planConfig,
    completedReelIds: [],
    awardedReelIds: [],
    currentReelIndex: 0,
    currentTimeSec: 0,
    watchMode: 'full',
    reelEndBehavior: 'auto-advance',
    bookmarks: [],
    createdAtIso: nowIso,
    updatedAtIso: nowIso
  };
  return { tutorial, cues };
}

/**
 * Keeps progress when a video is loaded again. Completions that match a reel ID in the
 * new segmentation, bookmarks, the XP award record, and the viewing settings are kept.
 */
export function carryOverProgress(previous: TutorialRecord | undefined, next: TutorialRecord): TutorialRecord {
  if (!previous) {
    return next;
  }
  const reelIds = new Set(next.reels.map((reel) => reel.id));
  return {
    ...next,
    completedReelIds: previous.completedReelIds.filter((id) => reelIds.has(id)),
    awardedReelIds: previous.awardedReelIds ?? previous.completedReelIds,
    bookmarks: previous.bookmarks,
    watchMode: previous.watchMode,
    reelEndBehavior: previous.reelEndBehavior,
    createdAtIso: previous.createdAtIso,
    currentReelIndex: clampIndex(previous.currentReelIndex, next.reels.length),
    currentTimeSec: previous.currentTimeSec
  };
}

/**
 * Replaces the reels with AI-segmented reels while preserving completion state
 * for any new reel that overlaps at least 50% with previously completed reels.
 */
export function withAiReels(tutorial: TutorialRecord, reels: ReelSegment[]): TutorialRecord {
  const completedSet = new Set(tutorial.completedReelIds);
  const completedSpans = tutorial.reels.filter((reel) => completedSet.has(reel.id));

  const preservedIds = reels
    .filter((candidate) => {
      const length = candidate.endSec - candidate.startSec;
      if (length <= 0) {
        return false;
      }
      const overlap = completedSpans.reduce((sum, prev) => {
        const start = Math.max(candidate.startSec, prev.startSec);
        const end = Math.min(candidate.endSec, prev.endSec);
        return sum + Math.max(0, end - start);
      }, 0);
      return overlap / length >= 0.5;
    })
    .map((reel) => reel.id);

  return {
    ...tutorial,
    reels,
    completedReelIds: preservedIds,
    awardedReelIds: Array.from(new Set([...(tutorial.awardedReelIds ?? tutorial.completedReelIds), ...preservedIds])),
    currentReelIndex: 0,
    currentTimeSec: 0
  };
}

export function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
