import { describe, expect, it } from 'vitest';
import {
  addDaysIso,
  createStudyPlan,
  diffDaysIso,
  getMicroSets,
  getNextUnwatchedReelIndex,
  replanFromToday,
  toDateIso
} from '@focusreels/core';
import type { DailyMission, ReelSegment, StudyPlanConfig } from '@focusreels/core';

const VIDEO_ID = 'vid1';
const TODAY = '2026-12-05';

/** Builds `count` consecutive reels, each `durationSec` long. */
function makeReels(count: number, durationSec = 60): ReelSegment[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${VIDEO_ID}-${i}`,
    videoId: VIDEO_ID,
    index: i,
    startSec: i * durationSec,
    endSec: (i + 1) * durationSec,
    title: `Reel ${i}`,
    relevance: 'core' as const,
    source: 'fixed' as const
  }));
}

/** Builds reels with explicit durations (in seconds). */
function makeReelsWithDurations(durationsSec: number[]): ReelSegment[] {
  let cursor = 0;
  return durationsSec.map((duration, i) => {
    const reel: ReelSegment = {
      id: `${VIDEO_ID}-${i}`,
      videoId: VIDEO_ID,
      index: i,
      startSec: cursor,
      endSec: cursor + duration,
      title: `Reel ${i}`,
      relevance: 'core',
      source: 'fixed'
    };
    cursor += duration;
    return reel;
  });
}

function idsOf(reels: ReelSegment[]): string[] {
  return reels.map((reel) => reel.id);
}

function mission(reelIds: string[]): DailyMission {
  return {
    dayIndex: 1,
    dateIso: TODAY,
    reelIds,
    estimatedMinutes: 0,
    completedCount: 0,
    totalCount: reelIds.length,
    isToday: true
  };
}

function daysConfig(targetDays?: number): StudyPlanConfig {
  return {
    mode: 'days',
    ...(targetDays === undefined ? {} : { targetDays }),
    reelsPerSet: 5,
    startDateIso: TODAY
  };
}

function minutesConfig(minutesPerDay?: number): StudyPlanConfig {
  return {
    mode: 'minutes-per-day',
    ...(minutesPerDay === undefined ? {} : { minutesPerDay }),
    reelsPerSet: 5,
    startDateIso: TODAY
  };
}

describe('date helpers', () => {
  describe('toDateIso', () => {
    it('formats the UTC calendar day with zero padding', () => {
      expect(toDateIso(new Date(Date.UTC(2027, 0, 9, 12, 0, 0)))).toBe('2027-01-09');
    });

    it('uses the UTC day even late in the UTC day', () => {
      expect(toDateIso(new Date('2026-12-05T23:59:59Z'))).toBe('2026-12-05');
    });

    it('throws on an invalid Date', () => {
      expect(() => toDateIso(new Date('not a date'))).toThrow(RangeError);
    });
  });

  describe('addDaysIso', () => {
    it('adds days across a month boundary', () => {
      expect(addDaysIso('2026-01-31', 1)).toBe('2026-02-01');
    });

    it('adds days across a year boundary', () => {
      expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01');
    });

    it('handles a leap day in a leap year', () => {
      expect(addDaysIso('2028-02-28', 1)).toBe('2028-02-29');
      expect(addDaysIso('2028-02-29', 1)).toBe('2028-03-01');
    });

    it('skips February 29 in a non-leap year', () => {
      expect(addDaysIso('2027-02-28', 1)).toBe('2027-03-01');
    });

    it('treats century years that are not divisible by 400 as non-leap', () => {
      expect(addDaysIso('2100-02-28', 1)).toBe('2100-03-01');
    });

    it('treats years divisible by 400 as leap years', () => {
      expect(addDaysIso('2000-02-28', 1)).toBe('2000-02-29');
    });

    it('moves backwards with negative day counts', () => {
      expect(addDaysIso('2026-03-01', -1)).toBe('2026-02-28');
      expect(addDaysIso('2027-01-01', -1)).toBe('2026-12-31');
    });

    it('adds exactly 365 days across a non-leap year to the same calendar date', () => {
      expect(addDaysIso('2026-12-05', 365)).toBe('2027-12-05');
    });

    it('returns the same date for zero days', () => {
      expect(addDaysIso(TODAY, 0)).toBe(TODAY);
    });

    it('rejects a day that does not exist in the calendar', () => {
      expect(() => addDaysIso('2026-02-30', 1)).toThrow(RangeError);
    });

    it('rejects a malformed date string', () => {
      expect(() => addDaysIso('2026/12/05', 1)).toThrow(RangeError);
    });
  });

  describe('diffDaysIso', () => {
    it('returns the forward difference in whole days', () => {
      expect(diffDaysIso('2026-12-05', '2026-12-08')).toBe(3);
    });

    it('returns a negative difference when the target is earlier', () => {
      expect(diffDaysIso('2026-12-08', '2026-12-05')).toBe(-3);
    });

    it('returns zero for the same date', () => {
      expect(diffDaysIso(TODAY, TODAY)).toBe(0);
    });

    it('counts the leap day in a leap year', () => {
      expect(diffDaysIso('2028-02-28', '2028-03-01')).toBe(2);
    });

    it('does not count a non-existent leap day in a non-leap year', () => {
      expect(diffDaysIso('2027-02-28', '2027-03-01')).toBe(1);
    });

    it('is exact across a daylight-saving change', () => {
      // US clocks changed on 2026-03-08. UTC arithmetic must still give exactly one day.
      expect(diffDaysIso('2026-03-08', '2026-03-09')).toBe(1);
    });

    it('is the inverse of addDaysIso', () => {
      for (const days of [-400, -1, 0, 1, 59, 366, 1000]) {
        const end = addDaysIso('2027-06-15', days);
        expect(diffDaysIso('2027-06-15', end)).toBe(days);
      }
    });
  });
});

describe('createStudyPlan', () => {
  describe('days mode', () => {
    it('spreads a 5-hour, 300-reel tutorial evenly over 3 days', () => {
      const reels = makeReels(300, 60); // 300 reels x 60 s = 5 hours
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels,
        completedReelIds: [],
        config: daysConfig(3),
        todayIso: TODAY
      });

      expect(plan.videoId).toBe(VIDEO_ID);
      expect(plan.config).toEqual(daysConfig(3));
      expect(plan.missions).toHaveLength(3);
      expect(plan.missions.map((m) => m.dayIndex)).toEqual([1, 2, 3]);
      expect(plan.missions.map((m) => m.dateIso)).toEqual(['2026-12-05', '2026-12-06', '2026-12-07']);
      expect(plan.missions.map((m) => m.totalCount)).toEqual([100, 100, 100]);
      expect(plan.missions.map((m) => m.estimatedMinutes)).toEqual([100, 100, 100]);
      expect(plan.missions.map((m) => m.completedCount)).toEqual([0, 0, 0]);
      expect(plan.missions.map((m) => m.isToday)).toEqual([true, false, false]);

      // Every reel is scheduled exactly once, in order.
      expect(plan.missions.flatMap((m) => m.reelIds)).toEqual(idsOf(reels));

      expect(plan.todayMission).toBe(plan.missions[0]);
      expect(plan.remainingReels).toBe(300);
      expect(plan.remainingMinutes).toBe(300);
      expect(plan.estimatedCompletionDateIso).toBe('2026-12-07');
    });

    it('gives earlier days one extra reel when the split is uneven', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(10),
        completedReelIds: [],
        config: daysConfig(3),
        todayIso: TODAY
      });
      expect(plan.missions.map((m) => m.totalCount)).toEqual([4, 3, 3]);
    });

    it('caps the number of days at the number of remaining reels', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(2),
        completedReelIds: [],
        config: daysConfig(5),
        todayIso: TODAY
      });
      expect(plan.missions).toHaveLength(2);
      expect(plan.missions.map((m) => m.totalCount)).toEqual([1, 1]);
      expect(plan.estimatedCompletionDateIso).toBe('2026-12-06');
    });

    it('uses one day when targetDays is zero or negative', () => {
      for (const targetDays of [0, -4]) {
        const plan = createStudyPlan({
          videoId: VIDEO_ID,
          reels: makeReels(12),
          completedReelIds: [],
          config: daysConfig(targetDays),
          todayIso: TODAY
        });
        expect(plan.missions).toHaveLength(1);
        expect(plan.missions[0]?.totalCount).toBe(12);
      }
    });

    it('rounds a fractional targetDays to the nearest whole day', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(30),
        completedReelIds: [],
        config: daysConfig(2.6),
        todayIso: TODAY
      });
      expect(plan.missions).toHaveLength(3);
    });

    it('defaults to 3 days when targetDays is missing', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(9),
        completedReelIds: [],
        config: daysConfig(),
        todayIso: TODAY
      });
      expect(plan.missions).toHaveLength(3);
    });

    it('rounds the estimated minutes of a day to one decimal place', () => {
      // 100 seconds = 1.6667 minutes, which rounds to 1.7.
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReelsWithDurations([100]),
        completedReelIds: [],
        config: daysConfig(1),
        todayIso: TODAY
      });
      expect(plan.missions[0]?.estimatedMinutes).toBe(1.7);
      expect(plan.remainingMinutes).toBe(1.7);
    });
  });

  describe('minutes-per-day mode', () => {
    it('packs a 300-reel, 5-hour tutorial into 20-minute days', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(300, 60),
        completedReelIds: [],
        config: minutesConfig(20),
        todayIso: TODAY
      });

      expect(plan.missions).toHaveLength(15);
      expect(plan.missions.every((m) => m.totalCount === 20)).toBe(true);
      expect(plan.missions.every((m) => m.estimatedMinutes === 20)).toBe(true);
      expect(plan.missions[14]?.dateIso).toBe('2026-12-19');
      expect(plan.estimatedCompletionDateIso).toBe('2026-12-19');
      expect(plan.remainingMinutes).toBe(300);
      expect(plan.todayMission?.dayIndex).toBe(1);
    });

    it('starts a new day when the next reel would exceed the target', () => {
      // Target 20 minutes = 1200 s. Durations: 600, 600, 1500, 300, 300, 2400 seconds.
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReelsWithDurations([600, 600, 1500, 300, 300, 2400]),
        completedReelIds: [],
        config: minutesConfig(20),
        todayIso: TODAY
      });

      expect(plan.missions.map((m) => m.reelIds)).toEqual([
        [`${VIDEO_ID}-0`, `${VIDEO_ID}-1`],
        [`${VIDEO_ID}-2`],
        [`${VIDEO_ID}-3`, `${VIDEO_ID}-4`],
        [`${VIDEO_ID}-5`]
      ]);
      expect(plan.missions.map((m) => m.estimatedMinutes)).toEqual([20, 25, 10, 40]);
    });

    it('always gives a day at least one reel, even if the reel is longer than the target', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReelsWithDurations([3600]),
        completedReelIds: [],
        config: minutesConfig(20),
        todayIso: TODAY
      });
      expect(plan.missions).toHaveLength(1);
      expect(plan.missions[0]?.totalCount).toBe(1);
      expect(plan.missions[0]?.estimatedMinutes).toBe(60);
    });

    it('treats a target below one minute as one minute', () => {
      // A 60 s reel fills a 1-minute day exactly. The next reel starts a new day.
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(4, 60),
        completedReelIds: [],
        config: minutesConfig(0),
        todayIso: TODAY
      });
      expect(plan.missions.map((m) => m.totalCount)).toEqual([1, 1, 1, 1]);
    });

    it('defaults to 20 minutes per day when minutesPerDay is missing', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(40, 60),
        completedReelIds: [],
        config: minutesConfig(),
        todayIso: TODAY
      });
      expect(plan.missions).toHaveLength(2);
    });
  });

  describe('guilt-free replanning', () => {
    it('schedules only unwatched reels from today, with no overdue days', () => {
      // Plan made on 2026-12-01. The user watched 40 reels, then missed four days.
      const reels = makeReels(300, 60);
      const completedReelIds = idsOf(reels.slice(0, 40));

      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels,
        completedReelIds,
        config: daysConfig(3),
        todayIso: '2026-12-05'
      });

      expect(plan.missions.every((m) => m.dateIso >= '2026-12-05')).toBe(true);
      expect(plan.missions[0]?.dateIso).toBe('2026-12-05');
      expect(plan.missions[0]?.dayIndex).toBe(1);
      expect(plan.remainingReels).toBe(260);
      expect(plan.remainingMinutes).toBe(260);
      expect(plan.missions.flatMap((m) => m.reelIds)).toEqual(idsOf(reels.slice(40)));
      expect(plan.estimatedCompletionDateIso).toBe('2026-12-07');
    });

    it('spreads the remaining reels over the same number of days from the new today', () => {
      const reels = makeReels(300, 60);
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels,
        completedReelIds: idsOf(reels.slice(0, 200)),
        config: daysConfig(4),
        todayIso: '2026-12-20'
      });

      expect(plan.missions).toHaveLength(4);
      expect(plan.missions.map((m) => m.totalCount)).toEqual([25, 25, 25, 25]);
      expect(plan.missions.map((m) => m.dateIso)).toEqual([
        '2026-12-20',
        '2026-12-21',
        '2026-12-22',
        '2026-12-23'
      ]);
    });

    it('counts reels that are already done as completed in a mission when they appear in it', () => {
      const reels = makeReels(6);
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels,
        completedReelIds: [`${VIDEO_ID}-0`],
        config: daysConfig(1),
        todayIso: TODAY
      });
      expect(plan.missions[0]?.totalCount).toBe(5);
      expect(plan.missions[0]?.completedCount).toBe(0);
    });

    it('ignores completed IDs that do not match any reel', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(10),
        completedReelIds: ['unknown-1', 'unknown-2'],
        config: daysConfig(2),
        todayIso: TODAY
      });
      expect(plan.remainingReels).toBe(10);
      expect(plan.missions.flatMap((m) => m.reelIds)).toHaveLength(10);
    });

    it('does not mutate the input config', () => {
      const config = daysConfig(3);
      const snapshot = structuredClone(config);
      createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(12),
        completedReelIds: [],
        config,
        todayIso: TODAY
      });
      expect(config).toEqual(snapshot);
    });
  });

  describe('all reels completed', () => {
    it('returns no missions, no today mission, and today as the completion date (days mode)', () => {
      const reels = makeReels(300);
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels,
        completedReelIds: idsOf(reels),
        config: daysConfig(3),
        todayIso: TODAY
      });

      expect(plan.missions).toEqual([]);
      expect(plan.todayMission).toBeNull();
      expect(plan.remainingReels).toBe(0);
      expect(plan.remainingMinutes).toBe(0);
      expect(plan.estimatedCompletionDateIso).toBe(TODAY);
    });

    it('returns no missions, no today mission, and today as the completion date (minutes mode)', () => {
      const reels = makeReels(12);
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels,
        completedReelIds: idsOf(reels),
        config: minutesConfig(20),
        todayIso: TODAY
      });

      expect(plan.missions).toEqual([]);
      expect(plan.todayMission).toBeNull();
      expect(plan.estimatedCompletionDateIso).toBe(TODAY);
    });

    it('handles an empty reel list', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: [],
        completedReelIds: [],
        config: daysConfig(3),
        todayIso: TODAY
      });
      expect(plan.missions).toEqual([]);
      expect(plan.todayMission).toBeNull();
      expect(plan.remainingReels).toBe(0);
      expect(plan.estimatedCompletionDateIso).toBe(TODAY);
    });
  });

  describe('date math across boundaries', () => {
    it('crosses the end of February in a leap year', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(3),
        completedReelIds: [],
        config: daysConfig(3),
        todayIso: '2028-02-28'
      });
      expect(plan.missions.map((m) => m.dateIso)).toEqual(['2028-02-28', '2028-02-29', '2028-03-01']);
      expect(plan.estimatedCompletionDateIso).toBe('2028-03-01');
    });

    it('crosses the end of February in a non-leap year', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(3),
        completedReelIds: [],
        config: daysConfig(3),
        todayIso: '2027-02-27'
      });
      expect(plan.missions.map((m) => m.dateIso)).toEqual(['2027-02-27', '2027-02-28', '2027-03-01']);
    });

    it('crosses the year boundary', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(3),
        completedReelIds: [],
        config: daysConfig(3),
        todayIso: '2026-12-30'
      });
      expect(plan.missions.map((m) => m.dateIso)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
    });

    it('marks only the mission that matches today', () => {
      const plan = createStudyPlan({
        videoId: VIDEO_ID,
        reels: makeReels(3),
        completedReelIds: [],
        config: daysConfig(3),
        todayIso: '2026-12-31'
      });
      expect(plan.todayMission?.dateIso).toBe('2026-12-31');
      expect(plan.missions.filter((m) => m.isToday)).toHaveLength(1);
    });
  });

  it('returns the config unchanged in the plan', () => {
    const config = minutesConfig(30);
    const plan = createStudyPlan({
      videoId: VIDEO_ID,
      reels: makeReels(5),
      completedReelIds: [],
      config,
      todayIso: TODAY
    });
    expect(plan.config).toEqual(config);
  });
});

describe('getMicroSets', () => {
  it('splits a mission into sequential sets with a smaller last set', () => {
    const reelIds = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const sets = getMicroSets(mission(reelIds), 3);

    expect(sets.map((s) => s.reelIds)).toEqual([['a', 'b', 'c'], ['d', 'e', 'f'], ['g']]);
    expect(sets.map((s) => s.setIndex)).toEqual([0, 1, 2]);
    expect(sets.map((s) => s.totalCount)).toEqual([3, 3, 1]);
    expect(sets.flatMap((s) => s.reelIds)).toEqual(reelIds);
  });

  it('reports no completed reels when no completed IDs are given', () => {
    const sets = getMicroSets(mission(['a', 'b']), 2);
    expect(sets).toHaveLength(1);
    expect(sets[0]).toEqual({
      setIndex: 0,
      reelIds: ['a', 'b'],
      completedCount: 0,
      totalCount: 2,
      isComplete: false
    });
  });

  it('marks a set complete only when every reel in it is completed', () => {
    const sets = getMicroSets(mission(['a', 'b', 'c', 'd', 'e']), 2, ['a', 'b', 'c']);

    expect(sets[0]).toMatchObject({ completedCount: 2, totalCount: 2, isComplete: true });
    expect(sets[1]).toMatchObject({ completedCount: 1, totalCount: 2, isComplete: false });
    expect(sets[2]).toMatchObject({ completedCount: 0, totalCount: 1, isComplete: false });
  });

  it('marks the last smaller set complete when its only reel is done', () => {
    const sets = getMicroSets(mission(['a', 'b', 'c']), 2, ['c']);
    expect(sets[1]).toMatchObject({ completedCount: 1, totalCount: 1, isComplete: true });
  });

  it('rounds reelsPerSet to the nearest integer', () => {
    const sets = getMicroSets(mission(['a', 'b', 'c', 'd', 'e', 'f']), 2.6);
    expect(sets.map((s) => s.totalCount)).toEqual([3, 3]);
  });

  it('uses sets of one reel when reelsPerSet is zero or negative', () => {
    const sets = getMicroSets(mission(['a', 'b', 'c']), 0);
    expect(sets.map((s) => s.totalCount)).toEqual([1, 1, 1]);
    expect(getMicroSets(mission(['a', 'b']), -5)).toHaveLength(2);
  });

  it('returns no sets for a mission with no reels', () => {
    expect(getMicroSets(mission([]), 3)).toEqual([]);
  });

  it('keeps a whole mission in one set when reelsPerSet is larger than the mission', () => {
    const sets = getMicroSets(mission(['a', 'b']), 10);
    expect(sets).toHaveLength(1);
    expect(sets[0]?.totalCount).toBe(2);
  });
});

describe('getNextUnwatchedReelIndex', () => {
  const reels = makeReels(5);
  const ids = idsOf(reels);

  it('returns 0 when nothing is completed and the start is default', () => {
    expect(getNextUnwatchedReelIndex(reels, [])).toBe(0);
  });

  it('returns the first unwatched reel at or after the start index', () => {
    expect(getNextUnwatchedReelIndex(reels, [ids[0]!], 0)).toBe(1);
    expect(getNextUnwatchedReelIndex(reels, [ids[0]!], 1)).toBe(1);
    expect(getNextUnwatchedReelIndex(reels, [ids[1]!, ids[2]!], 1)).toBe(3);
  });

  it('wraps around to the start when the rest of the list is completed', () => {
    // Reels 3 and 4 are done. Searching from 3 wraps to index 0.
    expect(getNextUnwatchedReelIndex(reels, [ids[3]!, ids[4]!], 3)).toBe(0);
  });

  it('wraps only through indexes before the start index', () => {
    // Reels 2, 3 and 4 are done. Searching from 2 must wrap to index 0.
    expect(getNextUnwatchedReelIndex(reels, [ids[2]!, ids[3]!, ids[4]!], 2)).toBe(0);
    // Reels 0 and 1 are done. Searching from 2 finds index 2 before wrapping.
    expect(getNextUnwatchedReelIndex(reels, [ids[0]!, ids[1]!], 2)).toBe(2);
  });

  it('returns -1 when every reel is completed', () => {
    expect(getNextUnwatchedReelIndex(reels, ids, 2)).toBe(-1);
  });

  it('returns -1 for an empty reel list', () => {
    expect(getNextUnwatchedReelIndex([], [], 0)).toBe(-1);
  });

  it('wraps a start index that is past the end of the list', () => {
    // Start 7 with 5 reels maps to index 2.
    expect(getNextUnwatchedReelIndex(reels, [], 7)).toBe(2);
  });

  it('wraps a negative start index from the end of the list', () => {
    // Start -1 with 5 reels maps to index 4.
    expect(getNextUnwatchedReelIndex(reels, [], -1)).toBe(4);
  });

  it('ignores completed IDs that do not match any reel', () => {
    expect(getNextUnwatchedReelIndex(reels, ['unknown'], 0)).toBe(0);
  });
});

describe('replanFromToday', () => {
  const base: StudyPlanConfig = {
    mode: 'days',
    targetDays: 3,
    minutesPerDay: 25,
    reelsPerSet: 4,
    startDateIso: '2026-11-01'
  };

  it('switches to days mode, sets the new target, and moves the start to today', () => {
    const next = replanFromToday(base, 'days', 5, TODAY);
    expect(next).toEqual({
      mode: 'days',
      targetDays: 5,
      minutesPerDay: 25,
      reelsPerSet: 4,
      startDateIso: TODAY
    });
  });

  it('switches to minutes-per-day mode and keeps the previous targetDays', () => {
    const next = replanFromToday(base, 'minutes-per-day', 15, TODAY);
    expect(next).toEqual({
      mode: 'minutes-per-day',
      targetDays: 3,
      minutesPerDay: 15,
      reelsPerSet: 4,
      startDateIso: TODAY
    });
  });

  it('rounds and clamps the new value to at least 1', () => {
    expect(replanFromToday(base, 'days', 0, TODAY).targetDays).toBe(1);
    expect(replanFromToday(base, 'days', 2.4, TODAY).targetDays).toBe(2);
    expect(replanFromToday(base, 'minutes-per-day', -3, TODAY).minutesPerDay).toBe(1);
  });

  it('does not mutate the input config', () => {
    const snapshot = structuredClone(base);
    replanFromToday(base, 'minutes-per-day', 10, TODAY);
    expect(base).toEqual(snapshot);
  });

  it('feeds into createStudyPlan so the new plan starts from today', () => {
    const reels = makeReels(60);
    const replanned = replanFromToday(daysConfig(3), 'days', 2, '2026-12-10');
    const plan = createStudyPlan({
      videoId: VIDEO_ID,
      reels,
      completedReelIds: [],
      config: replanned,
      todayIso: '2026-12-10'
    });
    expect(plan.missions.map((m) => m.dateIso)).toEqual(['2026-12-10', '2026-12-11']);
    expect(plan.missions.map((m) => m.totalCount)).toEqual([30, 30]);
  });

  it('guards against NaN and negative reel durations', () => {
    const plan = createStudyPlan({
      videoId: 'v1',
      reels: [
        { id: 'r1', videoId: 'v1', index: 0, startSec: Number.NaN, endSec: 60, title: 'Bad', relevance: 'core', source: 'fixed' },
        { id: 'r2', videoId: 'v1', index: 1, startSec: 120, endSec: 60, title: 'Inverted', relevance: 'core', source: 'fixed' },
        { id: 'r3', videoId: 'v1', index: 2, startSec: 120, endSec: 180, title: 'Valid', relevance: 'core', source: 'fixed' }
      ],
      completedReelIds: [],
      config: { mode: 'minutes-per-day', minutesPerDay: Number.NaN, reelsPerSet: 5, startDateIso: '2026-12-01' },
      todayIso: '2026-12-05'
    });
    expect(plan.remainingMinutes).toBe(1);
    expect(plan.todayMission?.estimatedMinutes).toBe(1);
    expect(plan.todayMission?.dateIso).toBe('2026-12-05');
  });

  it('throws RangeError for out-of-range ISO years and NaN day offsets', () => {
    expect(() => addDaysIso('0000-01-01', -1)).toThrow(RangeError);
    expect(() => addDaysIso('2026-12-05', Number.NaN)).toThrow(RangeError);
  });
});
