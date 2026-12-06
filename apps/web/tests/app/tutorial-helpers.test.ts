import { describe, expect, it } from 'vitest';
import { createInitialState, markReelCompleted, updatePlaybackPosition, upsertTutorial } from '@focusreels/core';
import { buildImportedTutorial, carryOverProgress, withAiReels } from '../../src/tutorial-helpers.js';

describe('tutorial-helpers time-based progress preservation', () => {
  it('preserves watchedRanges, awardedRanges, bookmarks, and resume time across re-import with a new reel length', () => {
    const first = buildImportedTutorial(
      {
        url: 'https://www.youtube.com/watch?v=ACkcdDieQMQ',
        videoId: 'ACkcdDieQMQ',
        strategy: 'fixed',
        segmentSec: 60,
        overlapSec: 0,
        planMode: 'days',
        targetDays: 3,
        minutesPerDay: 20,
        reelsPerSet: 5,
        fallbackDurationMin: 6
      },
      null,
      '2026-01-01',
      '2026-01-01T00:00:00.000Z'
    ).tutorial;

    let state = upsertTutorial(createInitialState(), first);
    state = markReelCompleted(state, 'ACkcdDieQMQ', first.reels[0]!.id, '2026-01-01').state;
    state = markReelCompleted(state, 'ACkcdDieQMQ', first.reels[1]!.id, '2026-01-01').state;
    state = updatePlaybackPosition(state, 'ACkcdDieQMQ', 2, 135);
    const previous = {
      ...state.tutorials['ACkcdDieQMQ']!,
      bookmarks: [
        {
          id: 'bm-1',
          videoId: 'ACkcdDieQMQ',
          reelId: first.reels[2]!.id,
          timestampSec: 135,
          title: 'Key step',
          note: 'Check math',
          createdAtIso: '2026-01-01T00:01:00.000Z'
        }
      ]
    };

    // Re-import the same video at 120s reel length
    const next = buildImportedTutorial(
      {
        url: 'https://www.youtube.com/watch?v=ACkcdDieQMQ',
        videoId: 'ACkcdDieQMQ',
        strategy: 'fixed',
        segmentSec: 120,
        overlapSec: 0,
        planMode: 'days',
        targetDays: 3,
        minutesPerDay: 20,
        reelsPerSet: 5,
        fallbackDurationMin: 6
      },
      null,
      '2026-01-02',
      '2026-01-02T00:00:00.000Z'
    ).tutorial;

    const merged = carryOverProgress(previous, next);
    expect(merged.reels).toHaveLength(3);
    expect(merged.watchedRanges).toEqual([{ startSec: 0, endSec: 120 }]);
    expect(merged.awardedRanges).toEqual([{ startSec: 0, endSec: 120 }]);
    expect(merged.completedReelIds).toEqual([merged.reels[0]!.id]);
    expect(merged.currentTimeSec).toBe(135);
    expect(merged.currentReelIndex).toBe(1);
    expect(merged.bookmarks[0]?.reelId).toBe(merged.reels[1]!.id);

    // Replacing with AI reels also keeps watchedRanges and exact resume time
    const aiReels = [
      { ...merged.reels[0]!, id: 'ai-0', startSec: 0, endSec: 120, source: 'ai' as const },
      { ...merged.reels[1]!, id: 'ai-1', startSec: 120, endSec: 360, source: 'ai' as const }
    ];
    const afterAi = withAiReels(merged, aiReels);
    expect(afterAi.completedReelIds).toEqual(['ai-0']);
    expect(afterAi.currentTimeSec).toBe(135);
    expect(afterAi.currentReelIndex).toBe(1);
  });
});
