import { describe, expect, it, vi } from 'vitest';
import { analyzeVideoWithApi, fetchVideoFromApi } from '../../src/api.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

const metadata = {
  videoId: 'dQw4w9WgXcQ',
  url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  title: 'Sample',
  durationSec: 120,
  thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
};

describe('fetchVideoFromApi', () => {
  it('calls GET /api/video with the encoded URL and returns metadata and cues', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ metadata, cues: [{ startSec: 0, durationSec: 5, text: 'Hi' }], captionsAvailable: true })
    );
    const url = 'https://youtu.be/dQw4w9WgXcQ?t=5';

    const result = await fetchVideoFromApi(url, fetchImpl as unknown as typeof fetch);

    expect(fetchImpl).toHaveBeenCalledWith(`/api/video?url=${encodeURIComponent(url)}`, expect.anything());
    expect(result.metadata.title).toBe('Sample');
    expect(result.cues).toEqual([{ startSec: 0, durationSec: 5, text: 'Hi' }]);
    expect(result.captionsAvailable).toBe(true);
  });

  it('throws the server error message for a failed request', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: 'Invalid YouTube video URL or ID.' }, 400));

    await expect(fetchVideoFromApi('nope', fetchImpl as unknown as typeof fetch)).rejects.toThrow(
      'Invalid YouTube video URL or ID.'
    );
  });

  it('throws a readable error when the network is down', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });

    await expect(fetchVideoFromApi('https://youtu.be/dQw4w9WgXcQ', fetchImpl as unknown as typeof fetch)).rejects.toThrow(
      'Could not reach the FocusReels API.'
    );
  });

  it('rejects a reply without metadata', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ cues: [] }));

    await expect(fetchVideoFromApi('https://youtu.be/dQw4w9WgXcQ', fetchImpl as unknown as typeof fetch)).rejects.toThrow(
      'unexpected video response'
    );
  });

  it('aborts and rejects when headers arrive but response.json() stalls past the timeout', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: () => new Promise<unknown>(() => undefined)
      }));

      const promise = fetchVideoFromApi('https://youtu.be/dQw4w9WgXcQ', fetchImpl as unknown as typeof fetch, {
        timeoutMs: 15_000
      });
      const assertion = expect(promise).rejects.toThrow('Could not reach the FocusReels API.');
      await vi.advanceTimersByTimeAsync(15_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('analyzeVideoWithApi', () => {
  const payload = {
    videoId: 'dQw4w9WgXcQ',
    videoTitle: 'Sample',
    durationSec: 120,
    cues: [{ startSec: 0, durationSec: 5, text: 'Hi' }],
    targetSegmentSec: 60,
    aiConfig: { provider: 'ollama' as const, model: 'llama3.2' }
  };

  it('posts the payload as JSON and returns the reels', async () => {
    const reel = {
      id: 'dQw4w9WgXcQ-0',
      videoId: 'dQw4w9WgXcQ',
      index: 0,
      startSec: 0,
      endSec: 60,
      title: 'Intro',
      relevance: 'core',
      source: 'ai'
    };
    const fetchImpl = vi.fn(async () => jsonResponse({ reels: [reel], cached: true }));

    const result = await analyzeVideoWithApi(payload, fetchImpl as unknown as typeof fetch);

    const [input, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(input).toBe('/api/analyze');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual(payload);
    expect(result.cached).toBe(true);
    expect(result.reels).toEqual([reel]);
  });

  it('throws the server error message when analysis fails', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: 'AI analysis failed.' }, 502));

    await expect(analyzeVideoWithApi(payload, fetchImpl as unknown as typeof fetch)).rejects.toThrow(
      'AI analysis failed.'
    );
  });
});
