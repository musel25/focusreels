import { describe, expect, it } from 'vitest';
import {
  addStepBookmark,
  addWatchedRange,
  complementRanges,
  computeRangeCoverage,
  createInitialState,
  createMemoryStorageAdapter,
  generateFixedReels,
  generateReelsForDomain,
  intersectRanges,
  loadTranscriptCache,
  markReelCompleted,
  mergeTimeRanges,
  normalizeTutorialRecord,
  previewResplit,
  reelIndexAt,
  removeTranscriptCache,
  removeWatchedRange,
  replaceTutorialReels,
  resplitTutorial,
  saveTranscriptCache,
  unmarkReelCompleted,
  updatePlaybackPosition,
  upsertTutorial,
  type TutorialRecord
} from '../../src/index.js';

function makeTutorial(durationSec = 360, segmentSec = 60): TutorialRecord {
  const reels = generateFixedReels({ videoId: 'vid12345678', durationSec, segmentSec });
  return {
    metadata: {
      videoId: 'vid12345678',
      url: 'https://www.youtube.com/watch?v=vid12345678',
      title: 'Test Tutorial',
      durationSec,
      thumbnailUrl: 'https://i.ytimg.com/vi/vid12345678/hqdefault.jpg'
    },
    reels,
    planConfig: { mode: 'days', targetDays: 3, reelsPerSet: 5, startDateIso: '2026-01-01' },
    completedReelIds: [],
    currentReelIndex: 0,
    currentTimeSec: 0,
    watchMode: 'full',
    reelEndBehavior: 'auto-advance',
    bookmarks: [],
    createdAtIso: '2026-01-01T00:00:00.000Z',
    updatedAtIso: '2026-01-01T00:00:00.000Z'
  };
}

describe('time range utilities', () => {
  it('merges overlapping, touching, unsorted, and near-touching ranges', () => {
    expect(
      mergeTimeRanges([
        { startSec: 60, endSec: 120 },
        { startSec: 0, endSec: 59.8 },
        { startSec: 200, endSec: 210 },
        { startSec: 10, endSec: 10 }
      ])
    ).toEqual([
      { startSec: 0, endSec: 120 },
      { startSec: 200, endSec: 210 }
    ]);
  });

  it('subtracts ranges and splits spans cleanly', () => {
    const base = addWatchedRange([], { startSec: 0, endSec: 180 });
    expect(removeWatchedRange(base, { startSec: 60, endSec: 120 })).toEqual([
      { startSec: 0, endSec: 60 },
      { startSec: 120, endSec: 180 }
    ]);
  });

  it('computes intersections, complements, and coverage accurately', () => {
    const watched = [
      { startSec: 0, endSec: 120 },
      { startSec: 200, endSec: 260 }
    ];
    expect(intersectRanges(watched, [{ startSec: 60, endSec: 220 }])).toEqual([
      { startSec: 60, endSec: 120 },
      { startSec: 200, endSec: 220 }
    ]);
    expect(complementRanges({ startSec: 0, endSec: 300 }, watched)).toEqual([
      { startSec: 120, endSec: 200 },
      { startSec: 260, endSec: 300 }
    ]);
    expect(computeRangeCoverage(watched, { startSec: 0, endSec: 150 })).toBeCloseTo(0.8, 5);
  });

  it('finds the reel index containing a timestamp', () => {
    const reels = generateFixedReels({ videoId: 'vid12345678', durationSec: 180, segmentSec: 60 });
    expect(reelIndexAt(reels, 0)).toBe(0);
    expect(reelIndexAt(reels, 65)).toBe(1);
    expect(reelIndexAt(reels, 179)).toBe(2);
    expect(reelIndexAt(reels, 500)).toBe(2);
  });
});

describe('resplitTutorial and XP farming protection', () => {
  it('preserves watched progress, exact resume time, and bookmarks when re-splitting 60s -> 120s', () => {
    let state = upsertTutorial(createInitialState(), makeTutorial(360, 60));
    const videoId = 'vid12345678';

    // Complete first 3 one-minute reels (0:00..3:00) and bookmark at 150s, pause at 180s.
    for (let i = 0; i < 3; i += 1) {
      const reelId = state.tutorials[videoId]!.reels[i]!.id;
      state = markReelCompleted(state, videoId, reelId, '2026-01-01').state;
    }
    state = addStepBookmark(state, videoId, {
      videoId,
      reelId: state.tutorials[videoId]!.reels[2]!.id,
      timestampSec: 150,
      title: 'Important step',
      note: 'Check formula'
    });
    state = updatePlaybackPosition(state, videoId, 3, 180);
    const xpBefore = state.xp;

    const generate = (domain: { startSec: number; endSec: number }, config: { strategy: 'auto' | 'fixed' | 'topics'; targetSegmentSec: number; overlapSec: number }) =>
      generateReelsForDomain(domain, {
        videoId,
        strategy: config.strategy,
        targetSegmentSec: config.targetSegmentSec,
        overlapSec: config.overlapSec
      });

    const request = {
      mode: 'resplit-all' as const,
      segmentConfig: { strategy: 'fixed' as const, targetSegmentSec: 120, overlapSec: 0 }
    };
    const preview = previewResplit(state, videoId, request, generate, '2026-01-02T00:00:00.000Z');
    expect(preview.reelsBefore).toBe(6);
    expect(preview.reelsAfter).toBe(3);
    expect(preview.completedBefore).toBe(3);
    expect(preview.completedAfter).toBe(1); // 0..120 is 100% watched; 120..240 is 50% watched
    expect(preview.resumeReelNumber).toBe(2);
    expect(preview.resumeTimeSec).toBe(180);
    expect(preview.bookmarkCount).toBe(1);
    expect(preview.bookmarksRemapped).toBe(1);

    const outcome = resplitTutorial(state, videoId, request, generate, '2026-01-02T00:00:00.000Z');
    const updated = outcome.state.tutorials[videoId]!;

    expect(updated.reels).toHaveLength(3);
    expect(updated.completedReelIds).toEqual([updated.reels[0]!.id]);
    expect(updated.currentReelIndex).toBe(1);
    expect(updated.currentTimeSec).toBe(180);
    expect(updated.bookmarks[0]?.reelId).toBe(updated.reels[1]!.id);
    expect(updated.bookmarks[0]?.timestampSec).toBe(150);
    expect(outcome.state.xp).toBe(xpBefore);

    // Prevent XP farming: completing reel 0 after unmarking or re-splitting already-paid 0..120 awards 0 XP.
    const unmarked = unmarkReelCompleted(outcome.state, videoId, updated.reels[0]!.id);
    const remarked = markReelCompleted(unmarked, videoId, updated.reels[0]!.id, '2026-01-02');
    expect(remarked.xpEarned).toBe(0);

    // Completing reel 1 (120..240, 50% fresh time < 80% threshold) does not double-pay,
    // while reel 2 (240..360, 100% fresh time) awards fresh XP.
    const freshReel = markReelCompleted(outcome.state, videoId, updated.reels[2]!.id, '2026-01-02');
    expect(freshReel.xpEarned).toBe(10);
  });

  it('freezes completed reels and only re-splits remaining unwatched gaps in keep-completed mode', () => {
    let state = upsertTutorial(createInitialState(), makeTutorial(360, 60));
    const videoId = 'vid12345678';
    const firstId = state.tutorials[videoId]!.reels[0]!.id;
    const secondId = state.tutorials[videoId]!.reels[1]!.id;
    state = markReelCompleted(state, videoId, firstId, '2026-01-01').state;
    state = markReelCompleted(state, videoId, secondId, '2026-01-01').state;

    const outcome = resplitTutorial(
      state,
      videoId,
      {
        mode: 'keep-completed',
        segmentConfig: { strategy: 'fixed', targetSegmentSec: 120, overlapSec: 0 }
      },
      (domain, config) =>
        generateReelsForDomain(domain, {
          videoId,
          strategy: config.strategy,
          targetSegmentSec: config.targetSegmentSec,
          overlapSec: config.overlapSec
        }),
      '2026-01-02T00:00:00.000Z'
    );

    const updated = outcome.state.tutorials[videoId]!;
    // First two 60s reels frozen + remaining 240s split into two 120s reels = 4 reels total.
    expect(updated.reels).toHaveLength(4);
    expect(updated.reels[0]!.id).toBe(firstId);
    expect(updated.reels[1]!.id).toBe(secondId);
    expect(updated.reels[2]!.startSec).toBe(120);
    expect(updated.reels[2]!.endSec).toBe(240);
    expect(updated.reels[3]!.startSec).toBe(240);
    expect(updated.reels[3]!.endSec).toBe(360);
    expect(updated.completedReelIds).toEqual([firstId, secondId]);
  });

  it('absorbs short gaps under 10s between frozen reels in keep-completed mode', () => {
    const tutorial = makeTutorial(125, 60);
    tutorial.reels = [
      { ...tutorial.reels[0]!, id: 'r1', startSec: 0, endSec: 60 },
      { ...tutorial.reels[1]!, id: 'r2', startSec: 60, endSec: 63 },
      { ...tutorial.reels[1]!, id: 'r3', index: 2, startSec: 63, endSec: 125 }
    ];
    let state = upsertTutorial(createInitialState(), tutorial);
    state = markReelCompleted(state, 'vid12345678', 'r1', '2026-01-01').state;
    state = markReelCompleted(state, 'vid12345678', 'r3', '2026-01-01').state;

    const outcome = resplitTutorial(
      state,
      'vid12345678',
      {
        mode: 'keep-completed',
        segmentConfig: { strategy: 'fixed', targetSegmentSec: 60, overlapSec: 0 }
      },
      (domain, config) =>
        generateReelsForDomain(domain, {
          videoId: 'vid12345678',
          strategy: config.strategy,
          targetSegmentSec: config.targetSegmentSec,
          overlapSec: config.overlapSec
        }),
      '2026-01-02T00:00:00.000Z'
    );

    const updated = outcome.state.tutorials['vid12345678']!;
    expect(updated.reels).toHaveLength(2);
    expect(updated.reels[0]!.endSec).toBe(63);
    expect(updated.reels[1]!.startSec).toBe(63);
  });

  it('clears progress on resetProgress while keeping awardedRanges and bookmarks', () => {
    let state = upsertTutorial(createInitialState(), makeTutorial(240, 60));
    const videoId = 'vid12345678';
    state = markReelCompleted(state, videoId, state.tutorials[videoId]!.reels[0]!.id, '2026-01-01').state;
    state = addStepBookmark(state, videoId, {
      videoId,
      reelId: state.tutorials[videoId]!.reels[0]!.id,
      timestampSec: 30,
      title: 'Step 1',
      note: 'Remember'
    });

    const outcome = resplitTutorial(
      state,
      videoId,
      {
        mode: 'resplit-all',
        segmentConfig: { strategy: 'fixed', targetSegmentSec: 120, overlapSec: 0 },
        resetProgress: true
      },
      (domain, config) =>
        generateReelsForDomain(domain, {
          videoId,
          strategy: config.strategy,
          targetSegmentSec: config.targetSegmentSec,
          overlapSec: config.overlapSec
        }),
      '2026-01-02T00:00:00.000Z'
    );

    const updated = outcome.state.tutorials[videoId]!;
    expect(updated.completedReelIds).toEqual([]);
    expect(updated.watchedRanges).toEqual([]);
    expect(updated.awardedRanges).toEqual([{ startSec: 0, endSec: 60 }]);
    expect(updated.bookmarks).toHaveLength(1);
    expect(updated.currentTimeSec).toBe(0);
  });

  it('migrates legacy v1 tutorials idempotently and supports replaceTutorialReels', () => {
    const legacy = makeTutorial(180, 60);
    legacy.completedReelIds = [legacy.reels[0]!.id];
    const once = normalizeTutorialRecord(legacy);
    const twice = normalizeTutorialRecord(once);
    expect(once).toEqual(twice);
    expect(once.watchedRanges).toEqual([{ startSec: 0, endSec: 60 }]);
    expect(once.schemaVersion).toBe(2);

    const newReels = generateFixedReels({ videoId: 'vid12345678', durationSec: 180, segmentSec: 90 });
    const replaced = replaceTutorialReels(once, newReels);
    expect(replaced.watchedRanges).toEqual([{ startSec: 0, endSec: 60 }]);
  });
});

describe('transcript cache storage helpers', () => {
  it('saves, loads, and removes per-video transcript cues', async () => {
    const adapter = createMemoryStorageAdapter();
    const cues = [
      { startSec: 0, durationSec: 4, text: 'Hello world' },
      { startSec: 4, durationSec: 3, text: 'Second cue' }
    ];
    await saveTranscriptCache(adapter, 'vid12345678', cues);
    await expect(loadTranscriptCache(adapter, 'vid12345678')).resolves.toEqual(cues);

    await removeTranscriptCache(adapter, 'vid12345678');
    await expect(loadTranscriptCache(adapter, 'vid12345678')).resolves.toEqual([]);
  });
});
