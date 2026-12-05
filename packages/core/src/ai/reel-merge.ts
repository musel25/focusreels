import type { ReelSegment, RelevanceTag, SegmentSource } from '../types.js';

/** Length used for fallback reels that cover uncovered gaps. */
const FALLBACK_REEL_SEC = 60;

/** Uncovered gaps shorter than this are left as they are. */
const MIN_UNCOVERED_GAP_SEC = 10;

const RELEVANCE_TAGS: readonly RelevanceTag[] = ['core', 'example', 'filler'];

export interface ParseAIReelsOptions {
  videoId: string;
  chunkStartSec: number;
  chunkEndSec: number;
  startIndex?: number;
}

/** Internal time span. Reel IDs and indexes are added after resolution. */
interface Span {
  startSec: number;
  endSec: number;
  title: string;
  summary?: string;
  relevance: RelevanceTag;
  source: SegmentSource;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeRelevance(value: unknown): RelevanceTag {
  if (typeof value !== 'string') {
    return 'core';
  }
  const tag = value.trim().toLowerCase();
  return RELEVANCE_TAGS.find((candidate) => candidate === tag) ?? 'core';
}

function findBalancedArraySpans(text: string): string[] {
  const spans: string[] = [];
  for (let start = 0; start < text.length; start += 1) {
    if (text[start] !== '[') {
      continue;
    }
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '[') {
        depth += 1;
      } else if (ch === ']') {
        depth -= 1;
        if (depth === 0) {
          spans.push(text.slice(start, i + 1));
          break;
        }
      }
    }
  }
  return spans;
}

function jsonCandidates(rawText: string): string[] {
  const trimmed = rawText.trim();
  const candidates = [trimmed];

  for (const match of trimmed.matchAll(/```[a-zA-Z]*\s*([\s\S]*?)```/g)) {
    const inner = match[1]?.trim();
    if (inner) {
      candidates.push(inner);
    }
  }

  for (const span of findBalancedArraySpans(trimmed)) {
    candidates.push(span);
  }

  return candidates;
}

/** Returns the first candidate that parses as a JSON array, or []. */
function extractJsonArray(rawText: string): unknown[] {
  if (typeof rawText !== 'string') {
    return [];
  }
  for (const candidate of jsonCandidates(rawText)) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Try the next candidate.
    }
  }
  return [];
}

function toSpan(item: unknown, chunkStartSec: number, chunkEndSec: number): Span | null {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) {
    return null;
  }
  const record = item as Record<string, unknown>;

  const rawStart = toFiniteNumber(record.startSec);
  const rawEnd = toFiniteNumber(record.endSec);
  if (rawStart === null || rawEnd === null || rawEnd <= rawStart) {
    return null;
  }

  const startSec = clamp(rawStart, chunkStartSec, chunkEndSec);
  const endSec = clamp(rawEnd, chunkStartSec, chunkEndSec);
  if (endSec <= startSec) {
    return null;
  }

  const title = typeof record.title === 'string' ? record.title.trim() : '';
  const summary = typeof record.summary === 'string' ? record.summary.trim() : '';

  const span: Span = {
    startSec,
    endSec,
    title,
    relevance: normalizeRelevance(record.relevance),
    source: 'ai'
  };
  if (summary) {
    span.summary = summary;
  }
  return span;
}

function compareSpans(a: Span, b: Span): number {
  return a.startSec - b.startSec || a.endSec - b.endSec;
}

/**
 * Keeps spans in order. A span that starts before the previous span ends
 * is moved forward. A span that becomes empty is dropped.
 * The input must already be sorted by start time.
 */
function resolveSequential(spans: Span[], floorSec: number): Span[] {
  const resolved: Span[] = [];
  let cursor = floorSec;
  for (const span of spans) {
    const startSec = Math.max(span.startSec, cursor);
    if (span.endSec <= startSec) {
      continue;
    }
    resolved.push({ ...span, startSec });
    cursor = span.endSec;
  }
  return resolved;
}

function fallbackSpans(fromSec: number, toSec: number): Span[] {
  const gapSec = toSec - fromSec;
  const count = Math.ceil(gapSec / FALLBACK_REEL_SEC);
  const stepSec = gapSec / count;

  const spans: Span[] = [];
  for (let i = 0; i < count; i += 1) {
    const span: Span = {
      startSec: fromSec + i * stepSec,
      endSec: i === count - 1 ? toSec : fromSec + (i + 1) * stepSec,
      title: `Additional section ${i + 1}`,
      relevance: 'core',
      source: 'fixed'
    };
    spans.push(span);
  }
  return spans;
}

/**
 * Fills every uncovered gap of at least MIN_UNCOVERED_GAP_SEC with fallback
 * spans. The fallback spans are tagged as core, so Essential mode keeps them.
 */
function fillUncoveredGaps(spans: Span[], durationSec: number): Span[] {
  const filled: Span[] = [];
  let cursor = 0;

  for (const span of spans) {
    if (span.startSec - cursor >= MIN_UNCOVERED_GAP_SEC) {
      filled.push(...fallbackSpans(cursor, span.startSec));
    }
    filled.push(span);
    cursor = span.endSec;
  }

  if (durationSec - cursor >= MIN_UNCOVERED_GAP_SEC) {
    filled.push(...fallbackSpans(cursor, durationSec));
  }

  return filled;
}

function toReel(span: Span, index: number, videoId: string): ReelSegment {
  const reel: ReelSegment = {
    id: `${videoId}-ai-${index}`,
    videoId,
    index,
    startSec: span.startSec,
    endSec: span.endSec,
    title: span.title || `Reel ${index + 1}`,
    relevance: span.relevance,
    source: span.source
  };
  if (span.summary) {
    reel.summary = span.summary;
  }
  return reel;
}

/**
 * Parses the model answer for one chunk into reels.
 *
 * Accepts a bare JSON array, a fenced block, or a JSON array inside prose.
 * Clamps times to the chunk range and drops invalid or inverted items.
 * Overlaps are resolved in order. Unknown relevance values become 'core'.
 * Never throws. Malformed input returns [].
 */
export function parseAIReelsResponse(
  rawText: string,
  options: ParseAIReelsOptions
): ReelSegment[] {
  const { videoId, chunkStartSec, chunkEndSec } = options;
  const startIndex = options.startIndex ?? 0;

  if (
    !Number.isFinite(chunkStartSec) ||
    !Number.isFinite(chunkEndSec) ||
    chunkEndSec <= chunkStartSec
  ) {
    return [];
  }

  const spans: Span[] = [];
  for (const item of extractJsonArray(rawText)) {
    const span = toSpan(item, chunkStartSec, chunkEndSec);
    if (span !== null) {
      spans.push(span);
    }
  }
  spans.sort(compareSpans);

  return resolveSequential(spans, chunkStartSec).map((span, offset) =>
    toReel(span, startIndex + offset, videoId)
  );
}

/**
 * Combines reels from all chunks into one ordered reel list for a video.
 *
 * Reels are sorted, clamped to [0, durationSec], and overlaps are resolved.
 * Each uncovered gap of at least 10 seconds gets fallback reels, so no
 * content is lost. When durationSec is not a positive number, gap filling
 * is skipped. Reels get IDs `${videoId}-ai-${index}` with indexes 0..N-1.
 */
export function mergeAIReels(
  chunkResults: ReelSegment[][],
  videoId: string,
  durationSec: number
): ReelSegment[] {
  const hasDuration = Number.isFinite(durationSec) && durationSec > 0;

  const spans: Span[] = [];
  for (const reel of chunkResults.flat()) {
    let startSec = reel.startSec;
    let endSec = reel.endSec;
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) {
      continue;
    }
    if (hasDuration) {
      startSec = clamp(startSec, 0, durationSec);
      endSec = clamp(endSec, 0, durationSec);
    }
    if (endSec <= startSec) {
      continue;
    }
    spans.push({ ...reel, startSec, endSec });
  }
  spans.sort(compareSpans);

  const resolved = resolveSequential(spans, 0);
  const complete = hasDuration ? fillUncoveredGaps(resolved, durationSec) : resolved;

  return complete.map((span, index) => toReel(span, index, videoId));
}
