import { useId, useState, type FormEvent } from 'react';
import { addDaysIso, getCoursePlanForecast, type CourseOutline, type CoursePace, type TimeRange } from '@focusreels/core';
import { BTN_PRIMARY, BTN_SECONDARY, CHOICE_CHIP, FIELD, FIELD_LABEL } from '@focusreels/ui';
import { shortDate } from './format.js';

interface Props {
  remainingSec: number;
  outline: CourseOutline;
  readCoverage?: (id: string) => TimeRange[];
  todayIso: string;
  initial?: CoursePace;
  submitText: string;
  onSubmit: (pace: CoursePace) => void;
  onCancel?: () => void;
}

const noCoverage = () => [];

export function PaceForm({ remainingSec, outline, readCoverage = noCoverage, todayIso, initial, submitText, onSubmit, onCancel }: Props) {
  const id = useId();
  const [mode, setMode] = useState<CoursePace['mode']>(initial?.mode ?? 'daily');
  const [dailyMinutes, setDailyMinutes] = useState(String(initial?.mode === 'daily' ? initial.minutesPerDay : 20));
  const [finishDateIso, setFinishDateIso] = useState(
    initial?.mode === 'date' && initial.finishDateIso >= todayIso
      ? initial.finishDateIso
      : addDaysIso(todayIso, Math.max(0, Math.ceil(remainingSec / (20 * 60)) - 1))
  );
  const minutes = Number(dailyMinutes);
  const valid = mode === 'daily'
    ? Number.isInteger(minutes) && minutes > 0 && minutes <= 1440
    : /^\d{4}-\d{2}-\d{2}$/.test(finishDateIso) && finishDateIso >= todayIso;
  const pace: CoursePace = mode === 'daily' ? { mode, minutesPerDay: minutes } : { mode, finishDateIso };
  const forecast = valid ? getCoursePlanForecast(outline, pace, readCoverage, todayIso) : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (valid) onSubmit(pace);
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-semibold">Choose your pace</legend>
        <div className="flex flex-wrap gap-2">
          <label className={CHOICE_CHIP}>
            <input type="radio" className="sr-only" name={id} checked={mode === 'daily'} onChange={() => setMode('daily')} />
            Minutes per day
          </label>
          <label className={CHOICE_CHIP}>
            <input type="radio" className="sr-only" name={id} checked={mode === 'date'} onChange={() => setMode('date')} />
            Finish by a date
          </label>
        </div>
      </fieldset>
      {mode === 'daily' ? (
        <div className="max-w-64">
          <label className={FIELD_LABEL} htmlFor={id + '-minutes'}>Daily minutes</label>
          <input id={id + '-minutes'} className={FIELD} type="number" min={1} max={1440} value={dailyMinutes}
            onChange={(event) => setDailyMinutes(event.currentTarget.value)} required />
        </div>
      ) : (
        <div className="max-w-64">
          <label className={FIELD_LABEL} htmlFor={id + '-date'}>Finish date</label>
          <input id={id + '-date'} className={FIELD + ' [color-scheme:dark]'} type="date" min={todayIso} value={finishDateIso}
            onChange={(event) => setFinishDateIso(event.currentTarget.value)} required />
        </div>
      )}
      {forecast ? (
        <p className="text-sm text-fg-2">
          {mode === 'daily'
            ? 'Estimated finish ' + shortDate(forecast.finishDateIso)
            : 'About ' + Math.ceil(forecast.minutesPerDay) + ' min per day to finish ' + shortDate(finishDateIso)}
          {' · Video time at 1×'}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={BTN_PRIMARY} disabled={!valid}>{submitText}</button>
        {onCancel ? <button type="button" className={BTN_SECONDARY} onClick={onCancel}>Cancel</button> : null}
      </div>
    </form>
  );
}
