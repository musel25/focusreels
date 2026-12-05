import type { TranscriptCue } from '../types.js';

export interface TranscriptChunk {
  index: number;
  startSec: number;
  endSec: number;
  cues: TranscriptCue[];
  text: string;
}

const DEFAULT_MAX_CHUNK_DURATION_SEC = 600;
const DEFAULT_MAX_CHARS_PER_CHUNK = 12000;

interface CueLine {
  cue: TranscriptCue;
  line: string;
  endSec: number;
}

interface ChunkBuilder {
  startSec: number;
  endSec: number;
  cues: TranscriptCue[];
  lines: string[];
  chars: number;
}

function positiveOrDefault(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function toCueLine(cue: TranscriptCue): CueLine | null {
  if (!Number.isFinite(cue.startSec)) {
    return null;
  }
  const text = cue.text.trim();
  if (text === '') {
    return null;
  }
  const durationSec = Number.isFinite(cue.durationSec) && cue.durationSec > 0 ? cue.durationSec : 0;
  return {
    cue,
    line: `[${Math.floor(cue.startSec)}s] ${text}`,
    endSec: cue.startSec + durationSec
  };
}

function startBuilder(item: CueLine): ChunkBuilder {
  return {
    startSec: item.cue.startSec,
    endSec: item.endSec,
    cues: [item.cue],
    lines: [item.line],
    chars: item.line.length
  };
}

function addToBuilder(builder: ChunkBuilder, item: CueLine): void {
  builder.endSec = Math.max(builder.endSec, item.endSec);
  builder.cues.push(item.cue);
  builder.lines.push(item.line);
  // One newline separates each line in the joined text.
  builder.chars += 1 + item.line.length;
}

function finishBuilder(builder: ChunkBuilder, index: number): TranscriptChunk {
  return {
    index,
    startSec: builder.startSec,
    endSec: builder.endSec,
    cues: builder.cues,
    text: builder.lines.join('\n')
  };
}

/**
 * Groups transcript cues into sequential chunks for AI analysis.
 *
 * Each cue becomes one line in the form `[<floor(startSec)>s] <text>`.
 * A chunk closes before it would exceed either limit. A single cue that is
 * larger than a limit still forms its own chunk, so no cue is lost.
 * Cues with empty text are skipped.
 */
export function chunkTranscriptCues(
  cues: TranscriptCue[],
  options: { maxChunkDurationSec?: number; maxCharsPerChunk?: number } = {}
): TranscriptChunk[] {
  const maxChunkDurationSec = positiveOrDefault(
    options.maxChunkDurationSec,
    DEFAULT_MAX_CHUNK_DURATION_SEC
  );
  const maxCharsPerChunk = positiveOrDefault(options.maxCharsPerChunk, DEFAULT_MAX_CHARS_PER_CHUNK);

  const items: CueLine[] = [];
  for (const cue of cues) {
    const item = toCueLine(cue);
    if (item !== null) {
      items.push(item);
    }
  }
  items.sort((a, b) => a.cue.startSec - b.cue.startSec);

  const chunks: TranscriptChunk[] = [];
  let current: ChunkBuilder | undefined;

  for (const item of items) {
    if (current !== undefined) {
      const nextEndSec = Math.max(current.endSec, item.endSec);
      const nextChars = current.chars + 1 + item.line.length;
      const exceedsDuration = nextEndSec - current.startSec > maxChunkDurationSec;
      const exceedsChars = nextChars > maxCharsPerChunk;
      if (exceedsDuration || exceedsChars) {
        chunks.push(finishBuilder(current, chunks.length));
        current = undefined;
      }
    }

    if (current === undefined) {
      current = startBuilder(item);
    } else {
      addToBuilder(current, item);
    }
  }

  if (current !== undefined) {
    chunks.push(finishBuilder(current, chunks.length));
  }

  return chunks;
}
