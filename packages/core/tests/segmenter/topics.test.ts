import { describe, expect, it } from 'vitest';
import {
  generateReels,
  generateReelsForDomain,
  generateTopicReels,
  generateTranscriptAlignedReels,
  type TranscriptCue,
  type YouTubeChapter
} from '../../src/index.js';

describe('generateTopicReels (local topic/concept splitter)', () => {
  it('respects YouTube chapters as hard topic boundaries and keeps reasonable chapters whole', () => {
    const chapters: YouTubeChapter[] = [
      { title: 'The 17 Camel Puzzle', startSec: 0, endSec: 95 },
      { title: 'Why 1/2 + 1/3 + 1/9 < 1', startSec: 95, endSec: 260 },
      { title: 'Borrowing the 18th Camel', startSec: 260, endSec: 420 }
    ];
    const cues: TranscriptCue[] = [
      { startSec: 0, durationSec: 10, text: 'Welcome back everyone. Today we explore the classic seventeen camel puzzle.' },
      { startSec: 95, durationSec: 15, text: 'Notice that one half plus one third plus one ninth is seventeen eighteenths.' },
      { startSec: 260, durationSec: 15, text: 'For example, imagine we borrow one extra camel to make eighteen camels.' }
    ];

    const reels = generateTopicReels({
      videoId: 'ACkcdDieQMQ',
      durationSec: 420,
      chapters,
      cues,
      targetSegmentSec: 120
    });

    expect(reels).toHaveLength(3);
    expect(reels.map((r) => [r.title, r.startSec, r.endSec])).toEqual([
      ['The 17 Camel Puzzle', 0, 95],
      ['Why 1/2 + 1/3 + 1/9 < 1', 95, 260],
      ['Borrowing the 18th Camel', 260, 420]
    ]);
    expect(reels.every((r) => r.source === 'topic-local')).toBe(true);
    expect(reels[0]?.relevance).toBe('filler');
    expect(reels[1]?.relevance).toBe('core');
    expect(reels[2]?.relevance).toBe('example');
  });

  it('splits a chapterless transcript at clear lexical and discourse topic shifts', () => {
    const cues: TranscriptCue[] = [];
    // Topic 1: 0..110s about React hooks and state
    for (let t = 0; t < 110; t += 10) {
      cues.push({
        startSec: t,
        durationSec: 8,
        text: 'React hooks manage component state updates and render lifecycles cleanly.'
      });
    }
    // Topic 2: 110..230s about SQL database indexes
    cues.push({
      startSec: 110,
      durationSec: 8,
      text: 'Next let us move on to SQL database btree indexes and query planning.'
    });
    for (let t = 120; t < 230; t += 10) {
      cues.push({
        startSec: t,
        durationSec: 8,
        text: 'SQL database btree indexes speed up query execution and table lookups.'
      });
    }
    // Topic 3: 230..340s about Docker containers
    cues.push({
      startSec: 230,
      durationSec: 8,
      text: 'Finally let us deploy with Docker container images and compose volumes.'
    });
    for (let t = 240; t < 340; t += 10) {
      cues.push({
        startSec: t,
        durationSec: 8,
        text: 'Docker container images package runtime dependencies into reproducible layers.'
      });
    }

    const reels = generateTopicReels({
      videoId: 'topicvid123',
      durationSec: 340,
      cues,
      targetSegmentSec: 120
    });

    expect(reels.length).toBeGreaterThanOrEqual(3);
    expect(reels[0]?.startSec).toBe(0);
    expect(reels[reels.length - 1]?.endSec).toBe(340);
    // Boundaries should fall near 110s and 230s (within +/- 15s)
    const boundaries = reels.slice(1).map((r) => r.startSec);
    expect(boundaries.some((b) => Math.abs(b - 110) <= 15)).toBe(true);
    expect(boundaries.some((b) => Math.abs(b - 230) <= 15)).toBe(true);
    // Summaries are extracted from the transcript
    expect(reels[0]?.summary).toContain('React hooks');
  });

  it('supports targetSegmentSec > 95s in generateTranscriptAlignedReels and generateReels strategies', () => {
    const cues: TranscriptCue[] = Array.from({ length: 60 }, (_, i) => ({
      startSec: i * 10,
      durationSec: 9,
      text: `Sentence number ${i + 1} explaining the concept.`
    }));

    const longTranscriptReels = generateTranscriptAlignedReels({
      videoId: 'longvid1234',
      durationSec: 600,
      cues,
      targetSegmentSec: 180
    });
    expect(longTranscriptReels.length).toBeLessThanOrEqual(4);

    const fixedReels = generateReels({
      videoId: 'longvid1234',
      durationSec: 600,
      strategy: 'fixed',
      targetSegmentSec: 120,
      cues
    });
    expect(fixedReels).toHaveLength(5);
    expect(fixedReels.every((r) => r.source === 'fixed')).toBe(true);

    const domainReels = generateReelsForDomain(
      { startSec: 120, endSec: 360 },
      { videoId: 'longvid1234', strategy: 'fixed', targetSegmentSec: 120 }
    );
    expect(domainReels.map((r) => [r.startSec, r.endSec])).toEqual([
      [120, 240],
      [240, 360]
    ]);
  });
});
