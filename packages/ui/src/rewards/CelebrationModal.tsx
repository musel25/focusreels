import { useEffect, useId, useRef, useState } from 'react';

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
 * Celebrates a finished micro-set or the daily goal. The modal closes itself
 * after any action and after Escape. It calls `onDismiss` for Escape.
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

  useEffect(() => {
    if (!open) {
      return;
    }
    const previouslyFocused = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => {
      previouslyFocused?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setClosedKind(kind);
        onDismiss();
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) return;
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, kind, onDismiss]);

  if (!open || kind === null) {
    return null;
  }

  const copy = COPY[kind];
  const continueLabel = kind === 'set' ? 'Start next set' : `Do ${bonusCount} bonus reels`;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
        className="w-full max-w-sm space-y-4 rounded-2xl bg-zinc-900 p-6 text-zinc-100 shadow-xl outline-none"
      >
        <div className="space-y-1">
          <h2 id={titleId} className="text-xl font-semibold tracking-tight">
            {copy.title}
          </h2>
          <p id={bodyId} className="text-sm text-zinc-400">
            {copy.body}
          </p>
        </div>

        <dl className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-zinc-800 p-2">
            <dt className="text-xs text-zinc-400">XP</dt>
            <dd className="font-semibold text-emerald-300">{`+${xpEarned} XP`}</dd>
          </div>
          <div className="rounded-lg bg-zinc-800 p-2">
            <dt className="text-xs text-zinc-400">Streak</dt>
            <dd className="font-semibold text-amber-300">{`${streakDays}-day streak`}</dd>
          </div>
          <div className="rounded-lg bg-zinc-800 p-2">
            <dt className="text-xs text-zinc-400">Today</dt>
            <dd className="font-semibold">{`${todayCompletedCount} / ${todayTargetCount} reels`}</dd>
          </div>
        </dl>

        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          <button
            type="button"
            onClick={() => {
              setClosedKind(kind);
              onContinueBonus();
            }}
            className="flex-1 rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-zinc-950 hover:bg-emerald-400"
          >
            {continueLabel}
          </button>
          <button
            type="button"
            onClick={() => {
              setClosedKind(kind);
              onStopForToday();
            }}
            className="flex-1 rounded-lg bg-zinc-800 px-4 py-2 font-medium text-zinc-200 hover:bg-zinc-700"
          >
            Stop for today
          </button>
        </div>
      </div>
    </div>
  );
}
