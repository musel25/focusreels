import type {
  AppState,
  ReelSegment,
  SegmentConfig,
  SegmentStrategy,
  StepBookmark,
  TimeRange,
  TutorialRecord
} from '../types.js';
import {
  awardedRangesOfTutorial,
  complementRanges,
  isReelComplete,
  MIN_RESPLIT_GAP_SEC,
  normalizeRanges,
  rangeOfReel,
  reelIndexAt,
  watchedRangesOfTutorial
} from './ranges.js';

export type ResplitMode = 'resplit-all' | 'keep-completed';

export interface ResplitRequest {
  mode: ResplitMode;
  segmentConfig: SegmentConfig;
  /** When true, clears watchedRanges and completedReelIds while preserving earned XP ledger. */
  resetProgress?: boolean;
}

export type ReelGenerator = (domain: TimeRange, config: SegmentConfig) => ReelSegment[];

export interface BookmarkRemap {
  bookmarkId: string;
  fromReelId: string;
  toReelId: string;
}

export interface ResplitOutcome {
  state: AppState;
  resumeReelIndex: number;
  resumeTimeSec: number;
  bookmarkRemap: BookmarkRemap[];
}

export interface ResplitPreview {
  reelsBefore: number;
  reelsAfter: number;
  completedBefore: number;
  completedAfter: number;
  frozenCount: number;
  reopenedCount: number;
  bookmarkCount: number;
  bookmarksRemapped: number;
  resumeReelNumber: number;
  resumeTimeSec: number;
}

const MIN_SEGMENT_SEC = 15;
const MAX_SEGMENT_SEC = 600;
const MAX_OVERLAP_SEC = 30;

export function sanitizeSegmentConfig(config: Partial<SegmentConfig> | undefined): SegmentConfig {
  const strategy: SegmentStrategy =
    config?.strategy === 'fixed' || config?.strategy === 'topics' || config?.strategy === 'auto'
      ? config.strategy
      : 'auto';
  const rawTarget =
    typeof config?.targetSegmentSec === 'number' && Number.isFinite(config.targetSegmentSec)
      ? Math.round(config.targetSegmentSec)
      : 60;
  const targetSegmentSec = Math.min(MAX_SEGMENT_SEC, Math.max(MIN_SEGMENT_SEC, rawTarget));
  const rawOverlap =
    typeof config?.overlapSec === 'number' && Number.isFinite(config.overlapSec)
      ? Math.round(config.overlapSec)
      : 0;
  const maxOverlap = Math.min(MAX_OVERLAP_SEC, Math.floor(targetSegmentSec / 2));
  const overlapSec = Math.min(maxOverlap, Math.max(0, rawOverlap));
  return { strategy, targetSegmentSec, overlapSec };
}

function inferSegmentConfig(tutorial: TutorialRecord): SegmentConfig {
  if (tutorial.segmentConfig) {
    return sanitizeSegmentConfig(tutorial.segmentConfig);
  }
  const sources = new Set(tutorial.reels.map((reel) => reel.source));
  const strategy: SegmentStrategy =
    sources.has('topic-ai') || sources.has('topic-local') || sources.has('ai')
      ? 'topics'
      : sources.has('chapters') || sources.has('transcript')
        ? 'auto'
        : 'fixed';

  const durations = tutorial.reels
    .map((reel) => Math.max(0, reel.endSec - reel.startSec))
    .filter((d) => d > 0)
    .sort((a, b) => a - b);
  const median = durations.length > 0 ? durations[Math.floor(durations.length / 2)]! : 60;

  return sanitizeSegmentConfig({ strategy, targetSegmentSec: median, overlapSec: 0 });
}

/**
 * Normalizes a tutorial record to schemaVersion 2 (idempotent).
 * Populates canonical `watchedRanges`, `awardedRanges`, `segmentConfig`, and `transcriptStatus`.
 */
export function normalizeTutorialRecord(tutorial: TutorialRecord): TutorialRecord {
  const durationSec = Math.max(0, tutorial.metadata.durationSec);
  const watchedRanges = watchedRangesOfTutorial(tutorial);
  const awardedRanges = awardedRangesOfTutorial(tutorial);
  const segmentConfig = inferSegmentConfig(tutorial);

  const validReelIds = new Set(tutorial.reels.map((reel) => reel.id));
  const completedReelIds =
    tutorial.schemaVersion === 2
      ? tutorial.completedReelIds.filter((id) => validReelIds.has(id))
      : Array.from(
          new Set([
            ...tutorial.completedReelIds.filter((id) => validReelIds.has(id)),
            ...tutorial.reels.filter((reel) => isReelComplete(watchedRanges, reel)).map((reel) => reel.id)
          ])
        );

  const clampedTimeSec =
    durationSec > 0
      ? Math.min(Math.max(0, tutorial.currentTimeSec), durationSec)
      : Math.max(0, tutorial.currentTimeSec);

  return {
    ...tutorial,
    segmentConfig,
    watchedRanges,
    awardedRanges,
    completedReelIds,
    transcriptStatus: tutorial.transcriptStatus ?? 'unknown',
    schemaVersion: 2,
    currentTimeSec: clampedTimeSec
  };
}

function stableReelId(videoId: string, startSec: number, endSec: number, used: Set<string>): string {
  const base = `${videoId}:${Math.round(startSec * 1000)}-${Math.round(endSec * 1000)}`;
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  const id = `${base}-${suffix}`;
  used.add(id);
  return id;
}

function remapBookmarks(
  bookmarks: readonly StepBookmark[],
  reels: readonly ReelSegment[]
): { bookmarks: StepBookmark[]; remaps: BookmarkRemap[] } {
  if (reels.length === 0) {
    return { bookmarks: [...bookmarks], remaps: [] };
  }
  const remaps: BookmarkRemap[] = [];
  const next = bookmarks.map((bookmark) => {
    const target = reels[reelIndexAt(reels, bookmark.timestampSec)] ?? reels[0]!;
    if (target.id !== bookmark.reelId) {
      remaps.push({
        bookmarkId: bookmark.id,
        fromReelId: bookmark.reelId,
        toReelId: target.id
      });
      return { ...bookmark, reelId: target.id };
    }
    return bookmark;
  });
  return { bookmarks: next, remaps };
}

function buildResplitReels(
  tutorial: TutorialRecord,
  watchedRanges: readonly TimeRange[],
  mode: ResplitMode,
  config: SegmentConfig,
  generate: ReelGenerator
): { reels: ReelSegment[]; frozenCount: number } {
  const videoId = tutorial.metadata.videoId;
  const durationSec = Math.max(
    tutorial.metadata.durationSec,
    tutorial.reels.reduce((max, reel) => Math.max(max, reel.endSec), 0)
  );
  if (durationSec <= 0) {
    return { reels: tutorial.reels, frozenCount: 0 };
  }

  if (mode === 'keep-completed') {
    const completedSet = new Set(tutorial.completedReelIds);
    const frozen = tutorial.reels
      .filter((reel) => completedSet.has(reel.id) || isReelComplete(watchedRanges, reel))
      .map((reel) => ({ ...reel }));

    if (frozen.length > 0) {
      const usedIds = new Set(frozen.map((reel) => reel.id));
      const gaps = complementRanges({ startSec: 0, endSec: durationSec }, frozen.map(rangeOfReel));
      const generated: ReelSegment[] = [];

      for (const gap of gaps) {
        const length = gap.endSec - gap.startSec;
        if (length < MIN_RESPLIT_GAP_SEC) {
          // Absorb tiny gaps into an adjacent frozen or generated reel so no tiny stub reel is created.
          const adjacentBefore = [...frozen, ...generated].find(
            (reel) => Math.abs(reel.endSec - gap.startSec) <= 1
          );
          if (adjacentBefore) {
            adjacentBefore.endSec = Math.max(adjacentBefore.endSec, gap.endSec);
            continue;
          }
          const adjacentAfter = [...frozen, ...generated].find(
            (reel) => Math.abs(reel.startSec - gap.endSec) <= 1
          );
          if (adjacentAfter) {
            adjacentAfter.startSec = Math.min(adjacentAfter.startSec, gap.startSec);
            continue;
          }
        }
        const pieceReels = generate(gap, config);
        for (const piece of pieceReels) {
          generated.push({
            ...piece,
            id: stableReelId(videoId, piece.startSec, piece.endSec, usedIds),
            videoId
          });
        }
      }

      const combined = [...frozen, ...generated]
        .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
        .map((reel, index) => ({ ...reel, index }));

      if (combined.length > 0) {
        return { reels: combined, frozenCount: frozen.length };
      }
    }
  }

  const usedIds = new Set<string>();
  const fresh = generate({ startSec: 0, endSec: durationSec }, config)
    .filter((reel) => reel.endSec > reel.startSec)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
    .map((reel, index) => ({
      ...reel,
      id: stableReelId(videoId, reel.startSec, reel.endSec, usedIds),
      videoId,
      index
    }));

  return { reels: fresh.length > 0 ? fresh : tutorial.reels, frozenCount: 0 };
}

/**
 * Re-splits an existing tutorial's reels while preserving watched progress,
 * exact playback position, bookmarks, and the XP award ledger.
 */
export function resplitTutorial(
  state: AppState,
  videoId: string,
  request: ResplitRequest,
  generate: ReelGenerator,
  nowIso: string
): ResplitOutcome {
  const existing = Object.hasOwn(state.tutorials, videoId) ? state.tutorials[videoId] : undefined;
  if (!existing) {
    return { state, resumeReelIndex: 0, resumeTimeSec: 0, bookmarkRemap: [] };
  }

  const normalized = normalizeTutorialRecord(existing);
  const config = sanitizeSegmentConfig(request.segmentConfig);
  const resetProgress = Boolean(request.resetProgress);
  const durationSec = normalized.metadata.durationSec;

  const watchedRanges = resetProgress
    ? []
    : normalizeRanges(normalized.watchedRanges ?? [], durationSec);
  const awardedRanges = normalizeRanges(normalized.awardedRanges ?? [], durationSec);

  const effectiveMode: ResplitMode = resetProgress ? 'resplit-all' : request.mode;
  const { reels } = buildResplitReels(normalized, watchedRanges, effectiveMode, config, generate);

  const completedReelIds = resetProgress
    ? []
    : reels.filter((reel) => isReelComplete(watchedRanges, reel)).map((reel) => reel.id);

  const resumeTimeSec = resetProgress
    ? 0
    : durationSec > 0
      ? Math.min(Math.max(0, normalized.currentTimeSec), durationSec)
      : Math.max(0, normalized.currentTimeSec);
  const resumeReelIndex = resetProgress ? 0 : reelIndexAt(reels, resumeTimeSec);

  const { bookmarks, remaps } = remapBookmarks(normalized.bookmarks, reels);

  const nextTutorial: TutorialRecord = {
    ...normalized,
    reels,
    segmentConfig: config,
    watchedRanges,
    awardedRanges,
    completedReelIds,
    currentReelIndex: resumeReelIndex,
    currentTimeSec: resumeTimeSec,
    bookmarks,
    schemaVersion: 2,
    updatedAtIso: nowIso
  };

  return {
    state: {
      ...state,
      tutorials: { ...state.tutorials, [videoId]: nextTutorial }
    },
    resumeReelIndex,
    resumeTimeSec,
    bookmarkRemap: remaps
  };
}

/** Computes a live summary of what `resplitTutorial` will do without mutating persisted state. */
export function previewResplit(
  state: AppState,
  videoId: string,
  request: ResplitRequest,
  generate: ReelGenerator,
  nowIso: string
): ResplitPreview {
  const existing = Object.hasOwn(state.tutorials, videoId) ? state.tutorials[videoId] : undefined;
  if (!existing) {
    return {
      reelsBefore: 0,
      reelsAfter: 0,
      completedBefore: 0,
      completedAfter: 0,
      frozenCount: 0,
      reopenedCount: 0,
      bookmarkCount: 0,
      bookmarksRemapped: 0,
      resumeReelNumber: 1,
      resumeTimeSec: 0
    };
  }

  const normalized = normalizeTutorialRecord(existing);
  const resetProgress = Boolean(request.resetProgress);
  const effectiveMode: ResplitMode = resetProgress ? 'resplit-all' : request.mode;
  const completedSet = new Set(normalized.completedReelIds);
  const watchedRanges = resetProgress ? [] : (normalized.watchedRanges ?? []);
  const frozenCount =
    effectiveMode === 'keep-completed'
      ? normalized.reels.filter(
          (reel) => completedSet.has(reel.id) || isReelComplete(watchedRanges, reel)
        ).length
      : 0;
  const outcome = resplitTutorial(state, videoId, request, generate, nowIso);
  const after = outcome.state.tutorials[videoId]!;

  const completedBefore = normalized.completedReelIds.length;
  const completedAfter = after.completedReelIds.length;

  return {
    reelsBefore: normalized.reels.length,
    reelsAfter: after.reels.length,
    completedBefore,
    completedAfter,
    frozenCount,
    reopenedCount: Math.max(0, completedBefore - completedAfter),
    bookmarkCount: after.bookmarks.length,
    bookmarksRemapped: outcome.bookmarkRemap.length,
    resumeReelNumber: outcome.resumeReelIndex + 1,
    resumeTimeSec: outcome.resumeTimeSec
  };
}

/**
 * Replaces a tutorial's reels (for example, on re-import or after AI topic analysis)
 * while preserving watched time ranges, XP award ranges, exact resume timestamp,
 * bookmarks, and viewing preferences.
 */
export function replaceTutorialReels(
  previous: TutorialRecord,
  nextReels: ReelSegment[],
  options: {
    segmentConfig?: SegmentConfig;
    metadata?: TutorialRecord['metadata'];
    planConfig?: TutorialRecord['planConfig'];
    transcriptStatus?: TutorialRecord['transcriptStatus'];
    nowIso?: string;
  } = {}
): TutorialRecord {
  const normalized = normalizeTutorialRecord(previous);
  const metadata = options.metadata ?? normalized.metadata;
  const durationSec = Math.max(
    metadata.durationSec,
    nextReels.reduce((max, reel) => Math.max(max, reel.endSec), 0)
  );
  const watchedRanges = normalizeRanges(normalized.watchedRanges ?? [], durationSec);
  const awardedRanges = normalizeRanges(normalized.awardedRanges ?? [], durationSec);
  const completedReelIds = nextReels
    .filter((reel) => isReelComplete(watchedRanges, reel))
    .map((reel) => reel.id);

  const resumeTimeSec =
    durationSec > 0
      ? Math.min(Math.max(0, normalized.currentTimeSec), durationSec)
      : Math.max(0, normalized.currentTimeSec);
  const resumeReelIndex = reelIndexAt(nextReels, resumeTimeSec);
  const { bookmarks } = remapBookmarks(normalized.bookmarks, nextReels);

  return {
    ...normalized,
    metadata,
    planConfig: options.planConfig ?? normalized.planConfig,
    segmentConfig: options.segmentConfig
      ? sanitizeSegmentConfig(options.segmentConfig)
      : normalized.segmentConfig,
    reels: nextReels,
    watchedRanges,
    awardedRanges,
    completedReelIds,
    transcriptStatus: options.transcriptStatus ?? normalized.transcriptStatus,
    currentReelIndex: resumeReelIndex,
    currentTimeSec: resumeTimeSec,
    bookmarks,
    schemaVersion: 2,
    updatedAtIso: options.nowIso ?? normalized.updatedAtIso
  };
}
