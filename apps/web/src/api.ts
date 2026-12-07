import type {
  AIProviderConfig,
  ReelSegment,
  TranscriptCue,
  VideoMetadata,
  YouTubeChapter
} from '@focusreels/core';

/** Result of `GET /api/video`. */
export interface FetchedVideo {
  metadata: VideoMetadata;
  cues: TranscriptCue[];
  captionsAvailable: boolean;
}

export interface AnalyzeVideoPayload {
  videoId: string;
  videoTitle?: string;
  durationSec: number;
  cues: TranscriptCue[];
  targetSegmentSec: number;
  aiConfig: AIProviderConfig;
}

/** Result of `POST /api/analyze`. */
export interface AnalyzeVideoResult {
  reels: ReelSegment[];
  cached: boolean;
}

const API_BASE = '/api';

/** Calls the global fetch at call time, so test stubs installed later are used. */
const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function textOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/** Reads the `error` field of an API error body. Falls back to `fallback` when it is missing. */
async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (isRecord(body) && typeof body.error === 'string' && body.error.trim() !== '') {
      return body.error;
    }
  } catch {
    // The body is not JSON. Use the fallback message.
  }
  return fallback;
}

function parseChapters(value: unknown): YouTubeChapter[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const chapters: YouTubeChapter[] = [];
  for (const item of value) {
    if (isRecord(item) && typeof item.title === 'string') {
      chapters.push({
        title: item.title,
        startSec: finiteOr(item.startSec, 0),
        endSec: finiteOr(item.endSec, 0)
      });
    }
  }
  return chapters.length > 0 ? chapters : undefined;
}

function parseCues(value: unknown): TranscriptCue[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const cues: TranscriptCue[] = [];
  for (const item of value) {
    if (isRecord(item) && typeof item.text === 'string') {
      cues.push({
        startSec: finiteOr(item.startSec, 0),
        durationSec: finiteOr(item.durationSec, 0),
        text: item.text
      });
    }
  }
  return cues;
}

function parseVideoMetadata(value: unknown): VideoMetadata | null {
  if (!isRecord(value) || typeof value.videoId !== 'string' || value.videoId === '') {
    return null;
  }
  const metadata: VideoMetadata = {
    videoId: value.videoId,
    url: textOr(value.url, `https://www.youtube.com/watch?v=${value.videoId}`),
    title: textOr(value.title, ''),
    durationSec: Math.max(0, finiteOr(value.durationSec, 0)),
    thumbnailUrl: textOr(value.thumbnailUrl, '')
  };
  if (typeof value.channelTitle === 'string') {
    metadata.channelTitle = value.channelTitle;
  }
  const chapters = parseChapters(value.chapters);
  if (chapters) {
    metadata.chapters = chapters;
  }
  return metadata;
}

function parseReels(value: unknown): ReelSegment[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const reels: ReelSegment[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== 'string') {
      continue;
    }
    const reel: ReelSegment = {
      id: item.id,
      videoId: textOr(item.videoId, ''),
      index: Math.max(0, Math.floor(finiteOr(item.index, reels.length))),
      startSec: Math.max(0, finiteOr(item.startSec, 0)),
      endSec: Math.max(0, finiteOr(item.endSec, 0)),
      title: textOr(item.title, ''),
      relevance: item.relevance === 'example' || item.relevance === 'filler' ? item.relevance : 'core',
      source: item.source === 'ai' || item.source === 'transcript' || item.source === 'chapters' ? item.source : 'fixed'
    };
    if (typeof item.summary === 'string') {
      reel.summary = item.summary;
    }
    if (reel.endSec > reel.startSec) {
      reels.push(reel);
    }
  }
  return reels;
}

export interface FetchVideoOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

const DEFAULT_VIDEO_TIMEOUT_MS = 15_000;

/** Rejects when `signal` aborts while awaiting `promise` (covers body streams that ignore fetch abort). */
function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(new Error('Request aborted.'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('Request aborted.'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}

/**
 * Loads video metadata and captions for a YouTube URL or ID.
 * Throws an Error with a readable message when the request fails, times out, or the reply is malformed.
 */
export async function fetchVideoFromApi(
  url: string,
  fetchImpl: typeof fetch = defaultFetch,
  options: FetchVideoOptions = {}
): Promise<FetchedVideo> {
  const endpoint = `${API_BASE}/video?url=${encodeURIComponent(url)}`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_VIDEO_TIMEOUT_MS;
  const controller = new AbortController();
  const externalSignal = options.signal;

  const abortFromExternal = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', abortFromExternal, { once: true });
    }
  }
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    let response: Response;
    try {
      response = await raceWithAbort(
        fetchImpl(endpoint, {
          headers: { Accept: 'application/json' },
          signal: controller.signal
        }),
        controller.signal
      );
    } catch {
      throw new Error('Could not reach the FocusReels API.');
    }

    if (!response.ok) {
      const errorMessage = await raceWithAbort(
        readErrorMessage(response, `Video lookup failed (HTTP ${response.status}).`),
        controller.signal
      ).catch(() => `Video lookup failed (HTTP ${response.status}).`);
      throw new Error(errorMessage);
    }

    let body: unknown;
    try {
      body = await raceWithAbort(response.json(), controller.signal);
    } catch {
      if (controller.signal.aborted) {
        throw new Error('Could not reach the FocusReels API.');
      }
      body = null;
    }

    const metadata = isRecord(body) ? parseVideoMetadata(body.metadata) : null;
    if (!isRecord(body) || !metadata) {
      throw new Error('The API returned an unexpected video response.');
    }

    return {
      metadata,
      cues: parseCues(body.cues),
      captionsAvailable: body.captionsAvailable === true
    };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
    externalSignal?.removeEventListener('abort', abortFromExternal);
  }
}

/**
 * Sends transcript cues to the AI proxy and returns AI-segmented reels.
 * Throws an Error with the server message when the request fails.
 */
export async function analyzeVideoWithApi(
  payload: AnalyzeVideoPayload,
  fetchImpl: typeof fetch = defaultFetch
): Promise<AnalyzeVideoResult> {
  let response: Response;
  try {
    response = await fetchImpl(`${API_BASE}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new Error('Could not reach the FocusReels API for AI analysis.');
  }

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, `AI analysis failed (HTTP ${response.status}).`));
  }

  const body: unknown = await response.json().catch(() => null);
  if (!isRecord(body) || !Array.isArray(body.reels)) {
    throw new Error('The API returned an unexpected analysis response.');
  }

  return {
    reels: parseReels(body.reels),
    cached: body.cached === true
  };
}
