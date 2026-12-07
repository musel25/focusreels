// @vitest-environment node

import { describe, expect, it, vi } from 'vitest';
import { loadYouTubeStoryboard } from '../../server/courses/youtube-storyboard';

const videoId = 'AbCdEf12345';
const video = { videoId, durationSec: 100 };
const firstSheet = `https://i.ytimg.com/sb/${videoId}/M0.jpg`;
const secondSheet = `https://i.ytimg.com/sb/${videoId}/M1.jpg`;
const webp = Buffer.from('524946460000000057454250', 'hex');
const jpeg = Buffer.from('/9j/4Q==', 'base64');
const metadata = {
  id: videoId, duration: 100, width: 160, height: 90, rows: 2, columns: 3, fps: 0.1, protocol: 'mhtml',
  fragments: [{ url: firstSheet }, { url: secondSheet }]
};

describe('YouTube course storyboards', () => {
  it('uses the canonical link, reuses a sheet, and returns timestamped crops in source order', async () => {
    const run = vi.fn().mockResolvedValueOnce(Buffer.from(JSON.stringify(metadata))).mockResolvedValue(jpeg);
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response(webp));
    const storyboard = await loadYouTubeStoryboard(video, { run, fetchImpl });

    expect(run.mock.calls[0]?.[0]).toBe('yt-dlp');
    expect(run.mock.calls[0]?.[1]).toEqual(expect.arrayContaining([
      '--ignore-config', '--no-playlist', 'sb0', `https://www.youtube.com/watch?v=${videoId}`
    ]));
    const result = await storyboard?.({ startSec: 21, endSec: 49 }, 8);
    expect(result).toEqual([
      { timeSec: 30, imageDataUrl: 'data:image/jpeg;base64,/9j/4Q==' },
      { timeSec: 40, imageDataUrl: 'data:image/jpeg;base64,/9j/4Q==' }
    ]);
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(firstSheet,
      expect.objectContaining({ redirect: 'error' }));
    expect(run.mock.calls[1]?.[1]).toEqual(expect.arrayContaining(['webp:-', '160x90+0+90']));
    expect(run.mock.calls[2]?.[1]).toEqual(expect.arrayContaining(['160x90+160+90']));
  });

  it('skips foreign sheets and an extractor result with a different duration', async () => {
    const run = vi.fn().mockResolvedValueOnce(Buffer.from(JSON.stringify({
      ...metadata, fragments: [{ url: 'https://other.example/image.jpg' }, { url: secondSheet }]
    }))).mockResolvedValueOnce(Buffer.from(JSON.stringify({ ...metadata, duration: 110 })));
    const fetchImpl = vi.fn<typeof fetch>();
    const sample = await loadYouTubeStoryboard(video, { run, fetchImpl });

    expect(await sample?.({ startSec: 0, endSec: 59 }, 8)).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await loadYouTubeStoryboard(video, { run, fetchImpl })).toBeUndefined();
  });

  it('returns no storyboard when yt-dlp is unavailable', async () => {
    const run = vi.fn().mockRejectedValue(new Error('ENOENT'));
    await expect(loadYouTubeStoryboard(video, { run })).resolves.toBeUndefined();
  });
});
