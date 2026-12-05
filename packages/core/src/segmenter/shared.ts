/** Smallest reel length the generators will produce, in seconds. */
export const MIN_SEGMENT_SEC = 5;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Returns `value` when it is a number and not NaN; otherwise `fallback`. */
export function numberOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && !Number.isNaN(value) ? value : fallback;
}

/**
 * Limits an overlap to the range `[0, floor(segmentSec / 3)]`.
 * A missing or NaN overlap becomes 0.
 */
export function resolveOverlap(overlapSec: number | undefined, segmentSec: number): number {
  return clamp(numberOr(overlapSec, 0), 0, Math.floor(segmentSec / 3));
}

/** Moves a reel start back by the overlap. The first reel (index 0) never moves. */
export function applyOverlap(rawStartSec: number, index: number, overlapSec: number): number {
  return index > 0 ? Math.max(0, rawStartSec - overlapSec) : rawStartSec;
}
