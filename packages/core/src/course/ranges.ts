import type { TimeRange } from '../types.js';

export function mergeCourseRanges(ranges: readonly TimeRange[]): TimeRange[] {
  const valid = ranges
    .map(({ startSec, endSec }) => ({ startSec: Math.max(0, startSec), endSec }))
    .filter(({ startSec, endSec }) => Number.isFinite(startSec) && Number.isFinite(endSec) && endSec > startSec)
    .sort((a, b) => a.startSec - b.startSec);

  const merged: TimeRange[] = [];
  for (const range of valid) {
    const previous = merged.at(-1);
    if (previous && range.startSec <= previous.endSec) {
      previous.endSec = Math.max(previous.endSec, range.endSec);
    } else {
      merged.push(range);
    }
  }
  return merged;
}

export function rangeLength({ startSec, endSec }: TimeRange): number {
  return endSec - startSec;
}

function firstRangeEndingAfter(ranges: readonly TimeRange[], timeSec: number): number {
  let start = 0;
  let end = ranges.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (ranges[middle]!.endSec <= timeSec) start = middle + 1;
    else end = middle;
  }
  return start;
}

/** Adds one valid range to an already sorted and merged list. */
export function insertCourseRange(ranges: TimeRange[], range: TimeRange): void {
  let start = firstRangeEndingAfter(ranges, range.startSec);
  if (ranges[start - 1]?.endSec === range.startSec) start -= 1;
  const merged = { ...range };
  let end = start;
  while (end < ranges.length && ranges[end]!.startSec <= merged.endSec) {
    merged.startSec = Math.min(merged.startSec, ranges[end]!.startSec);
    merged.endSec = Math.max(merged.endSec, ranges[end]!.endSec);
    end += 1;
  }
  ranges.splice(start, end - start, merged);
}

/** Finds the uncovered spans inside a range. Coverage must be sorted and merged. */
export function uncoveredRanges(range: TimeRange, coverage: readonly TimeRange[]): TimeRange[] {
  const gaps: TimeRange[] = [];
  let cursor = range.startSec;
  for (let index = firstRangeEndingAfter(coverage, cursor); index < coverage.length; index += 1) {
    const span = coverage[index]!;
    if (span.startSec >= range.endSec) break;
    if (span.startSec > cursor) gaps.push({ startSec: cursor, endSec: span.startSec });
    cursor = span.endSec;
  }
  if (cursor < range.endSec) gaps.push({ startSec: cursor, endSec: range.endSec });
  return gaps;
}

export function lessonGaps(range: TimeRange, coverage: readonly TimeRange[]): TimeRange[] {
  const gaps = uncoveredRanges(range, coverage);
  // Require some continuous playback or credit. Tolerate sampling only at a lesson edge.
  if (gaps.length === 1 && rangeLength(gaps[0]!) === rangeLength(range)) return gaps;
  const edgeTolerance = Math.min(1, rangeLength(range) * 0.05);
  return gaps.filter((gap) =>
    rangeLength(gap) > edgeTolerance || (gap.startSec !== range.startSec && gap.endSec !== range.endSec)
  );
}

export function sourceSeconds(rangesByVideo: ReadonlyMap<string, TimeRange[]>): number {
  let seconds = 0;
  for (const ranges of rangesByVideo.values()) {
    seconds += mergeCourseRanges(ranges).reduce((total, range) => total + rangeLength(range), 0);
  }
  return seconds;
}

export function addSourceRanges(rangesByVideo: Map<string, TimeRange[]>, videoId: string, ranges: TimeRange[]): void {
  const prior = rangesByVideo.get(videoId);
  if (prior) {
    prior.push(...ranges);
  } else {
    rangesByVideo.set(videoId, [...ranges]);
  }
}
