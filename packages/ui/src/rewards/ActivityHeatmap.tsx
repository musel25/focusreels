import {
  computeStreak,
  getActivityHeatmap,
  type ActivityHeatmapCell,
  type ActivityHeatmapLevel,
  type DailyActivity
} from '@focusreels/core';
import { PANEL } from '../primitives/controls.js';

export interface ActivityHeatmapProps {
  activityLog: Record<string, DailyActivity>;
  /** The current day as `YYYY-MM-DD`. The last cell is this day. */
  todayIso: string;
  /** Number of day cells to show. Defaults to 28. */
  days?: number;
}

const LEVEL_CLASS: Record<ActivityHeatmapLevel, string> = {
  0: 'bg-raised',
  1: 'bg-accent/22',
  2: 'bg-accent/42',
  3: 'bg-accent/66',
  4: 'bg-accent/90'
};

function describeCell(cell: ActivityHeatmapCell): string {
  const unit = cell.reelsCompleted === 1 ? 'reel' : 'reels';
  return `${cell.dateIso}: ${cell.reelsCompleted} ${unit}`;
}

function tooltipAlignClass(index: number): string {
  const col = index % 7;
  if (col === 0) return 'left-0';
  if (col === 6) return 'right-0';
  return 'left-1/2 -translate-x-1/2';
}

/** Calm single-hue daily rhythm grid with keyboard-accessible instant tooltips and hairline streak stats. */
export function ActivityHeatmap({ activityLog, todayIso, days = 28 }: ActivityHeatmapProps) {
  const cells = getActivityHeatmap(activityLog, todayIso, days);
  const streak = computeStreak(activityLog, todayIso);

  return (
    <section aria-label="Activity heatmap" className={`${PANEL} space-y-4`}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="eyebrow">{`${cells.length}-day rhythm`}</h3>
        <span className="text-xs font-medium tabular-nums text-tone-streak">
          {`${streak.currentStreak}-day streak`}
        </span>
      </div>

      <ol
        aria-label={`Activity for the last ${cells.length} days`}
        className="grid grid-cols-7 gap-1.5"
      >
        {cells.map((cell, index) => {
          const label = describeCell(cell);
          const isToday = cell.dateIso === todayIso;
          return (
            <li key={cell.dateIso} className="group relative">
              <span
                role="img"
                tabIndex={0}
                aria-label={label}
                aria-current={isToday ? 'date' : undefined}
                data-testid="heatmap-cell"
                data-level={cell.level}
                className={`block aspect-square w-full rounded-[4px] transition-opacity duration-150 ${
                  LEVEL_CLASS[cell.level]
                } ${isToday ? 'ring-1 ring-inset ring-fg-2/80' : ''}`}
              />
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute bottom-full z-20 mb-1.5 whitespace-nowrap rounded-lg border border-line-strong bg-surface px-2 py-1 text-xs font-medium tabular-nums text-fg opacity-0 shadow-float transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 ${tooltipAlignClass(index)}`}
              >
                {label}
              </span>
            </li>
          );
        })}
      </ol>

      <dl className="grid grid-cols-3 divide-x divide-line border-t border-line pt-3 text-center">
        <div className="px-1">
          <dt className="text-xs text-fg-3">Current streak</dt>
          <dd className="mt-0.5 text-base font-semibold tabular-nums text-tone-streak">
            {streak.currentStreak}
          </dd>
        </div>
        <div className="px-1">
          <dt className="text-xs text-fg-3">Best streak</dt>
          <dd className="mt-0.5 text-base font-semibold tabular-nums text-fg">
            {streak.longestStreak}
          </dd>
        </div>
        <div className="px-1">
          <dt className="text-xs text-fg-3">Total reels</dt>
          <dd className="mt-0.5 text-base font-semibold tabular-nums text-accent-text">
            {streak.totalReelsCompleted}
          </dd>
        </div>
      </dl>
    </section>
  );
}
