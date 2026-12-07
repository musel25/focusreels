import { useSyncExternalStore, type ReactNode } from 'react';
import { BookOpenCheck, CalendarCheck, Check, Trophy, type LucideIcon } from 'lucide-react';
import { videoMinutes } from './format.js';

export interface StudyProgressProps {
  lessonNumber: number;
  lessonCount: number;
  moduleNumber: number;
  moduleCount: number;
  completedLessons: number;
  completedModules: number;
  dayTargetSec: number;
  dayCompletedSec: number;
  courseTotalSec: number;
  courseRemainingSec: number;
  optional: boolean;
  moduleSteps?: { id: string; active: boolean; complete: boolean }[];
}

function percent(done: number, total: number): number {
  if (!(total > 0)) return 0;
  return Math.min(100, Math.max(0, (done / total) * 100));
}

function coursePercent(totalSec: number, remainingSec: number): number {
  if (!(totalSec > 0)) return 0;
  if (remainingSec <= 0) return 100;
  return Math.min(99, Math.floor(percent(totalSec - remainingSec, totalSec)));
}

function Meter({ label, now, max, valueText, pct }: {
  label: string;
  now: number;
  max: number;
  valueText: string;
  pct: number;
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={now}
      aria-valuetext={valueText}
      className="h-1.5 overflow-hidden rounded-full bg-line-strong"
    >
      <div
        className="h-full rounded-full bg-accent transition-[width] duration-[360ms] ease-calm motion-reduce:transition-none"
        style={{ width: pct + '%' }}
      />
    </div>
  );
}

export function StudyProgress({
  lessonNumber,
  lessonCount,
  moduleNumber,
  moduleCount,
  completedLessons,
  completedModules,
  dayTargetSec,
  dayCompletedSec,
  courseTotalSec,
  courseRemainingSec,
  optional,
  moduleSteps = []
}: StudyProgressProps) {
  const hasTarget = dayTargetSec > 0;
  const targetMin = Math.ceil(Math.max(0, dayTargetSec) / 60);
  const elapsedMin = Math.floor(Math.max(0, dayCompletedSec) / 60);
  const doneMin = dayCompletedSec >= dayTargetSec ? Math.max(targetMin, elapsedMin) : elapsedMin;
  const coursePct = coursePercent(courseTotalSec, courseRemainingSec);

  return (
    <div
      role="group"
      aria-label="Study progress"
      className="grid min-w-0 gap-2.5 rounded-lg border border-line bg-surface px-3 py-2.5 text-fg sm:grid-cols-2 sm:gap-x-5"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 sm:col-span-2">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold tabular-nums">
          {moduleNumber > 0 ? <>
            <span>{`Module ${moduleNumber} of ${moduleCount}`}</span>
            <span aria-hidden="true" className="text-fg-3">·</span>
          </> : null}
          {!optional ? <span>{`Lesson ${lessonNumber} of ${lessonCount}`}</span> : null}
          {optional ? <span className="text-xs font-medium text-fg-2">Optional lesson</span> : null}
        </p>
        {moduleSteps.length > 1 && moduleSteps.length <= 12 ? (
          <div role="img" aria-label={`${moduleSteps.filter((step) => step.complete).length} of ${moduleSteps.length} lessons in this module complete`}
            className="flex gap-1">
            {moduleSteps.map((step) => <span key={step.id}
              className={'h-1.5 w-2.5 rounded-full motion-safe:transition-colors ' + (step.complete ? 'bg-accent' : 'bg-line-strong')
                + (step.active ? ' ring-1 ring-accent/60 ring-offset-2 ring-offset-surface' : '')} />)}
          </div>
        ) : null}
      </div>

      <div className="min-w-0 space-y-1.5">
        <p className="flex items-baseline justify-between gap-2 text-xs tabular-nums text-fg-2">
          <span className="min-w-0">
            {hasTarget ? `${doneMin} of ${targetMin} min today` : 'No target today'}
          </span>
        </p>
        {hasTarget ? (
          <Meter
            label="Today's study"
            now={Math.min(doneMin, targetMin)}
            max={targetMin}
            valueText={`${doneMin} of ${targetMin} minutes`}
            pct={percent(dayCompletedSec, dayTargetSec)}
          />
        ) : null}
      </div>

      <div className="min-w-0 space-y-1.5">
        <p className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs tabular-nums text-fg-2">
          <span className="font-semibold text-accent-text">{coursePct + '%'}</span>
          <span>{`${completedModules} of ${moduleCount} modules done`}</span>
          <span>{`${completedLessons} of ${lessonCount} lessons done`}</span>
          {courseRemainingSec > 0 ? <span>{videoMinutes(courseRemainingSec) + ' left'}</span> : null}
        </p>
        <Meter label="Course progress" now={coursePct} max={100} valueText={coursePct + '% of the course'} pct={coursePct} />
      </div>
    </div>
  );
}

export type StudyMilestoneKind = 'lesson' | 'module' | 'day' | 'course';

export interface StudyMilestoneProps {
  kind: StudyMilestoneKind;
  title: string;
  description: string;
  animate: boolean;
  children?: ReactNode;
}

interface KindStyle {
  label: string;
  Icon: LucideIcon;
  frame: string;
  mark: string;
  icon: string;
  title: string;
  layout: string;
}

// Each milestone grows in size and weight: lesson < module < day < course.
const KIND_STYLE: Record<StudyMilestoneKind, KindStyle> = {
  lesson: {
    label: 'Lesson complete',
    Icon: Check,
    frame: 'border-line bg-surface p-3',
    mark: 'size-10',
    icon: 'size-4',
    title: 'text-base',
    layout: 'flex-row text-left'
  },
  module: {
    label: 'Module complete',
    Icon: BookOpenCheck,
    frame: 'border-line-strong bg-raised p-4',
    mark: 'size-14',
    icon: 'size-6',
    title: 'text-lg',
    layout: 'flex-row text-left'
  },
  day: {
    label: 'Day complete',
    Icon: CalendarCheck,
    frame: 'border-accent/40 bg-accent-soft p-5',
    mark: 'size-16',
    icon: 'size-7',
    title: 'text-xl',
    layout: 'flex-row text-left'
  },
  course: {
    label: 'Course complete',
    Icon: Trophy,
    frame: 'border-accent/60 bg-accent-soft p-6 shadow-float',
    mark: 'size-24',
    icon: 'size-10',
    title: 'text-2xl',
    layout: 'flex-col text-center'
  }
};

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener?.('change', onChange);
  return () => query.removeEventListener?.('change', onChange);
}

function readReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches;
}

export function StudyMilestone({ kind, title, description, animate, children }: StudyMilestoneProps) {
  const reduced = useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
  const motion = animate && !reduced;
  const style = KIND_STYLE[kind];
  const { Icon } = style;

  return (
    <section
      data-milestone={kind}
      data-motion={motion ? 'on' : 'off'}
      className={`min-w-0 space-y-3 rounded-xl border text-fg ${style.frame} ${motion ? 'motion-safe:animate-rise-in' : ''}`}
    >
      <div role="status" className={`flex min-w-0 items-center gap-3 ${style.layout}`}>
        <div data-milestone-mark className={`relative shrink-0 ${style.mark}`} aria-hidden="true">
          <svg viewBox="0 0 56 56" className="size-full -rotate-90">
            <circle cx="28" cy="28" r="24" fill="none" strokeWidth="2.5" className="stroke-line-strong" />
            <circle
              cx="28"
              cy="28"
              r="24"
              fill="none"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray="151"
              className={`stroke-accent ${motion ? 'motion-safe:animate-ring-draw' : ''}`}
            />
          </svg>
          <Icon
            data-milestone-icon
            className={`absolute inset-0 m-auto text-accent-text ${style.icon} ${motion ? 'motion-safe:animate-fade-in [animation-delay:380ms]' : ''}`}
          />
        </div>
        <div className="min-w-0 space-y-0.5">
          <p className="eyebrow">{style.label}</p>
          <p className={`break-words font-semibold tracking-tight text-fg ${style.title}`}>{title}</p>
          <p className="text-sm leading-relaxed text-fg-2">{description}</p>
        </div>
      </div>
      {children ? <div className={`flex flex-wrap gap-2 ${kind === 'course' ? 'justify-center' : ''}`}>{children}</div> : null}
    </section>
  );
}
