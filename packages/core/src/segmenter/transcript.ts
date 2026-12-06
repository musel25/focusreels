import type { ReelSegment, TranscriptCue } from '../types.js';
import { applyOverlap, clamp, numberOr, resolveOverlap } from './shared.js';

export interface TranscriptReelOptions {
  videoId: string;
  durationSec: number;
  cues: TranscriptCue[];
  targetSegmentSec?: number;
  minSegmentSec?: number;
  maxSegmentSec?: number;
  overlapSec?: number;
}

interface CueSpan {
  startSec: number;
  endSec: number;
  text: string;
}

/** A place where a reel may end. Lower tier is better. */
interface Boundary {
  timeSec: number;
  tier: 0 | 1 | 2;
}

interface Range {
  startSec: number;
  endSec: number;
}

const DEFAULT_TARGET_SEC = 60;
const DEFAULT_MIN_SEC = 25;
const DEFAULT_MAX_SEC = 95;
const PAUSE_THRESHOLD_SEC = 0.5;
const SENTENCE_END_PATTERN = /[.?!]["'”’)\]]*$/;
const TITLE_WORD_COUNT = 8;

const TIER_SENTENCE = 0;
const TIER_PAUSE = 1;
const TIER_CUE = 2;

/**
 * Builds reels whose ends fall on sentence endings or natural pauses.
 * Each cut is searched inside `[minSegmentSec, maxSegmentSec]` and prefers the
 * point closest to `targetSegmentSec`. The result covers `[0, durationSec]`.
 */
export function generateTranscriptAlignedReels(options: TranscriptReelOptions): ReelSegment[] {
  const { videoId, durationSec, overlapSec } = options;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return [];
  }

  const requestedTarget = numberOr(options.targetSegmentSec, DEFAULT_TARGET_SEC);
  const defaultMax =
    requestedTarget > DEFAULT_MAX_SEC ? Math.round(requestedTarget * 1.35) : DEFAULT_MAX_SEC;
  const maxSec = Math.max(1, numberOr(options.maxSegmentSec, defaultMax));
  const minSec = Math.min(Math.max(1, numberOr(options.minSegmentSec, DEFAULT_MIN_SEC)), maxSec);
  const targetSec = clamp(requestedTarget, minSec, maxSec);
  const overlap = resolveOverlap(overlapSec, targetSec);

  const cues = normalizeCues(options.cues, durationSec);
  const boundaries = buildBoundaries(cues, durationSec);
  const ranges = planRanges({ durationSec, minSec, maxSec, targetSec, boundaries });

  return ranges.map((range, index) => ({
    id: `${videoId}-transcript-${index}`,
    videoId,
    index,
    startSec: applyOverlap(range.startSec, index, overlap),
    endSec: range.endSec,
    title: titleForRange(range, cues, index),
    relevance: 'core',
    source: 'transcript'
  }));
}

/** Drops invalid cues, clamps the rest to the video and sorts them by start time. */
function normalizeCues(cues: TranscriptCue[], durationSec: number): CueSpan[] {
  return cues
    .filter((cue) => Number.isFinite(cue.startSec) && Number.isFinite(cue.durationSec))
    .filter((cue) => cue.startSec < durationSec)
    .map((cue) => {
      const startSec = Math.max(0, cue.startSec);
      const endSec = Math.min(durationSec, startSec + Math.max(0, cue.durationSec));
      return { startSec, endSec, text: cue.text };
    })
    .sort((a, b) => a.startSec - b.startSec);
}

/** Finds every cue end that can serve as a reel boundary, with its tier. */
function buildBoundaries(cues: CueSpan[], durationSec: number): Boundary[] {
  return cues
    .map((cue, index): Boundary => {
      const next = cues[index + 1];
      let tier: Boundary['tier'] = TIER_CUE;
      if (SENTENCE_END_PATTERN.test(cue.text.trim())) {
        tier = TIER_SENTENCE;
      } else if (next !== undefined && next.startSec - cue.endSec >= PAUSE_THRESHOLD_SEC) {
        tier = TIER_PAUSE;
      }
      return { timeSec: cue.endSec, tier };
    })
    .filter((boundary) => boundary.timeSec > 0 && boundary.timeSec < durationSec);
}

interface PlanInput {
  durationSec: number;
  minSec: number;
  maxSec: number;
  targetSec: number;
  boundaries: Boundary[];
}

/**
 * Cuts the video into ranges. A cut is made only while the remaining time is
 * longer than `maxSec`, so the final range is never longer than `maxSec`.
 */
function planRanges(input: PlanInput): Range[] {
  const { durationSec, maxSec } = input;
  const ranges: Range[] = [];
  let cursor = 0;

  while (durationSec - cursor > maxSec) {
    const cut = chooseCut(cursor, input);
    ranges.push({ startSec: cursor, endSec: cut });
    cursor = cut;
  }

  ranges.push({ startSec: cursor, endSec: durationSec });
  return ranges;
}

/**
 * Picks the end of a reel that starts at `cursor`.
 * Tries sentence endings first, then pauses, then any cue end. Each tier keeps
 * the candidate closest to the target. Cuts that leave a tail shorter than
 * `minSec` are avoided. With no candidate, the cut is placed at the target.
 */
function chooseCut(cursor: number, input: PlanInput): number {
  const { durationSec, minSec, maxSec, targetSec, boundaries } = input;
  const low = cursor + minSec;
  const high = cursor + maxSec;
  const ideal = cursor + targetSec;

  const candidates = boundaries.filter(
    (boundary) =>
      boundary.timeSec >= low &&
      boundary.timeSec <= high &&
      durationSec - boundary.timeSec >= minSec
  );

  for (const tier of [TIER_SENTENCE, TIER_PAUSE, TIER_CUE] as const) {
    const inTier = candidates.filter((boundary) => boundary.tier === tier);
    const closest = closestTo(ideal, inTier);
    if (closest !== undefined) {
      return closest;
    }
  }

  const latest = Math.min(high, durationSec - minSec);
  return clamp(ideal, low, latest >= low ? latest : high);
}

function closestTo(ideal: number, boundaries: Boundary[]): number | undefined {
  let best: number | undefined;
  for (const boundary of boundaries) {
    if (best === undefined || Math.abs(boundary.timeSec - ideal) < Math.abs(best - ideal)) {
      best = boundary.timeSec;
    }
  }
  return best;
}

/** Uses the first words of the cues in the range as its title. */
function titleForRange(range: Range, cues: CueSpan[], index: number): string {
  const words = cues
    .filter((cue) => cue.startSec >= range.startSec && cue.startSec < range.endSec)
    .map((cue) => cue.text)
    .join(' ')
    .split(/\s+/)
    .filter((word) => word.length > 0);

  if (words.length === 0) {
    return `Part ${index + 1}`;
  }
  const head = words.slice(0, TITLE_WORD_COUNT).join(' ');
  return words.length > TITLE_WORD_COUNT ? `${head}...` : head;
}
