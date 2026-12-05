import { describe, expect, it } from 'vitest';
import {
  buildRelevancePrompt,
  chunkTranscriptCues,
  filterReelsByWatchMode,
  getPlaybackRateForReel,
  mergeAIReels,
  parseAIReelsResponse,
  summarizeRelevanceBreakdown,
  type ReelSegment,
  type TranscriptChunk,
  type TranscriptCue
} from '@focusreels/core';

const VIDEO_ID = 'vid42';

function cue(startSec: number, durationSec: number, text: string): TranscriptCue {
  return { startSec, durationSec, text };
}

function reel(
  startSec: number,
  endSec: number,
  relevance: ReelSegment['relevance'] = 'core',
  index = 0
): ReelSegment {
  return {
    id: `${VIDEO_ID}-tmp-${index}`,
    videoId: VIDEO_ID,
    index,
    startSec,
    endSec,
    title: `Reel ${startSec}-${endSec}`,
    relevance,
    source: 'ai'
  };
}

function chunkFixture(overrides: Partial<TranscriptChunk> = {}): TranscriptChunk {
  return {
    index: 0,
    startSec: 0,
    endSec: 120,
    cues: [],
    text: '[0s] Hello world\n[60s] Next step',
    ...overrides
  };
}

describe('chunkTranscriptCues', () => {
  it('returns an empty list for no cues', () => {
    expect(chunkTranscriptCues([])).toEqual([]);
  });

  it('formats each cue as "[floor(startSec)s] text" and joins lines with newlines', () => {
    const chunks = chunkTranscriptCues([cue(3.9, 2, 'First line'), cue(10.2, 2, 'Second line')]);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.text).toBe('[3s] First line\n[10s] Second line');
  });

  it('computes chunk start and end from cue start and duration', () => {
    const chunks = chunkTranscriptCues([cue(5, 3, 'a'), cue(20, 10, 'b')]);

    expect(chunks[0]?.startSec).toBe(5);
    expect(chunks[0]?.endSec).toBe(30);
  });

  it('sorts cues by startSec before grouping', () => {
    const chunks = chunkTranscriptCues([cue(30, 1, 'late'), cue(2, 1, 'early')]);

    expect(chunks[0]?.text).toBe('[2s] early\n[30s] late');
    expect(chunks[0]?.cues.map((c) => c.text)).toEqual(['early', 'late']);
  });

  it('skips cues whose text is empty or whitespace only', () => {
    const chunks = chunkTranscriptCues([cue(0, 1, ''), cue(1, 1, '   '), cue(2, 1, 'kept')]);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.cues).toHaveLength(1);
    expect(chunks[0]?.text).toBe('[2s] kept');
  });

  it('assigns sequential indexes starting at 0', () => {
    const cues = Array.from({ length: 6 }, (_, i) => cue(i * 100, 10, `line ${i}`));
    const chunks = chunkTranscriptCues(cues, { maxChunkDurationSec: 150 });

    expect(chunks.length).toBeGreaterThan(1);
    chunks.forEach((chunk, position) => expect(chunk.index).toBe(position));
  });

  it('splits by the default 600 second duration limit', () => {
    const cues = [cue(0, 5, 'a'), cue(500, 5, 'b'), cue(650, 5, 'c')];
    const chunks = chunkTranscriptCues(cues);

    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.cues.map((c) => c.text)).toEqual(['a', 'b']);
    expect(chunks[1]?.cues.map((c) => c.text)).toEqual(['c']);
  });

  it('keeps a chunk together when its span is exactly at the duration limit', () => {
    const chunks = chunkTranscriptCues([cue(0, 10, 'a'), cue(590, 10, 'b')]);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.endSec).toBe(600);
  });

  it('honours a custom maxChunkDurationSec', () => {
    const cues = [cue(0, 10, 'a'), cue(40, 10, 'b')];
    const chunks = chunkTranscriptCues(cues, { maxChunkDurationSec: 30 });

    expect(chunks).toHaveLength(2);
  });

  it('splits by the default 12000 character limit', () => {
    const longText = 'x'.repeat(5000);
    const cues = [cue(0, 1, longText), cue(1, 1, longText), cue(2, 1, longText)];
    const chunks = chunkTranscriptCues(cues);

    expect(chunks).toHaveLength(2);
    chunks.forEach((chunk) => expect(chunk.text.length).toBeLessThanOrEqual(12000));
  });

  it('honours a custom maxCharsPerChunk', () => {
    const cues = [cue(0, 1, 'aaaa'), cue(1, 1, 'bbbb')];
    const chunks = chunkTranscriptCues(cues, { maxCharsPerChunk: 10 });

    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.text).toBe('[0s] aaaa');
    expect(chunks[1]?.text).toBe('[1s] bbbb');
  });

  it('keeps a single cue that is larger than the limits as its own chunk', () => {
    const huge = 'y'.repeat(200);
    const chunks = chunkTranscriptCues([cue(0, 1, huge)], { maxCharsPerChunk: 50 });

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.text).toBe(`[0s] ${huge}`);
  });

  it('falls back to defaults when options are not positive numbers', () => {
    const cues = [cue(0, 5, 'a'), cue(500, 5, 'b')];
    const chunks = chunkTranscriptCues(cues, { maxChunkDurationSec: 0, maxCharsPerChunk: -1 });

    expect(chunks).toHaveLength(1);
  });
});

describe('buildRelevancePrompt', () => {
  it('embeds the chunk transcript text', () => {
    const prompt = buildRelevancePrompt(chunkFixture());

    expect(prompt).toContain('[0s] Hello world');
    expect(prompt).toContain('[60s] Next step');
  });

  it('uses a 60 second target segment by default', () => {
    const prompt = buildRelevancePrompt(chunkFixture());

    expect(prompt).toContain('about 60 seconds');
  });

  it('uses a custom targetSegmentSec when given', () => {
    const prompt = buildRelevancePrompt(chunkFixture(), { targetSegmentSec: 45 });

    expect(prompt).toContain('about 45 seconds');
    expect(prompt).not.toContain('about 60 seconds');
  });

  it('falls back to 60 seconds when targetSegmentSec is invalid', () => {
    const prompt = buildRelevancePrompt(chunkFixture(), { targetSegmentSec: 0 });

    expect(prompt).toContain('about 60 seconds');
  });

  it('includes the video title when provided and omits it otherwise', () => {
    expect(buildRelevancePrompt(chunkFixture(), { videoTitle: ' Intro to SQL ' })).toContain(
      'Video title: Intro to SQL'
    );
    expect(buildRelevancePrompt(chunkFixture())).not.toContain('Video title');
  });

  it('states the chunk time range', () => {
    const prompt = buildRelevancePrompt(chunkFixture({ startSec: 600, endSec: 1200 }));

    expect(prompt).toContain('Transcript range: 600s to 1200s');
  });

  it('asks for sequential reels that cover the whole chunk without dropping content', () => {
    const prompt = buildRelevancePrompt(chunkFixture());

    expect(prompt).toContain('ENTIRE transcript range');
    expect(prompt).toContain('Do not drop tutorial content');
    expect(prompt).toContain('Reels must not leave gaps or overlap');
  });

  it('lists the three relevance values and the required keys', () => {
    const prompt = buildRelevancePrompt(chunkFixture());

    expect(prompt).toContain('"core"');
    expect(prompt).toContain('"example"');
    expect(prompt).toContain('"filler"');
    for (const key of ['startSec', 'endSec', 'title', 'summary', 'relevance']) {
      expect(prompt).toContain(key);
    }
  });

  it('demands a JSON array only, with no prose or code fences', () => {
    const prompt = buildRelevancePrompt(chunkFixture());

    expect(prompt).toContain('Output ONLY a JSON array');
    expect(prompt).toContain('markdown code fences');
  });
});

describe('parseAIReelsResponse', () => {
  const options = { videoId: VIDEO_ID, chunkStartSec: 0, chunkEndSec: 300 };

  it('parses a bare JSON array', () => {
    const raw = JSON.stringify([
      { startSec: 0, endSec: 60, title: 'Intro', summary: 'Welcome', relevance: 'core' },
      { startSec: 60, endSec: 120, title: 'Joke', summary: 'Banter', relevance: 'filler' }
    ]);

    const reels = parseAIReelsResponse(raw, options);

    expect(reels).toEqual([
      {
        id: `${VIDEO_ID}-ai-0`,
        videoId: VIDEO_ID,
        index: 0,
        startSec: 0,
        endSec: 60,
        title: 'Intro',
        summary: 'Welcome',
        relevance: 'core',
        source: 'ai'
      },
      {
        id: `${VIDEO_ID}-ai-1`,
        videoId: VIDEO_ID,
        index: 1,
        startSec: 60,
        endSec: 120,
        title: 'Joke',
        summary: 'Banter',
        relevance: 'filler',
        source: 'ai'
      }
    ]);
  });

  it('parses a JSON array wrapped in a ```json fence', () => {
    const raw =
      '```json\n[{"startSec": 0, "endSec": 45, "title": "Setup", "relevance": "example"}]\n```';

    const reels = parseAIReelsResponse(raw, options);

    expect(reels).toHaveLength(1);
    expect(reels[0]).toMatchObject({ startSec: 0, endSec: 45, title: 'Setup', relevance: 'example' });
  });

  it('parses a fence with no language tag', () => {
    const raw = '```\n[{"startSec": 5, "endSec": 20, "title": "A", "relevance": "core"}]\n```';

    expect(parseAIReelsResponse(raw, options)).toHaveLength(1);
  });

  it('extracts the array from prose before and after it', () => {
    const raw =
      'Here are the reels you asked for:\n[{"startSec": 10, "endSec": 70, "title": "Step", "relevance": "core"}]\nLet me know if you need more.';

    const reels = parseAIReelsResponse(raw, options);

    expect(reels).toHaveLength(1);
    expect(reels[0]?.title).toBe('Step');
  });

  it('extracts the array from prose that contains a fence and other brackets', () => {
    const raw =
      'Note [draft]:\n```json\n[{"startSec": 0, "endSec": 30, "title": "Hi", "relevance": "core"}]\n```\nDone [ok].';

    expect(parseAIReelsResponse(raw, options)).toHaveLength(1);
  });

  it('returns an empty list for malformed JSON without throwing', () => {
    expect(() => parseAIReelsResponse('[{"startSec": 0, "endSec": ', options)).not.toThrow();
    expect(parseAIReelsResponse('[{"startSec": 0, "endSec": ', options)).toEqual([]);
  });

  it('returns an empty list for plain text with no JSON', () => {
    expect(parseAIReelsResponse('I could not divide this transcript.', options)).toEqual([]);
  });

  it('returns an empty list when the JSON is not an array', () => {
    const raw = '{"startSec": 0, "endSec": 60, "title": "Object", "relevance": "core"}';

    expect(parseAIReelsResponse(raw, options)).toEqual([]);
  });

  it('returns an empty list for an empty string', () => {
    expect(parseAIReelsResponse('', options)).toEqual([]);
  });

  it('skips items that are not objects', () => {
    const raw = JSON.stringify([null, 42, 'text', ['nested'], { startSec: 0, endSec: 30, title: 'OK' }]);

    const reels = parseAIReelsResponse(raw, options);

    expect(reels).toHaveLength(1);
    expect(reels[0]?.title).toBe('OK');
  });

  it('discards inverted items where endSec is not after startSec', () => {
    const raw = JSON.stringify([
      { startSec: 50, endSec: 20, title: 'Inverted', relevance: 'core' },
      { startSec: 30, endSec: 30, title: 'Zero length', relevance: 'core' },
      { startSec: 100, endSec: 140, title: 'Valid', relevance: 'core' }
    ]);

    const reels = parseAIReelsResponse(raw, options);

    expect(reels.map((r) => r.title)).toEqual(['Valid']);
  });

  it('discards items with missing or non-numeric timestamps', () => {
    const raw = JSON.stringify([
      { endSec: 30, title: 'No start', relevance: 'core' },
      { startSec: 'soon', endSec: 30, title: 'Bad start', relevance: 'core' },
      { startSec: 0, endSec: 30, title: 'Good', relevance: 'core' }
    ]);

    const reels = parseAIReelsResponse(raw, options);

    expect(reels.map((r) => r.title)).toEqual(['Good']);
  });

  it('clamps timestamps to the chunk range', () => {
    const raw = JSON.stringify([{ startSec: -20, endSec: 500, title: 'Wide', relevance: 'core' }]);

    const reels = parseAIReelsResponse(raw, {
      videoId: VIDEO_ID,
      chunkStartSec: 100,
      chunkEndSec: 400
    });

    expect(reels).toHaveLength(1);
    expect(reels[0]?.startSec).toBe(100);
    expect(reels[0]?.endSec).toBe(400);
  });

  it('discards items that lie entirely outside the chunk range', () => {
    const raw = JSON.stringify([
      { startSec: 500, endSec: 600, title: 'After', relevance: 'core' },
      { startSec: -90, endSec: -10, title: 'Before', relevance: 'core' }
    ]);

    expect(parseAIReelsResponse(raw, options)).toEqual([]);
  });

  it('resolves overlaps sequentially by moving the later start forward', () => {
    const raw = JSON.stringify([
      { startSec: 0, endSec: 62, title: 'First', relevance: 'core' },
      { startSec: 60, endSec: 120, title: 'Second', relevance: 'core' }
    ]);

    const reels = parseAIReelsResponse(raw, options);

    expect(reels[0]).toMatchObject({ startSec: 0, endSec: 62 });
    expect(reels[1]).toMatchObject({ startSec: 62, endSec: 120 });
  });

  it('drops an item that is fully covered by an earlier item', () => {
    const raw = JSON.stringify([
      { startSec: 0, endSec: 100, title: 'Long', relevance: 'core' },
      { startSec: 20, endSec: 60, title: 'Inside', relevance: 'core' }
    ]);

    const reels = parseAIReelsResponse(raw, options);

    expect(reels.map((r) => r.title)).toEqual(['Long']);
  });

  it('sorts out-of-order items by start time', () => {
    const raw = JSON.stringify([
      { startSec: 120, endSec: 180, title: 'Third', relevance: 'core' },
      { startSec: 0, endSec: 60, title: 'First', relevance: 'core' }
    ]);

    const reels = parseAIReelsResponse(raw, options);

    expect(reels.map((r) => r.title)).toEqual(['First', 'Third']);
  });

  it('normalises relevance values and maps unknown values to core', () => {
    const raw = JSON.stringify([
      { startSec: 0, endSec: 10, title: 'a', relevance: ' Example ' },
      { startSec: 10, endSec: 20, title: 'b', relevance: 'important' },
      { startSec: 20, endSec: 30, title: 'c' },
      { startSec: 30, endSec: 40, title: 'd', relevance: 'FILLER' }
    ]);

    const reels = parseAIReelsResponse(raw, options);

    expect(reels.map((r) => r.relevance)).toEqual(['example', 'core', 'core', 'filler']);
  });

  it('uses a fallback title when the title is missing', () => {
    const raw = JSON.stringify([{ startSec: 0, endSec: 30, relevance: 'core' }]);

    expect(parseAIReelsResponse(raw, options)[0]?.title).toBe('Reel 1');
  });

  it('omits summary when it is missing or blank', () => {
    const raw = JSON.stringify([
      { startSec: 0, endSec: 30, title: 'a', summary: '   ', relevance: 'core' }
    ]);

    const reel0 = parseAIReelsResponse(raw, options)[0];

    expect(reel0).toBeDefined();
    expect('summary' in (reel0 ?? {})).toBe(false);
  });

  it('starts indexes and IDs at startIndex', () => {
    const raw = JSON.stringify([
      { startSec: 0, endSec: 30, title: 'a', relevance: 'core' },
      { startSec: 30, endSec: 60, title: 'b', relevance: 'core' }
    ]);

    const reels = parseAIReelsResponse(raw, { ...options, startIndex: 5 });

    expect(reels.map((r) => r.index)).toEqual([5, 6]);
    expect(reels.map((r) => r.id)).toEqual([`${VIDEO_ID}-ai-5`, `${VIDEO_ID}-ai-6`]);
  });
});

describe('mergeAIReels', () => {
  it('flattens chunk results and sorts them by start time', () => {
    const merged = mergeAIReels(
      [[reel(120, 180, 'core')], [reel(0, 60, 'example')], [reel(60, 120, 'filler')]],
      VIDEO_ID,
      180
    );

    expect(merged.map((r) => [r.startSec, r.endSec])).toEqual([
      [0, 60],
      [60, 120],
      [120, 180]
    ]);
    expect(merged.map((r) => r.relevance)).toEqual(['example', 'filler', 'core']);
  });

  it('re-indexes reels from 0 and builds IDs from the video ID', () => {
    const merged = mergeAIReels(
      [[reel(0, 60)], [reel(60, 120)], [reel(120, 180)]],
      VIDEO_ID,
      180
    );

    expect(merged.map((r) => r.index)).toEqual([0, 1, 2]);
    expect(merged.map((r) => r.id)).toEqual([
      `${VIDEO_ID}-ai-0`,
      `${VIDEO_ID}-ai-1`,
      `${VIDEO_ID}-ai-2`
    ]);
    expect(merged.every((r) => r.videoId === VIDEO_ID)).toBe(true);
  });

  it('resolves overlaps between chunks', () => {
    const merged = mergeAIReels(
      [[reel(0, 65)], [reel(60, 120)]],
      VIDEO_ID,
      120
    );

    expect(merged.map((r) => [r.startSec, r.endSec])).toEqual([
      [0, 65],
      [65, 120]
    ]);
  });

  it('fills a gap at the start of the video', () => {
    const merged = mergeAIReels([[reel(30, 90)]], VIDEO_ID, 90);

    expect(merged[0]).toMatchObject({ startSec: 0, endSec: 30, relevance: 'core', source: 'fixed' });
    expect(merged[1]).toMatchObject({ startSec: 30, endSec: 90 });
  });

  it('fills a gap in the middle of the video', () => {
    const merged = mergeAIReels([[reel(0, 60)], [reel(120, 180)]], VIDEO_ID, 180);

    const middle = merged.filter((r) => r.startSec >= 60 && r.endSec <= 120);
    expect(middle.length).toBeGreaterThan(0);
    expect(middle[0]?.startSec).toBe(60);
    expect(middle[middle.length - 1]?.endSec).toBe(120);
    expect(merged.some((r) => r.relevance === 'filler')).toBe(false);
  });

  it('fills a gap at the end up to durationSec', () => {
    const merged = mergeAIReels([[reel(0, 60)]], VIDEO_ID, 150);

    expect(merged[merged.length - 1]?.endSec).toBe(150);
    expect(merged.reduce((total, r) => total + (r.endSec - r.startSec), 0)).toBe(150);
  });

  it('covers the whole video with fallback reels when no chunk returned reels', () => {
    const merged = mergeAIReels([[], []], VIDEO_ID, 200);

    expect(merged.length).toBeGreaterThan(0);
    expect(merged[0]?.startSec).toBe(0);
    expect(merged[merged.length - 1]?.endSec).toBe(200);
    expect(merged.every((r) => r.relevance === 'core')).toBe(true);
  });

  it('splits a long gap into reels of about 60 seconds each', () => {
    const merged = mergeAIReels([], VIDEO_ID, 150);

    expect(merged).toHaveLength(3);
    merged.forEach((r) => expect(r.endSec - r.startSec).toBeCloseTo(50, 6));
  });

  it('does not fill a gap shorter than 10 seconds', () => {
    const merged = mergeAIReels([[reel(0, 60)], [reel(65, 120)]], VIDEO_ID, 120);

    expect(merged.map((r) => [r.startSec, r.endSec])).toEqual([
      [0, 60],
      [65, 120]
    ]);
  });

  it('fills a gap of exactly 10 seconds', () => {
    const merged = mergeAIReels([[reel(0, 60)], [reel(70, 120)]], VIDEO_ID, 120);

    expect(merged).toHaveLength(3);
    expect(merged[1]).toMatchObject({ startSec: 60, endSec: 70, relevance: 'core' });
  });

  it('does not fill gaps when durationSec is not positive', () => {
    const merged = mergeAIReels([[reel(30, 60)]], VIDEO_ID, 0);

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ startSec: 30, endSec: 60 });
  });

  it('clamps reels to durationSec', () => {
    const merged = mergeAIReels([[reel(0, 500)]], VIDEO_ID, 100);

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ startSec: 0, endSec: 100 });
  });

  it('keeps AI reels with their original source and relevance', () => {
    const merged = mergeAIReels([[reel(0, 60, 'filler')]], VIDEO_ID, 60);

    expect(merged[0]).toMatchObject({ relevance: 'filler', source: 'ai' });
  });

  it('returns an empty list when there are no reels and no duration', () => {
    expect(mergeAIReels([], VIDEO_ID, 0)).toEqual([]);
  });
});

describe('filterReelsByWatchMode', () => {
  const reels: ReelSegment[] = [
    reel(0, 60, 'core', 0),
    reel(60, 120, 'filler', 1),
    reel(120, 180, 'example', 2)
  ];

  it('returns every reel in full mode', () => {
    expect(filterReelsByWatchMode(reels, 'full')).toEqual(reels);
  });

  it('returns every reel in smart-speed mode', () => {
    expect(filterReelsByWatchMode(reels, 'smart-speed')).toEqual(reels);
  });

  it('removes filler reels in essential mode', () => {
    const filtered = filterReelsByWatchMode(reels, 'essential');

    expect(filtered.map((r) => r.relevance)).toEqual(['core', 'example']);
  });

  it('returns all reels in essential mode when every reel is filler', () => {
    const allFiller = [reel(0, 60, 'filler', 0), reel(60, 120, 'filler', 1)];

    expect(filterReelsByWatchMode(allFiller, 'essential')).toEqual(allFiller);
  });

  it('returns an empty list for an empty input in every mode', () => {
    expect(filterReelsByWatchMode([], 'essential')).toEqual([]);
    expect(filterReelsByWatchMode([], 'full')).toEqual([]);
  });

  it('does not modify the input array', () => {
    const copy = [...reels];
    filterReelsByWatchMode(reels, 'essential');

    expect(reels).toEqual(copy);
  });
});

describe('getPlaybackRateForReel', () => {
  const filler = reel(0, 60, 'filler');
  const core = reel(0, 60, 'core');

  it('plays filler reels at 2.0 in smart-speed mode by default', () => {
    expect(getPlaybackRateForReel(filler, 'smart-speed')).toBe(2.0);
  });

  it('plays non-filler reels at 1.0 in smart-speed mode by default', () => {
    expect(getPlaybackRateForReel(core, 'smart-speed')).toBe(1.0);
    expect(getPlaybackRateForReel(reel(0, 60, 'example'), 'smart-speed')).toBe(1.0);
  });

  it('uses custom baseRate and fillerRate in smart-speed mode', () => {
    expect(getPlaybackRateForReel(filler, 'smart-speed', 1.25, 3)).toBe(3);
    expect(getPlaybackRateForReel(core, 'smart-speed', 1.25, 3)).toBe(1.25);
  });

  it('plays every reel at baseRate in full mode', () => {
    expect(getPlaybackRateForReel(filler, 'full')).toBe(1.0);
    expect(getPlaybackRateForReel(core, 'full', 1.5, 3)).toBe(1.5);
  });

  it('plays every reel at baseRate in essential mode', () => {
    expect(getPlaybackRateForReel(core, 'essential')).toBe(1.0);
    expect(getPlaybackRateForReel(filler, 'essential', 1.5, 3)).toBe(1.5);
  });
});

describe('summarizeRelevanceBreakdown', () => {
  it('counts reels and seconds for each relevance tag', () => {
    const summary = summarizeRelevanceBreakdown([
      reel(0, 60, 'core', 0),
      reel(60, 90, 'core', 1),
      reel(90, 120, 'example', 2),
      reel(120, 180, 'filler', 3)
    ]);

    expect(summary.coreCount).toBe(2);
    expect(summary.coreSec).toBe(90);
    expect(summary.exampleCount).toBe(1);
    expect(summary.exampleSec).toBe(30);
    expect(summary.fillerCount).toBe(1);
    expect(summary.fillerSec).toBe(60);
  });

  it('time saved in essential equals the filler seconds when some reels are not filler', () => {
    const summary = summarizeRelevanceBreakdown([
      reel(0, 60, 'core', 0),
      reel(60, 120, 'filler', 1)
    ]);

    expect(summary.timeSavedSecInEssential).toBe(60);
  });

  it('time saved in essential is zero when every reel is filler', () => {
    const summary = summarizeRelevanceBreakdown([
      reel(0, 60, 'filler', 0),
      reel(60, 120, 'filler', 1)
    ]);

    expect(summary.timeSavedSecInEssential).toBe(0);
    expect(summary.fillerSec).toBe(120);
  });

  it('time saved in smart-speed uses fillerSec - fillerSec / fillerRate with default 2.0', () => {
    const summary = summarizeRelevanceBreakdown([
      reel(0, 60, 'core', 0),
      reel(60, 120, 'filler', 1)
    ]);

    // 60 filler seconds at 2x take 30 seconds, so 30 seconds are saved.
    expect(summary.timeSavedSecInSmartSpeed).toBeCloseTo(30, 10);
  });

  it('time saved in smart-speed uses a custom fillerRate', () => {
    const summary = summarizeRelevanceBreakdown(
      [reel(0, 60, 'filler', 0)],
      4
    );

    // 60 seconds at 4x take 15 seconds, so 45 seconds are saved.
    expect(summary.timeSavedSecInSmartSpeed).toBeCloseTo(45, 10);
  });

  it('saves no time in smart-speed when fillerRate is 1', () => {
    const summary = summarizeRelevanceBreakdown([reel(0, 60, 'filler', 0)], 1);

    expect(summary.timeSavedSecInSmartSpeed).toBe(0);
  });

  it('falls back to default 2x fillerRate when fillerRate is invalid', () => {
    const summary = summarizeRelevanceBreakdown([reel(0, 60, 'filler', 0)], 0);

    expect(summary.timeSavedSecInSmartSpeed).toBe(30);
  });

  it('never reports negative time saved when fillerRate is below 1', () => {
    const summary = summarizeRelevanceBreakdown([reel(0, 60, 'filler', 0)], 0.5);
    expect(summary.timeSavedSecInSmartSpeed).toBe(0);
  });

  it('returns zeros for an empty list', () => {
    expect(summarizeRelevanceBreakdown([])).toEqual({
      coreCount: 0,
      exampleCount: 0,
      fillerCount: 0,
      coreSec: 0,
      exampleSec: 0,
      fillerSec: 0,
      timeSavedSecInEssential: 0,
      timeSavedSecInSmartSpeed: 0
    });
  });
});

describe('PR #4 review regression guards', () => {
  it('extracts JSON arrays even when surrounding prose contains brackets', () => {
    const leading = 'Note [draft]: here is the result [{"startSec":0,"endSec":30,"title":"Intro","relevance":"filler"}]';
    const trailing = 'Result: [{"startSec":0,"endSec":30,"title":"Setup","relevance":"core"}] See note [1].';

    expect(
      parseAIReelsResponse(leading, { videoId: 'v1', chunkStartSec: 0, chunkEndSec: 60 })
    ).toHaveLength(1);
    expect(
      parseAIReelsResponse(trailing, { videoId: 'v1', chunkStartSec: 0, chunkEndSec: 60 })
    ).toHaveLength(1);
  });

  it('sanitizes invalid playback rates in getPlaybackRateForReel', () => {
    const fillerReel = reel(0, 60, 'filler', 0);
    expect(getPlaybackRateForReel(fillerReel, 'smart-speed', 1, 0)).toBe(2);
    expect(getPlaybackRateForReel(fillerReel, 'smart-speed', 1, Number.NaN)).toBe(2);
    expect(getPlaybackRateForReel(fillerReel, 'smart-speed', 1, -2)).toBe(2);
    expect(getPlaybackRateForReel(fillerReel, 'full', Number.NaN, 2)).toBe(1);
  });

  it('skips cues with non-finite startSec when chunking', () => {
    const chunks = chunkTranscriptCues([
      { startSec: Number.NaN, durationSec: 5, text: 'broken' },
      { startSec: 10, durationSec: 5, text: 'valid' }
    ]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.text).toBe('[10s] valid');
  });
});
