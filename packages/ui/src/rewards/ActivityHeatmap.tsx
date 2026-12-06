import {
  computeStreak,
  getActivityHeatmap,
  type ActivityHeatmapCell,
  type ActivityHeatmapLevel,
  type DailyActivity
} from '@focusreels/core';

export interface ActivityHeatmapProps {
  activityLog: Record<string, DailyActivity>;
  /** The current day as `YYYY-MM-DD`. The last cell is this day. */
  todayIso: string;
  /** Number of day cells to show. Defaults to 28. */
  days?: number;
}

const LEVEL_CLASS: Record<ActivityHeatmapLevel, string> = {
  0: 'bg-zinc-800',
  1: 'bg-emerald-900',
  2: 'bg-emerald-700',
  3: 'bg-emerald-500',
  4: 'bg-emerald-300'
};

function describeCell(cell: ActivityHeatmapCell): string {
  const unit = cell.reelsCompleted === 1 ? 'reel' : 'reels';
  return `${cell.dateIso}: ${cell.reelsCompleted} ${unit}`;
}

/** A grid of daily activity with a streak summary. */
export function ActivityHeatmap({ activityLog, todayIso, days = 28 }: ActivityHeatmapProps) {
  const cells = getActivityHeatmap(activityLog, todayIso, days);
  const streak = computeStreak(activityLog, todayIso);

  return (
    <section aria-label="Activity heatmap" className="space-y-4 rounded-xl bg-zinc-900 p-4 text-zinc-100">
      <ol
        aria-label={`Activity for the last ${cells.length} days`}
        className="grid grid-cols-7 gap-1.5"
      >
        {cells.map((cell) => {
          const label = describeCell(cell);
          return (
            <li key={cell.dateIso}>
              <span
                role="img"
                aria-label={label}
                title={label}
                aria-current={cell.dateIso === todayIso ? 'date' : undefined}
                data-testid="heatmap-cell"
                className={`block aspect-square w-full rounded-sm ${LEVEL_CLASS[cell.level]} ${
                  cell.dateIso === todayIso ? 'ring-1 ring-zinc-300' : ''
                }`}
              />
            </li>
          );
        })}
      </ol>

      <dl className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-zinc-800 p-2">
          <dt className="text-xs text-zinc-400">Current streak</dt>
          <dd className="text-lg font-semibold text-amber-300">{streak.currentStreak}</dd>
        </div>
        <div className="rounded-lg bg-zinc-800 p-2">
          <dt className="text-xs text-zinc-400">Best streak</dt>
          <dd className="text-lg font-semibold text-amber-300">{streak.longestStreak}</dd>
        </div>
        <div className="rounded-lg bg-zinc-800 p-2">
          <dt className="text-xs text-zinc-400">Total reels</dt>
          <dd className="text-lg font-semibold text-emerald-300">{streak.totalReelsCompleted}</dd>
        </div>
      </dl>
    </section>
  );
}
