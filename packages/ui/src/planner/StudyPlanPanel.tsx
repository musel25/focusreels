import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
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
import {
  ALERT_TEXT,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CHOICE_CHIP,
  FIELD,
  FIELD_LABEL,
  NOTICE_TEXT,
  PANEL,
  TACTILE_PRESS,
  TILE
} from '../primitives/controls.js';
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
  /** Optional activity heatmap rendered in the left column below Coming up. */
  activitySlot?: ReactNode;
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
    label: 'Auto',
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

/** Returns the value of a plan mode from its config, using the planner defaults when unset. */
function currentPlanValue(config: StudyPlanConfig, mode: PlanMode): number {
  return mode === 'days'
    ? (config.targetDays ?? DEFAULT_TARGET_DAYS)
    : (config.minutesPerDay ?? DEFAULT_MINUTES_PER_DAY);
}

/**
 * Calm two-column study planner: Today hero card on top, schedule + rhythm on the left,
 * plan/watch/split/AI controls on the right. Wording stays calm: missed days never show as overdue.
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
  resplitNotice = null,
  activitySlot = null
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
      const prefersReduced =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      resplitRef.current.scrollIntoView?.({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'start'
      });
      const firstInput = resplitRef.current.querySelector<HTMLElement>('input, button');
      firstInput?.focus();
      onResplitFocused?.();
    }
  }, [focusResplitOnMount, onResplitFocused]);

  const parsedTargetSec = readWholeNumber(splitTargetText, MIN_RESPLIT_SEC, MAX_RESPLIT_SEC);
  const parsedOverlapSec = readWholeNumber(splitOverlapText, 0, MAX_OVERLAP_SEC);
  const maxAllowedOverlap =
    parsedTargetSec !== null ? Math.min(MAX_OVERLAP_SEC, Math.floor(parsedTargetSec / 2)) : MAX_OVERLAP_SEC;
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

  const hasLeftColumn = upcoming.length > 0 || activitySlot !== null;

  return (
    <section aria-labelledby={`${baseId}-plan`} className="space-y-5">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="space-y-1">
          <h2 id={`${baseId}-plan`} className="text-xl font-semibold tracking-tight text-fg">
            Study plan
          </h2>
          <p className="text-sm tabular-nums text-fg-3">
            {`${pluralize(plan.remainingReels, 'reel')} left · about ${Math.round(plan.remainingMinutes)} min · expected finish ${formatDayLabel(plan.estimatedCompletionDateIso)}`}
          </p>
        </div>
      </header>

      {/* Hero Today card with subtle sage hairline */}
      <div className={`${PANEL} border-t-2 border-t-accent/55`}>
        <h3 className="eyebrow">Today</h3>
        {today ? (
          <>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-base font-medium tabular-nums text-fg">
                {`Today: ${pluralize(today.totalCount, 'reel')} · about ${Math.round(today.estimatedMinutes)} min`}
              </p>
              <p className="text-sm tabular-nums text-fg-3">
                {todayDone === today.totalCount
                  ? "Today's mission is complete. Well done."
                  : `Done so far: ${todayDone} of ${today.totalCount}`}
              </p>
            </div>
            <ol className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {microSets.map((set) => {
                const firstOpenReelId =
                  set.reelIds.find((reelId) => !completed.has(reelId)) ?? set.reelIds[0];
                const reelIndex = firstOpenReelId ? reelIndexOf(firstOpenReelId) : -1;
                const actionLabel = set.isComplete ? 'Review' : 'Start';
                return (
                  <li
                    key={set.setIndex}
                    className="flex items-center justify-between gap-3 rounded-lg border border-line bg-raised/65 px-3 py-2"
                  >
                    <div className="min-w-0 text-sm">
                      <span className="font-medium text-fg">{`Set ${set.setIndex + 1}`}</span>
                      <span className="ml-2 text-xs tabular-nums text-fg-3">
                        {set.isComplete ? 'Done' : `${set.completedCount}/${set.totalCount} done`}
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-label={`${actionLabel} set ${set.setIndex + 1}`}
                      disabled={reelIndex < 0}
                      onClick={() => onJumpToReel(reelIndex)}
                      className={`${BTN_SECONDARY} h-8 px-3 text-xs`}
                    >
                      {actionLabel}
                    </button>
                  </li>
                );
              })}
            </ol>
          </>
        ) : (
          <p className="mt-2 text-sm text-fg-2">
            {plan.remainingReels === 0
              ? 'Every reel is done. Nice work.'
              : 'Nothing is scheduled for today. The next days are listed below.'}
          </p>
        )}
      </div>

      {/* Balanced 2-column desktop layout */}
      <div
        className={
          hasLeftColumn
            ? 'grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start'
            : 'space-y-5'
        }
      >
        {hasLeftColumn ? (
          <div className="space-y-5">
            {upcoming.length > 0 ? (
              <div className={PANEL}>
                <h3 className="eyebrow">Coming up</h3>
                <ul className="mt-3 divide-y divide-line">
                  {upcoming.map((mission) => (
                    <li
                      key={mission.dateIso}
                      className="flex items-baseline justify-between gap-3 py-2.5 text-sm first:pt-0 last:pb-0"
                    >
                      <span className="font-medium text-fg-2">
                        {`Day ${mission.dayIndex} · ${formatDayLabel(mission.dateIso)}`}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-fg-3">
                        {`${pluralize(mission.totalCount, 'reel')} · about ${Math.round(mission.estimatedMinutes)} min`}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {activitySlot}
          </div>
        ) : null}

        <div className="space-y-5">
          {/* Compact Adjust plan card */}
          <form onSubmit={handleReplan} aria-labelledby={`${baseId}-adjust`} className={PANEL}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id={`${baseId}-adjust`} className="eyebrow">
                Adjust plan
              </h3>
              <fieldset>
                <legend className="sr-only">Plan by</legend>
                <div className="flex flex-wrap gap-1.5">
                  <label className={CHOICE_CHIP}>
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
                  <label className={CHOICE_CHIP}>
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
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor={`${baseId}-adjust-value`} className={FIELD_LABEL}>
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
                  className={`${FIELD} w-28`}
                />
              </div>
              <button type="submit" className={BTN_PRIMARY}>
                Replan from today
              </button>
            </div>
            {adjustError ? (
              <p role="alert" className={`mt-2 ${ALERT_TEXT}`}>
                {adjustError}
              </p>
            ) : null}
          </form>

          {/* Compact Watch mode + breakdown */}
          <fieldset className={PANEL}>
            <legend className="eyebrow">Watch mode</legend>
            <div className="mt-3 flex flex-wrap gap-2">
              {WATCH_MODES.map((option) => (
                <label key={option.value} className={CHOICE_CHIP}>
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
            <ul className="mt-4 grid grid-cols-3 divide-x divide-line border-y border-line py-2.5 text-center text-xs tabular-nums text-fg-2">
              <li className="px-1">{`Core reels: ${breakdown.coreCount}`}</li>
              <li className="px-1">{`Example reels: ${breakdown.exampleCount}`}</li>
              <li className="px-1">{`Filler reels: ${breakdown.fillerCount}`}</li>
            </ul>
            <div className="mt-3 space-y-1 text-xs text-fg-3">
              <p>{`Smart Speed saves about ${formatMinutesSaved(breakdown.timeSavedSecInSmartSpeed)} in this tutorial.`}</p>
              <p>{`Essential saves about ${formatMinutesSaved(breakdown.timeSavedSecInEssential)} in this tutorial.`}</p>
              <p className="tabular-nums text-fg-3">
                {`Total length: ${formatDuration(breakdown.coreSec + breakdown.exampleSec + breakdown.fillerSec)}`}
              </p>
            </div>
          </fieldset>

          {/* Clean Reel split & topics form with Advanced disclosure */}
          {onApplyResplit ? (
            <form
              ref={resplitRef}
              onSubmit={handleResplitSubmit}
              noValidate
              aria-labelledby={`${baseId}-resplit`}
              className={PANEL}
            >
              <h3 id={`${baseId}-resplit`} className="eyebrow">
                Reel split &amp; topics
              </h3>
              <p className="mt-2 text-sm text-fg-3">
                Adjust reel length or switch to topic boundaries at any time. Watched progress, playback position, bookmarks, and XP stay intact.
              </p>

              <fieldset className="mt-4">
                <legend className={FIELD_LABEL}>Split style</legend>
                <div className="mt-1 flex flex-wrap gap-2">
                  {STRATEGY_OPTIONS.map((option) => (
                    <label key={option.value} className={CHOICE_CHIP}>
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
                <p className="mt-1.5 text-xs text-fg-3">
                  {STRATEGY_OPTIONS.find((item) => item.value === splitStrategy)?.hint}
                  {splitStrategy === 'topics' && !hasTranscriptOrChapters
                    ? ' No chapters or captions cached yet; re-import with the API server running for topic cues.'
                    : ''}
                </p>
              </fieldset>

              <div className="mt-4 space-y-2.5">
                <span className={FIELD_LABEL}>
                  {splitStrategy === 'topics' ? 'Preferred topic pace' : 'Reel length'}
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
                        className={`h-8 rounded-full border px-3 text-xs font-medium tabular-nums ${TACTILE_PRESS} ${
                          active
                            ? 'border-accent/60 bg-accent-soft text-accent-text'
                            : 'border-line-strong text-fg-2 hover:bg-raised hover:text-fg'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <div className="pt-0.5">
                  <label htmlFor={`${baseId}-split-target`} className={FIELD_LABEL}>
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
                    className={`${FIELD} w-28`}
                  />
                </div>
              </div>

              <details className="mt-4 rounded-lg border border-line bg-sunken/70 px-3.5 py-2.5">
                <summary className="cursor-pointer text-xs font-medium text-fg-2 hover:text-fg">
                  Advanced split options
                </summary>
                <div className="mt-3 space-y-3 border-t border-line pt-3">
                  <div>
                    <label htmlFor={`${baseId}-split-overlap`} className={FIELD_LABEL}>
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
                      className={`${FIELD} w-28`}
                    />
                    {overlapWasClamped ? (
                      <p className="mt-1 text-xs text-fg-3">
                        {`Overlap is capped at ${maxAllowedOverlap}s (half the target length).`}
                      </p>
                    ) : null}
                  </div>

                  <fieldset>
                    <legend className={FIELD_LABEL}>Watched progress</legend>
                    <div className="mt-1 flex flex-wrap gap-2">
                      <label className={CHOICE_CHIP}>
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
                      <label className={CHOICE_CHIP}>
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
                    <label className="mt-2.5 flex items-center gap-2 text-xs text-fg-2">
                      <input
                        type="checkbox"
                        checked={resetProgress}
                        onChange={(event) => setResetProgress(event.target.checked)}
                        className="h-4 w-4 accent-accent"
                      />
                      Also reset completed checkmarks (XP and bookmarks stay)
                    </label>
                  </fieldset>
                </div>
              </details>

              {resplitPreview ? (
                <output aria-live="polite" className={`mt-4 block text-xs tabular-nums text-fg-2 ${TILE}`}>
                  {`Preview: ${resplitPreview.reelsBefore} → ${resplitPreview.reelsAfter} reels · Completed: ${resplitPreview.completedBefore} → ${resplitPreview.completedAfter} · Resume at ${formatTimestamp(resplitPreview.resumeTimeSec)} (Reel ${resplitPreview.resumeReelNumber}) · Bookmarks kept: ${resplitPreview.bookmarkCount}`}
                </output>
              ) : null}

              {resplitError ? (
                <p id={`${baseId}-resplit-error`} role="alert" className={`mt-2.5 ${ALERT_TEXT}`}>
                  {resplitError}
                </p>
              ) : null}
              {resplitNotice ? (
                <p role="status" className={`mt-2.5 ${NOTICE_TEXT}`}>
                  {resplitNotice}
                </p>
              ) : null}

              <div className="mt-4">
                <button type="submit" className={BTN_PRIMARY}>
                  Apply new split
                </button>
              </div>
            </form>
          ) : null}

          {/* Single unified AI topic split + relevance filter action */}
          <section aria-labelledby={`${baseId}-ai`} className={PANEL}>
            <h3 id={`${baseId}-ai`} className="eyebrow">
              AI relevance filter
            </h3>
            <p className="mt-2 text-sm text-fg-3">
              Splits the transcript into clear concepts with summaries and tags each reel as core, example, or filler.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onRunAIAnalysis}
                disabled={!aiAvailable || isAnalyzingAI}
                aria-busy={isAnalyzingAI}
                className={BTN_PRIMARY}
              >
                {isAnalyzingAI ? 'Running AI filter…' : 'Run AI Relevance Filter'}
              </button>
              {!aiAvailable ? (
                <>
                  <span className="text-xs text-fg-3">Choose an AI provider first.</span>
                  <button type="button" onClick={onOpenAISettings} className={BTN_SECONDARY}>
                    Open AI settings
                  </button>
                </>
              ) : null}
            </div>
            {aiNotice ? (
              <p role="status" className={`mt-3 ${NOTICE_TEXT}`}>
                {aiNotice}
              </p>
            ) : null}
            {aiError ? (
              <p role="alert" className={`mt-3 ${ALERT_TEXT}`}>
                {aiError}
              </p>
            ) : null}
          </section>
        </div>
      </div>
    </section>
  );
}
