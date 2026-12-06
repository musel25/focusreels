import { describe, expect, it } from 'vitest';
import { createStudyPlan, getTutorialProgressStats } from '@focusreels/core';
import { createDemoTutorial } from '../../src/demo.js';

const TODAY = '2026-12-05';

describe('createDemoTutorial', () => {
  const { tutorial, cues } = createDemoTutorial(TODAY);

  it('creates 15 contiguous reels with summaries and valid timing', () => {
    expect(tutorial.reels).toHaveLength(15);
    tutorial.reels.forEach((reel, index) => {
      expect(reel.index).toBe(index);
      expect(reel.startSec).toBe(index * 60);
      expect(reel.endSec).toBe((index + 1) * 60);
      expect(reel.summary?.length).toBeGreaterThan(0);
    });
    expect(tutorial.metadata.durationSec).toBe(900);
  });

  it('tags reels as core, example and filler in a realistic mix', () => {
    const counts = { core: 0, example: 0, filler: 0 };
    for (const reel of tutorial.reels) {
      counts[reel.relevance] += 1;
    }
    expect(counts).toEqual({ core: 9, example: 3, filler: 3 });
  });

  it('plans 3 days with 5 reels per day and 5 reels per set', () => {
    const plan = createStudyPlan({
      videoId: tutorial.metadata.videoId,
      reels: tutorial.reels,
      completedReelIds: [],
      config: tutorial.planConfig,
      todayIso: TODAY
    });
    expect(plan.missions.map((mission) => mission.totalCount)).toEqual([5, 5, 5]);
    expect(tutorial.planConfig.reelsPerSet).toBe(5);
    expect(plan.todayMission?.dateIso).toBe(TODAY);
  });

  it('returns transcript cues that match each reel', () => {
    expect(cues).toHaveLength(15);
    expect(cues[0]).toEqual(expect.objectContaining({ startSec: 0, durationSec: 60 }));
    expect(getTutorialProgressStats(tutorial).totalCount).toBe(15);
  });

  it('starts with no progress and a valid active index', () => {
    expect(tutorial.completedReelIds).toEqual([]);
    expect(tutorial.bookmarks).toEqual([]);
    expect(tutorial.currentReelIndex).toBe(0);
    expect(tutorial.createdAtIso.startsWith(TODAY)).toBe(true);
  });
});
