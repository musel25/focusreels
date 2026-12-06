import type { TranscriptCue, VideoMetadata, YouTubeChapter } from '@focusreels/core';

export interface YouTubeVideoData {
  metadata: VideoMetadata;
  cues: TranscriptCue[];
  captionsAvailable: boolean;
}

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

const REQUEST_HEADERS: Record<string, string> = {
  'accept-language': 'en-US,en;q=0.9',
  'user-agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
};

const INNERTUBE_CLIENTS = [
  {
    clientName: 'IOS',
    clientVersion: '20.10.4',
    userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3 like Mac OS X)'
  },
  {
    clientName: 'ANDROID',
    clientVersion: '20.10.38',
    userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip'
  }
] as const;

const NAMED_ENTITIES = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' ']
]);

/**
 * Returns the 11-character video ID from a raw ID or a YouTube URL.
 * Returns null when the input is not a YouTube video reference.
 */
export function extractVideoId(input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  if (VIDEO_ID_PATTERN.test(value)) return value;

  const withScheme = /^(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(value)
    ? `https://${value}`
    : value;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);
  let candidate: string | null = null;

  if (host === 'youtu.be') {
    candidate = segments[0] ?? null;
  } else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
    if (segments[0] === 'watch') {
      candidate = url.searchParams.get('v');
    } else if (['embed', 'shorts', 'live', 'v'].includes(segments[0] ?? '')) {
      candidate = segments[1] ?? null;
    }
  }

  return candidate && VIDEO_ID_PATTERN.test(candidate) ? candidate : null;
}

const CHAPTER_LINE = /^\s*(\d{1,2}(?::\d{2}){1,2})\s*(?:[-–—]\s*)?(.+?)\s*$/;

function parseTimestamp(stamp: string): number | null {
  const parts = stamp.split(':').map((part) => Number(part));
  if (parts.some((part) => !Number.isInteger(part) || part < 0)) return null;

  if (parts.length === 3) {
    const [hours = 0, minutes = 0, seconds = 0] = parts;
    if (minutes >= 60 || seconds >= 60) return null;
    return hours * 3600 + minutes * 60 + seconds;
  }

  const [minutes = 0, seconds = 0] = parts;
  if (seconds >= 60) return null;
  return minutes * 60 + seconds;
}

/**
 * Reads chapter lines such as `0:00 Intro`, `12:30 - Setup` or `1:02:03 — Wrap up`.
 * Chapters are sorted by start time. A chapter ends where the next one starts,
 * and the last chapter ends at the video duration.
 */
export function parseChaptersFromDescription(
  description: string,
  durationSec: number
): YouTubeChapter[] {
  const starts: Array<{ title: string; startSec: number }> = [];

  for (const line of description.split(/\r?\n/)) {
    const match = CHAPTER_LINE.exec(line);
    if (!match) continue;

    const startSec = parseTimestamp(match[1] ?? '');
    const title = (match[2] ?? '').trim();
    if (startSec === null || !title) continue;
    if (durationSec > 0 && startSec >= durationSec) continue;

    starts.push({ title, startSec });
  }

  starts.sort((a, b) => a.startSec - b.startSec);

  const unique = starts.filter(
    (chapter, index) => index === 0 || chapter.startSec !== starts[index - 1]?.startSec
  );

  return unique.map((chapter, index) => {
    const next = unique[index + 1];
    const endSec = next ? next.startSec : durationSec > 0 ? durationSec : chapter.startSec;
    return { title: chapter.title, startSec: chapter.startSec, endSec };
  });
}

function decodeEntitiesOnce(value: string): string {
  return value.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, body: string) => {
    let codePoint: number;
    if (body[0] === '#') {
      codePoint = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
    } else {
      return NAMED_ENTITIES.get(body) ?? match;
    }

    if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return match;
    return String.fromCodePoint(codePoint);
  });
}

function decodeEntities(value: string): string {
  const first = decodeEntitiesOnce(value);
  return first.includes('&') ? decodeEntitiesOnce(first) : first;
}

const TEXT_ELEMENT = /<text\b([^>]*)>([\s\S]*?)<\/text>/g;
const PARAGRAPH_ELEMENT = /<p\b([^>]*)>([\s\S]*?)<\/p>/g;
const XML_ATTRIBUTE = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function parseXmlAttributes(raw: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const attr of raw.matchAll(XML_ATTRIBUTE)) {
    attributes[attr[1] ?? ''] = attr[2] ?? attr[3] ?? '';
  }
  return attributes;
}

/**
 * Parses YouTube timedtext XML in either classic `<text start="..." dur="...">`
 * (seconds) or format-3 `<p t="..." d="...">` (milliseconds) form.
 * Inline tags are removed, entities are decoded, and whitespace (including
 * newlines) is collapsed to single spaces.
 */
export function parseCaptionXml(xml: string): TranscriptCue[] {
  const cues: TranscriptCue[] = [];

  for (const match of xml.matchAll(TEXT_ELEMENT)) {
    const attributes = parseXmlAttributes(match[1] ?? '');

    const startSec = Number(attributes.start);
    if (!Number.isFinite(startSec)) continue;

    const durationSec = Number(attributes.dur ?? 0);
    const text = decodeEntities((match[2] ?? '').replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;

    cues.push({
      startSec,
      durationSec: Number.isFinite(durationSec) ? durationSec : 0,
      text
    });
  }

  if (cues.length > 0) return cues;

  for (const match of xml.matchAll(PARAGRAPH_ELEMENT)) {
    const attributes = parseXmlAttributes(match[1] ?? '');

    const startMs = Number(attributes.t);
    if (!Number.isFinite(startMs)) continue;

    const durationMs = Number(attributes.d ?? 0);
    const text = decodeEntities((match[2] ?? '').replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;

    cues.push({
      startSec: startMs / 1000,
      durationSec: Number.isFinite(durationMs) ? durationMs / 1000 : 0,
      text
    });
  }

  return cues;
}

interface CaptionTrack {
  baseUrl: string;
  languageCode: string;
}

interface PlayerDetails {
  title: string;
  author: string | undefined;
  lengthSeconds: number;
  shortDescription: string;
  thumbnailUrl: string;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Returns the balanced JSON object that starts at `start`.
 * Braces inside JSON strings are ignored.
 */
function extractJsonObject(source: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < source.length; index += 1) {
    const char = source.charAt(index);

    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }

  return null;
}

function parsePlayerResponse(html: string): unknown {
  const marker = /ytInitialPlayerResponse\s*=\s*\{/.exec(html);
  if (!marker) return null;

  const start = marker.index + marker[0].length - 1;
  const json = extractJsonObject(html, start);
  if (!json) return null;

  try {
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
}

function readPlayerDetails(playerResponse: unknown, videoId: string): PlayerDetails | null {
  if (!isRecord(playerResponse) || !isRecord(playerResponse.videoDetails)) return null;

  const details = playerResponse.videoDetails;
  const title = asString(details.title);
  if (!title) return null;

  const thumbnails = isRecord(details.thumbnail) && Array.isArray(details.thumbnail.thumbnails)
    ? details.thumbnail.thumbnails
    : [];
  const lastThumbnail = thumbnails.at(-1);
  const thumbnailUrl = isRecord(lastThumbnail) ? asString(lastThumbnail.url) : undefined;

  return {
    title,
    author: asString(details.author),
    lengthSeconds: Number(details.lengthSeconds ?? 0) || 0,
    shortDescription: asString(details.shortDescription) ?? '',
    thumbnailUrl: thumbnailUrl ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
  };
}

function readCaptionTracks(playerResponse: unknown): CaptionTrack[] {
  if (!isRecord(playerResponse) || !isRecord(playerResponse.captions)) return [];
  const renderer = playerResponse.captions.playerCaptionsTracklistRenderer;
  if (!isRecord(renderer) || !Array.isArray(renderer.captionTracks)) return [];

  const tracks: CaptionTrack[] = [];
  for (const track of renderer.captionTracks) {
    if (!isRecord(track)) continue;
    const baseUrl = asString(track.baseUrl);
    if (!baseUrl) continue;
    tracks.push({ baseUrl, languageCode: asString(track.languageCode) ?? '' });
  }
  return tracks;
}

function pickCaptionTrack(tracks: CaptionTrack[]): CaptionTrack | undefined {
  return (
    tracks.find((track) => track.languageCode === 'en') ??
    tracks.find((track) => track.languageCode.startsWith('en')) ??
    tracks[0]
  );
}

const YOUTUBE_TIMEOUT_MS = 10_000;

function isTrustedYouTubeCaptionUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'youtube.com' || host.endsWith('.youtube.com');
  } catch {
    return false;
  }
}

function extractInnertubeApiKey(html: string): string | null {
  const match = /"INNERTUBE_API_KEY":"([^"]+)"/.exec(html);
  return match?.[1] ?? null;
}

/** Returns the response text, or null when the request fails. Never throws. */
async function fetchText(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string> = REQUEST_HEADERS
): Promise<string | null> {
  try {
    const response = await fetchImpl(url, {
      headers,
      signal: AbortSignal.timeout(YOUTUBE_TIMEOUT_MS)
    });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  }
}

async function fetchCaptionCues(
  fetchImpl: typeof fetch,
  tracks: CaptionTrack[],
  headers: Record<string, string> = REQUEST_HEADERS
): Promise<TranscriptCue[]> {
  const track = pickCaptionTrack(tracks);
  if (!track || !isTrustedYouTubeCaptionUrl(track.baseUrl)) return [];

  const xml = await fetchText(fetchImpl, track.baseUrl, headers);
  return xml ? parseCaptionXml(xml) : [];
}

/**
 * Fallback caption fetch via YouTube Innertube player API (`IOS`, then `ANDROID`).
 * Web timedtext URLs from the watch page often return an empty 200 body.
 */
async function fetchInnertubeCaptionCues(
  fetchImpl: typeof fetch,
  videoId: string,
  apiKey: string
): Promise<TranscriptCue[]> {
  for (const client of INNERTUBE_CLIENTS) {
    try {
      const response = await fetchImpl(
        `https://www.youtube.com/youtubei/v1/player?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'accept-language': 'en-US,en;q=0.9',
            'user-agent': client.userAgent
          },
          body: JSON.stringify({
            context: {
              client: {
                clientName: client.clientName,
                clientVersion: client.clientVersion,
                hl: 'en',
                gl: 'US'
              }
            },
            videoId
          }),
          signal: AbortSignal.timeout(YOUTUBE_TIMEOUT_MS)
        }
      );
      if (!response.ok) continue;

      const playerResponse = (await response.json()) as unknown;
      const tracks = readCaptionTracks(playerResponse);
      const cues = await fetchCaptionCues(fetchImpl, tracks, {
        'accept-language': 'en-US,en;q=0.9',
        'user-agent': client.userAgent
      });
      if (cues.length > 0) return cues;
    } catch {
      // Try next Innertube client.
    }
  }
  return [];
}

async function fetchOEmbedMetadata(
  fetchImpl: typeof fetch,
  videoId: string
): Promise<VideoMetadata> {
  const response = await fetchImpl(
    `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`,
    { signal: AbortSignal.timeout(YOUTUBE_TIMEOUT_MS) }
  );
  if (!response.ok) {
    throw new Error(`YouTube oEmbed request failed with HTTP ${response.status}.`);
  }

  const data = (await response.json()) as unknown;
  const title = isRecord(data) ? asString(data.title) : undefined;
  if (!isRecord(data) || !title) {
    throw new Error('YouTube oEmbed response did not include a title.');
  }

  return {
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    title,
    channelTitle: asString(data.author_name),
    durationSec: 0,
    thumbnailUrl: asString(data.thumbnail_url) ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    chapters: []
  };
}

/**
 * Loads video metadata, chapters and English captions for a YouTube video.
 *
 * Metadata comes from the watch page (`ytInitialPlayerResponse`). When the
 * watch page has no usable metadata, the oEmbed endpoint is used instead.
 * Caption failures never throw: the result then has `cues: []` and
 * `captionsAvailable: false`. Throws only when no metadata can be loaded.
 */
export async function fetchYouTubeVideoData(
  urlOrId: string,
  fetchImpl: typeof fetch = fetch
): Promise<YouTubeVideoData> {
  const videoId = extractVideoId(urlOrId);
  if (!videoId) {
    throw new Error('Invalid YouTube video URL or ID.');
  }

  const watchHtml = await fetchText(fetchImpl, `https://www.youtube.com/watch?v=${videoId}`);
  const playerResponse = watchHtml ? parsePlayerResponse(watchHtml) : null;
  const details = readPlayerDetails(playerResponse, videoId);

  if (!details) {
    const metadata = await fetchOEmbedMetadata(fetchImpl, videoId);
    return { metadata, cues: [], captionsAvailable: false };
  }

  const chapters = parseChaptersFromDescription(details.shortDescription, details.lengthSeconds);

  const metadata: VideoMetadata = {
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    title: details.title,
    channelTitle: details.author,
    durationSec: details.lengthSeconds,
    thumbnailUrl: details.thumbnailUrl,
    chapters
  };

  let cues: TranscriptCue[] = [];
  const watchTracks = readCaptionTracks(playerResponse);
  try {
    cues = await fetchCaptionCues(fetchImpl, watchTracks);
    if (cues.length === 0 && watchTracks.length > 0 && watchHtml) {
      const apiKey = extractInnertubeApiKey(watchHtml);
      if (apiKey) {
        cues = await fetchInnertubeCaptionCues(fetchImpl, videoId, apiKey);
      }
    }
  } catch {
    cues = [];
  }

  return { metadata, cues, captionsAvailable: cues.length > 0 };
}
