import type { ReelSegment, RelevanceTag, TranscriptCue, YouTubeChapter } from '../types.js';
import { applyOverlap, clamp, numberOr, resolveOverlap } from './shared.js';

export interface TopicReelOptions {
  videoId: string;
  durationSec: number;
  cues?: TranscriptCue[];
  chapters?: YouTubeChapter[];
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

interface TopicPiece {
  startSec: number;
  endSec: number;
  title: string;
  summary?: string;
  relevance: RelevanceTag;
}

const DEFAULT_TARGET_SEC = 120;
const DEFAULT_MIN_SEC = 30;
const DEFAULT_MAX_SEC = 240;
const COHESION_WINDOW_SEC = 45;
const PAUSE_THRESHOLD_SEC = 1.0;

const STOPWORDS = new Set([
  'a', 'about', 'actually', 'after', 'again', 'all', 'also', 'am', 'an', 'and', 'any', 'are', 'as',
  'at', 'back', 'be', 'because', 'been', 'before', 'being', 'between', 'both', 'but', 'by', 'can',
  'come', 'could', 'did', 'do', 'does', 'doing', 'done', 'down', 'each', 'even', 'for', 'from',
  'get', 'getting', 'give', 'go', 'going', 'gonna', 'got', 'had', 'has', 'have', 'having', 'he',
  'her', 'here', 'hers', 'him', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'just',
  'kind', 'know', 'let', 'lets', 'like', 'little', 'look', 'lot', 'make', 'many', 'may', 'me',
  'mean', 'might', 'more', 'most', 'much', 'must', 'my', 'need', 'new', 'no', 'not', 'now', 'of',
  'off', 'oh', 'ok', 'okay', 'on', 'one', 'only', 'or', 'other', 'our', 'out', 'over', 'own',
  'part', 'people', 'really', 'right', 'said', 'same', 'say', 'saying', 'see', 'she', 'should',
  'so', 'some', 'something', 'still', 'such', 'sure', 'take', 'than', 'that', 'thats', 'the',
  'their', 'them', 'then', 'there', 'these', 'they', 'thing', 'things', 'think', 'this', 'those',
  'through', 'time', 'to', 'too', 'two', 'uh', 'um', 'under', 'up', 'us', 'use', 'very', 'want',
  'was', 'way', 'we', 'well', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'why',
  'will', 'with', 'would', 'yeah', 'yes', 'you', 'your', 'youre', 'ive', 'dont', 'didnt', 'cant',
  'wont', 'isnt', 'arent', 'theres', 'heres', 'weve', 'theyre', 'hes', 'shes'
]);

const DISCOURSE_SHIFT_PATTERN =
  /^(?:so\s+now|now\s+let'?s|next\b|let'?s\s+move\s+on|moving\s+on|step\s+\d+|the\s+next|first\b|second\b|third\b|finally\b|in\s+summary|to\s+summarize|okay\s+so|alright\s+so|all\s+right\s+so|another\s+(?:way|thing|example|question)|here'?s\s+(?:why|how|the\s+trick)|the\s+key\s+(?:idea|insight|trick))/i;

const FILLER_PATTERN =
  /\b(?:sponsor|sponsored|subscribe|patreon|like\s+and\s+subscribe|hit\s+the\s+bell|merch|welcome\s+back|thanks\s+for\s+watching|see\s+you\s+in\s+the\s+next|link\s+in\s+the\s+description|check\s+out\s+our)\b/i;

const EXAMPLE_PATTERN =
  /\b(?:for\s+example|for\s+instance|let'?s\s+try|let\s+me\s+show|here\s+we\s+have|suppose\s+we|imagine\s+(?:you|we|that)|worked\s+example|demo|walkthrough)\b/i;

const SENTENCE_END_PATTERN = /[.?!]["'”’)\]]*$/;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s-]/gu, ' ')
    .split(/\s+/)
    .map((word) => word.replace(/^['-]+|['-]+$/g, ''))
    .filter((word) => word.length >= 3 && !STOPWORDS.has(word) && !/^\d+$/.test(word));
}

function buildTermFreq(cues: readonly CueSpan[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const cue of cues) {
    for (const token of tokenize(cue.text)) {
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
  }
  return counts;
}

function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [term, count] of a) {
    normA += count * count;
    const other = b.get(term);
    if (other !== undefined) {
      dot += count * other;
    }
  }
  for (const count of b.values()) {
    normB += count * count;
  }
  if (normA === 0 || normB === 0) {
    return 0;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function normalizeCues(cues: readonly TranscriptCue[], durationSec: number): CueSpan[] {
  return cues
    .filter((cue) => Number.isFinite(cue.startSec) && Number.isFinite(cue.durationSec))
    .filter((cue) => cue.startSec < durationSec)
    .map((cue) => {
      const startSec = Math.max(0, cue.startSec);
      const endSec = Math.min(durationSec, startSec + Math.max(0, cue.durationSec));
      return { startSec, endSec, text: cue.text.trim() };
    })
    .filter((cue) => cue.text.length > 0)
    .sort((a, b) => a.startSec - b.startSec);
}

function normalizeChapters(chapters: readonly YouTubeChapter[], durationSec: number): YouTubeChapter[] {
  const sorted = chapters
    .filter((c) => Number.isFinite(c.startSec) && Number.isFinite(c.endSec))
    .map((c) => ({
      title: String(c.title ?? '').trim(),
      startSec: clamp(c.startSec, 0, durationSec),
      endSec: clamp(c.endSec, 0, durationSec)
    }))
    .filter((c) => c.endSec > c.startSec)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

  const spans: YouTubeChapter[] = [];
  let cursor = 0;
  for (const chapter of sorted) {
    const startSec = Math.max(cursor, chapter.startSec);
    if (chapter.endSec <= startSec) continue;
    if (startSec > cursor) {
      spans.push({
        title: cursor === 0 ? 'Intro' : 'Interlude',
        startSec: cursor,
        endSec: startSec
      });
    }
    spans.push({
      title: chapter.title || `Topic ${spans.length + 1}`,
      startSec,
      endSec: chapter.endSec
    });
    cursor = chapter.endSec;
  }

  if (spans.length > 0 && cursor < durationSec) {
    const tail = durationSec - cursor;
    const prev = spans[spans.length - 1]!;
    if (tail < 15) {
      prev.endSec = durationSec;
    } else {
      spans.push({ title: 'Outro', startSec: cursor, endSec: durationSec });
    }
  }

  return spans;
}

/** Computes a topic-shift score for each cue index inside a span in O(n) via sliding windows. */
function scoreCueBoundaries(cues: readonly CueSpan[]): number[] {
  const n = cues.length;
  if (n <= 1) return cues.map(() => 0);

  const tokensByCue = cues.map((cue) => tokenize(cue.text));
  const leftCounts = new Map<string, number>();
  const rightCounts = new Map<string, number>();

  const addTokens = (map: Map<string, number>, tokens: readonly string[]) => {
    for (const token of tokens) {
      map.set(token, (map.get(token) ?? 0) + 1);
    }
  };
  const removeTokens = (map: Map<string, number>, tokens: readonly string[]) => {
    for (const token of tokens) {
      const next = (map.get(token) ?? 0) - 1;
      if (next <= 0) map.delete(token);
      else map.set(token, next);
    }
  };

  const similarities: number[] = new Array<number>(n).fill(1);
  let leftStart = 0;
  let rightEnd = 0;

  for (let i = 1; i < n; i += 1) {
    const t = cues[i]!.startSec;
    addTokens(leftCounts, tokensByCue[i - 1]!);
    while (leftStart < i && cues[leftStart]!.startSec < t - COHESION_WINDOW_SEC) {
      removeTokens(leftCounts, tokensByCue[leftStart]!);
      leftStart += 1;
    }
    if (rightEnd < i) {
      rightCounts.clear();
      rightEnd = i;
    } else if (i > 1) {
      removeTokens(rightCounts, tokensByCue[i - 1]!);
    }
    while (rightEnd < n && cues[rightEnd]!.startSec <= t + COHESION_WINDOW_SEC) {
      addTokens(rightCounts, tokensByCue[rightEnd]!);
      rightEnd += 1;
    }
    similarities[i] = cosineSimilarity(leftCounts, rightCounts);
  }

  // Convert similarity valleys to depth scores normalized to [0, 1].
  const depths: number[] = new Array<number>(n).fill(0);
  let maxDepth = 0;
  for (let i = 1; i < n; i += 1) {
    const valley = similarities[i] ?? 0;
    let leftPeak = valley;
    for (let l = i - 1; l >= 1 && i - l <= 6; l -= 1) {
      if ((similarities[l] ?? 0) >= leftPeak) leftPeak = similarities[l] ?? 0;
      else break;
    }
    let rightPeak = valley;
    for (let r = i + 1; r < n && r - i <= 6; r += 1) {
      if ((similarities[r] ?? 0) >= rightPeak) rightPeak = similarities[r] ?? 0;
      else break;
    }
    const depth = Math.max(0, leftPeak - valley) + Math.max(0, rightPeak - valley);
    depths[i] = depth;
    if (depth > maxDepth) maxDepth = depth;
  }

  return cues.map((cue, index) => {
    if (index === 0) return 0;
    const prev = cues[index - 1]!;
    let score = maxDepth > 0 ? (depths[index] ?? 0) / maxDepth : 0;

    if (DISCOURSE_SHIFT_PATTERN.test(cue.text)) {
      score += 0.45;
    }
    const gap = cue.startSec - prev.endSec;
    if (gap >= PAUSE_THRESHOLD_SEC) {
      score += 0.25;
    }
    if (SENTENCE_END_PATTERN.test(prev.text)) {
      score += 0.2;
    }
    return score;
  });
}

/**
 * Picks variable-length topic boundaries inside `[spanStart, spanEnd]` via dynamic programming.
 * Maximizes cumulative boundary shift scores while preferring segments near `targetSec`
 * within `[minSec, maxSec]`.
 */
function chooseTopicCuts(
  spanStart: number,
  spanEnd: number,
  cues: readonly CueSpan[],
  minSec: number,
  maxSec: number,
  targetSec: number
): number[] {
  const length = spanEnd - spanStart;
  if (length <= maxSec) {
    return [spanStart, spanEnd];
  }

  // Candidate cut points: start, internal cue starts, end.
  const scores = scoreCueBoundaries(cues);
  const points: Array<{ timeSec: number; score: number }> = [{ timeSec: spanStart, score: 0 }];
  for (let i = 0; i < cues.length; i += 1) {
    const t = cues[i]!.startSec;
    if (t > spanStart + 1 && t < spanEnd - 1) {
      const prevPoint = points[points.length - 1]!;
      if (t - prevPoint.timeSec >= 2) {
        points.push({ timeSec: t, score: scores[i] ?? 0 });
      }
    }
  }
  points.push({ timeSec: spanEnd, score: 0 });

  // Fall back to even cuts if captions are too sparse to form valid intervals.
  if (points.length <= 2) {
    const parts = Math.max(1, Math.round(length / targetSec));
    const step = length / parts;
    const cuts = [spanStart];
    for (let k = 1; k < parts; k += 1) {
      cuts.push(spanStart + k * step);
    }
    cuts.push(spanEnd);
    return cuts;
  }

  const m = points.length;
  const dp = new Array<number>(m).fill(-Infinity);
  const parent = new Array<number>(m).fill(-1);
  dp[0] = 0;

  const lengthPenaltyWeight = 0.008;

  for (let j = 1; j < m; j += 1) {
    const endTime = points[j]!.timeSec;
    for (let i = j - 1; i >= 0; i -= 1) {
      if (dp[i] === -Infinity) continue;
      const segLen = endTime - points[i]!.timeSec;
      if (segLen < minSec && j < m - 1) continue;
      if (segLen > maxSec) break;
      const effectivePenalty =
        lengthPenaltyWeight * Math.abs(segLen - targetSec) +
        (segLen < minSec ? 0.8 : 0);
      const candidate = dp[i]! + points[j]!.score - effectivePenalty;
      if (candidate > dp[j]!) {
        dp[j] = candidate;
        parent[j] = i;
      }
    }

    // If no strictly-bounded predecessor reached `j`, allow the closest reachable predecessor.
    if (dp[j] === -Infinity) {
      for (let i = j - 1; i >= 0; i -= 1) {
        if (dp[i] === -Infinity) continue;
        const segLen = endTime - points[i]!.timeSec;
        const candidate = dp[i]! + points[j]!.score - lengthPenaltyWeight * Math.abs(segLen - targetSec) - 2;
        if (candidate > dp[j]!) {
          dp[j] = candidate;
          parent[j] = i;
        }
      }
    }
  }

  const cuts: number[] = [];
  let cursor = m - 1;
  while (cursor >= 0) {
    cuts.push(points[cursor]!.timeSec);
    cursor = parent[cursor]!;
  }
  cuts.reverse();
  if (cuts[0] !== spanStart) cuts[0] = spanStart;
  if (cuts[cuts.length - 1] !== spanEnd) cuts[cuts.length - 1] = spanEnd;
  return cuts;
}

function classifyRelevance(text: string, startSec: number, durationSec: number): RelevanceTag {
  if (FILLER_PATTERN.test(text)) {
    return 'filler';
  }
  if (EXAMPLE_PATTERN.test(text)) {
    return 'example';
  }
  if (startSec < 25 && /\b(?:welcome|hello\s+everyone|hey\s+guys|today\s+we'?re\s+going\s+to)\b/i.test(text)) {
    return 'filler';
  }
  if (durationSec > 60 && startSec >= durationSec - 25 && /\b(?:thank|subscribe|next\s+video|bye)\b/i.test(text)) {
    return 'filler';
  }
  return 'core';
}

function capitalize(word: string): string {
  return word.length === 0 ? word : `${word[0]!.toUpperCase()}${word.slice(1)}`;
}

function extractTopicTitle(
  cues: readonly CueSpan[],
  docFreq: Map<string, number>,
  totalSegments: number,
  fallbackIndex: number,
  chapterTitle?: string,
  subPart?: { index: number; total: number }
): string {
  const tf = buildTermFreq(cues);
  const scored = Array.from(tf.entries())
    .map(([term, freq]) => {
      const df = docFreq.get(term) ?? 1;
      const idf = Math.log(1 + totalSegments / (1 + df));
      return { term, score: freq * (0.5 + idf) };
    })
    .sort((a, b) => b.score - a.score);

  const keywords = scored.slice(0, 3).map((item) => capitalize(item.term));

  if (chapterTitle) {
    if (!subPart || subPart.total <= 1) {
      return chapterTitle;
    }
    if (keywords.length >= 2) {
      return `${chapterTitle}: ${keywords.slice(0, 2).join(' & ')}`;
    }
    return `${chapterTitle} (${subPart.index + 1}/${subPart.total})`;
  }

  if (keywords.length >= 2) {
    return keywords.join(' · ');
  }
  if (keywords.length === 1) {
    return keywords[0]!;
  }
  return `Concept ${fallbackIndex + 1}`;
}

function extractSummary(cues: readonly CueSpan[]): string | undefined {
  const joined = cues.map((cue) => cue.text).join(' ').replace(/\s+/g, ' ').trim();
  if (!joined) return undefined;

  const sentences = joined
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20);

  if (sentences.length > 0) {
    let best = sentences[0]!;
    let bestScore = -1;
    for (const sentence of sentences) {
      const words = tokenize(sentence);
      const lengthFactor = sentence.length <= 140 ? 1 : 140 / sentence.length;
      const score = words.length * lengthFactor;
      if (score > bestScore) {
        bestScore = score;
        best = sentence;
      }
    }
    return best.length > 150 ? `${best.slice(0, 147).trimEnd()}...` : best;
  }

  return joined.length > 140 ? `${joined.slice(0, 137).trimEnd()}...` : joined;
}

/**
 * Generates variable-length topic/concept reels locally without an API key.
 * Uses YouTube chapters as hard topic boundaries and TextTiling lexical cohesion,
 * discourse markers, and pauses to detect concept shifts inside long sections.
 */
export function generateTopicReels(options: TopicReelOptions): ReelSegment[] {
  const { videoId, durationSec, overlapSec } = options;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return [];
  }

  const targetSec = clamp(numberOr(options.targetSegmentSec, DEFAULT_TARGET_SEC), 20, 600);
  const minSec = Math.min(
    targetSec,
    Math.max(15, numberOr(options.minSegmentSec, Math.min(DEFAULT_MIN_SEC, Math.round(targetSec * 0.5))))
  );
  const maxSec = Math.max(
    targetSec,
    numberOr(options.maxSegmentSec, Math.max(DEFAULT_MAX_SEC, Math.round(targetSec * 1.8)))
  );
  const overlap = resolveOverlap(overlapSec, targetSec);

  const cues = normalizeCues(options.cues ?? [], durationSec);
  const chapters = normalizeChapters(options.chapters ?? [], durationSec);

  const macroSpans: Array<{ startSec: number; endSec: number; chapterTitle?: string }> =
    chapters.length > 0
      ? chapters.map((c) => ({ startSec: c.startSec, endSec: c.endSec, chapterTitle: c.title }))
      : [{ startSec: 0, endSec: durationSec }];

  const rawPieces: Array<{
    startSec: number;
    endSec: number;
    cues: CueSpan[];
    chapterTitle?: string;
    subPart?: { index: number; total: number };
  }> = [];

  for (const span of macroSpans) {
    const spanCues = cues.filter((c) => c.startSec >= span.startSec && c.startSec < span.endSec);
    const cuts = chooseTopicCuts(span.startSec, span.endSec, spanCues, minSec, maxSec, targetSec);
    const total = Math.max(1, cuts.length - 1);

    for (let k = 0; k < total; k += 1) {
      const startSec = cuts[k]!;
      const endSec = cuts[k + 1]!;
      if (endSec <= startSec) continue;
      const pieceCues = spanCues.filter((c) => c.startSec >= startSec && c.startSec < endSec);
      rawPieces.push({
        startSec,
        endSec,
        cues: pieceCues,
        chapterTitle: span.chapterTitle,
        subPart: { index: k, total }
      });
    }
  }

  // Build document frequency across all topic pieces for sharper TF-IDF concept labels.
  const docFreq = new Map<string, number>();
  for (const piece of rawPieces) {
    const uniqueTerms = new Set(piece.cues.flatMap((c) => tokenize(c.text)));
    for (const term of uniqueTerms) {
      docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
    }
  }

  const pieces: TopicPiece[] = rawPieces.map((piece, index) => {
    const joinedText = piece.cues.map((c) => c.text).join(' ');
    return {
      startSec: piece.startSec,
      endSec: piece.endSec,
      title: extractTopicTitle(
        piece.cues,
        docFreq,
        rawPieces.length,
        index,
        piece.chapterTitle,
        piece.subPart
      ),
      summary: extractSummary(piece.cues),
      relevance: classifyRelevance(joinedText, piece.startSec, durationSec)
    };
  });

  return pieces.map((piece, index) => {
    const segment: ReelSegment = {
      id: `${videoId}-topic-${index}`,
      videoId,
      index,
      startSec: applyOverlap(piece.startSec, index, overlap),
      endSec: piece.endSec,
      title: piece.title,
      relevance: piece.relevance,
      source: 'topic-local'
    };
    if (piece.summary) {
      segment.summary = piece.summary;
    }
    return segment;
  });
}
