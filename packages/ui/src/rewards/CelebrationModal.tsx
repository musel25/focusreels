import { useCallback, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { BTN_GHOST, BTN_PRIMARY, SCRIM } from '../primitives/controls.js';
import { useDialog } from '../primitives/useDialog.js';

export type CelebrationKind = 'set' | 'daily-goal';

export interface CelebrationModalProps {
  kind: CelebrationKind | null;
  xpEarned: number;
  streakDays: number;
  todayCompletedCount: number;
  todayTargetCount: number;
  /** Reel count offered by the bonus button. Defaults to 5. */
  bonusCount?: number;
  onStopForToday: () => void;
  onContinueBonus: () => void;
  onDismiss: () => void;
}

const COPY: Record<CelebrationKind, { title: string; body: string }> = {
  set: {
    title: 'Set complete',
    body: 'You finished a set. You can stop here or keep going.'
  },
  'daily-goal': {
    title: "Today's goal reached",
    body: 'You finished your daily goal. Extra reels are optional.'
  }
};

/**
 * Calm milestone dialog for a finished micro-set or daily goal.
 * Hides itself immediately when the user clicks either action (`onContinueBonus` or
 * `onStopForToday`) and when dismissed via backdrop click or Escape (`onDismiss`).
 */
export function CelebrationModal({
  kind,
  xpEarned,
  streakDays,
  todayCompletedCount,
  todayTargetCount,
  bonusCount = 5,
  onStopForToday,
  onContinueBonus,
  onDismiss
}: CelebrationModalProps) {
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  const [prevKind, setPrevKind] = useState<CelebrationKind | null>(kind);
  const [closedKind, setClosedKind] = useState<CelebrationKind | null>(null);
  if (kind !== prevKind) {
    setPrevKind(kind);
    if (closedKind !== null) {
      setClosedKind(null);
    }
  }
  const open = kind !== null && closedKind !== kind;

  const handleDismiss = useCallback(() => {
    setClosedKind(kind);
    onDismiss();
  }, [kind, onDismiss]);

  useDialog({ isOpen: open, onClose: handleDismiss, dialogRef });

  if (!open || kind === null) {
    return null;
  }

  const copy = COPY[kind];
  const continueLabel = kind === 'set' ? 'Start next set' : `Do ${bonusCount} bonus reels`;

  return (
    <div
      className={`${SCRIM} flex items-end justify-center p-4 sm:items-center`}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          handleDismiss();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
        className="w-full max-w-[340px] space-y-5 rounded-xl border border-line bg-surface px-6 pb-5 pt-7 text-fg shadow-float outline-none motion-safe:animate-rise-in"
      >
        <div className="relative mx-auto size-14">
          <svg viewBox="0 0 56 56" className="size-14 -rotate-90" aria-hidden="true">
            <circle cx="28" cy="28" r="24" fill="none" strokeWidth="2.5" className="stroke-line-strong" />
            <circle
              cx="28"
              cy="28"
              r="24"
              fill="none"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray="151"
              className="stroke-accent motion-safe:animate-ring-draw"
            />
          </svg>
          <Check
            aria-hidden="true"
            className="absolute inset-0 m-auto size-5 text-accent-text motion-safe:animate-fade-in [animation-delay:380ms]"
          />
        </div>

        <div className="space-y-1.5 text-center">
          <h2 id={titleId} className="text-xl font-semibold tracking-tight text-fg">
            {copy.title}
          </h2>
          <p id={bodyId} className="text-sm leading-relaxed text-fg-3">
            {copy.body}
          </p>
        </div>

        <dl className="grid grid-cols-3 divide-x divide-line border-y border-line py-3 text-center">
          <div className="px-1">
            <dt className="eyebrow">Earned</dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums text-accent-text">{`+${xpEarned} XP`}</dd>
          </div>
          <div className="px-1">
            <dt className="eyebrow">Streak</dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums text-tone-streak">{`${streakDays}-day streak`}</dd>
          </div>
          <div className="px-1">
            <dt className="eyebrow">Today</dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums text-fg">
              {`${todayCompletedCount} / ${todayTargetCount} reels`}
            </dd>
          </div>
        </dl>

        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => {
              setClosedKind(kind);
              onContinueBonus();
            }}
            className={`${BTN_PRIMARY} h-10 w-full`}
          >
            {continueLabel}
          </button>
          <button
            type="button"
            onClick={() => {
              setClosedKind(kind);
              onStopForToday();
            }}
            className={`${BTN_GHOST} h-9 w-full text-sm text-fg-3 hover:text-fg`}
          >
            Stop for today
          </button>
        </div>
      </div>
    </div>
  );
}
