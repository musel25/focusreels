import { formatTimestamp } from '@focusreels/core';

export interface ProgressHudProps {
  /** 0-based index of the reel on screen. */
  reelIndex: number;
  totalReels: number;
  reelElapsedSec: number;
  reelDurationSec: number;
  todayCompletedCount: number;
  todayTargetCount: number;
  reelsPerSet: number;
  totalCompletedCount: number;
  remainingSec: number;
  streakDays: number;
  xp: number;
}

function wholeCount(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function seconds(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function percentOf(part: number, whole: number): number {
  if (whole <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, (part / whole) * 100));
}

interface MeterProps {
  label: string;
  percent: number;
  valueText: string;
  fillClassName: string;
}

function Meter({ label, percent, valueText, fillClassName }: MeterProps) {
  const rounded = Math.round(percent);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={rounded}
      aria-valuetext={valueText}
      className="h-2 w-full overflow-hidden rounded-full bg-zinc-800"
    >
      <div
        className={`h-full rounded-full transition-[width] duration-300 ${fillClassName}`}
        style={{ width: `${rounded}%` }}
      />
    </div>
  );
}

/**
 * Three-level progress display: the current reel, today's goal (with the
 * micro-set counter), and the whole tutorial.
 */
export function ProgressHud({
  reelIndex,
  totalReels,
  reelElapsedSec,
  reelDurationSec,
  todayCompletedCount,
  todayTargetCount,
  reelsPerSet,
  totalCompletedCount,
  remainingSec,
  streakDays,
  xp
}: ProgressHudProps) {
  const total = wholeCount(totalReels);
  const reelNumber = total > 0 ? Math.min(wholeCount(reelIndex) + 1, total) : 0;
  const elapsed = seconds(reelElapsedSec);
  const duration = seconds(reelDurationSec);

  const todayDone = wholeCount(todayCompletedCount);
  const todayTarget = wholeCount(todayTargetCount);

  const tutorialDone = wholeCount(totalCompletedCount);
  const tutorialPercent = Math.round(percentOf(tutorialDone, total));
  const remainingMinutes = seconds(remainingSec) > 0 ? Math.ceil(seconds(remainingSec) / 60) : 0;

  // Micro-set position follows the same count that core uses for the set bonus.
  const setSize = Math.max(1, Math.round(Number.isFinite(reelsPerSet) ? reelsPerSet : 1));
  const doneInSet = tutorialDone % setSize;
  const remainingInSet = setSize - doneInSet;

  return (
    <section aria-label="Study progress" className="space-y-4 rounded-xl bg-zinc-900 p-4 text-zinc-100">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-amber-400/15 px-3 py-1 text-xs font-semibold text-amber-300">
          {`${streakDays}-day streak`}
        </span>
        <span className="rounded-full bg-emerald-400/15 px-3 py-1 text-xs font-semibold text-emerald-300">
          {`${xp} XP`}
        </span>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2 text-sm">
          <span className="font-medium">{`Reel ${reelNumber} / ${total}`}</span>
          <span className="tabular-nums text-zinc-400">
            {`${formatTimestamp(elapsed)} / ${formatTimestamp(duration)}`}
          </span>
        </div>
        <Meter
          label="Current reel progress"
          percent={percentOf(elapsed, duration)}
          valueText={`${formatTimestamp(elapsed)} of ${formatTimestamp(duration)}`}
          fillClassName="bg-sky-400"
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2 text-sm">
          <span className="font-medium">Today</span>
          <span className="tabular-nums text-zinc-400">
            {`${todayDone} / ${todayTarget} reels today`}
          </span>
        </div>
        <Meter
          label="Daily goal progress"
          percent={percentOf(todayDone, todayTarget)}
          valueText={`${todayDone} of ${todayTarget} reels today`}
          fillClassName="bg-emerald-400"
        />
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="flex gap-1" aria-hidden="true">
            {Array.from({ length: setSize }, (_, index) => (
              <span
                key={index}
                className={`h-2 w-2 rounded-full ${index < doneInSet ? 'bg-emerald-400' : 'bg-zinc-700'}`}
              />
            ))}
          </span>
          <span className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-xs text-zinc-300">
            {`${remainingInSet} left in set`}
          </span>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2 text-sm">
          <span className="font-medium">Tutorial</span>
          <span className="tabular-nums text-zinc-400">
            {`${tutorialDone} / ${total} reels`}
          </span>
        </div>
        <Meter
          label="Tutorial progress"
          percent={tutorialPercent}
          valueText={`${tutorialPercent}% complete`}
          fillClassName="bg-violet-400"
        />
        <div className="flex justify-between text-xs text-zinc-400">
          <span>{`${tutorialPercent}%`}</span>
          <span>{`${remainingMinutes} min left`}</span>
        </div>
      </div>
    </section>
  );
}
