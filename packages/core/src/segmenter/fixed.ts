import type { ReelSegment } from '../types.js';
import { applyOverlap, MIN_SEGMENT_SEC, numberOr, resolveOverlap } from './shared.js';

export interface FixedReelOptions {
  videoId: string;
  durationSec: number;
  segmentSec: number;
  overlapSec?: number;
  titlePrefix?: string;
}

/**
 * Splits `[0, durationSec]` into equal reels of `segmentSec` seconds.
 * The last reel ends at `durationSec`. Overlap moves each reel start back.
 */
export function generateFixedReels(options: FixedReelOptions): ReelSegment[] {
  const { videoId, durationSec, overlapSec, titlePrefix = 'Part' } = options;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return [];
  }

  const segmentSec = Math.max(MIN_SEGMENT_SEC, numberOr(options.segmentSec, MIN_SEGMENT_SEC));
  const overlap = resolveOverlap(overlapSec, segmentSec);
  const stepSec = Math.min(segmentSec, durationSec);

  const reels: ReelSegment[] = [];
  for (let index = 0; index * stepSec < durationSec; index++) {
    const rawStart = index * stepSec;
    const rawEnd = Math.min(durationSec, (index + 1) * stepSec);
    const prev = reels[reels.length - 1];
    if (prev && rawEnd - rawStart < MIN_SEGMENT_SEC) {
      prev.endSec = rawEnd;
      break;
    }
    reels.push({
      id: `${videoId}-fixed-${index}`,
      videoId,
      index,
      startSec: applyOverlap(rawStart, index, overlap),
      endSec: rawEnd,
      title: `${titlePrefix} ${index + 1}`,
      relevance: 'core',
      source: 'fixed'
    });
  }
  return reels;
}
