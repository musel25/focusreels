import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import {
  generateTopicReels,
  type AIProviderConfig,
  type RelevanceTag,
  type ReelSegment,
  type TranscriptCue
} from '@focusreels/core';
import { AIConfigError, callAIProvider, resolveAIProviderConfig } from './ai-proxy';
import { extractVideoId, fetchYouTubeVideoData, type YouTubeVideoData } from './youtube';

export interface AppDependencies {
  fetchImpl?: typeof fetch;
  cacheTtlMs?: number;
}

const DEFAULT_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const MAX_CHUNK_SEC = 600;
const MAX_CHUNK_CHARS = 10_000;
const DEFAULT_TARGET_SEGMENT_SEC = 120;
const MAX_BODY_BYTES = 1_000_000;
const MAX_CUES = 5_000;
const MAX_CHUNKS = 20;
const MAX_TITLE_CHARS = 300;
const PROVIDERS = ['none', 'gemini', 'openai-compatible', 'ollama'] as const;
const RELEVANCE_TAGS: readonly RelevanceTag[] = ['core', 'example', 'filler'];

const TOPIC_SEGMENTS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    segments: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          fromCue: { type: 'integer' },
          toCue: { type: 'integer' },
          title: { type: 'string' },
          summary: { type: 'string' },
          relevance: { type: 'string', enum: ['core', 'example', 'filler'] }
        },
        required: ['fromCue', 'toCue', 'title', 'summary', 'relevance']
      }
    }
  },
  required: ['segments']
};

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/** Small in-memory cache. Entries expire after ttlMs. A ttlMs of 0 disables caching. */
function createTtlCache<T>(ttlMs: number, maxEntries = MAX_CACHE_ENTRIES) {
  const entries = new Map<string, CacheEntry<T>>();

  return {
    get(key: string): T | undefined {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (Date.now() >= entry.expiresAt) {
        entries.delete(key);
        return undefined;
      }
      return entry.value;
    },
    set(key: string, value: T): void {
      if (ttlMs <= 0) return;
      const now = Date.now();
      for (const [entryKey, entry] of entries) {
        if (now >= entry.expiresAt) entries.delete(entryKey);
      }
      if (entries.has(key)) {
        entries.delete(key);
      } else if (entries.size >= maxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey !== undefined) {
          entries.delete(oldestKey);
        }
      }
      entries.set(key, { value, expiresAt: now + ttlMs });
    }
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

interface AnalyzeRequest {
  videoId: string;
  videoTitle: string | undefined;
  durationSec: number;
  cues: TranscriptCue[];
  targetSegmentSec: number;
  aiConfig: AIProviderConfig;
}

function parseCue(value: unknown): TranscriptCue | null {
  if (!isRecord(value)) return null;
  if (!isFiniteNumber(value.startSec) || value.startSec < 0) return null;
  if (!isFiniteNumber(value.durationSec) || value.durationSec < 0) return null;
  if (typeof value.text !== 'string') return null;
  return { startSec: value.startSec, durationSec: value.durationSec, text: value.text };
}

function parseAIConfig(value: unknown): ParseResult<AIProviderConfig> {
  if (!isRecord(value)) return { ok: false, error: 'aiConfig is required.' };
  if (typeof value.provider !== 'string' || !(PROVIDERS as readonly string[]).includes(value.provider)) {
    return { ok: false, error: `aiConfig.provider must be one of: ${PROVIDERS.join(', ')}.` };
  }

  const config: AIProviderConfig = { provider: value.provider as AIProviderConfig['provider'] };
  for (const field of ['baseUrl', 'model', 'apiKey'] as const) {
    const fieldValue = value[field];
    if (fieldValue === undefined || fieldValue === null) continue;
    if (typeof fieldValue !== 'string') {
      return { ok: false, error: `aiConfig.${field} must be a string when provided.` };
    }
    config[field] = fieldValue;
  }
  return { ok: true, value: config };
}

function parseAnalyzeRequest(body: unknown): ParseResult<AnalyzeRequest> {
  if (!isRecord(body)) return { ok: false, error: 'Request body must be a JSON object.' };

  if (typeof body.videoId !== 'string' || body.videoId.trim() === '') {
    return { ok: false, error: 'videoId is required.' };
  }
  if (body.videoTitle !== undefined && typeof body.videoTitle !== 'string') {
    return { ok: false, error: 'videoTitle must be a string when provided.' };
  }
  if (typeof body.videoTitle === 'string' && body.videoTitle.length > MAX_TITLE_CHARS) {
    return { ok: false, error: `videoTitle must be at most ${MAX_TITLE_CHARS} characters.` };
  }
  if (!isFiniteNumber(body.durationSec) || body.durationSec < 0) {
    return { ok: false, error: 'durationSec must be a non-negative number.' };
  }
  if (!Array.isArray(body.cues) || body.cues.length === 0) {
    return { ok: false, error: 'cues must be a non-empty array.' };
  }
  if (body.cues.length > MAX_CUES) {
    return { ok: false, error: `cues exceeds maximum allowed length of ${MAX_CUES}.` };
  }

  const cues: TranscriptCue[] = [];
  for (const [index, rawCue] of body.cues.entries()) {
    const cue = parseCue(rawCue);
    if (!cue) {
      return {
        ok: false,
        error: `cues[${index}] must have numeric startSec and durationSec and a string text.`
      };
    }
    cues.push(cue);
  }

  if (
    body.targetSegmentSec !== undefined &&
    (!isFiniteNumber(body.targetSegmentSec) || body.targetSegmentSec <= 0)
  ) {
    return { ok: false, error: 'targetSegmentSec must be a positive number when provided.' };
  }

  const aiConfig = parseAIConfig(body.aiConfig);
  if (!aiConfig.ok) return aiConfig;

  return {
    ok: true,
    value: {
      videoId: body.videoId,
      videoTitle: typeof body.videoTitle === 'string' ? body.videoTitle : undefined,
      durationSec: body.durationSec,
      cues,
      targetSegmentSec: isFiniteNumber(body.targetSegmentSec)
        ? body.targetSegmentSec
        : DEFAULT_TARGET_SEGMENT_SEC,
      aiConfig: aiConfig.value
    }
  };
}

/**
 * Groups cues into chunks bounded by both `maxChunkSec` and `maxChunkChars`.
 * A single cue longer than either limit still forms its own chunk.
 */
export function chunkCues(
  cues: TranscriptCue[],
  maxChunkSec = MAX_CHUNK_SEC,
  maxChunkChars = MAX_CHUNK_CHARS
): TranscriptCue[][] {
  const sorted = [...cues].sort((a, b) => a.startSec - b.startSec);
  const chunks: TranscriptCue[][] = [];
  let current: TranscriptCue[] = [];
  let chunkStart = 0;
  let chunkChars = 0;

  for (const cue of sorted) {
    const cueEnd = cue.startSec + cue.durationSec;
    const cueChars = cue.text.length + 18;
    const exceedsDuration = cueEnd - chunkStart > maxChunkSec;
    const exceedsChars = chunkChars + cueChars > maxChunkChars;
    if (current.length > 0 && (exceedsDuration || exceedsChars)) {
      chunks.push(current);
      current = [];
      chunkChars = 0;
    }
    if (current.length === 0) chunkStart = cue.startSec;
    current.push(cue);
    chunkChars += cueChars;
  }

  if (current.length > 0) chunks.push(current);
  return chunks;
}

function formatTimestamp(seconds: number): string {
  return `${seconds.toFixed(1)}`;
}

function buildSegmentPrompt(
  chunk: TranscriptCue[],
  request: Pick<AnalyzeRequest, 'videoTitle' | 'targetSegmentSec'>,
  previousTitle?: string
): string {
  const lastIndex = Math.max(0, chunk.length - 1);
  const transcript = chunk
    .map((cue, index) => `[#${index} ${formatTimestamp(cue.startSec)}s] ${cue.text}`)
    .join('\n');

  const lines = [
    'You split a tutorial transcript into consecutive, variable-length learning topics.',
    `Video title: ${request.videoTitle ?? 'unknown'}`,
    `Preferred pace: roughly ${request.targetSegmentSec} seconds per topic, but NEVER cut in the middle of an explanation. Let each topic run from 30s to 240s as needed to finish one complete concept or understanding.`,
    `Cues are numbered 0 through ${lastIndex}.`,
    'Rules:',
    `1. Segments must be contiguous and non-overlapping: first starts at fromCue=0, each next starts at previous toCue+1, last ends at toCue=${lastIndex}.`,
    '2. Each segment covers one distinct topic, concept, or step.',
    '3. "title": short topic name (max 6 words).',
    '4. "summary": one clear sentence stating what the learner understands after watching this topic.',
    '5. "relevance": "core" (essential concept/step), "example" (worked demo/illustration), or "filler" (greetings, sponsors, small talk, repeated remarks).',
    'Return ONLY a JSON object with shape: {"segments":[{"fromCue":0,"toCue":10,"title":"...","summary":"...","relevance":"core"}]}'
  ];

  if (previousTitle) {
    lines.push(`Previous topic ended on: "${previousTitle}"`);
  }

  lines.push('', 'Transcript:', transcript);
  return lines.join('\n');
}

function stripThinkBlocks(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
}

function stripCodeFence(text: string): string {
  const cleaned = stripThinkBlocks(text);
  const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(cleaned);
  return fenced?.[1]?.trim() ?? cleaned;
}

/** Extracts the first balanced `{...}` or `[...]` JSON slice starting from `openChar`. */
function extractBalancedJson(text: string, openChar: '{' | '['): string | null {
  const closeChar = openChar === '{' ? '}' : ']';
  const start = text.indexOf(openChar);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** Salvages complete JSON objects from a truncated array payload. */
function salvageTruncatedArray(text: string): unknown[] | null {
  const start = text.indexOf('[');
  if (start === -1) return null;
  const items: unknown[] = [];
  let inString = false;
  let escaped = false;
  let objDepth = 0;
  let objStart = -1;

  for (let i = start + 1; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') {
      if (objDepth === 0) objStart = i;
      objDepth += 1;
    } else if (ch === '}') {
      objDepth -= 1;
      if (objDepth === 0 && objStart !== -1) {
        try {
          items.push(JSON.parse(text.slice(objStart, i + 1)) as unknown);
        } catch {
          // Skip malformed object.
        }
        objStart = -1;
      }
    }
  }
  return items.length > 0 ? items : null;
}

/** Thrown when the AI reply cannot be read as a JSON array. */
export class AIResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AIResponseError';
  }
}

/** Reads a JSON array from an AI reply. Strips `<think>` blocks, fences, or prose, and salvages truncated arrays. */
export function parseSegmentArray(raw: string): unknown[] {
  const text = stripCodeFence(raw);

  const tryParse = (candidate: string | null): unknown => {
    if (!candidate) return undefined;
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      return undefined;
    }
  };

  let parsed = tryParse(text);
  if (parsed === undefined) {
    const objFirst = text.indexOf('{');
    const arrFirst = text.indexOf('[');
    const order: Array<'{' | '['> =
      objFirst !== -1 && (arrFirst === -1 || objFirst < arrFirst) ? ['{', '['] : ['[', '{'];
    for (const opener of order) {
      parsed = tryParse(extractBalancedJson(text, opener));
      if (parsed !== undefined) break;
    }
  }

  if (parsed === undefined) {
    const salvaged = salvageTruncatedArray(text);
    if (salvaged) return salvaged;
    throw new AIResponseError('AI response did not contain a JSON array.');
  }

  if (Array.isArray(parsed)) return parsed;
  if (isRecord(parsed)) {
    const nested = Array.isArray(parsed.segments)
      ? parsed.segments
      : Object.values(parsed).find((value) => Array.isArray(value));
    if (Array.isArray(nested)) return nested;
  }
  throw new AIResponseError('AI response did not contain a JSON array.');
}

interface SegmentDraft {
  startSec: number;
  endSec: number;
  title: string;
  summary: string | undefined;
  relevance: RelevanceTag;
}

/** Validates one AI segment (either cue-indexed `fromCue/toCue` or `startSec/endSec`). */
function normalizeSegment(
  item: unknown,
  chunk: TranscriptCue[],
  maxEndSec: number
): SegmentDraft | null {
  if (!isRecord(item)) return null;
  if (typeof item.title !== 'string' || item.title.trim() === '') return null;

  let rawStart: number | undefined;
  let rawEnd: number | undefined;

  if (
    isFiniteNumber(item.fromCue) &&
    isFiniteNumber(item.toCue) &&
    chunk.length > 0
  ) {
    const fromIdx = Math.min(chunk.length - 1, Math.max(0, Math.round(item.fromCue)));
    const toIdx = Math.min(chunk.length - 1, Math.max(fromIdx, Math.round(item.toCue)));
    const firstCue = chunk[fromIdx]!;
    const lastCue = chunk[toIdx]!;
    const nextCue = chunk[toIdx + 1];
    rawStart = firstCue.startSec;
    rawEnd = nextCue
      ? Math.max(lastCue.startSec + lastCue.durationSec, nextCue.startSec)
      : lastCue.startSec + Math.max(1, lastCue.durationSec);
  } else if (isFiniteNumber(item.startSec) && isFiniteNumber(item.endSec)) {
    rawStart = item.startSec;
    rawEnd = item.endSec;
  } else {
    return null;
  }

  const startSec = Math.max(0, rawStart);
  const endSec = Math.min(rawEnd, maxEndSec);
  if (endSec <= startSec) return null;

  const relevance = RELEVANCE_TAGS.find((tag) => tag === item.relevance) ?? 'example';
  const summary = typeof item.summary === 'string' ? item.summary.trim() : undefined;

  return {
    startSec,
    endSec,
    title: item.title.trim(),
    summary: summary || undefined,
    relevance
  };
}

/** Repairs overlapping boundaries between consecutive drafts while preserving order. */
function repairDraftSeams(drafts: SegmentDraft[]): SegmentDraft[] {
  const sorted = [...drafts].sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  const repaired: SegmentDraft[] = [];

  for (const draft of sorted) {
    const prev = repaired[repaired.length - 1];
    if (!prev) {
      repaired.push({ ...draft });
      continue;
    }
    const startSec = Math.max(draft.startSec, prev.endSec);
    if (draft.endSec <= startSec) {
      continue;
    }
    repaired.push({ ...draft, startSec });
  }
  return repaired;
}

async function analyzeTranscript(
  request: AnalyzeRequest,
  fetchImpl: typeof fetch
): Promise<ReelSegment[]> {
  const maxEndSec = request.cues.reduce(
    (max, cue) => Math.max(max, cue.startSec + cue.durationSec),
    request.durationSec
  );
  const chunks = chunkCues(request.cues);
  const drafts: SegmentDraft[] = [];
  let previousTitle: string | undefined;

  for (const chunk of chunks) {
    const prompt = buildSegmentPrompt(chunk, request, previousTitle);
    const raw = await callAIProvider(prompt, request.aiConfig, fetchImpl, {
      responseSchema: TOPIC_SEGMENTS_SCHEMA
    });
    const chunkDrafts: SegmentDraft[] = [];
    for (const item of parseSegmentArray(raw)) {
      const draft = normalizeSegment(item, chunk, maxEndSec);
      if (draft) chunkDrafts.push(draft);
    }
    if (chunkDrafts.length > 0) {
      chunkDrafts.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
      const lastDraft = chunkDrafts[chunkDrafts.length - 1]!;
      const lastCue = chunk[chunk.length - 1];
      const chunkEnd = lastCue ? Math.min(maxEndSec, lastCue.startSec + lastCue.durationSec) : lastDraft.endSec;
      if (chunkEnd - lastDraft.endSec >= 30) {
        const tailStart = lastDraft.endSec;
        const tailCues = chunk
          .filter((cue) => cue.startSec >= tailStart)
          .map((cue) => ({ ...cue, startSec: Math.max(0, cue.startSec - tailStart) }));
        const tailReels = generateTopicReels({
          videoId: request.videoId,
          durationSec: chunkEnd - tailStart,
          cues: tailCues,
          targetSegmentSec: request.targetSegmentSec
        });
        for (const reel of tailReels) {
          chunkDrafts.push({
            startSec: tailStart + reel.startSec,
            endSec: Math.min(maxEndSec, tailStart + reel.endSec),
            title: reel.title,
            summary: reel.summary,
            relevance: reel.relevance
          });
        }
      }
      previousTitle = chunkDrafts[chunkDrafts.length - 1]!.title;
      drafts.push(...chunkDrafts);
    }
  }

  const repaired = repairDraftSeams(drafts);

  return repaired.map((draft, index) => ({
    id: `${request.videoId}-${index}`,
    videoId: request.videoId,
    index,
    startSec: draft.startSec,
    endSec: draft.endSec,
    title: draft.title,
    summary: draft.summary,
    relevance: draft.relevance,
    source: 'ai'
  }));
}

function createAnalysisCacheKey(request: AnalyzeRequest): string {
  const cueDigest = createHash('sha256')
    .update(JSON.stringify(request.cues))
    .update(String(request.durationSec))
    .digest('hex');
  const { provider, model, baseUrl } = request.aiConfig;
  return [
    request.videoId,
    request.videoTitle ?? '',
    request.targetSegmentSec,
    provider,
    model ?? '',
    baseUrl ?? '',
    cueDigest
  ].join('|');
}

export function createApp(deps: AppDependencies = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const cacheTtlMs = deps.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const videoCache = createTtlCache<YouTubeVideoData>(cacheTtlMs);
  const analysisCache = createTtlCache<ReelSegment[]>(cacheTtlMs);

  const app = new Hono();

  app.onError((_error, c) => c.json({ error: 'Internal server error.' }, 500));
  app.notFound((c) => c.json({ error: 'Not found.' }, 404));

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.get('/api/video', async (c) => {
    const rawUrl = c.req.query('url');
    if (!rawUrl || rawUrl.trim() === '') {
      return c.json({ error: 'Missing url query parameter.' }, 400);
    }

    const videoId = extractVideoId(rawUrl);
    if (!videoId) {
      return c.json({ error: 'Invalid YouTube video URL or ID.' }, 400);
    }

    const cached = videoCache.get(videoId);
    if (cached) {
      return c.json({ ...cached, cached: true });
    }

    try {
      const data = await fetchYouTubeVideoData(videoId, fetchImpl);
      videoCache.set(videoId, data);
      return c.json({ ...data, cached: false });
    } catch (error) {
      return c.json({ error: errorMessage(error, 'Failed to load YouTube video.') }, 502);
    }
  });

  app.post('/api/analyze', async (c) => {
    const contentType = c.req.header('content-type') ?? '';
    if (!contentType.toLowerCase().includes('application/json')) {
      return c.json({ error: 'Content-Type must be application/json.' }, 415);
    }

    const contentLength = Number(c.req.header('content-length') ?? '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return c.json({ error: 'Request body exceeds maximum allowed size.' }, 413);
    }

    let rawText: string;
    try {
      rawText = await c.req.text();
    } catch {
      return c.json({ error: 'Failed to read request body.' }, 400);
    }
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      return c.json({ error: 'Request body exceeds maximum allowed size.' }, 413);
    }

    let body: unknown;
    try {
      body = JSON.parse(rawText);
    } catch {
      return c.json({ error: 'Request body must be valid JSON.' }, 400);
    }

    const parsed = parseAnalyzeRequest(body);
    if (!parsed.ok) {
      return c.json({ error: parsed.error }, 400);
    }
    const request = parsed.value;

    if (chunkCues(request.cues).length > MAX_CHUNKS) {
      return c.json({ error: `Transcript exceeds maximum allowed chunks (${MAX_CHUNKS}).` }, 400);
    }

    try {
      resolveAIProviderConfig(request.aiConfig);
    } catch (error) {
      if (error instanceof AIConfigError) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }

    const cacheKey = createAnalysisCacheKey(request);
    const cachedReels = analysisCache.get(cacheKey);
    if (cachedReels) {
      return c.json({ reels: cachedReels, cached: true });
    }

    try {
      const reels = await analyzeTranscript(request, fetchImpl);
      analysisCache.set(cacheKey, reels);
      return c.json({ reels, cached: false });
    } catch (error) {
      return c.json({ error: errorMessage(error, 'AI analysis failed.') }, 502);
    }
  });

  return app;
}

export default createApp();
