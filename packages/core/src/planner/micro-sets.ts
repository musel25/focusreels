import type { DailyMission } from '../types.js';
import { finiteOr } from './util.js';

export interface MicroSet {
  /** 0-based position of the set inside the mission. */
  setIndex: number;
  reelIds: string[];
  completedCount: number;
  totalCount: number;
  isComplete: boolean;
}

/** Splits a mission into sequential sets of `reelsPerSet` reels. The last set may be smaller. */
export function getMicroSets(
  mission: DailyMission,
  reelsPerSet: number,
  completedReelIds: string[] = []
): MicroSet[] {
  const size = Math.max(1, Math.round(finiteOr(reelsPerSet, 1)));
  const completed = new Set(completedReelIds);
  const sets: MicroSet[] = [];

  for (let start = 0; start < mission.reelIds.length; start += size) {
    const reelIds = mission.reelIds.slice(start, start + size);
    const completedCount = reelIds.filter((id) => completed.has(id)).length;
    sets.push({
      setIndex: sets.length,
      reelIds,
      completedCount,
      totalCount: reelIds.length,
      isComplete: completedCount === reelIds.length
    });
  }

  return sets;
}
