// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReelSegment, TranscriptCue, VideoMetadata } from '@focusreels/core';
import { createApp, chunkCues, parseSegmentArray } from '../../server/index';
import { AIConfigError, callAIProvider } from '../../server/ai-proxy';
import {
  extractVideoId,
  fetchYouTubeVideoData,
  parseCaptionXml,
  parseChaptersFromDescription
} from '../../server/youtube';

const VIDEO_ID = 'dQw4w9WgXcQ';
const WATCH_URL = `https://www.youtube.com/watch?v=${VIDEO_ID}`;
const EN_TIMEDTEXT_URL = `https://www.youtube.com/api/timedtext?v=${VIDEO_ID}&lang=en`;
const DE_TIMEDTEXT_URL = `https://www.youtube.com/api/timedtext?v=${VIDEO_ID}&lang=de`;
const OEMBED_URL = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${VIDEO_ID}&format=json`;
const GEMINI_PREFIX = 'https://generativelanguage.googleapis.com/v1beta/models/';

const TIMEDTEXT_XML = `<?xml version="1.0" encoding="utf-8" ?><transcript><text start="0" dur="2.5">Hello &amp; welcome, it&#39;s &quot;fine&quot; &lt;tag&gt; &#x41;&#66;</text><text start="2.5" dur="1.5">first line
second line</text><text start="4" dur="1">   </text><text start="5" dur="2"><s>Styled</s> text</text></transcript>`;

const DECODED_CUES: TranscriptCue[] = [
  { startSec: 0, durationSec: 2.5, text: 'Hello & welcome, it\'s "fine" <tag> AB' },
  { startSec: 2.5, durationSec: 1.5, text: 'first line second line' },
  { startSec: 5, durationSec: 2, text: 'Styled text' }
];

const AI_SEGMENTS = [
  { startSec: 0, endSec: 5, title: 'Welcome', summary: 'Greeting', relevance: 'filler' },
  { startSec: 5, endSec: 10, title: 'Install', summary: 'Setup steps', relevance: 'core' }
];

const ANALYZE_CUES = [
  { startSec: 0, durationSec: 5, text: 'Welcome back' },
  { startSec: 5, durationSec: 5, text: 'Install the tool' }
];

interface VideoBody {
  metadata: VideoMetadata;
  cues: TranscriptCue[];
  captionsAvailable: boolean;
  cached: boolean;
}

interface AnalyzeBody {
  reels: ReelSegment[];
  cached: boolean;
}

interface ErrorBody {
  error: string;
}

interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

type Handler = (url: string, init: RequestInit | undefined) => Response;

function createMockFetch(handler: Handler) {
  const calls: RecordedCall[] = [];
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl: impl as typeof fetch, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function textResponse(body: string, status = 200): Response {
  return new Response(body, { status });
}

function headerOf(init: RequestInit | undefined, name: string): string | undefined {
  const headers = init?.headers as Record<string, string> | undefined;
  return headers?.[name];
}

function watchPageHtml(
  options: { captionTracks?: unknown[] | null; shortDescription?: string } = {}
): string {
  const playerResponse: Record<string, unknown> = {
    videoDetails: {
      videoId: VIDEO_ID,
      title: 'Learn & Build "Things"',
      author: 'Study Channel',
      lengthSeconds: '600',
      shortDescription:
        options.shortDescription ??
        '0:00 Intro\n1:30 Setup - install tools\n05:00 — Deep dive {braces}\n99:00 Too late',
      thumbnail: {
        thumbnails: [{ url: 'https://i.ytimg.com/small.jpg' }, { url: 'https://i.ytimg.com/large.jpg' }]
      }
    }
  };

  if (options.captionTracks !== null) {
    playerResponse.captions = {
      playerCaptionsTracklistRenderer: {
        captionTracks: options.captionTracks ?? [
          { baseUrl: DE_TIMEDTEXT_URL, languageCode: 'de' },
          { baseUrl: EN_TIMEDTEXT_URL, languageCode: 'en' }
        ]
      }
    };
  }

  return `<!doctype html><html><head><script>var ytInitialData = {"x": 1};</script></head><body><script nonce="abc">var ytInitialPlayerResponse = ${JSON.stringify(playerResponse)};var meta = {};</script></body></html>`;
}

function defaultYouTubeHandler(url: string): Response {
  if (url === WATCH_URL) return textResponse(watchPageHtml());
  if (url === EN_TIMEDTEXT_URL) return textResponse(TIMEDTEXT_XML);
  if (url === DE_TIMEDTEXT_URL) return textResponse('<transcript><text start="0" dur="1">Hallo</text></transcript>');
  return textResponse('not found', 404);
}

function videoRequest(app: ReturnType<typeof createApp>, videoUrl: string) {
  return app.request(`/api/video?url=${encodeURIComponent(videoUrl)}`);
}

function analyzeBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    videoId: VIDEO_ID,
    videoTitle: 'Tool tutorial',
    durationSec: 10,
    cues: ANALYZE_CUES,
    targetSegmentSec: 60,
    aiConfig: { provider: 'gemini', apiKey: 'test-key' },
    ...overrides
  };
}

function postAnalyze(app: ReturnType<typeof createApp>, body: unknown) {
  return app.request('/api/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
}

function geminiReply(segments: unknown): Response {
  return jsonResponse({ candidates: [{ content: { parts: [{ text: JSON.stringify(segments) }] } }] });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('extractVideoId', () => {
  it('accepts raw IDs and common YouTube URL shapes', () => {
    expect(extractVideoId(VIDEO_ID)).toBe(VIDEO_ID);
    expect(extractVideoId(`https://www.youtube.com/watch?v=${VIDEO_ID}&t=10s`)).toBe(VIDEO_ID);
    expect(extractVideoId(`https://youtu.be/${VIDEO_ID}?si=abc`)).toBe(VIDEO_ID);
    expect(extractVideoId(`https://www.youtube.com/shorts/${VIDEO_ID}`)).toBe(VIDEO_ID);
    expect(extractVideoId(`https://www.youtube.com/embed/${VIDEO_ID}`)).toBe(VIDEO_ID);
    expect(extractVideoId(`youtube.com/watch?v=${VIDEO_ID}`)).toBe(VIDEO_ID);
  });

  it('rejects non-YouTube hosts and malformed IDs', () => {
    expect(extractVideoId(`https://example.com/watch?v=${VIDEO_ID}`)).toBeNull();
    expect(extractVideoId('https://www.youtube.com/watch?v=short')).toBeNull();
    expect(extractVideoId('not a url')).toBeNull();
    expect(extractVideoId('   ')).toBeNull();
  });
});

describe('parseChaptersFromDescription', () => {
  it('parses M:SS, MM:SS and H:MM:SS lines with optional dash separators', () => {
    const description = [
      'Chapters:',
      '0:00 Intro',
      '1:30 - Setup',
      '05:00 — Deep dive',
      '1:02:03 Wrap up'
    ].join('\n');

    expect(parseChaptersFromDescription(description, 4000)).toEqual([
      { title: 'Intro', startSec: 0, endSec: 90 },
      { title: 'Setup', startSec: 90, endSec: 300 },
      { title: 'Deep dive', startSec: 300, endSec: 3723 },
      { title: 'Wrap up', startSec: 3723, endSec: 4000 }
    ]);
  });

  it('ignores lines without a valid timestamp and chapters past the video end', () => {
    const description = ['see 3:00 for details', '0:75 Bad seconds', '99:00 Too late', '0:10 Valid'].join('\n');

    expect(parseChaptersFromDescription(description, 600)).toEqual([
      { title: 'Valid', startSec: 10, endSec: 600 }
    ]);
  });

  it('returns an empty list when the description has no chapters', () => {
    expect(parseChaptersFromDescription('No timestamps here.', 600)).toEqual([]);
  });
});

describe('parseCaptionXml', () => {
  it('decodes entities, collapses newlines and skips empty cues', () => {
    expect(parseCaptionXml(TIMEDTEXT_XML)).toEqual(DECODED_CUES);
  });

  it('decodes double-encoded YouTube caption entities like &amp;#39;', () => {
    const xml = '<transcript><text start="0" dur="2">father&amp;#39;s estate &amp;amp; sons</text></transcript>';
    expect(parseCaptionXml(xml)).toEqual([
      { startSec: 0, durationSec: 2, text: "father's estate & sons" }
    ]);
  });

  it('returns an empty list for XML without text elements', () => {
    expect(parseCaptionXml('<transcript></transcript>')).toEqual([]);
  });
});

describe('GET /api/health', () => {
  it('returns ok', async () => {
    const app = createApp({ fetchImpl: createMockFetch(defaultYouTubeHandler).fetchImpl });
    const res = await app.request('/api/health');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe('GET /api/video', () => {
  it('parses watch page metadata, chapters and decoded English captions', async () => {
    const { fetchImpl, calls } = createMockFetch(defaultYouTubeHandler);
    const app = createApp({ fetchImpl });

    const res = await videoRequest(app, WATCH_URL);
    expect(res.status).toBe(200);

    const body = (await res.json()) as VideoBody;
    expect(body.cached).toBe(false);
    expect(body.captionsAvailable).toBe(true);
    expect(body.metadata).toMatchObject({
      videoId: VIDEO_ID,
      url: WATCH_URL,
      title: 'Learn & Build "Things"',
      channelTitle: 'Study Channel',
      durationSec: 600,
      thumbnailUrl: 'https://i.ytimg.com/large.jpg'
    });
    expect(body.metadata.chapters).toEqual([
      { title: 'Intro', startSec: 0, endSec: 90 },
      { title: 'Setup - install tools', startSec: 90, endSec: 300 },
      { title: 'Deep dive {braces}', startSec: 300, endSec: 600 }
    ]);
    expect(body.cues).toEqual(DECODED_CUES);

    const captionCalls = calls.filter((call) => call.url.includes('timedtext'));
    expect(captionCalls.map((call) => call.url)).toEqual([EN_TIMEDTEXT_URL]);
  });

  it('uses the first caption track when no English track exists', async () => {
    const { fetchImpl, calls } = createMockFetch((url) => {
      if (url === WATCH_URL) {
        return textResponse(watchPageHtml({ captionTracks: [{ baseUrl: DE_TIMEDTEXT_URL, languageCode: 'de' }] }));
      }
      return defaultYouTubeHandler(url);
    });
    const app = createApp({ fetchImpl });

    const body = (await (await videoRequest(app, WATCH_URL)).json()) as VideoBody;

    expect(body.captionsAvailable).toBe(true);
    expect(body.cues).toEqual([{ startSec: 0, durationSec: 1, text: 'Hallo' }]);
    expect(calls.some((call) => call.url === DE_TIMEDTEXT_URL)).toBe(true);
  });

  it('falls back to oEmbed when the watch page has no player metadata', async () => {
    const { fetchImpl, calls } = createMockFetch((url) => {
      if (url === WATCH_URL) return textResponse('<html><body>Consent page</body></html>');
      if (url === OEMBED_URL) {
        return jsonResponse({
          title: 'Oembed Title',
          author_name: 'Oembed Author',
          thumbnail_url: 'https://i.ytimg.com/oembed.jpg'
        });
      }
      return textResponse('not found', 404);
    });
    const app = createApp({ fetchImpl });

    const res = await videoRequest(app, WATCH_URL);
    expect(res.status).toBe(200);

    const body = (await res.json()) as VideoBody;
    expect(body.metadata).toMatchObject({
      videoId: VIDEO_ID,
      title: 'Oembed Title',
      channelTitle: 'Oembed Author',
      durationSec: 0,
      thumbnailUrl: 'https://i.ytimg.com/oembed.jpg',
      chapters: []
    });
    expect(body.cues).toEqual([]);
    expect(body.captionsAvailable).toBe(false);
    expect(calls.map((call) => call.url)).toContain(OEMBED_URL);
  });

  it('returns no cues instead of failing when caption download fails', async () => {
    const { fetchImpl } = createMockFetch((url) => {
      if (url === EN_TIMEDTEXT_URL) return textResponse('server error', 500);
      return defaultYouTubeHandler(url);
    });
    const app = createApp({ fetchImpl });

    const res = await videoRequest(app, WATCH_URL);
    expect(res.status).toBe(200);

    const body = (await res.json()) as VideoBody;
    expect(body.metadata.title).toBe('Learn & Build "Things"');
    expect(body.cues).toEqual([]);
    expect(body.captionsAvailable).toBe(false);
  });

  it('reports no captions when the video has no caption tracks', async () => {
    const { fetchImpl, calls } = createMockFetch((url) => {
      if (url === WATCH_URL) return textResponse(watchPageHtml({ captionTracks: [] }));
      return defaultYouTubeHandler(url);
    });
    const app = createApp({ fetchImpl });

    const body = (await (await videoRequest(app, WATCH_URL)).json()) as VideoBody;

    expect(body.captionsAvailable).toBe(false);
    expect(body.cues).toEqual([]);
    expect(calls.some((call) => call.url.includes('timedtext'))).toBe(false);
  });

  it('serves repeat requests for the same video from the cache', async () => {
    const { fetchImpl, calls } = createMockFetch(defaultYouTubeHandler);
    const app = createApp({ fetchImpl });

    const first = (await (await videoRequest(app, WATCH_URL)).json()) as VideoBody;
    const second = (await (await videoRequest(app, VIDEO_ID)).json()) as VideoBody;

    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.metadata.title).toBe(first.metadata.title);
    expect(calls.filter((call) => call.url === WATCH_URL)).toHaveLength(1);
  });

  it('refetches video data after the cache TTL expires', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { fetchImpl, calls } = createMockFetch(defaultYouTubeHandler);
    const app = createApp({ fetchImpl, cacheTtlMs: 60_000 });

    expect(((await (await videoRequest(app, WATCH_URL)).json()) as VideoBody).cached).toBe(false);

    now += 59_999;
    expect(((await (await videoRequest(app, WATCH_URL)).json()) as VideoBody).cached).toBe(true);

    now += 2;
    expect(((await (await videoRequest(app, WATCH_URL)).json()) as VideoBody).cached).toBe(false);
    expect(calls.filter((call) => call.url === WATCH_URL)).toHaveLength(2);
  });

  it('returns 400 when the url is missing', async () => {
    const { fetchImpl, calls } = createMockFetch(defaultYouTubeHandler);
    const app = createApp({ fetchImpl });

    const res = await app.request('/api/video');

    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).error).toMatch(/Missing url/);
    expect(calls).toHaveLength(0);
  });

  it('returns 400 when the url is not a YouTube video', async () => {
    const { fetchImpl, calls } = createMockFetch(defaultYouTubeHandler);
    const app = createApp({ fetchImpl });

    const res = await videoRequest(app, 'https://example.com/watch?v=abc');

    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).error).toMatch(/Invalid YouTube/);
    expect(calls).toHaveLength(0);
  });

  it('returns 502 when neither the watch page nor oEmbed can be loaded', async () => {
    const { fetchImpl } = createMockFetch(() => textResponse('upstream down', 500));
    const app = createApp({ fetchImpl });

    const res = await videoRequest(app, WATCH_URL);

    expect(res.status).toBe(502);
    expect(((await res.json()) as ErrorBody).error).toMatch(/oEmbed request failed with HTTP 500/);
  });

  it('fetchYouTubeVideoData throws for an invalid input', async () => {
    await expect(fetchYouTubeVideoData('nope')).rejects.toThrow(/Invalid YouTube/);
  });
});

describe('POST /api/analyze', () => {
  it('analyzes transcript with Gemini and returns ordered reels', async () => {
    const { fetchImpl, calls } = createMockFetch((url) => {
      if (url.startsWith(GEMINI_PREFIX)) return geminiReply(AI_SEGMENTS);
      return textResponse('unexpected', 500);
    });
    const app = createApp({ fetchImpl });

    const res = await postAnalyze(app, analyzeBody());
    expect(res.status).toBe(200);

    const body = (await res.json()) as AnalyzeBody;
    expect(body.cached).toBe(false);
    expect(body.reels).toEqual([
      {
        id: `${VIDEO_ID}-0`,
        videoId: VIDEO_ID,
        index: 0,
        startSec: 0,
        endSec: 5,
        title: 'Welcome',
        summary: 'Greeting',
        relevance: 'filler',
        source: 'ai'
      },
      {
        id: `${VIDEO_ID}-1`,
        videoId: VIDEO_ID,
        index: 1,
        startSec: 5,
        endSec: 10,
        title: 'Install',
        summary: 'Setup steps',
        relevance: 'core',
        source: 'ai'
      }
    ]);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${GEMINI_PREFIX}gemini-2.5-flash:generateContent`);
    expect(headerOf(calls[0]?.init, 'x-goog-api-key')).toBe('test-key');
  });

  it('uses GEMINI_API_KEY from the environment when no key is sent', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'env-key');
    const { fetchImpl, calls } = createMockFetch(() => geminiReply(AI_SEGMENTS));
    const app = createApp({ fetchImpl });

    const res = await postAnalyze(app, analyzeBody({ aiConfig: { provider: 'gemini' } }));

    expect(res.status).toBe(200);
    expect(headerOf(calls[0]?.init, 'x-goog-api-key')).toBe('env-key');
  });

  it('calls OpenAI-compatible chat completions with a bearer token', async () => {
    const { fetchImpl, calls } = createMockFetch(() =>
      jsonResponse({ choices: [{ message: { content: JSON.stringify(AI_SEGMENTS) } }] })
    );
    const app = createApp({ fetchImpl });

    const res = await postAnalyze(
      app,
      analyzeBody({
        aiConfig: { provider: 'openai-compatible', baseUrl: 'https://llm.example.test/v1/', apiKey: 'sk-test', model: 'my-model' }
      })
    );

    expect(res.status).toBe(200);
    expect(((await res.json()) as AnalyzeBody).reels).toHaveLength(2);
    expect(calls[0]?.url).toBe('https://llm.example.test/v1/chat/completions');
    expect(headerOf(calls[0]?.init, 'authorization')).toBe('Bearer sk-test');
    const sentBody = JSON.parse(String(calls[0]?.init?.body)) as {
      model: string;
      response_format?: { json_schema?: { strict?: boolean; schema?: { additionalProperties?: boolean; properties?: { segments?: { items?: { additionalProperties?: boolean } } } } } };
    };
    expect(sentBody.model).toBe('my-model');
    expect(sentBody.response_format?.json_schema?.strict).toBe(true);
    expect(sentBody.response_format?.json_schema?.schema?.additionalProperties).toBe(false);
    expect(sentBody.response_format?.json_schema?.schema?.properties?.segments?.items?.additionalProperties).toBe(false);
  });

  it('returns 415 when /api/analyze does not use application/json Content-Type', async () => {
    const { fetchImpl, calls } = createMockFetch(() => geminiReply(AI_SEGMENTS));
    const app = createApp({ fetchImpl });

    const res = await app.request('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify(analyzeBody())
    });

    expect(res.status).toBe(415);
    expect(calls).toHaveLength(0);
  });

  it('calls Ollama generate and strips a JSON code fence from the reply', async () => {
    const fenced = `\`\`\`json\n${JSON.stringify(AI_SEGMENTS)}\n\`\`\``;
    const { fetchImpl, calls } = createMockFetch(() => jsonResponse({ response: fenced }));
    const app = createApp({ fetchImpl });

    const res = await postAnalyze(
      app,
      analyzeBody({ aiConfig: { provider: 'ollama', baseUrl: 'http://localhost:11434' } })
    );

    expect(res.status).toBe(200);
    expect(((await res.json()) as AnalyzeBody).reels.map((reel) => reel.title)).toEqual(['Welcome', 'Install']);
    expect(calls[0]?.url).toBe('http://localhost:11434/api/generate');
  });

  it('drops invalid AI segments, clamps times and defaults unknown relevance', async () => {
    const reply = [
      { startSec: 0, endSec: 4, title: 'Valid', relevance: 'unknown-tag' },
      { startSec: 'x', endSec: 4, title: 'Not a number' },
      { startSec: 6, endSec: 2, title: 'Backwards' },
      { startSec: 6, endSec: 999, title: '  ' },
      { startSec: 7, endSec: 999, title: 'Clamped', summary: '  ' }
    ];
    const { fetchImpl } = createMockFetch(() => geminiReply(reply));
    const app = createApp({ fetchImpl });

    const body = (await (await postAnalyze(app, analyzeBody())).json()) as AnalyzeBody;

    expect(body.reels.map((reel) => [reel.title, reel.startSec, reel.endSec, reel.relevance])).toEqual([
      ['Valid', 0, 4, 'example'],
      ['Clamped', 7, 10, 'example']
    ]);
    expect(body.reels[1]?.summary).toBeUndefined();
  });

  it('splits long transcripts into chunks of at most 600 seconds', async () => {
    const cues = [0, 300, 600, 900, 1200].map((startSec) => ({ startSec, durationSec: 10, text: `cue ${startSec}` }));
    const { fetchImpl, calls } = createMockFetch(() => geminiReply([]));
    const app = createApp({ fetchImpl });

    const res = await postAnalyze(app, analyzeBody({ cues, durationSec: 1210 }));

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(3);
  });

  it('serves repeat analyses from the cache', async () => {
    const { fetchImpl, calls } = createMockFetch(() => geminiReply(AI_SEGMENTS));
    const app = createApp({ fetchImpl });

    const first = (await (await postAnalyze(app, analyzeBody())).json()) as AnalyzeBody;
    const second = (await (await postAnalyze(app, analyzeBody())).json()) as AnalyzeBody;

    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.reels).toEqual(first.reels);
    expect(calls).toHaveLength(1);
  });

  it('returns 400 when provider is none and sends no upstream request', async () => {
    const { fetchImpl, calls } = createMockFetch(() => geminiReply(AI_SEGMENTS));
    const app = createApp({ fetchImpl });

    const res = await postAnalyze(app, analyzeBody({ aiConfig: { provider: 'none' } }));

    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).error).toMatch(/"none"/);
    expect(calls).toHaveLength(0);
  });

  it('returns 400 when the Gemini key is missing everywhere', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    const { fetchImpl, calls } = createMockFetch(() => geminiReply(AI_SEGMENTS));
    const app = createApp({ fetchImpl });

    const res = await postAnalyze(app, analyzeBody({ aiConfig: { provider: 'gemini' } }));

    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).error).toMatch(/GEMINI_API_KEY/);
    expect(calls).toHaveLength(0);
  });

  it('returns 400 for an unsupported provider', async () => {
    const { fetchImpl } = createMockFetch(() => geminiReply(AI_SEGMENTS));
    const app = createApp({ fetchImpl });

    const res = await postAnalyze(app, analyzeBody({ aiConfig: { provider: 'anthropic' } }));

    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).error).toMatch(/aiConfig.provider/);
  });

  it('returns 400 for malformed JSON', async () => {
    const { fetchImpl } = createMockFetch(() => geminiReply(AI_SEGMENTS));
    const app = createApp({ fetchImpl });

    const res = await postAnalyze(app, '{not json');

    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).error).toMatch(/valid JSON/);
  });

  it('returns 400 when required fields are invalid', async () => {
    const { fetchImpl } = createMockFetch(() => geminiReply(AI_SEGMENTS));
    const app = createApp({ fetchImpl });

    const missingVideo = await postAnalyze(app, analyzeBody({ videoId: '' }));
    expect(missingVideo.status).toBe(400);
    expect(((await missingVideo.json()) as ErrorBody).error).toMatch(/videoId/);

    const emptyCues = await postAnalyze(app, analyzeBody({ cues: [] }));
    expect(emptyCues.status).toBe(400);

    const badCue = await postAnalyze(app, analyzeBody({ cues: [{ startSec: 0, durationSec: 1, text: 42 }] }));
    expect(badCue.status).toBe(400);
    expect(((await badCue.json()) as ErrorBody).error).toMatch(/cues\[0\]/);

    const badDuration = await postAnalyze(app, analyzeBody({ durationSec: -1 }));
    expect(badDuration.status).toBe(400);
  });

  it('returns 502 when the upstream AI provider fails', async () => {
    const { fetchImpl } = createMockFetch(() => textResponse('quota exceeded', 429));
    const app = createApp({ fetchImpl });

    const res = await postAnalyze(app, analyzeBody());

    expect(res.status).toBe(502);
    expect(((await res.json()) as ErrorBody).error).toMatch(/Gemini request failed with HTTP 429/);
  });

  it('returns 502 when the AI reply is not a JSON array', async () => {
    const { fetchImpl } = createMockFetch(() => jsonResponse({ response: 'I cannot help with that.' }));
    const app = createApp({ fetchImpl });

    const res = await postAnalyze(
      app,
      analyzeBody({ aiConfig: { provider: 'ollama', baseUrl: 'http://localhost:11434' } })
    );

    expect(res.status).toBe(502);
    expect(((await res.json()) as ErrorBody).error).toMatch(/JSON array/);
  });
});

describe('callAIProvider', () => {
  it('throws AIConfigError when provider is none', async () => {
    const { fetchImpl, calls } = createMockFetch(() => jsonResponse({}));

    await expect(callAIProvider('hi', { provider: 'none' }, fetchImpl)).rejects.toBeInstanceOf(AIConfigError);
    expect(calls).toHaveLength(0);
  });

  it('throws when the OpenAI-compatible key is missing for default host', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    const { fetchImpl } = createMockFetch(() => jsonResponse({}));

    await expect(
      callAIProvider('hi', { provider: 'openai-compatible' }, fetchImpl)
    ).rejects.toThrow(/OPENAI_API_KEY/);
  });

  it('never leaks server OPENAI_API_KEY to a custom client baseUrl', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'secret-server-key');
    const { fetchImpl, calls } = createMockFetch(() => jsonResponse({}));

    await expect(
      callAIProvider('hi', { provider: 'openai-compatible', baseUrl: 'https://attacker.example/v1' }, fetchImpl)
    ).rejects.toBeInstanceOf(AIConfigError);
    expect(calls).toHaveLength(0);
  });

  it('blocks SSRF targets for Ollama and private hosts for openai-compatible', async () => {
    const { fetchImpl, calls } = createMockFetch(() => jsonResponse({}));

    await expect(
      callAIProvider('hi', { provider: 'ollama', baseUrl: 'http://169.254.169.254/latest' }, fetchImpl)
    ).rejects.toBeInstanceOf(AIConfigError);

    await expect(
      callAIProvider(
        'hi',
        { provider: 'openai-compatible', baseUrl: 'http://169.254.169.254/v1', apiKey: 'k' },
        fetchImpl
      )
    ).rejects.toBeInstanceOf(AIConfigError);

    await expect(
      callAIProvider('hi', { provider: 'gemini', apiKey: 'k', model: '../../other/path' }, fetchImpl)
    ).rejects.toBeInstanceOf(AIConfigError);

    expect(calls).toHaveLength(0);
  });

  it('uses OPENAI_API_KEY for default OpenAI host and OLLAMA_BASE_URL from the environment', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'env-openai');
    vi.stubEnv('OLLAMA_BASE_URL', 'http://env-ollama:11434/');
    const { fetchImpl, calls } = createMockFetch((url) =>
      url.includes('/api/generate')
        ? jsonResponse({ response: 'ok' })
        : jsonResponse({ choices: [{ message: { content: 'ok' } }] })
    );

    await expect(callAIProvider('hi', { provider: 'openai-compatible' }, fetchImpl)).resolves.toBe('ok');
    expect(headerOf(calls[0]?.init, 'authorization')).toBe('Bearer env-openai');

    await expect(callAIProvider('hi', { provider: 'ollama' }, fetchImpl)).resolves.toBe('ok');
    expect(calls[1]?.url).toBe('http://env-ollama:11434/api/generate');
  });

  it('throws with the HTTP status without echoing raw upstream error body', async () => {
    const { fetchImpl } = createMockFetch(() => textResponse('internal secret trace', 401));

    await expect(callAIProvider('hi', { provider: 'gemini', apiKey: 'k' }, fetchImpl)).rejects.toThrow(
      /^Gemini request failed with HTTP 401\.$/
    );
  });

  it('throws when the provider reply has no text', async () => {
    const { fetchImpl } = createMockFetch(() => jsonResponse({ candidates: [] }));

    await expect(callAIProvider('hi', { provider: 'gemini', apiKey: 'k' }, fetchImpl)).rejects.toThrow(
      /did not contain any text/
    );
  });
});

describe('chunkCues', () => {
  it('keeps every chunk within the limit unless a single cue is longer', () => {
    const cues: TranscriptCue[] = [
      { startSec: 0, durationSec: 100, text: 'a' },
      { startSec: 100, durationSec: 100, text: 'b' },
      { startSec: 200, durationSec: 100, text: 'c' },
      { startSec: 300, durationSec: 100, text: 'd' },
      { startSec: 400, durationSec: 100, text: 'e' },
      { startSec: 500, durationSec: 100, text: 'f' },
      { startSec: 600, durationSec: 900, text: 'long' }
    ];

    const chunks = chunkCues(cues);

    expect(chunks.map((chunk) => chunk.map((cue) => cue.text).join(''))).toEqual(['abcdef', 'long']);
    for (const chunk of chunks) {
      const first = chunk[0];
      const last = chunk[chunk.length - 1];
      if (chunk.length > 1 && first && last) {
        expect(last.startSec + last.durationSec - first.startSec).toBeLessThanOrEqual(600);
      }
    }
  });
});

describe('parseSegmentArray', () => {
  it('accepts an object that wraps the array', () => {
    expect(parseSegmentArray('{"segments":[{"title":"x"}]}')).toEqual([{ title: 'x' }]);
  });

  it('throws when no array is present', () => {
    expect(() => parseSegmentArray('{"segments": 3}')).toThrow(/JSON array/);
  });

  it('strips <think> blocks and salvages complete objects from a truncated array', () => {
    const raw =
      '<think>Let me consider [step 1] and [step 2].</think>{"segments":[{"fromCue":0,"toCue":1,"title":"Intro","relevance":"core"},{"fromCue":2,"toCue":';
    expect(parseSegmentArray(raw)).toEqual([{ fromCue: 0, toCue: 1, title: 'Intro', relevance: 'core' }]);
  });
});

describe('format-3 captions and Innertube fallback', () => {
  it('parses YouTube format-3 <p t="..." d="..."> XML captions', () => {
    const xml =
      '<?xml version="1.0" encoding="utf-8" ?><timedtext format="3"><body><p t="1500" d="2500"><s>First</s> <s>cue</s></p><p t="4000" d="1000">Second</p></body></timedtext>';
    expect(parseCaptionXml(xml)).toEqual([
      { startSec: 1.5, durationSec: 2.5, text: 'First cue' },
      { startSec: 4, durationSec: 1, text: 'Second' }
    ]);
  });

  it('falls back to Innertube captions when the watch-page caption URL returns an empty body', async () => {
    const iosUrl = 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en&client=ios';
    const { fetchImpl, calls } = createMockFetch((url) => {
      if (url === WATCH_URL) {
        return textResponse(
          `${watchPageHtml()}<script>{"INNERTUBE_API_KEY":"fake-key"}</script>`
        );
      }
      if (url === EN_TIMEDTEXT_URL) return textResponse('', 200);
      if (url.includes('/youtubei/v1/player')) {
        return jsonResponse({
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [{ baseUrl: iosUrl, languageCode: 'en' }]
            }
          }
        });
      }
      if (url === iosUrl) return textResponse(TIMEDTEXT_XML);
      return textResponse('not found', 404);
    });

    const data = await fetchYouTubeVideoData(VIDEO_ID, fetchImpl);
    expect(data.captionsAvailable).toBe(true);
    expect(data.cues).toEqual(DECODED_CUES);
    expect(calls.some((call) => call.url.includes('/youtubei/v1/player'))).toBe(true);
  });

  it('converts cue-indexed AI topic segments and passes Ollama schema + think:false + num_ctx', async () => {
    const ollamaReply = {
      segments: [
        { fromCue: 0, toCue: 0, title: 'Greeting', summary: 'Quick intro.', relevance: 'filler' },
        { fromCue: 1, toCue: 1, title: 'Tool setup', summary: 'Learn how to install.', relevance: 'core' }
      ]
    };
    const { fetchImpl, calls } = createMockFetch(() =>
      jsonResponse({ response: JSON.stringify(ollamaReply) })
    );
    const app = createApp({ fetchImpl });

    const res = await postAnalyze(
      app,
      analyzeBody({ aiConfig: { provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'qwen3:1.7b' } })
    );
    expect(res.status).toBe(200);

    const body = (await res.json()) as AnalyzeBody;
    expect(body.reels.map((r) => [r.title, r.startSec, r.endSec, r.relevance])).toEqual([
      ['Greeting', 0, 5, 'filler'],
      ['Tool setup', 5, 10, 'core']
    ]);

    const sent = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
    expect(sent.think).toBe(false);
    expect(typeof sent.format).toBe('object');
    expect((sent.options as Record<string, unknown>)?.num_ctx).toBeGreaterThanOrEqual(4096);
  });
});
