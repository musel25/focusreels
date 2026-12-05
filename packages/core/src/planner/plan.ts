import type { DailyMission, ReelSegment, StudyPlan, StudyPlanConfig } from '../types.js';
import { addDaysIso } from './dates.js';
import { finiteOr, round1 } from './util.js';

const DEFAULT_TARGET_DAYS = 3;
const DEFAULT_MINUTES_PER_DAY = 20;
const SECONDS_PER_MINUTE = 60;

export interface CreateStudyPlanOptions {
  videoId: string;
  reels: ReelSegment[];
  completedReelIds: string[];
  config: StudyPlanConfig;
  todayIso: string;
}

function reelDurationSec(reel: ReelSegment): number {
  const duration = reel.endSec - reel.startSec;
  return Number.isFinite(duration) ? Math.max(0, duration) : 0;
}

function secondsToMinutes(seconds: number): number {
  return round1(seconds / SECONDS_PER_MINUTE);
}

/** Splits reels into `targetDays` groups. Earlier days get one extra reel when the split is uneven. */
function splitEvenlyByDays(reels: ReelSegment[], targetDays: number | undefined): ReelSegment[][] {
  if (reels.length === 0) {
    return [];
  }

  const requestedDays = Math.round(finiteOr(targetDays, DEFAULT_TARGET_DAYS));
  const dayCount = Math.max(1, Math.min(reels.length, requestedDays));
  const baseSize = Math.floor(reels.length / dayCount);
  const extraReels = reels.length % dayCount;

  const groups: ReelSegment[][] = [];
  let cursor = 0;
  for (let day = 0; day < dayCount; day++) {
    const size = baseSize + (day < extraReels ? 1 : 0);
    groups.push(reels.slice(cursor, cursor + size));
    cursor += size;
  }
  return groups;
}

/** Packs reels in order. A new day starts when the next reel would exceed the target. */
function packByMinutes(reels: ReelSegment[], minutesPerDay: number | undefined): ReelSegment[][] {
  if (reels.length === 0) {
    return [];
  }

  const targetSec = Math.max(1, finiteOr(minutesPerDay, DEFAULT_MINUTES_PER_DAY)) * SECONDS_PER_MINUTE;
  const groups: ReelSegment[][] = [];
  let current: ReelSegment[] = [];
  let currentSec = 0;

  for (const reel of reels) {
    const reelSec = reelDurationSec(reel);
    // A day always keeps at least one reel, even when that reel alone exceeds the target.
    if (current.length > 0 && currentSec + reelSec > targetSec) {
      groups.push(current);
      current = [];
      currentSec = 0;
    }
    current.push(reel);
    currentSec += reelSec;
  }

  if (current.length > 0) {
    groups.push(current);
  }
  return groups;
}

function buildMission(group: ReelSegment[], dayOffset: number, todayIso: string): DailyMission {
  const dateIso = addDaysIso(todayIso, dayOffset);
  const reelIds = group.map((reel) => reel.id);
  const totalSec = group.reduce((sum, reel) => sum + reelDurationSec(reel), 0);

  return {
    dayIndex: dayOffset + 1,
    dateIso,
    reelIds,
    estimatedMinutes: secondsToMinutes(totalSec),
    // Missions only contain unwatched reels; completedCount is 0 until the UI tracks session progress.
    completedCount: 0,
    totalCount: reelIds.length,
    isToday: dateIso === todayIso
  };
}

/**
 * Builds a study plan anchored at `todayIso` forward (ignoring historical `config.startDateIso`).
 * Only unwatched reels are scheduled, so missed days never create overdue missions.
 */
export function createStudyPlan(options: CreateStudyPlanOptions): StudyPlan {
  const { videoId, reels, completedReelIds, config, todayIso } = options;
  const completed = new Set(completedReelIds);
  const remaining = reels.filter((reel) => !completed.has(reel.id));

  const groups =
    config.mode === 'days'
      ? splitEvenlyByDays(remaining, config.targetDays)
      : packByMinutes(remaining, config.minutesPerDay);

  const missions = groups.map((group, dayOffset) => buildMission(group, dayOffset, todayIso));

  const remainingSec = remaining.reduce((sum, reel) => sum + reelDurationSec(reel), 0);

  return {
    videoId,
    config,
    missions,
    todayMission: missions.find((mission) => mission.isToday) ?? null,
    remainingReels: remaining.length,
    remainingMinutes: secondsToMinutes(remainingSec),
    estimatedCompletionDateIso: missions[missions.length - 1]?.dateIso ?? todayIso
  };
}

/**
 * Returns a new config that restarts the plan from `todayIso`.
 * `value` is the new target days (mode 'days') or minutes per day (mode 'minutes-per-day').
 * The other setting is kept unchanged.
 */
export function replanFromToday(
  config: StudyPlanConfig,
  mode: 'days' | 'minutes-per-day',
  value: number,
  todayIso: string
): StudyPlanConfig {
  const fallback = mode === 'days' ? DEFAULT_TARGET_DAYS : DEFAULT_MINUTES_PER_DAY;
  const normalized = Math.max(1, Math.round(finiteOr(value, fallback)));

  return {
    ...config,
    mode,
    startDateIso: todayIso,
    targetDays: mode === 'days' ? normalized : config.targetDays,
    minutesPerDay: mode === 'minutes-per-day' ? normalized : config.minutesPerDay
  };
}
