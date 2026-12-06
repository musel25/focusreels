import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  filterReelsByWatchMode,
  formatTimestamp,
  getMicroSets,
  replanFromToday,
  summarizeRelevanceBreakdown,
  type ResplitMode,
  type ResplitPreview,
  type ResplitRequest,
  type SegmentStrategy,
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
  aiNotice?: string | null;
  aiError?: string | null;
  onReplan: (nextConfig: StudyPlanConfig) => void;
  onChangeWatchMode: (mode: WatchMode) => void;
  onRunAIAnalysis: () => void;
  onOpenAISettings: () => void;
  onJumpToReel: (reelIndex: number) => void;
  onPreviewResplit?: (request: ResplitRequest) => ResplitPreview;
  onApplyResplit?: (request: ResplitRequest) => void;
  hasTranscriptOrChapters?: boolean;
  focusResplitOnMount?: boolean;
  onResplitFocused?: () => void;
  resplitNotice?: string | null;
}

type PlanMode = StudyPlanConfig['mode'];

const DEFAULT_FILLER_RATE = 2.0;
const DEFAULT_TARGET_DAYS = 3;
const DEFAULT_MINUTES_PER_DAY = 20;
const MAX_TARGET_DAYS = 365;
const MAX_MINUTES_PER_DAY = 600;
const MIN_RESPLIT_SEC = 15;
const MAX_RESPLIT_SEC = 600;
const MAX_OVERLAP_SEC = 30;
const UPCOMING_LIMIT = 5;

const RESPLIT_PRESETS_SEC = [30, 60, 90, 120, 180, 300] as const;

const STRATEGY_OPTIONS: ReadonlyArray<{ value: SegmentStrategy; label: string; hint: string }> = [
  {
    value: 'topics',
    label: 'Topics (concepts)',
    hint: 'Variable-length reels split by chapter and transcript topic shifts.'
  },
  {
    value: 'auto',
    label: 'Auto (smart)',
    hint: 'Aligns cuts near your target length using captions or chapters.'
  },
  {
    value: 'fixed',
    label: 'Fixed length',
    hint: 'Uniform reels of the exact length you choose.'
  }
];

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
  aiNotice = null,
  aiError = null,
  onReplan,
  onChangeWatchMode,
  onRunAIAnalysis,
  onOpenAISettings,
  onJumpToReel,
  onPreviewResplit,
  onApplyResplit,
  hasTranscriptOrChapters = true,
  focusResplitOnMount = false,
  onResplitFocused,
  resplitNotice = null
}: StudyPlanPanelProps) {
  const baseId = useId();
  const resplitRef = useRef<HTMLFormElement | null>(null);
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

  const initialSegment = tutorial.segmentConfig ?? {
    strategy: 'auto' as SegmentStrategy,
    targetSegmentSec: 60,
    overlapSec: 0
  };
  const [splitStrategy, setSplitStrategy] = useState<SegmentStrategy>(initialSegment.strategy);
  const [splitTargetText, setSplitTargetText] = useState(() => String(initialSegment.targetSegmentSec));
  const [splitOverlapText, setSplitOverlapText] = useState(() => String(initialSegment.overlapSec));
  const [resplitMode, setResplitMode] = useState<ResplitMode>('resplit-all');
  const [resetProgress, setResetProgress] = useState(false);
  const [resplitError, setResplitError] = useState<string | null>(null);

  useEffect(() => {
    if (focusResplitOnMount && resplitRef.current) {
      resplitRef.current.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      const firstInput = resplitRef.current.querySelector<HTMLElement>('input, button');
      firstInput?.focus();
      onResplitFocused?.();
    }
  }, [focusResplitOnMount, onResplitFocused]);

  const parsedTargetSec = readWholeNumber(splitTargetText, MIN_RESPLIT_SEC, MAX_RESPLIT_SEC);
  const parsedOverlapSec = readWholeNumber(splitOverlapText, 0, MAX_OVERLAP_SEC);
  const maxAllowedOverlap = parsedTargetSec !== null ? Math.min(MAX_OVERLAP_SEC, Math.floor(parsedTargetSec / 2)) : MAX_OVERLAP_SEC;
  const overlapWasClamped = parsedOverlapSec !== null && parsedOverlapSec > maxAllowedOverlap;

  const resplitRequest: ResplitRequest | null = useMemo(() => {
    if (parsedTargetSec === null || parsedOverlapSec === null) return null;
    const clampedOverlap = Math.min(parsedOverlapSec, Math.floor(parsedTargetSec / 2));
    return {
      mode: resplitMode,
      segmentConfig: {
        strategy: splitStrategy,
        targetSegmentSec: parsedTargetSec,
        overlapSec: clampedOverlap
      },
      resetProgress
    };
  }, [parsedTargetSec, parsedOverlapSec, resplitMode, splitStrategy, resetProgress]);

  const resplitPreview = useMemo(() => {
    if (!onPreviewResplit || !resplitRequest) return null;
    return onPreviewResplit(resplitRequest);
  }, [onPreviewResplit, resplitRequest]);

  function handleResplitSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onApplyResplit) return;
    if (parsedTargetSec === null) {
      setResplitError(`Enter a reel length from ${MIN_RESPLIT_SEC} to ${MAX_RESPLIT_SEC} seconds.`);
      return;
    }
    if (parsedOverlapSec === null) {
      setResplitError(`Enter an overlap from 0 to ${MAX_OVERLAP_SEC} seconds.`);
      return;
    }
    setResplitError(null);
    if (resplitRequest) {
      onApplyResplit(resplitRequest);
      setResetProgress(false);
    }
  }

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

      {onApplyResplit ? (
        <form
          ref={resplitRef}
          onSubmit={handleResplitSubmit}
          noValidate
          aria-labelledby={`${baseId}-resplit`}
          className={sectionClass}
        >
          <h3 id={`${baseId}-resplit`} className={headingClass}>
            Reel split &amp; topics
          </h3>
          <p className="mt-1.5 text-sm text-zinc-400">
            Change reel length or switch to topic-based reels at any time. Completed reel spans, playback position, bookmarks, and XP are preserved. Checkmarks update when a new reel covers at least 80% of completed spans.
          </p>

          <fieldset className="mt-3">
            <legend className="mb-1.5 text-xs font-medium text-zinc-300">Split style</legend>
            <div className="flex flex-wrap gap-2">
              {STRATEGY_OPTIONS.map((option) => (
                <label key={option.value} className={radioChipClass}>
                  <input
                    type="radio"
                    name={`${baseId}-split-strategy`}
                    value={option.value}
                    checked={splitStrategy === option.value}
                    onChange={() => {
                      setSplitStrategy(option.value);
                      if (option.value === 'topics' && (parsedTargetSec ?? 60) < 90) {
                        setSplitTargetText('120');
                      }
                    }}
                    className="sr-only"
                  />
                  {option.label}
                </label>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-zinc-400">
              {STRATEGY_OPTIONS.find((item) => item.value === splitStrategy)?.hint}
              {splitStrategy === 'topics' && !hasTranscriptOrChapters
                ? ' No chapters or captions cached yet; re-import with the API server running for topic cues.'
                : ''}
            </p>
          </fieldset>

          <div className="mt-3 space-y-2">
            <span className="block text-xs font-medium text-zinc-300">
              {splitStrategy === 'topics' ? 'Preferred topic pace' : 'Target reel length'}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {RESPLIT_PRESETS_SEC.map((sec) => {
                const active = parsedTargetSec === sec;
                const label = sec >= 120 && sec % 60 === 0 ? `${sec / 60}m` : `${sec}s`;
                return (
                  <button
                    key={sec}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSplitTargetText(String(sec))}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                        : 'border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-end gap-3 pt-1">
              <div>
                <label htmlFor={`${baseId}-split-target`} className="mb-1 block text-xs text-zinc-300">
                  Length (seconds)
                </label>
                <input
                  id={`${baseId}-split-target`}
                  type="number"
                  min={MIN_RESPLIT_SEC}
                  max={MAX_RESPLIT_SEC}
                  inputMode="numeric"
                  value={splitTargetText}
                  onChange={(event) => setSplitTargetText(event.target.value)}
                  aria-invalid={resplitError !== null && parsedTargetSec === null}
                  aria-describedby={resplitError ? `${baseId}-resplit-error` : undefined}
                  className="w-28 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                />
              </div>
              <div>
                <label htmlFor={`${baseId}-split-overlap`} className="mb-1 block text-xs text-zinc-300">
                  Overlap (seconds)
                </label>
                <input
                  id={`${baseId}-split-overlap`}
                  type="number"
                  min={0}
                  max={maxAllowedOverlap}
                  inputMode="numeric"
                  value={splitOverlapText}
                  onChange={(event) => setSplitOverlapText(event.target.value)}
                  aria-invalid={resplitError !== null && parsedOverlapSec === null}
                  aria-describedby={resplitError ? `${baseId}-resplit-error` : undefined}
                  className="w-28 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                />
              </div>
            </div>
            {overlapWasClamped ? (
              <p className="text-xs text-zinc-400">
                {`Overlap is capped at ${maxAllowedOverlap}s (half the target length).`}
              </p>
            ) : null}
          </div>

          <fieldset className="mt-3">
            <legend className="mb-1.5 text-xs font-medium text-zinc-300">Watched progress</legend>
            <div className="flex flex-wrap gap-2">
              <label className={radioChipClass}>
                <input
                  type="radio"
                  name={`${baseId}-resplit-mode`}
                  value="resplit-all"
                  checked={resplitMode === 'resplit-all'}
                  onChange={() => setResplitMode('resplit-all')}
                  className="sr-only"
                />
                Re-split whole video (keep watched time)
              </label>
              <label className={radioChipClass}>
                <input
                  type="radio"
                  name={`${baseId}-resplit-mode`}
                  value="keep-completed"
                  checked={resplitMode === 'keep-completed'}
                  onChange={() => setResplitMode('keep-completed')}
                  className="sr-only"
                />
                Keep completed reels, re-split remaining
              </label>
            </div>
            <label className="mt-2.5 flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={resetProgress}
                onChange={(event) => setResetProgress(event.target.checked)}
                className="h-4 w-4 accent-sky-400"
              />
              Also reset completed checkmarks (XP and bookmarks stay)
            </label>
          </fieldset>

          {resplitPreview ? (
            <output
              aria-live="polite"
              className="mt-3 block rounded-xl border border-zinc-800 bg-zinc-950/75 px-3 py-2 text-xs text-zinc-300"
            >
              {`Preview: ${resplitPreview.reelsBefore} → ${resplitPreview.reelsAfter} reels · Completed: ${resplitPreview.completedBefore} → ${resplitPreview.completedAfter} · Resume at ${formatTimestamp(resplitPreview.resumeTimeSec)} (Reel ${resplitPreview.resumeReelNumber}) · Bookmarks kept: ${resplitPreview.bookmarkCount}`}
            </output>
          ) : null}

          {resplitError ? (
            <p id={`${baseId}-resplit-error`} role="alert" className="mt-2 text-sm text-amber-300">
              {resplitError}
            </p>
          ) : null}
          {resplitNotice ? (
            <p role="status" className="mt-2 text-sm text-emerald-300">
              {resplitNotice}
            </p>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="submit" className={buttonClass}>
              Apply new split
            </button>
            <button
              type="button"
              onClick={onRunAIAnalysis}
              disabled={isAnalyzingAI}
              aria-busy={isAnalyzingAI}
              className={secondaryButtonClass}
            >
              {isAnalyzingAI ? 'Running AI split…' : aiAvailable ? 'Run AI Topic Split' : 'Configure AI Topic Split'}
            </button>
          </div>
        </form>
      ) : null}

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
          Analyzes the transcript to split the video into clear concepts with summaries and tags each reel as core, example, or filler.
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
        {aiNotice ? (
          <p role="status" className="mt-3 text-sm text-emerald-300">
            {aiNotice}
          </p>
        ) : null}
        {aiError ? (
          <p role="alert" className="mt-3 text-sm text-amber-300">
            {aiError}
          </p>
        ) : null}
      </section>
    </section>
  );
}
