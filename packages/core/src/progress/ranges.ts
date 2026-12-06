import type { ReelSegment, TimeRange, TutorialRecord } from '../types.js';

export const COMPLETION_THRESHOLD = 0.8;
export const RANGE_MERGE_GAP_SEC = 0.25;
export const RANGE_PRECISION_SEC = 0.001;
export const MIN_RESPLIT_GAP_SEC = 10;

function roundMs(value: number): number {
  return Math.round(value / RANGE_PRECISION_SEC) * RANGE_PRECISION_SEC;
}

function validRange(range: TimeRange): TimeRange | null {
  if (!Number.isFinite(range.startSec) || !Number.isFinite(range.endSec)) {
    return null;
  }
  const startSec = roundMs(Math.max(0, range.startSec));
  const endSec = roundMs(Math.max(0, range.endSec));
  if (endSec - startSec < RANGE_PRECISION_SEC) {
    return null;
  }
  return { startSec, endSec };
}

/** Sorts ranges and merges any ranges that overlap or sit within `RANGE_MERGE_GAP_SEC`. */
export function mergeTimeRanges(ranges: readonly TimeRange[]): TimeRange[] {
  const cleaned = ranges.map(validRange).filter((range): range is TimeRange => range !== null);
  if (cleaned.length === 0) {
    return [];
  }

  cleaned.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

  const merged: TimeRange[] = [{ ...cleaned[0]! }];
  for (let index = 1; index < cleaned.length; index += 1) {
    const next = cleaned[index]!;
    const current = merged[merged.length - 1]!;
    if (next.startSec <= current.endSec + RANGE_MERGE_GAP_SEC) {
      current.endSec = Math.max(current.endSec, next.endSec);
    } else {
      merged.push({ ...next });
    }
  }
  return merged;
}

/** Clamps ranges to `[0, durationSec]` (when duration > 0), drops empty entries, and merges. */
export function normalizeRanges(ranges: readonly TimeRange[], durationSec: number): TimeRange[] {
  const hasDuration = Number.isFinite(durationSec) && durationSec > 0;
  const clamped = ranges.map((range) => ({
    startSec: hasDuration ? Math.min(Math.max(0, range.startSec), durationSec) : range.startSec,
    endSec: hasDuration ? Math.min(Math.max(0, range.endSec), durationSec) : range.endSec
  }));
  return mergeTimeRanges(clamped);
}

/** Adds one time range into a canonical watched range list. */
export function addWatchedRange(ranges: readonly TimeRange[], range: TimeRange): TimeRange[] {
  const clean = validRange(range);
  if (!clean) {
    return mergeTimeRanges(ranges);
  }
  return mergeTimeRanges([...ranges, clean]);
}

/** Subtracts `range` from every stored range, splitting spans as needed. */
export function removeWatchedRange(ranges: readonly TimeRange[], range: TimeRange): TimeRange[] {
  const cut = validRange(range);
  const base = mergeTimeRanges(ranges);
  if (!cut) {
    return base;
  }

  const out: TimeRange[] = [];
  for (const span of base) {
    if (span.endSec <= cut.startSec || span.startSec >= cut.endSec) {
      out.push(span);
      continue;
    }
    if (span.startSec < cut.startSec) {
      const left = validRange({ startSec: span.startSec, endSec: cut.startSec });
      if (left) out.push(left);
    }
    if (span.endSec > cut.endSec) {
      const right = validRange({ startSec: cut.endSec, endSec: span.endSec });
      if (right) out.push(right);
    }
  }
  return out;
}

/** Computes the intersection of two range lists. */
export function intersectRanges(a: readonly TimeRange[], b: readonly TimeRange[]): TimeRange[] {
  const left = mergeTimeRanges(a);
  const right = mergeTimeRanges(b);
  const out: TimeRange[] = [];

  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    const l = left[i]!;
    const r = right[j]!;
    const startSec = Math.max(l.startSec, r.startSec);
    const endSec = Math.min(l.endSec, r.endSec);
    const span = validRange({ startSec, endSec });
    if (span) {
      out.push(span);
    }
    if (l.endSec < r.endSec) {
      i += 1;
    } else {
      j += 1;
    }
  }

  return out;
}

/** Returns gaps inside `domain` that are not covered by `ranges`. */
export function complementRanges(domain: TimeRange, ranges: readonly TimeRange[]): TimeRange[] {
  const cleanDomain = validRange(domain);
  if (!cleanDomain) {
    return [];
  }

  const covered = intersectRanges([cleanDomain], ranges);
  const gaps: TimeRange[] = [];
  let cursor = cleanDomain.startSec;

  for (const span of covered) {
    if (span.startSec > cursor) {
      const gap = validRange({ startSec: cursor, endSec: span.startSec });
      if (gap) gaps.push(gap);
    }
    cursor = Math.max(cursor, span.endSec);
  }

  if (cursor < cleanDomain.endSec) {
    const tail = validRange({ startSec: cursor, endSec: cleanDomain.endSec });
    if (tail) gaps.push(tail);
  }

  return gaps;
}

/** Returns the fraction of `target` covered by `ranges`, in `[0, 1]`. */
export function computeRangeCoverage(ranges: readonly TimeRange[], target: TimeRange): number {
  const cleanTarget = validRange(target);
  if (!cleanTarget) {
    return 0;
  }
  const length = cleanTarget.endSec - cleanTarget.startSec;
  if (length <= 0) {
    return 0;
  }
  const overlap = intersectRanges(ranges, [cleanTarget]).reduce(
    (sum, span) => sum + (span.endSec - span.startSec),
    0
  );
  return Math.min(1, Math.max(0, overlap / length));
}

export function rangeOfReel(reel: Pick<ReelSegment, 'startSec' | 'endSec'>): TimeRange {
  return {
    startSec: Number.isFinite(reel.startSec) ? Math.max(0, reel.startSec) : 0,
    endSec: Number.isFinite(reel.endSec) ? Math.max(0, reel.endSec) : 0
  };
}

export function isReelComplete(
  watchedRanges: readonly TimeRange[],
  reel: Pick<ReelSegment, 'startSec' | 'endSec'>,
  threshold = COMPLETION_THRESHOLD
): boolean {
  return computeRangeCoverage(watchedRanges, rangeOfReel(reel)) >= threshold;
}

/**
 * Returns the reel index containing `timeSec` (`start <= t < end`),
 * or the last reel starting at or before `timeSec`, or 0.
 */
export function reelIndexAt(reels: readonly ReelSegment[], timeSec: number): number {
  if (reels.length === 0 || !Number.isFinite(timeSec) || timeSec <= 0) {
    return 0;
  }
  const containing = reels.findIndex((reel) => timeSec >= reel.startSec && timeSec < reel.endSec);
  if (containing >= 0) {
    return containing;
  }
  let lastBefore = 0;
  for (let index = 0; index < reels.length; index += 1) {
    const reel = reels[index]!;
    if (reel.startSec <= timeSec) {
      lastBefore = index;
    }
  }
  return lastBefore;
}

/** Derives canonical watched ranges from a tutorial's stored ranges or legacy completed reel IDs. */
export function watchedRangesOfTutorial(tutorial: TutorialRecord): TimeRange[] {
  if (Array.isArray(tutorial.watchedRanges)) {
    return normalizeRanges(tutorial.watchedRanges, tutorial.metadata.durationSec);
  }
  const completed = new Set(tutorial.completedReelIds);
  const spans = tutorial.reels.filter((reel) => completed.has(reel.id)).map(rangeOfReel);
  return normalizeRanges(spans, tutorial.metadata.durationSec);
}

/** Derives canonical XP-awarded ranges from a tutorial's stored ranges or legacy awarded reel IDs. */
export function awardedRangesOfTutorial(tutorial: TutorialRecord): TimeRange[] {
  if (Array.isArray(tutorial.awardedRanges)) {
    return normalizeRanges(tutorial.awardedRanges, tutorial.metadata.durationSec);
  }
  const awardedIds = new Set(tutorial.awardedReelIds ?? tutorial.completedReelIds);
  const spans = tutorial.reels.filter((reel) => awardedIds.has(reel.id)).map(rangeOfReel);
  return normalizeRanges(spans, tutorial.metadata.durationSec);
}
