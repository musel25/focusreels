import type { ReelSegment, TranscriptCue, YouTubeChapter } from '../types.js';
import { generateChapterReels } from './chapters.js';
import { generateFixedReels } from './fixed.js';
import { generateTranscriptAlignedReels } from './transcript.js';

export interface GenerateReelsOptions {
  videoId: string;
  durationSec: number;
  targetSegmentSec?: number;
  overlapSec?: number;
  chapters?: YouTubeChapter[];
  cues?: TranscriptCue[];
}

const DEFAULT_TARGET_SEC = 60;

/**
 * Picks the best available strategy:
 * transcript-aligned when cues exist, then chapters, then fixed-length reels.
 */
export function generateReels(options: GenerateReelsOptions): ReelSegment[] {
  const { videoId, durationSec, targetSegmentSec, overlapSec } = options;
  const cues = options.cues ?? [];
  const chapters = options.chapters ?? [];

  if (cues.length > 0) {
    return generateTranscriptAlignedReels({
      videoId,
      durationSec,
      cues,
      targetSegmentSec,
      overlapSec
    });
  }

  if (chapters.length > 0) {
    return generateChapterReels({ videoId, durationSec, chapters, overlapSec });
  }

  return generateFixedReels({
    videoId,
    durationSec,
    segmentSec: targetSegmentSec ?? DEFAULT_TARGET_SEC,
    overlapSec
  });
}
