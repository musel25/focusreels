import { describe, expect, it } from 'vitest';
import {
  buildThumbnailUrl,
  formatTimestamp,
  generateChapterReels,
  generateFixedReels,
  generateReels,
  generateTranscriptAlignedReels,
  parseYouTubeUrl
} from '../../src/segmenter/index.js';
import type { ReelSegment, TranscriptCue, YouTubeChapter } from '../../src/types.js';

const VIDEO_ID = 'dQw4w9WgXcQ';
const FIVE_HOURS_SEC = 18000;

function expectCoversWithoutGaps(reels: ReelSegment[], durationSec: number): void {
  expect(reels.length).toBeGreaterThan(0);
  expect(reels[0]?.startSec).toBe(0);
  expect(reels[reels.length - 1]?.endSec).toBe(durationSec);

  for (let i = 1; i < reels.length; i++) {
    const prev = reels[i - 1];
    const cur = reels[i];
    if (!prev || !cur) {
      throw new Error(`missing reel at position ${i}`);
    }
    expect(cur.startSec).toBeLessThanOrEqual(prev.endSec);
    expect(cur.startSec).toBeGreaterThanOrEqual(prev.startSec);
    expect(cur.endSec).toBeGreaterThan(cur.startSec);
  }
}

function expectSequentialIndexesAndUniqueIds(reels: ReelSegment[]): void {
  reels.forEach((reel, position) => expect(reel.index).toBe(position));
  expect(new Set(reels.map((reel) => reel.id)).size).toBe(reels.length);
}

function titles(reels: ReelSegment[]): string[] {
  return reels.map((reel) => reel.title);
}

describe('parseYouTubeUrl', () => {
  it.each([
    ['standard watch URL', `https://www.youtube.com/watch?v=${VIDEO_ID}`],
    ['watch URL without www', `https://youtube.com/watch?v=${VIDEO_ID}`],
    ['mobile watch URL', `https://m.youtube.com/watch?v=${VIDEO_ID}`],
    ['watch URL without scheme', `www.youtube.com/watch?v=${VIDEO_ID}`],
    ['upper-case scheme and host', `HTTP://YOUTUBE.COM/watch?v=${VIDEO_ID}`],
    ['watch URL with extra params', `https://www.youtube.com/watch?v=${VIDEO_ID}&list=PL123`],
    ['youtu.be short link', `https://youtu.be/${VIDEO_ID}`],
    ['shorts URL', `https://www.youtube.com/shorts/${VIDEO_ID}`],
    ['embed URL', `https://www.youtube.com/embed/${VIDEO_ID}`],
    ['live URL', `https://www.youtube.com/live/${VIDEO_ID}`],
    ['bare 11-character ID', VIDEO_ID],
    ['bare ID with surrounding spaces', `  ${VIDEO_ID}  `]
  ])('accepts %s', (_label, input) => {
    const result = parseYouTubeUrl(input);
    expect(result).toEqual({
      videoId: VIDEO_ID,
      normalizedUrl: `https://www.youtube.com/watch?v=${VIDEO_ID}`
    });
    expect(result).not.toHaveProperty('startSec');
  });

  it('reads integer seconds from t', () => {
    expect(parseYouTubeUrl(`https://www.youtube.com/watch?v=${VIDEO_ID}&t=95`)).toEqual({
      videoId: VIDEO_ID,
      normalizedUrl: `https://www.youtube.com/watch?v=${VIDEO_ID}&t=95`,
      startSec: 95
    });
  });

  it.each([
    ['1h2m3s', 3723],
    ['4m20s', 260],
    ['30s', 30],
    ['2h', 7200],
    ['5m', 300]
  ])('reads t=%s as %i seconds', (raw, expected) => {
    const result = parseYouTubeUrl(`https://youtu.be/${VIDEO_ID}?t=${raw}`);
    expect(result?.startSec).toBe(expected);
  });

  it('reads the start parameter', () => {
    expect(parseYouTubeUrl(`https://www.youtube.com/watch?v=${VIDEO_ID}&start=42`)?.startSec).toBe(
      42
    );
  });

  it('prefers a valid t over start, and skips an invalid t', () => {
    expect(parseYouTubeUrl(`https://www.youtube.com/watch?v=${VIDEO_ID}&t=10&start=99`)?.startSec).toBe(
      10
    );
    expect(parseYouTubeUrl(`https://www.youtube.com/watch?v=${VIDEO_ID}&t=abc&start=12`)?.startSec).toBe(
      12
    );
  });

  it('keeps a zero start but leaves it out of the normalized URL', () => {
    const result = parseYouTubeUrl(`https://www.youtube.com/watch?v=${VIDEO_ID}&t=0`);
    expect(result?.startSec).toBe(0);
    expect(result?.normalizedUrl).toBe(`https://www.youtube.com/watch?v=${VIDEO_ID}`);
  });

  it('ignores time values it cannot read', () => {
    for (const raw of ['', '5x', '1h2', 'm5']) {
      const result = parseYouTubeUrl(`https://www.youtube.com/watch?v=${VIDEO_ID}&t=${raw}`);
      expect(result).not.toBeNull();
      expect(result).not.toHaveProperty('startSec');
    }
  });

  it('reads the start time from a youtu.be link', () => {
    expect(parseYouTubeUrl(`https://youtu.be/${VIDEO_ID}?t=1m30s`)?.startSec).toBe(90);
  });

  it.each([
    ['empty string', ''],
    ['whitespace only', '   '],
    ['non-YouTube host', `https://example.com/watch?v=${VIDEO_ID}`],
    ['lookalike host', `https://youtube.com.evil.com/watch?v=${VIDEO_ID}`],
    ['host that ends in youtube.com', `https://notyoutube.com/watch?v=${VIDEO_ID}`],
    ['unsupported protocol', `ftp://www.youtube.com/watch?v=${VIDEO_ID}`],
    ['watch URL without v', 'https://www.youtube.com/watch'],
    ['video ID too short', 'https://www.youtube.com/watch?v=short'],
    ['video ID too long', `https://www.youtube.com/watch?v=${VIDEO_ID}extra`],
    ['channel page', 'https://www.youtube.com/channel/UC123'],
    ['youtu.be without ID', 'https://youtu.be/'],
    ['10-character bare ID', 'dQw4w9WgXc'],
    ['12-character bare ID', 'dQw4w9WgXcQQ'],
    ['plain text', 'not a url']
  ])('returns null for %s', (_label, input) => {
    expect(parseYouTubeUrl(input)).toBeNull();
  });

  it('returns null for a non-string input', () => {
    expect(parseYouTubeUrl(undefined as unknown as string)).toBeNull();
  });
});

describe('buildThumbnailUrl', () => {
  it('builds the hqdefault thumbnail URL', () => {
    expect(buildThumbnailUrl(VIDEO_ID)).toBe(`https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg`);
  });
});

describe('formatTimestamp', () => {
  it.each([
    [0, '0:00'],
    [5, '0:05'],
    [59.9, '0:59'],
    [65, '1:05'],
    [599, '9:59'],
    [600, '10:00'],
    [3599, '59:59'],
    [3600, '1:00:00'],
    [3723, '1:02:03'],
    [18000, '5:00:00']
  ])('formats %p seconds as %s', (seconds, expected) => {
    expect(formatTimestamp(seconds)).toBe(expected);
  });

  it('clamps negative, NaN and infinite values to 0:00', () => {
    expect(formatTimestamp(-5)).toBe('0:00');
    expect(formatTimestamp(Number.NaN)).toBe('0:00');
    expect(formatTimestamp(Number.POSITIVE_INFINITY)).toBe('0:00');
  });
});

describe('generateFixedReels', () => {
  it('covers a 5-hour tutorial with 60-second reels and no gaps', () => {
    const reels = generateFixedReels({
      videoId: VIDEO_ID,
      durationSec: FIVE_HOURS_SEC,
      segmentSec: 60
    });

    expect(reels).toHaveLength(300);
    expectCoversWithoutGaps(reels, FIVE_HOURS_SEC);
    expectSequentialIndexesAndUniqueIds(reels);
    expect(reels[0]).toEqual({
      id: `${VIDEO_ID}-fixed-0`,
      videoId: VIDEO_ID,
      index: 0,
      startSec: 0,
      endSec: 60,
      title: 'Part 1',
      relevance: 'core',
      source: 'fixed'
    });
    reels.forEach((reel) => {
      expect(reel.source).toBe('fixed');
      expect(reel.relevance).toBe('core');
    });
  });

  it('keeps an 18-second video in a single reel', () => {
    const reels = generateFixedReels({ videoId: VIDEO_ID, durationSec: 18, segmentSec: 60 });

    expect(reels).toHaveLength(1);
    expect(reels[0]).toMatchObject({ startSec: 0, endSec: 18, title: 'Part 1' });
  });

  it('clamps segmentSec to at least 5 seconds', () => {
    const reels = generateFixedReels({ videoId: VIDEO_ID, durationSec: 18, segmentSec: 2 });

    expect(reels.map((reel) => [reel.startSec, reel.endSec])).toEqual([
      [0, 5],
      [5, 10],
      [10, 18]
    ]);
  });

  it('applies overlap to the start of every reel after the first', () => {
    const reels = generateFixedReels({
      videoId: VIDEO_ID,
      durationSec: 300,
      segmentSec: 60,
      overlapSec: 10
    });

    expect(reels.map((reel) => [reel.startSec, reel.endSec]).slice(0, 3)).toEqual([
      [0, 60],
      [50, 120],
      [110, 180]
    ]);
    expectCoversWithoutGaps(reels, 300);
  });

  it('limits overlap to one third of segmentSec', () => {
    const reels = generateFixedReels({
      videoId: VIDEO_ID,
      durationSec: 90,
      segmentSec: 30,
      overlapSec: 100
    });

    expect(reels[1]?.startSec).toBe(20);
  });

  it('treats negative overlap as zero', () => {
    const reels = generateFixedReels({
      videoId: VIDEO_ID,
      durationSec: 120,
      segmentSec: 60,
      overlapSec: -5
    });

    expect(reels[1]?.startSec).toBe(60);
  });

  it('ends the last reel exactly at a fractional duration', () => {
    const reels = generateFixedReels({ videoId: VIDEO_ID, durationSec: 100.5, segmentSec: 60 });

    expect(reels.map((reel) => [reel.startSec, reel.endSec])).toEqual([
      [0, 60],
      [60, 100.5]
    ]);
  });

  it('uses the custom title prefix', () => {
    const reels = generateFixedReels({
      videoId: VIDEO_ID,
      durationSec: 120,
      segmentSec: 60,
      titlePrefix: 'Clip'
    });

    expect(titles(reels)).toEqual(['Clip 1', 'Clip 2']);
  });

  it.each([0, -10, Number.NaN, Number.POSITIVE_INFINITY])(
    'returns no reels for duration %p',
    (durationSec) => {
      expect(generateFixedReels({ videoId: VIDEO_ID, durationSec, segmentSec: 60 })).toEqual([]);
    }
  );
});

describe('generateChapterReels', () => {
  it('fills gaps before, between and after chapters', () => {
    const chapters: YouTubeChapter[] = [
      { title: 'A', startSec: 60, endSec: 120 },
      { title: 'B', startSec: 180, endSec: 240 }
    ];

    const reels = generateChapterReels({ videoId: VIDEO_ID, durationSec: 300, chapters });

    expect(reels.map((reel) => [reel.title, reel.startSec, reel.endSec])).toEqual([
      ['Intro', 0, 60],
      ['A', 60, 120],
      ['Interlude', 120, 180],
      ['B', 180, 240],
      ['Outro', 240, 300]
    ]);
    expectCoversWithoutGaps(reels, 300);
    expectSequentialIndexesAndUniqueIds(reels);
    reels.forEach((reel) => {
      expect(reel.source).toBe('chapters');
      expect(reel.relevance).toBe('core');
    });
  });

  it('sorts chapters and trims overlapping ones', () => {
    const chapters: YouTubeChapter[] = [
      { title: 'Second', startSec: 100, endSec: 200 },
      { title: 'First', startSec: 0, endSec: 120 }
    ];

    const reels = generateChapterReels({ videoId: VIDEO_ID, durationSec: 200, chapters });

    expect(reels.map((reel) => [reel.title, reel.startSec, reel.endSec])).toEqual([
      ['First (Part 1/2)', 0, 60],
      ['First (Part 2/2)', 60, 120],
      ['Second', 120, 200]
    ]);
    expectCoversWithoutGaps(reels, 200);
  });

  it('splits a chapter longer than maxSegmentSec into equal parts', () => {
    const chapters: YouTubeChapter[] = [{ title: 'Long', startSec: 0, endSec: 250 }];

    const reels = generateChapterReels({ videoId: VIDEO_ID, durationSec: 250, chapters });

    expect(titles(reels)).toEqual([
      'Long (Part 1/3)',
      'Long (Part 2/3)',
      'Long (Part 3/3)'
    ]);
    expect(reels[0]?.endSec).toBeCloseTo(250 / 3, 6);
    expect(reels[2]?.endSec).toBe(250);
    expectCoversWithoutGaps(reels, 250);
  });

  it('uses the default 90-second maximum', () => {
    const chapters: YouTubeChapter[] = [{ title: 'Chapter', startSec: 0, endSec: 90 }];

    const reels = generateChapterReels({ videoId: VIDEO_ID, durationSec: 90, chapters });

    expect(titles(reels)).toEqual(['Chapter']);
  });

  it('respects a custom maxSegmentSec and splits gap spans too', () => {
    const reels = generateChapterReels({
      videoId: VIDEO_ID,
      durationSec: 100,
      chapters: [],
      maxSegmentSec: 40
    });

    expect(titles(reels)).toEqual([
      'Full video (Part 1/3)',
      'Full video (Part 2/3)',
      'Full video (Part 3/3)'
    ]);
  });

  it('clamps chapters that run past the video end', () => {
    const chapters: YouTubeChapter[] = [{ title: 'Overrun', startSec: 50, endSec: 999 }];

    const reels = generateChapterReels({ videoId: VIDEO_ID, durationSec: 100, chapters });

    expect(reels.map((reel) => [reel.title, reel.startSec, reel.endSec])).toEqual([
      ['Intro', 0, 50],
      ['Overrun', 50, 100]
    ]);
  });

  it('names an untitled chapter by its position', () => {
    const chapters: YouTubeChapter[] = [{ title: '   ', startSec: 0, endSec: 50 }];

    const reels = generateChapterReels({ videoId: VIDEO_ID, durationSec: 100, chapters });

    expect(titles(reels)).toEqual(['Chapter 1', 'Outro']);
  });

  it('ignores chapters with non-finite times', () => {
    const chapters: YouTubeChapter[] = [
      { title: 'Broken', startSec: Number.NaN, endSec: 50 },
      { title: 'Good', startSec: 0, endSec: 50 }
    ];

    const reels = generateChapterReels({ videoId: VIDEO_ID, durationSec: 100, chapters });

    expect(titles(reels)).toEqual(['Good', 'Outro']);
  });

  it('covers the whole video as one span when no chapters are usable', () => {
    const reels = generateChapterReels({ videoId: VIDEO_ID, durationSec: 60, chapters: [] });

    expect(titles(reels)).toEqual(['Full video']);
    expectCoversWithoutGaps(reels, 60);
  });

  it('applies overlap to reels after the first', () => {
    const chapters: YouTubeChapter[] = [
      { title: 'A', startSec: 0, endSec: 60 },
      { title: 'B', startSec: 60, endSec: 120 }
    ];

    const reels = generateChapterReels({
      videoId: VIDEO_ID,
      durationSec: 120,
      chapters,
      overlapSec: 5
    });

    expect(reels.map((reel) => [reel.startSec, reel.endSec])).toEqual([
      [0, 60],
      [55, 120]
    ]);
  });

  it('returns no reels for an invalid duration', () => {
    expect(generateChapterReels({ videoId: VIDEO_ID, durationSec: 0, chapters: [] })).toEqual([]);
  });
});

describe('generateTranscriptAlignedReels', () => {
  function cue(startSec: number, durationSec: number, text: string): TranscriptCue {
    return { startSec, durationSec, text };
  }

  it('covers a 5-hour tutorial and keeps reels between the default bounds', () => {
    const cues: TranscriptCue[] = [];
    for (let t = 0; t < FIVE_HOURS_SEC; t += 3) {
      cues.push(cue(t, 3, 'word'));
    }

    const reels = generateTranscriptAlignedReels({
      videoId: VIDEO_ID,
      durationSec: FIVE_HOURS_SEC,
      cues
    });

    expect(reels).toHaveLength(300);
    expectCoversWithoutGaps(reels, FIVE_HOURS_SEC);
    expectSequentialIndexesAndUniqueIds(reels);
    reels.forEach((reel) => {
      expect(reel.source).toBe('transcript');
      expect(reel.relevance).toBe('core');
      expect(reel.endSec - reel.startSec).toBe(60);
    });
  });

  it('keeps an 18-second video in a single reel', () => {
    const cues = [
      cue(0, 6, 'Hello there.'),
      cue(6, 6, 'this is a test'),
      cue(12, 6, 'bye')
    ];

    const reels = generateTranscriptAlignedReels({ videoId: VIDEO_ID, durationSec: 18, cues });

    expect(reels).toHaveLength(1);
    expect(reels[0]).toMatchObject({
      id: `${VIDEO_ID}-transcript-0`,
      startSec: 0,
      endSec: 18,
      title: 'Hello there. this is a test bye'
    });
  });

  it('snaps the cut to a sentence ending near the target', () => {
    const cues = [
      cue(0, 20, 'Intro to the topic'),
      cue(20, 20, 'and more details here'),
      cue(40, 20, 'continuing without stop'),
      cue(60, 10, 'Now we finish the idea.'),
      cue(70, 20, 'Next topic begins'),
      cue(90, 30, 'and it goes on until the end.')
    ];

    const reels = generateTranscriptAlignedReels({
      videoId: VIDEO_ID,
      durationSec: 120,
      cues
    });

    expect(reels.map((reel) => [reel.startSec, reel.endSec])).toEqual([
      [0, 70],
      [70, 120]
    ]);
    expect(reels[0]?.title).toBe('Intro to the topic and more details here...');
  });

  it('prefers a natural pause when no sentence ending is in range', () => {
    const cues = [
      cue(0, 30, 'alpha beta'),
      cue(30, 20, 'gamma delta'),
      cue(53, 30, 'epsilon zeta'),
      cue(83, 30, 'eta theta')
    ];

    const reels = generateTranscriptAlignedReels({
      videoId: VIDEO_ID,
      durationSec: 150,
      cues
    });

    expect(reels.map((reel) => reel.endSec)).toEqual([50, 113, 150]);
    expectCoversWithoutGaps(reels, 150);
  });

  it('falls back to the nearest cue end when there is no sentence or pause', () => {
    const cues = [cue(0, 30, 'alpha'), cue(30, 30, 'beta'), cue(60, 30, 'gamma'), cue(90, 30, 'delta')];

    const reels = generateTranscriptAlignedReels({
      videoId: VIDEO_ID,
      durationSec: 120,
      cues
    });

    expect(reels.map((reel) => reel.endSec)).toEqual([60, 120]);
  });

  it('cuts at the target when there are no cues, and keeps every reel in bounds', () => {
    const reels = generateTranscriptAlignedReels({
      videoId: VIDEO_ID,
      durationSec: 200,
      cues: []
    });

    expect(reels.map((reel) => [reel.startSec, reel.endSec])).toEqual([
      [0, 60],
      [60, 120],
      [120, 200]
    ]);
    expectCoversWithoutGaps(reels, 200);
  });

  it('avoids a tail shorter than the minimum', () => {
    const reels = generateTranscriptAlignedReels({
      videoId: VIDEO_ID,
      durationSec: 100,
      cues: [],
      targetSegmentSec: 95
    });

    expect(reels.map((reel) => [reel.startSec, reel.endSec])).toEqual([
      [0, 75],
      [75, 100]
    ]);
  });

  it('honours custom target, minimum and maximum lengths', () => {
    const reels = generateTranscriptAlignedReels({
      videoId: VIDEO_ID,
      durationSec: 100,
      cues: [],
      targetSegmentSec: 30,
      minSegmentSec: 20,
      maxSegmentSec: 40
    });

    expect(reels.map((reel) => reel.endSec)).toEqual([30, 60, 100]);
    expectCoversWithoutGaps(reels, 100);
  });

  it('applies overlap to reels after the first and caps overlap at one third of the target', () => {
    const cues = [
      cue(0, 20, 'Intro to the topic'),
      cue(20, 20, 'and more details here'),
      cue(40, 20, 'continuing without stop'),
      cue(60, 10, 'Now we finish the idea.'),
      cue(70, 20, 'Next topic begins'),
      cue(90, 30, 'and it goes on until the end.')
    ];

    const reels = generateTranscriptAlignedReels({
      videoId: VIDEO_ID,
      durationSec: 120,
      cues,
      overlapSec: 100
    });

    expect(reels.map((reel) => [reel.startSec, reel.endSec])).toEqual([
      [0, 70],
      [50, 120]
    ]);
  });

  it('ignores invalid cues and cues that start after the video', () => {
    const cues = [
      cue(Number.NaN, 5, 'broken'),
      cue(0, 10, 'Real start.'),
      cue(500, 5, 'after the end.')
    ];

    const reels = generateTranscriptAlignedReels({
      videoId: VIDEO_ID,
      durationSec: 30,
      cues
    });

    expect(reels).toHaveLength(1);
    expect(reels[0]?.title).toBe('Real start.');
  });

  it('returns no reels for an invalid duration', () => {
    expect(
      generateTranscriptAlignedReels({ videoId: VIDEO_ID, durationSec: 0, cues: [] })
    ).toEqual([]);
  });
});

describe('generateReels', () => {
  it('uses transcript alignment when cues are present', () => {
    const reels = generateReels({
      videoId: VIDEO_ID,
      durationSec: 120,
      cues: [{ startSec: 0, durationSec: 120, text: 'One long cue.' }],
      chapters: [{ title: 'Ignored', startSec: 0, endSec: 60 }]
    });

    expect(reels.every((reel) => reel.source === 'transcript')).toBe(true);
    expectCoversWithoutGaps(reels, 120);
  });

  it('uses chapters when there are no cues', () => {
    const reels = generateReels({
      videoId: VIDEO_ID,
      durationSec: 300,
      cues: [],
      chapters: [{ title: 'Only', startSec: 60, endSec: 300 }]
    });

    expect(reels.every((reel) => reel.source === 'chapters')).toBe(true);
    expect(titles(reels)).toEqual([
      'Intro',
      'Only (Part 1/3)',
      'Only (Part 2/3)',
      'Only (Part 3/3)'
    ]);
  });

  it('falls back to fixed reels with a 60-second default', () => {
    const reels = generateReels({ videoId: VIDEO_ID, durationSec: FIVE_HOURS_SEC });

    expect(reels).toHaveLength(300);
    expect(reels.every((reel) => reel.source === 'fixed')).toBe(true);
    expectCoversWithoutGaps(reels, FIVE_HOURS_SEC);
  });

  it('passes targetSegmentSec to fixed reels', () => {
    const reels = generateReels({
      videoId: VIDEO_ID,
      durationSec: 90,
      targetSegmentSec: 30
    });

    expect(reels).toHaveLength(3);
    expect(reels.every((reel) => reel.source === 'fixed')).toBe(true);
  });

  it('treats empty cue and chapter lists as absent', () => {
    const reels = generateReels({
      videoId: VIDEO_ID,
      durationSec: 18,
      cues: [],
      chapters: []
    });

    expect(reels).toHaveLength(1);
    expect(reels[0]?.source).toBe('fixed');
  });
});

describe('review regression guards', () => {
  it('rejects invalid video IDs in buildThumbnailUrl', () => {
    expect(() => buildThumbnailUrl('x?evil=1#')).toThrow(RangeError);
    expect(() => buildThumbnailUrl('../../../evil')).toThrow(RangeError);
    expect(() => buildThumbnailUrl('short')).toThrow(RangeError);
  });

  it('ignores non-finite start timestamps in YouTube URLs', () => {
    const huge = '9'.repeat(400);
    const parsed = parseYouTubeUrl(`https://www.youtube.com/watch?v=${VIDEO_ID}&t=${huge}`);
    expect(parsed).toEqual({
      videoId: VIDEO_ID,
      normalizedUrl: `https://www.youtube.com/watch?v=${VIDEO_ID}`
    });
  });

  it('rejects non-http and credential-spoofed URLs', () => {
    expect(parseYouTubeUrl(`javascript://youtube.com/watch?v=${VIDEO_ID}`)).toBeNull();
    expect(parseYouTubeUrl(`https://youtube.com@evil.com/watch?v=${VIDEO_ID}`)).toBeNull();
  });

  it('merges short tails below 5s into the previous fixed or chapter reel', () => {
    const fixed = generateFixedReels({ videoId: VIDEO_ID, durationSec: 61, segmentSec: 60 });
    expect(fixed).toHaveLength(1);
    expect(fixed[0]?.endSec).toBe(61);

    const chapters = generateChapterReels({
      videoId: VIDEO_ID,
      durationSec: 100,
      chapters: [{ title: 'Main', startSec: 0, endSec: 99.8 }]
    });
    expect(chapters).toHaveLength(2);
    expect(chapters[1]?.endSec).toBe(100);
  });

  it('handles missing chapter titles and non-finite durations safely', () => {
    const chapters = generateChapterReels({
      videoId: VIDEO_ID,
      durationSec: 60,
      chapters: [{ title: undefined as unknown as string, startSec: 0, endSec: 60 }]
    });
    expect(chapters[0]?.title).toBe('Chapter 1');

    expect(generateChapterReels({ videoId: VIDEO_ID, durationSec: Number.NaN, chapters: [] })).toEqual([]);
    expect(generateTranscriptAlignedReels({ videoId: VIDEO_ID, durationSec: Number.POSITIVE_INFINITY, cues: [] })).toEqual([]);
  });
});
