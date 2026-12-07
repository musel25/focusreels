import { useEffect, useState } from 'react';
import { formatTimestamp } from '@focusreels/core';

const XP_TOAST_MS = 900;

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
      className="h-[2px] w-full overflow-hidden rounded-full bg-line-strong"
    >
      <div
        className={`h-full rounded-full transition-[width] duration-[360ms] ease-calm motion-reduce:transition-none ${fillClassName}`}
        style={{ width: `${rounded}%` }}
      />
    </div>
  );
}

/**
 * Quiet hairline three-level progress strip sitting unobtrusively above the stage:
 * current reel, today's goal + micro-set pips, full tutorial, streak, and XP.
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

  // Keep the final pip filled when a micro-set has just been completed.
  const setSize = Math.max(1, Math.round(Number.isFinite(reelsPerSet) ? reelsPerSet : 1));
  const isSetFull = tutorialDone > 0 && tutorialDone % setSize === 0;
  const doneInSet = isSetFull ? setSize : tutorialDone % setSize;
  const remainingInSet = setSize - doneInSet;
  const setLabel = remainingInSet === 0 ? 'Set complete' : `${remainingInSet} left in set`;

  // Track XP delta and newly filled pip index during render so animations run only on live updates.
  const [prevXp, setPrevXp] = useState(xp);
  const [xpToast, setXpToast] = useState<{ id: number; amount: number } | null>(null);
  if (xp !== prevXp) {
    setPrevXp(xp);
    if (xp > prevXp) {
      setXpToast((prev) => ({ id: (prev?.id ?? 0) + 1, amount: xp - prevXp }));
    }
  }

  const [prevDoneInSet, setPrevDoneInSet] = useState(doneInSet);
  const [poppedPipIndex, setPoppedPipIndex] = useState<number | null>(null);
  if (doneInSet !== prevDoneInSet) {
    setPrevDoneInSet(doneInSet);
    setPoppedPipIndex(doneInSet > prevDoneInSet ? doneInSet - 1 : null);
  }

  // Clear XP toast via timer so it also clears under prefers-reduced-motion.
  const xpToastId = xpToast?.id ?? null;
  useEffect(() => {
    if (xpToastId === null) {
      return;
    }
    const timer = setTimeout(() => {
      setXpToast((current) => (current?.id === xpToastId ? null : current));
    }, XP_TOAST_MS);
    return () => clearTimeout(timer);
  }, [xpToastId]);

  return (
    <section
      aria-label="Study progress"
      className="w-full border-b border-line pb-2 text-fg"
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1.15fr)_auto] md:items-center md:gap-x-6">
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="font-medium tabular-nums text-fg">{`Reel ${reelNumber} / ${total}`}</span>
            <span className="tabular-nums text-fg-3">
              {`${formatTimestamp(elapsed)} / ${formatTimestamp(duration)}`}
            </span>
          </div>
          <Meter
            label="Current reel progress"
            percent={percentOf(elapsed, duration)}
            valueText={`${formatTimestamp(elapsed)} of ${formatTimestamp(duration)}`}
            fillClassName="bg-fg-2/60"
          />
        </div>

        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="font-medium text-fg">Today</span>
              <span className="hidden gap-1 sm:flex" aria-hidden="true">
                {Array.from({ length: setSize }, (_, index) => {
                  const filled = index < doneInSet;
                  const shouldPop = filled && poppedPipIndex === index;
                  return (
                    <span
                      key={index}
                      data-testid="set-pip"
                      data-filled={filled ? 'true' : 'false'}
                      className={`h-1.5 w-1.5 rounded-full transition-colors duration-300 ${
                        filled ? 'bg-accent' : 'bg-raised'
                      } ${shouldPop ? 'motion-safe:animate-pip-pop' : ''}`}
                    />
                  );
                })}
              </span>
              <span className="hidden truncate text-xs text-fg-3 lg:inline">{setLabel}</span>
            </span>
            <span className="shrink-0 tabular-nums text-fg-2">
              {`${todayDone} / ${todayTarget} reels today`}
            </span>
          </div>
          <Meter
            label="Daily goal progress"
            percent={percentOf(todayDone, todayTarget)}
            valueText={`${todayDone} of ${todayTarget} reels today`}
            fillClassName="bg-accent"
          />
        </div>

        <div className="col-span-2 min-w-0 space-y-1.5 md:col-span-1">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="flex items-baseline gap-1.5">
              <span className="font-medium text-fg">Tutorial</span>
              <span className="tabular-nums text-fg-3">{`${tutorialPercent}%`}</span>
            </span>
            <span className="flex items-baseline gap-2 tabular-nums text-fg-2">
              <span>{`${tutorialDone} / ${total} reels`}</span>
              <span className="text-fg-3">{`${remainingMinutes} min left`}</span>
            </span>
          </div>
          <Meter
            label="Tutorial progress"
            percent={percentOf(tutorialDone, total)}
            valueText={`${tutorialPercent}% complete`}
            fillClassName="bg-accent/50"
          />
        </div>

        <div className="col-span-2 flex shrink-0 items-center justify-end gap-3 text-xs tabular-nums md:col-span-1">
          <span className="font-medium text-tone-streak">{`${streakDays}-day streak`}</span>
          <span className="relative font-semibold text-accent-text">
            {`${xp} XP`}
            {xpToast ? (
              <span
                key={xpToast.id}
                aria-hidden="true"
                className="pointer-events-none absolute -top-4 right-0 whitespace-nowrap text-xs font-semibold tabular-nums text-accent-text motion-safe:animate-xp-rise"
              >
                {`+${xpToast.amount} XP`}
              </span>
            ) : null}
          </span>
        </div>
      </div>
    </section>
  );
}
