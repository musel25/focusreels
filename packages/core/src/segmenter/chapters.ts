import type { ReelSegment, YouTubeChapter } from '../types.js';
import {
  applyOverlap,
  clamp,
  MIN_SEGMENT_SEC,
  numberOr,
  resolveOverlap
} from './shared.js';

export interface ChapterReelOptions {
  videoId: string;
  durationSec: number;
  chapters: YouTubeChapter[];
  maxSegmentSec?: number;
  overlapSec?: number;
}

interface Span {
  title: string;
  startSec: number;
  endSec: number;
}

const DEFAULT_MAX_SEGMENT_SEC = 90;

/**
 * Builds reels from YouTube chapters.
 * Uncovered time becomes its own reel (Intro, Interlude, Outro).
 * Spans longer than `maxSegmentSec` are split into equal `(Part i/n)` reels.
 */
export function generateChapterReels(options: ChapterReelOptions): ReelSegment[] {
  const { videoId, durationSec, chapters, overlapSec } = options;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return [];
  }

  const maxSegmentSec = Math.max(
    MIN_SEGMENT_SEC,
    numberOr(options.maxSegmentSec, DEFAULT_MAX_SEGMENT_SEC)
  );
  const overlap = resolveOverlap(overlapSec, maxSegmentSec);

  const pieces = fillGaps(normalizeChapters(chapters, durationSec), durationSec).flatMap(
    (span) => subdivide(span, maxSegmentSec)
  );

  return pieces.map((piece, index) => ({
    id: `${videoId}-chapter-${index}`,
    videoId,
    index,
    startSec: applyOverlap(piece.startSec, index, overlap),
    endSec: piece.endSec,
    title: piece.title,
    relevance: 'core',
    source: 'chapters'
  }));
}

/** Clamps chapters to the video, sorts them and trims overlaps. Drops empty ones. */
function normalizeChapters(chapters: YouTubeChapter[], durationSec: number): Span[] {
  const sorted = chapters
    .filter((chapter) => Number.isFinite(chapter.startSec) && Number.isFinite(chapter.endSec))
    .map((chapter) => ({
      title: String(chapter.title ?? '').trim(),
      startSec: clamp(chapter.startSec, 0, durationSec),
      endSec: clamp(chapter.endSec, 0, durationSec)
    }))
    .filter((chapter) => chapter.endSec > chapter.startSec)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

  const result: Span[] = [];
  let cursor = 0;
  for (const chapter of sorted) {
    const startSec = Math.max(chapter.startSec, cursor);
    if (chapter.endSec <= startSec) {
      continue;
    }
    result.push({
      title: chapter.title || `Chapter ${result.length + 1}`,
      startSec,
      endSec: chapter.endSec
    });
    cursor = chapter.endSec;
  }
  return result;
}

/** Adds spans for time that no chapter covers, so the result covers `[0, durationSec]`. */
function fillGaps(chapters: Span[], durationSec: number): Span[] {
  if (chapters.length === 0) {
    return [{ title: 'Full video', startSec: 0, endSec: durationSec }];
  }

  const spans: Span[] = [];
  let cursor = 0;
  for (const chapter of chapters) {
    if (chapter.startSec > cursor) {
      spans.push({
        title: cursor === 0 ? 'Intro' : 'Interlude',
        startSec: cursor,
        endSec: chapter.startSec
      });
    }
    spans.push(chapter);
    cursor = chapter.endSec;
  }
  if (cursor < durationSec) {
    const tailLength = durationSec - cursor;
    const prev = spans[spans.length - 1];
    if (prev && tailLength < MIN_SEGMENT_SEC) {
      prev.endSec = durationSec;
    } else {
      spans.push({ title: 'Outro', startSec: cursor, endSec: durationSec });
    }
  }
  return spans;
}

/** Splits a span into equal parts when it is longer than `maxSegmentSec`. */
function subdivide(span: Span, maxSegmentSec: number): Span[] {
  const length = span.endSec - span.startSec;
  if (length <= maxSegmentSec) {
    return [span];
  }

  const parts = Math.ceil(length / maxSegmentSec);
  const partLength = length / parts;
  const result: Span[] = [];
  for (let part = 0; part < parts; part++) {
    result.push({
      title: `${span.title} (Part ${part + 1}/${parts})`,
      startSec: span.startSec + part * partLength,
      endSec: part === parts - 1 ? span.endSec : span.startSec + (part + 1) * partLength
    });
  }
  return result;
}
