import type {
  ReelSegment,
  SegmentStrategy,
  TimeRange,
  TranscriptCue,
  YouTubeChapter
} from '../types.js';
import { generateChapterReels } from './chapters.js';
import { generateFixedReels } from './fixed.js';
import { generateTopicReels } from './topics.js';
import { generateTranscriptAlignedReels } from './transcript.js';

export interface GenerateReelsOptions {
  videoId: string;
  durationSec: number;
  strategy?: SegmentStrategy;
  targetSegmentSec?: number;
  overlapSec?: number;
  chapters?: YouTubeChapter[];
  cues?: TranscriptCue[];
}

const DEFAULT_TARGET_SEC = 60;

/**
 * Generates reels using the requested strategy:
 * - `'fixed'`: uniform intervals of `targetSegmentSec`
 * - `'topics'`: variable-length concept/topic segments from chapters + transcript
 * - `'auto'` (default): transcript-aligned when cues exist, then chapters, then fixed-length
 */
export function generateReels(options: GenerateReelsOptions): ReelSegment[] {
  const { videoId, durationSec, targetSegmentSec, overlapSec, strategy = 'auto' } = options;
  const cues = options.cues ?? [];
  const chapters = options.chapters ?? [];

  if (strategy === 'fixed') {
    return generateFixedReels({
      videoId,
      durationSec,
      segmentSec: targetSegmentSec ?? DEFAULT_TARGET_SEC,
      overlapSec
    });
  }

  if (strategy === 'topics') {
    if (cues.length > 0 || chapters.length > 0) {
      return generateTopicReels({
        videoId,
        durationSec,
        cues,
        chapters,
        targetSegmentSec: targetSegmentSec ?? 120,
        overlapSec
      });
    }
    return generateFixedReels({
      videoId,
      durationSec,
      segmentSec: targetSegmentSec ?? 120,
      overlapSec
    });
  }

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
    return generateChapterReels({
      videoId,
      durationSec,
      chapters,
      maxSegmentSec: targetSegmentSec ? Math.max(targetSegmentSec, 30) : undefined,
      overlapSec
    });
  }

  return generateFixedReels({
    videoId,
    durationSec,
    segmentSec: targetSegmentSec ?? DEFAULT_TARGET_SEC,
    overlapSec
  });
}

/**
 * Generates reels restricted to a `[domain.startSec, domain.endSec]` sub-range of a video.
 * Used when re-splitting only the unwatched gaps of a tutorial.
 */
export function generateReelsForDomain(
  domain: TimeRange,
  options: Omit<GenerateReelsOptions, 'durationSec'>
): ReelSegment[] {
  const startOffset = Math.max(0, domain.startSec);
  const spanDuration = Math.max(0, domain.endSec - startOffset);
  if (spanDuration <= 0) {
    return [];
  }

  const shiftedCues: TranscriptCue[] = (options.cues ?? [])
    .filter((cue) => cue.startSec + cue.durationSec > startOffset && cue.startSec < domain.endSec)
    .map((cue) => {
      const clampedStart = Math.max(startOffset, cue.startSec);
      const clampedEnd = Math.min(domain.endSec, cue.startSec + cue.durationSec);
      return {
        startSec: clampedStart - startOffset,
        durationSec: Math.max(0, clampedEnd - clampedStart),
        text: cue.text
      };
    });

  const shiftedChapters: YouTubeChapter[] = (options.chapters ?? [])
    .filter((chapter) => chapter.endSec > startOffset && chapter.startSec < domain.endSec)
    .map((chapter) => ({
      title: chapter.title,
      startSec: Math.max(startOffset, chapter.startSec) - startOffset,
      endSec: Math.min(domain.endSec, chapter.endSec) - startOffset
    }))
    .filter((chapter) => chapter.endSec > chapter.startSec);

  const localReels = generateReels({
    ...options,
    durationSec: spanDuration,
    cues: shiftedCues,
    chapters: shiftedChapters
  });

  return localReels.map((reel) => ({
    ...reel,
    startSec: startOffset + reel.startSec,
    endSec: Math.min(domain.endSec, startOffset + reel.endSec)
  }));
}
