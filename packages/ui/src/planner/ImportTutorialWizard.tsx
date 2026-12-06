import { useId, useState, type FormEvent } from 'react';
import {
  createStudyPlan,
  generateFixedReels,
  parseYouTubeUrl,
  toDateIso,
  type SegmentStrategy,
  type StudyPlanConfig
} from '@focusreels/core';
import { readWholeNumber } from './format.js';

export type ImportPlanMode = 'days' | 'minutes-per-day';

export interface ImportTutorialInput {
  url: string;
  videoId: string;
  strategy?: SegmentStrategy;
  segmentSec: number;
  overlapSec: number;
  planMode: ImportPlanMode;
  targetDays: number;
  minutesPerDay: number;
  reelsPerSet: number;
  /** Set only when the user enters a manual video length. */
  fallbackDurationMin?: number;
  /** Set only when the user enters a manual title. */
  fallbackTitle?: string;
}

export interface ImportTutorialWizardProps {
  defaultSegmentSec?: number;
  defaultReelsPerSet?: number;
  /** Video length from metadata. When set, it is used for the preview instead of the manual length. */
  knownDurationSec?: number;
  isLoading?: boolean;
  error?: string | null;
  onImport: (input: ImportTutorialInput) => void | Promise<void>;
}

const SEGMENT_OPTIONS_SEC = [30, 60, 90, 120, 180] as const;
const IMPORT_STRATEGIES: ReadonlyArray<{ value: SegmentStrategy; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'topics', label: 'Topics (concepts)' },
  { value: 'fixed', label: 'Fixed length' }
];
const REELS_PER_SET_OPTIONS = [5, 10] as const;
const OVERLAP_ON_SEC = 2;
const DEFAULT_SEGMENT_SEC = 60;
const DEFAULT_REELS_PER_SET = 5;
const DEFAULT_TARGET_DAYS = 3;
const DEFAULT_MINUTES_PER_DAY = 20;
const MAX_TARGET_DAYS = 365;
const MAX_MINUTES_PER_DAY = 600;
const MAX_MANUAL_MINUTES = 1440;
const PREVIEW_VIDEO_ID = 'preview';

const MSG_URL_EMPTY = 'Paste a YouTube video link to start.';
const MSG_URL_INVALID =
  'That is not a YouTube video link. Try a link like youtu.be/VIDEO_ID or youtube.com/watch?v=VIDEO_ID.';

interface ImportPreview {
  reelCount: number;
  dayCount: number;
  reelsPerDay: number;
}

interface PreviewInput {
  durationSec: number | null;
  segmentSec: number;
  overlapSec: number;
  reelsPerSet: number;
  planMode: ImportPlanMode;
  targetDays: number | null;
  minutesPerDay: number | null;
}

/** Returns `value` when it is one of `options`, otherwise `fallback`. */
function pickOption<T extends number>(options: readonly T[], value: number | undefined, fallback: T): T {
  return options.find((option) => option === value) ?? fallback;
}

/** Estimates reel count and daily quota with the same generator and planner the app uses. */
function buildImportPreview(input: PreviewInput): ImportPreview | null {
  const { durationSec, segmentSec, overlapSec, reelsPerSet, planMode, targetDays, minutesPerDay } =
    input;
  if (durationSec === null || durationSec <= 0) {
    return null;
  }

  const todayIso = toDateIso(new Date());
  const config: StudyPlanConfig | null =
    planMode === 'days'
      ? targetDays === null
        ? null
        : { mode: 'days', targetDays, reelsPerSet, startDateIso: todayIso }
      : minutesPerDay === null
        ? null
        : { mode: 'minutes-per-day', minutesPerDay, reelsPerSet, startDateIso: todayIso };
  if (!config) {
    return null;
  }

  const reels = generateFixedReels({
    videoId: PREVIEW_VIDEO_ID,
    durationSec,
    segmentSec,
    overlapSec
  });
  if (reels.length === 0) {
    return null;
  }

  const plan = createStudyPlan({
    videoId: PREVIEW_VIDEO_ID,
    reels,
    completedReelIds: [],
    config,
    todayIso
  });
  const reelsPerDay = plan.missions.reduce((max, mission) => Math.max(max, mission.totalCount), 0);

  return { reelCount: reels.length, dayCount: plan.missions.length, reelsPerDay };
}

const inputClass =
  'w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 aria-invalid:border-amber-400';
const choiceClass =
  'cursor-pointer rounded-full border border-zinc-700 px-3 py-1.5 text-sm text-zinc-200 has-[:checked]:border-sky-400 has-[:checked]:bg-sky-500/15 has-[:checked]:text-sky-200 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-400';
const legendClass = 'mb-2 text-sm font-medium text-zinc-300';
const labelClass = 'mb-1 block text-sm font-medium text-zinc-300';

/**
 * Collects a YouTube link and study plan settings, then calls `onImport`
 * with the parsed video ID. Invalid input never calls `onImport`.
 */
export function ImportTutorialWizard({
  defaultSegmentSec = DEFAULT_SEGMENT_SEC,
  defaultReelsPerSet = DEFAULT_REELS_PER_SET,
  knownDurationSec,
  isLoading = false,
  error = null,
  onImport
}: ImportTutorialWizardProps) {
  const baseId = useId();
  const urlId = `${baseId}-url`;
  const urlHintId = `${baseId}-url-hint`;

  const [url, setUrl] = useState('');
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [strategy, setStrategy] = useState<SegmentStrategy>('auto');
  const [segmentSec, setSegmentSec] = useState<number>(() =>
    pickOption(SEGMENT_OPTIONS_SEC, defaultSegmentSec, DEFAULT_SEGMENT_SEC)
  );
  const [overlapOn, setOverlapOn] = useState(false);
  const [planMode, setPlanMode] = useState<ImportPlanMode>('days');
  const [targetDaysText, setTargetDaysText] = useState(String(DEFAULT_TARGET_DAYS));
  const [minutesText, setMinutesText] = useState(String(DEFAULT_MINUTES_PER_DAY));
  const [reelsPerSet, setReelsPerSet] = useState<number>(() =>
    pickOption(REELS_PER_SET_OPTIONS, defaultReelsPerSet, DEFAULT_REELS_PER_SET)
  );
  const [manualMinText, setManualMinText] = useState('');
  const [fallbackTitle, setFallbackTitle] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const trimmedUrl = url.trim();
  const parsed = trimmedUrl ? parseYouTubeUrl(trimmedUrl) : null;
  const urlMessage = !trimmedUrl
    ? submitAttempted
      ? MSG_URL_EMPTY
      : null
    : parsed
      ? null
      : MSG_URL_INVALID;

  const targetDays = readWholeNumber(targetDaysText, 1, MAX_TARGET_DAYS);
  const minutesPerDay = readWholeNumber(minutesText, 1, MAX_MINUTES_PER_DAY);
  const manualEntered = manualMinText.trim() !== '';
  const manualMinutes = readWholeNumber(manualMinText, 1, MAX_MANUAL_MINUTES);

  const previewDurationSec =
    knownDurationSec !== undefined && knownDurationSec > 0
      ? knownDurationSec
      : manualMinutes !== null
        ? manualMinutes * 60
        : null;
  const hasDuration = previewDurationSec !== null;
  const preview = buildImportPreview({
    durationSec: previewDurationSec,
    segmentSec,
    overlapSec: overlapOn ? OVERLAP_ON_SEC : 0,
    reelsPerSet,
    planMode,
    targetDays,
    minutesPerDay
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isLoading) {
      return;
    }
    setSubmitAttempted(true);
    if (!parsed) {
      return;
    }

    if (planMode === 'days' && targetDays === null) {
      setFormError(`Enter a number of days from 1 to ${MAX_TARGET_DAYS}.`);
      return;
    }
    if (planMode === 'minutes-per-day' && minutesPerDay === null) {
      setFormError(`Enter minutes per day from 1 to ${MAX_MINUTES_PER_DAY}.`);
      return;
    }
    if (manualEntered && manualMinutes === null) {
      setFormError(`Enter a video length in whole minutes from 1 to ${MAX_MANUAL_MINUTES}.`);
      return;
    }
    setFormError(null);

    const trimmedTitle = fallbackTitle.trim();
    void onImport({
      url: trimmedUrl,
      videoId: parsed.videoId,
      ...(strategy !== 'auto' ? { strategy } : {}),
      segmentSec,
      overlapSec: overlapOn ? OVERLAP_ON_SEC : 0,
      planMode,
      targetDays: targetDays ?? DEFAULT_TARGET_DAYS,
      minutesPerDay: minutesPerDay ?? DEFAULT_MINUTES_PER_DAY,
      reelsPerSet,
      ...(manualMinutes !== null ? { fallbackDurationMin: manualMinutes } : {}),
      ...(trimmedTitle ? { fallbackTitle: trimmedTitle } : {})
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      aria-label="Import a YouTube tutorial"
      className="space-y-6 rounded-2xl border border-zinc-800 bg-zinc-900 p-5 text-zinc-100"
    >
      <div>
        <label htmlFor={urlId} className={labelClass}>
          YouTube video link
        </label>
        <input
          id={urlId}
          type="text"
          inputMode="url"
          autoComplete="off"
          placeholder="https://www.youtube.com/watch?v=..."
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          aria-invalid={urlMessage !== null}
          aria-describedby={urlMessage ? urlHintId : undefined}
          className={inputClass}
        />
        {urlMessage ? (
          <p id={urlHintId} className="mt-1 text-sm text-amber-300">
            {urlMessage}
          </p>
        ) : null}
      </div>

      <fieldset>
        <legend className={legendClass}>Split style</legend>
        <div className="flex flex-wrap gap-2">
          {IMPORT_STRATEGIES.map((option) => (
            <label key={option.value} className={choiceClass}>
              <input
                type="radio"
                name={`${baseId}-strategy`}
                value={option.value}
                checked={strategy === option.value}
                onChange={() => {
                  setStrategy(option.value);
                  if (option.value === 'topics' && segmentSec < 90) {
                    setSegmentSec(120);
                  }
                }}
                className="sr-only"
              />
              {option.label}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className={legendClass}>Reel length</legend>
        <div className="flex flex-wrap gap-2">
          {SEGMENT_OPTIONS_SEC.map((option) => (
            <label key={option} className={choiceClass}>
              <input
                type="radio"
                name={`${baseId}-segment`}
                value={option}
                checked={segmentSec === option}
                onChange={() => setSegmentSec(option)}
                className="sr-only"
              />
              {`${option}s`}
            </label>
          ))}
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm text-zinc-300">
          <input
            type="checkbox"
            checked={overlapOn}
            onChange={(event) => setOverlapOn(event.target.checked)}
            className="h-4 w-4 accent-sky-400"
          />
          {`Overlap reels by ${OVERLAP_ON_SEC}s`}
        </label>
      </fieldset>

      <fieldset>
        <legend className={legendClass}>Study plan</legend>
        <div className="flex flex-wrap gap-2">
          <label className={choiceClass}>
            <input
              type="radio"
              name={`${baseId}-plan-mode`}
              value="days"
              checked={planMode === 'days'}
              onChange={() => setPlanMode('days')}
              className="sr-only"
            />
            {`Finish in ${targetDaysText.trim() || 'N'} days`}
          </label>
          <label className={choiceClass}>
            <input
              type="radio"
              name={`${baseId}-plan-mode`}
              value="minutes-per-day"
              checked={planMode === 'minutes-per-day'}
              onChange={() => setPlanMode('minutes-per-day')}
              className="sr-only"
            />
            Minutes per day
          </label>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {planMode === 'days' ? (
            <div>
              <label htmlFor={`${baseId}-days`} className={labelClass}>
                Number of days
              </label>
              <input
                id={`${baseId}-days`}
                type="number"
                min={1}
                max={MAX_TARGET_DAYS}
                inputMode="numeric"
                value={targetDaysText}
                onChange={(event) => setTargetDaysText(event.target.value)}
                className={inputClass}
              />
            </div>
          ) : (
            <div>
              <label htmlFor={`${baseId}-minutes`} className={labelClass}>
                Minutes each day
              </label>
              <input
                id={`${baseId}-minutes`}
                type="number"
                min={1}
                max={MAX_MINUTES_PER_DAY}
                inputMode="numeric"
                value={minutesText}
                onChange={(event) => setMinutesText(event.target.value)}
                className={inputClass}
              />
            </div>
          )}

          <fieldset>
            <legend className={labelClass}>Reels per set</legend>
            <div className="flex gap-2">
              {REELS_PER_SET_OPTIONS.map((option) => (
                <label key={option} className={choiceClass}>
                  <input
                    type="radio"
                    name={`${baseId}-reels-per-set`}
                    value={option}
                    checked={reelsPerSet === option}
                    onChange={() => setReelsPerSet(option)}
                    className="sr-only"
                  />
                  {`${option} reels`}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </fieldset>

      <details className="group rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
        <summary className="cursor-pointer text-sm font-medium text-zinc-300">
          Manual duration (if video metadata is unavailable)
        </summary>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`${baseId}-manual-min`} className={labelClass}>
              Video length in minutes
            </label>
            <input
              id={`${baseId}-manual-min`}
              type="number"
              min={1}
              max={MAX_MANUAL_MINUTES}
              inputMode="numeric"
              placeholder="60"
              value={manualMinText}
              onChange={(event) => setManualMinText(event.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-manual-title`} className={labelClass}>
              Title (optional)
            </label>
            <input
              id={`${baseId}-manual-title`}
              type="text"
              value={fallbackTitle}
              onChange={(event) => setFallbackTitle(event.target.value)}
              className={inputClass}
            />
          </div>
        </div>
      </details>

      <p role="status" aria-live="polite" className="rounded-lg bg-zinc-950 px-3 py-2 text-sm text-zinc-300">
        {preview
          ? `Preview: ${preview.reelCount} reels (${segmentSec}s each). Daily quota: ${preview.reelsPerDay} reels over ${preview.dayCount} ${preview.dayCount === 1 ? 'day' : 'days'}.`
          : hasDuration
            ? 'Fix the plan values to see a preview.'
            : 'Enter the video length to see a plan preview.'}
      </p>

      {formError ? (
        <p role="alert" className="text-sm text-amber-300">
          {formError}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-amber-300">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={isLoading}
        aria-busy={isLoading}
        className="w-full rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isLoading ? 'Importing…' : 'Import tutorial'}
      </button>
    </form>
  );
}
