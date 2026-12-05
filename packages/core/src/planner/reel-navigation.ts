import type { ReelSegment } from '../types.js';
import { finiteOr } from './util.js';

/**
 * Returns the index of the next unwatched reel, starting at `startFromIndex` and wrapping to the start.
 * Returns -1 when every reel is completed or there are no reels.
 */
export function getNextUnwatchedReelIndex(
  reels: ReelSegment[],
  completedReelIds: string[],
  startFromIndex = 0
): number {
  const count = reels.length;
  if (count === 0) {
    return -1;
  }

  const completed = new Set(completedReelIds);
  const origin = ((Math.trunc(finiteOr(startFromIndex, 0)) % count) + count) % count;

  for (let step = 0; step < count; step++) {
    const index = (origin + step) % count;
    const reel = reels[index];
    if (reel && !completed.has(reel.id)) {
      return index;
    }
  }
  return -1;
}
