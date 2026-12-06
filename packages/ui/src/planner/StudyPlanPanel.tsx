import { useId, useState, type FormEvent } from 'react';
import {
  filterReelsByWatchMode,
  getMicroSets,
  replanFromToday,
  summarizeRelevanceBreakdown,
  type StudyPlan,
  type StudyPlanConfig,
  type TutorialRecord,
  type WatchMode
} from '@focusreels/core';
import { formatDayLabel, formatDuration, formatMinutesSaved, pluralize, readWholeNumber } from './format.js';

export interface StudyPlanPanelProps {
  tutorial: TutorialRecord;
  plan: StudyPlan;
  todayIso: string;
  fillerPlaybackRate?: number;
  isAnalyzingAI?: boolean;
  aiAvailable?: boolean;
  aiError?: string | null;
  onReplan: (nextConfig: StudyPlanConfig) => void;
  onChangeWatchMode: (mode: WatchMode) => void;
  onRunAIAnalysis: () => void;
  onOpenAISettings: () => void;
  onJumpToReel: (reelIndex: number) => void;
}

type PlanMode = StudyPlanConfig['mode'];

const DEFAULT_FILLER_RATE = 2.0;
const DEFAULT_TARGET_DAYS = 3;
const DEFAULT_MINUTES_PER_DAY = 20;
const MAX_TARGET_DAYS = 365;
const MAX_MINUTES_PER_DAY = 600;
const UPCOMING_LIMIT = 5;

const WATCH_MODES: ReadonlyArray<{ value: WatchMode; label: string }> = [
  { value: 'full', label: 'Full' },
  { value: 'smart-speed', label: 'Smart Speed' },
  { value: 'essential', label: 'Essential' }
];

const sectionClass = 'rounded-2xl border border-zinc-800 bg-zinc-900 p-5 text-zinc-100';
const headingClass = 'text-sm font-semibold uppercase tracking-wide text-zinc-400';
const radioChipClass =
  'cursor-pointer rounded-full border border-zinc-700 px-3 py-1.5 text-sm text-zinc-200 has-[:checked]:border-sky-400 has-[:checked]:bg-sky-500/15 has-[:checked]:text-sky-200 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-400';
const buttonClass =
  'rounded-lg bg-sky-500 px-3 py-2 text-sm font-semibold text-zinc-950 hover:bg-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButtonClass =
  'rounded-lg border border-zinc-700 px-3 py-2 text-sm font-medium text-zinc-200 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50';

/** Returns the value of a plan mode from its config, using the planner defaults when unset. */
function currentPlanValue(config: StudyPlanConfig, mode: PlanMode): number {
  return mode === 'days'
    ? (config.targetDays ?? DEFAULT_TARGET_DAYS)
    : (config.minutesPerDay ?? DEFAULT_MINUTES_PER_DAY);
}

/**
 * Shows today's mission, micro-sets, upcoming days, plan controls, watch mode,
 * and the AI relevance filter. Wording is calm: missed days never show as overdue.
 */
export function StudyPlanPanel({
  tutorial,
  plan,
  todayIso,
  fillerPlaybackRate = DEFAULT_FILLER_RATE,
  isAnalyzingAI = false,
  aiAvailable = true,
  aiError = null,
  onReplan,
  onChangeWatchMode,
  onRunAIAnalysis,
  onOpenAISettings,
  onJumpToReel
}: StudyPlanPanelProps) {
  const baseId = useId();
  const completed = new Set(tutorial.completedReelIds);
  const today = plan.todayMission;
  const microSets = today ? getMicroSets(today, plan.config.reelsPerSet, tutorial.completedReelIds) : [];
  const todayDone = today ? today.reelIds.filter((reelId) => completed.has(reelId)).length : 0;
  const upcoming = plan.missions.filter((mission) => mission.dateIso > todayIso).slice(0, UPCOMING_LIMIT);
  const breakdown = summarizeRelevanceBreakdown(tutorial.reels, fillerPlaybackRate);

  const [adjustMode, setAdjustMode] = useState<PlanMode>(plan.config.mode);
  const [adjustText, setAdjustText] = useState(() =>
    String(currentPlanValue(plan.config, plan.config.mode))
  );
  const [adjustError, setAdjustError] = useState<string | null>(null);

  const visibleReels = filterReelsByWatchMode(tutorial.reels, tutorial.watchMode);

  function reelIndexOf(reelId: string): number {
    return visibleReels.findIndex((reel) => reel.id === reelId);
  }

  function chooseAdjustMode(mode: PlanMode) {
    setAdjustMode(mode);
    setAdjustText(String(currentPlanValue(plan.config, mode)));
    setAdjustError(null);
  }

  function handleReplan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const max = adjustMode === 'days' ? MAX_TARGET_DAYS : MAX_MINUTES_PER_DAY;
    const value = readWholeNumber(adjustText, 1, max);
    if (value === null) {
      setAdjustError(
        adjustMode === 'days'
          ? `Enter a number of days from 1 to ${MAX_TARGET_DAYS}.`
          : `Enter minutes per day from 1 to ${MAX_MINUTES_PER_DAY}.`
      );
      return;
    }
    setAdjustError(null);
    onReplan(replanFromToday(plan.config, adjustMode, value, todayIso));
  }

  return (
    <section aria-labelledby={`${baseId}-plan`} className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id={`${baseId}-plan`} className="text-lg font-semibold text-zinc-100">
            Study plan
          </h2>
          <p className="text-sm text-zinc-400">
            {`${pluralize(plan.remainingReels, 'reel')} left · about ${Math.round(plan.remainingMinutes)} min · expected finish ${formatDayLabel(plan.estimatedCompletionDateIso)}`}
          </p>
        </div>
      </header>

      <div className={sectionClass}>
        <h3 className={headingClass}>Today</h3>
        {today ? (
          <>
            <p className="mt-2 text-base text-zinc-100">
              {`Today: ${pluralize(today.totalCount, 'reel')} · about ${Math.round(today.estimatedMinutes)} min`}
            </p>
            <p className="mt-1 text-sm text-zinc-400">
              {todayDone === today.totalCount
                ? "Today's mission is complete. Well done."
                : `Done so far: ${todayDone} of ${today.totalCount}`}
            </p>
            <ol className="mt-4 grid gap-2 sm:grid-cols-2">
              {microSets.map((set) => {
                const firstOpenReelId =
                  set.reelIds.find((reelId) => !completed.has(reelId)) ?? set.reelIds[0];
                const reelIndex = firstOpenReelId ? reelIndexOf(firstOpenReelId) : -1;
                const actionLabel = set.isComplete ? 'Review' : 'Start';
                return (
                  <li
                    key={set.setIndex}
                    className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-2"
                  >
                    <div className="text-sm">
                      <span className="font-medium text-zinc-100">{`Set ${set.setIndex + 1}`}</span>
                      <span className="ml-2 text-zinc-400">
                        {set.isComplete ? 'Done' : `${set.completedCount}/${set.totalCount} done`}
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-label={`${actionLabel} set ${set.setIndex + 1}`}
                      disabled={reelIndex < 0}
                      onClick={() => onJumpToReel(reelIndex)}
                      className={secondaryButtonClass}
                    >
                      {actionLabel}
                    </button>
                  </li>
                );
              })}
            </ol>
          </>
        ) : (
          <p className="mt-2 text-sm text-zinc-300">
            {plan.remainingReels === 0
              ? 'Every reel is done. Nice work.'
              : 'Nothing is scheduled for today. The next days are listed below.'}
          </p>
        )}
      </div>

      {upcoming.length > 0 ? (
        <div className={sectionClass}>
          <h3 className={headingClass}>Coming up</h3>
          <ul className="mt-3 space-y-2">
            {upcoming.map((mission) => (
              <li key={mission.dateIso} className="flex justify-between text-sm text-zinc-300">
                <span>{`Day ${mission.dayIndex} · ${formatDayLabel(mission.dateIso)}`}</span>
                <span className="text-zinc-400">
                  {`${pluralize(mission.totalCount, 'reel')} · about ${Math.round(mission.estimatedMinutes)} min`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <form onSubmit={handleReplan} aria-labelledby={`${baseId}-adjust`} className={sectionClass}>
        <h3 id={`${baseId}-adjust`} className={headingClass}>
          Adjust Plan
        </h3>
        <fieldset className="mt-3">
          <legend className="sr-only">Plan by</legend>
          <div className="flex flex-wrap gap-2">
            <label className={radioChipClass}>
              <input
                type="radio"
                name={`${baseId}-adjust-mode`}
                value="days"
                checked={adjustMode === 'days'}
                onChange={() => chooseAdjustMode('days')}
                className="sr-only"
              />
              By days
            </label>
            <label className={radioChipClass}>
              <input
                type="radio"
                name={`${baseId}-adjust-mode`}
                value="minutes-per-day"
                checked={adjustMode === 'minutes-per-day'}
                onChange={() => chooseAdjustMode('minutes-per-day')}
                className="sr-only"
              />
              By minutes
            </label>
          </div>
        </fieldset>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor={`${baseId}-adjust-value`} className="mb-1 block text-sm text-zinc-300">
              {adjustMode === 'days' ? 'Days to finish' : 'Minutes per day'}
            </label>
            <input
              id={`${baseId}-adjust-value`}
              type="number"
              min={1}
              inputMode="numeric"
              value={adjustText}
              onChange={(event) => setAdjustText(event.target.value)}
              aria-invalid={adjustError !== null}
              className="w-32 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            />
          </div>
          <button type="submit" className={buttonClass}>
            Replan from today
          </button>
        </div>
        {adjustError ? (
          <p role="alert" className="mt-2 text-sm text-amber-300">
            {adjustError}
          </p>
        ) : null}
      </form>

      <fieldset className={sectionClass}>
        <legend className={headingClass}>Watch mode</legend>
        <div className="mt-3 flex flex-wrap gap-2">
          {WATCH_MODES.map((option) => (
            <label key={option.value} className={radioChipClass}>
              <input
                type="radio"
                name={`${baseId}-watch-mode`}
                value={option.value}
                checked={tutorial.watchMode === option.value}
                onChange={() => onChangeWatchMode(option.value)}
                className="sr-only"
              />
              {option.label}
            </label>
          ))}
        </div>
        <ul className="mt-4 grid gap-2 text-sm text-zinc-300 sm:grid-cols-3">
          <li>{`Core reels: ${breakdown.coreCount}`}</li>
          <li>{`Example reels: ${breakdown.exampleCount}`}</li>
          <li>{`Filler reels: ${breakdown.fillerCount}`}</li>
        </ul>
        <p className="mt-3 text-sm text-zinc-400">
          {`Smart Speed saves about ${formatMinutesSaved(breakdown.timeSavedSecInSmartSpeed)} in this tutorial.`}
        </p>
        <p className="mt-1 text-sm text-zinc-400">
          {`Essential saves about ${formatMinutesSaved(breakdown.timeSavedSecInEssential)} in this tutorial.`}
        </p>
        <p className="mt-1 text-xs text-zinc-500">
          {`Total length: ${formatDuration(breakdown.coreSec + breakdown.exampleSec + breakdown.fillerSec)}`}
        </p>
      </fieldset>

      <section aria-labelledby={`${baseId}-ai`} className={sectionClass}>
        <h3 id={`${baseId}-ai`} className={headingClass}>
          AI relevance filter
        </h3>
        <p className="mt-2 text-sm text-zinc-400">
          Tags each reel as core, example, or filler so Smart Speed and Essential modes can work.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onRunAIAnalysis}
            disabled={!aiAvailable || isAnalyzingAI}
            aria-busy={isAnalyzingAI}
            className={buttonClass}
          >
            {isAnalyzingAI ? 'Running AI filter…' : 'Run AI Relevance Filter'}
          </button>
          {!aiAvailable ? (
            <>
              <span className="text-sm text-zinc-400">Choose an AI provider first.</span>
              <button type="button" onClick={onOpenAISettings} className={secondaryButtonClass}>
                Open AI settings
              </button>
            </>
          ) : null}
        </div>
        {aiError ? (
          <p role="alert" className="mt-3 text-sm text-amber-300">
            {aiError}
          </p>
        ) : null}
      </section>
    </section>
  );
}
