import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import type {
  AIProviderConfig,
  RelevanceTag,
  ReelSegment,
  TranscriptCue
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
const DEFAULT_TARGET_SEGMENT_SEC = 60;
const MAX_BODY_BYTES = 1_000_000;
const MAX_CUES = 5_000;
const MAX_CHUNKS = 20;
const MAX_TITLE_CHARS = 300;
const PROVIDERS = ['none', 'gemini', 'openai-compatible', 'ollama'] as const;
const RELEVANCE_TAGS: readonly RelevanceTag[] = ['core', 'example', 'filler'];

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
 * Groups cues into chunks. A chunk ends before a cue whose end would pass
 * `maxChunkSec` after the chunk start. A single cue longer than the limit
 * still forms its own chunk.
 */
export function chunkCues(cues: TranscriptCue[], maxChunkSec = MAX_CHUNK_SEC): TranscriptCue[][] {
  const sorted = [...cues].sort((a, b) => a.startSec - b.startSec);
  const chunks: TranscriptCue[][] = [];
  let current: TranscriptCue[] = [];
  let chunkStart = 0;

  for (const cue of sorted) {
    const cueEnd = cue.startSec + cue.durationSec;
    if (current.length > 0 && cueEnd - chunkStart > maxChunkSec) {
      chunks.push(current);
      current = [];
    }
    if (current.length === 0) chunkStart = cue.startSec;
    current.push(cue);
  }

  if (current.length > 0) chunks.push(current);
  return chunks;
}

function formatTimestamp(seconds: number): string {
  return `${seconds.toFixed(1)}`;
}

function buildSegmentPrompt(
  chunk: TranscriptCue[],
  request: Pick<AnalyzeRequest, 'videoTitle' | 'targetSegmentSec'>
): string {
  const windowStart = chunk[0]?.startSec ?? 0;
  const last = chunk[chunk.length - 1];
  const windowEnd = last ? last.startSec + last.durationSec : windowStart;
  const transcript = chunk
    .map((cue) => `[${formatTimestamp(cue.startSec)}] ${cue.text}`)
    .join('\n');

  return [
    'You split a tutorial transcript into short, non-overlapping study reels.',
    `Video title: ${request.videoTitle ?? 'unknown'}`,
    `Target reel length: about ${request.targetSegmentSec} seconds.`,
    `Use only times between ${formatTimestamp(windowStart)} and ${formatTimestamp(windowEnd)} seconds.`,
    'Return ONLY a JSON array. Each item must be an object with:',
    '- "startSec": number, start time in seconds',
    '- "endSec": number, end time in seconds, greater than startSec',
    '- "title": short string',
    '- "summary": one short sentence',
    '- "relevance": one of "core", "example", "filler"',
    'Mark small talk, greetings, sponsor messages and repeated remarks as "filler".',
    '',
    'Transcript (format: [seconds] text):',
    transcript
  ].join('\n');
}

function stripCodeFence(text: string): string {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
  return fenced?.[1]?.trim() ?? text.trim();
}

/** Thrown when the AI reply cannot be read as a JSON array. */
export class AIResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AIResponseError';
  }
}

/** Reads a JSON array from an AI reply. Accepts bare arrays, code fences, or an object holding an array. */
export function parseSegmentArray(raw: string): unknown[] {
  const text = stripCodeFence(raw);

  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    const start = text.indexOf('[');
    const end = text.lastIndexOf(']');
    if (start === -1 || end <= start) {
      throw new AIResponseError('AI response did not contain a JSON array.');
    }
    try {
      parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
    } catch {
      throw new AIResponseError('AI response contained invalid JSON.');
    }
  }

  if (Array.isArray(parsed)) return parsed;
  if (isRecord(parsed)) {
    const nested = Object.values(parsed).find((value) => Array.isArray(value));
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

/** Validates one AI segment. Returns null when the item cannot be used. */
function normalizeSegment(item: unknown, maxEndSec: number): SegmentDraft | null {
  if (!isRecord(item)) return null;
  if (!isFiniteNumber(item.startSec) || !isFiniteNumber(item.endSec)) return null;
  if (typeof item.title !== 'string' || item.title.trim() === '') return null;

  const startSec = Math.max(0, item.startSec);
  const endSec = Math.min(item.endSec, maxEndSec);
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

  for (const chunk of chunks) {
    const prompt = buildSegmentPrompt(chunk, request);
    const raw = await callAIProvider(prompt, request.aiConfig, fetchImpl);
    for (const item of parseSegmentArray(raw)) {
      const draft = normalizeSegment(item, maxEndSec);
      if (draft) drafts.push(draft);
    }
  }

  drafts.sort((a, b) => a.startSec - b.startSec);

  return drafts.map((draft, index) => ({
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
