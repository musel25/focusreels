import type { ReelSegment, WatchMode } from '../types.js';

const DEFAULT_BASE_RATE = 1.0;
const DEFAULT_FILLER_RATE = 2.0;

/**
 * Selects the reels to show for a watch mode.
 *
 * 'full' and 'smart-speed' keep every reel. 'essential' removes filler reels,
 * but keeps all reels when every reel is filler, so the feed is never empty.
 */
export function filterReelsByWatchMode(reels: ReelSegment[], mode: WatchMode): ReelSegment[] {
  if (mode !== 'essential') {
    return [...reels];
  }
  const essential = reels.filter((reel) => reel.relevance !== 'filler');
  return essential.length === 0 ? [...reels] : essential;
}

/**
 * Returns the playback rate for one reel.
 *
 * In 'smart-speed', filler reels play at fillerRate and all other reels play
 * at baseRate. In 'full' and 'essential', every reel plays at baseRate.
 */
function sanitizeRate(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function getPlaybackRateForReel(
  reel: ReelSegment,
  mode: WatchMode,
  baseRate: number = DEFAULT_BASE_RATE,
  fillerRate: number = DEFAULT_FILLER_RATE
): number {
  const safeBase = sanitizeRate(baseRate, DEFAULT_BASE_RATE);
  const safeFiller = sanitizeRate(fillerRate, DEFAULT_FILLER_RATE);
  return mode === 'smart-speed' && reel.relevance === 'filler' ? safeFiller : safeBase;
}

export interface RelevanceBreakdown {
  coreCount: number;
  exampleCount: number;
  fillerCount: number;
  coreSec: number;
  exampleSec: number;
  fillerSec: number;
  timeSavedSecInEssential: number;
  timeSavedSecInSmartSpeed: number;
}

/**
 * Counts reels and total seconds per relevance tag, and estimates time saved.
 *
 * Essential saves the full filler time, unless every reel is filler. In that
 * case no reel is removed, so nothing is saved.
 * Smart Speed plays filler at fillerRate. Watching filler at that rate takes
 * fillerSec / fillerRate seconds, so the saving is fillerSec - fillerSec / fillerRate.
 */
export function summarizeRelevanceBreakdown(
  reels: ReelSegment[],
  fillerRate: number = DEFAULT_FILLER_RATE
): RelevanceBreakdown {
  let coreCount = 0;
  let exampleCount = 0;
  let fillerCount = 0;
  let coreSec = 0;
  let exampleSec = 0;
  let fillerSec = 0;

  for (const reel of reels) {
    const durationSec = Math.max(0, reel.endSec - reel.startSec);
    switch (reel.relevance) {
      case 'core':
        coreCount += 1;
        coreSec += durationSec;
        break;
      case 'example':
        exampleCount += 1;
        exampleSec += durationSec;
        break;
      case 'filler':
        fillerCount += 1;
        fillerSec += durationSec;
        break;
    }
  }

  const rate = sanitizeRate(fillerRate, DEFAULT_FILLER_RATE);
  const essentialKeptCount = filterReelsByWatchMode(reels, 'essential').length;

  return {
    coreCount,
    exampleCount,
    fillerCount,
    coreSec,
    exampleSec,
    fillerSec,
    timeSavedSecInEssential: essentialKeptCount < reels.length ? fillerSec : 0,
    timeSavedSecInSmartSpeed: Math.max(0, fillerSec - fillerSec / rate)
  };
}
