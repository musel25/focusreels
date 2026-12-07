import { useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronDown, Circle } from 'lucide-react';
import type { CourseLesson, CourseOutline } from '@focusreels/core';
import { videoMinutes } from './format.js';

interface OutlineProps {
  outline: CourseOutline;
  completedIds?: string[];
  activeLessonId?: string;
  onOpenLesson?: (lesson: CourseLesson) => void;
  reveal?: boolean;
  headingId?: string;
}

export function CourseOutlineList({ outline, completedIds = [], activeLessonId, onOpenLesson, reveal, headingId }: OutlineProps) {
  const [wide] = useState(() => typeof matchMedia === 'function' && matchMedia('(min-width: 768px)').matches);
  const complete = new Set(completedIds);
  const moduleProgress = outline.modules.map((module) => {
    const required = module.lessons.filter((lesson) => !lesson.optional);
    const done = required.filter((lesson) => complete.has(lesson.id)).length;
    return { module, total: required.length, done, finished: required.length > 0 && done === required.length };
  });
  const requiredCount = moduleProgress.filter(({ total }) => total > 0).length;
  const finishedCount = moduleProgress.filter(({ finished }) => finished).length;
  return (
    <details open={wide || reveal} className="group/outline min-w-0 rounded-xl border border-line bg-surface">
      <summary id={headingId} className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 grow flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <span>Course outline</span>
          <span className="text-xs font-normal tabular-nums text-fg-3">
            {requiredCount ? `${finishedCount} of ${requiredCount} modules done` : `${outline.modules.length} optional modules`}
          </span>
        </span>
        <ChevronDown aria-hidden="true" size={16} className="shrink-0 text-fg-3 group-open/outline:rotate-180" />
      </summary>
      <ol className="divide-y divide-line border-t border-line">
        {moduleProgress.map(({ module, total, done, finished }, index) => {
          const active = module.lessons.some((lesson) => lesson.id === activeLessonId);
          return (
            <li key={module.id}>
              <details open={active || (!activeLessonId && index === 0)} className="group/module">
                <summary className="flex min-h-11 cursor-pointer list-none items-start gap-2.5 px-4 py-3 [&::-webkit-details-marker]:hidden">
                  {finished
                    ? <Check aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-accent-text" />
                    : <Circle aria-hidden="true" size={14} className="mt-1 shrink-0 text-fg-3" />}
                  <span className="min-w-0 grow">
                    <span className="block break-words text-sm font-semibold">{module.title}</span>
                    <span className="block text-xs text-fg-3">
                      {finished ? 'Complete' : total ? `${done} of ${total} lessons complete` : 'Optional module'}
                    </span>
                  </span>
                  <ChevronDown aria-hidden="true" size={14} className="mt-0.5 shrink-0 text-fg-3 group-open/module:rotate-180" />
                </summary>
                <ul className="space-y-1 pb-2 pl-8 pr-3">
                  {module.lessons.map((lesson) => (
                    <li key={lesson.id}>
                      <OutlineLesson active={activeLessonId === lesson.id} onOpen={onOpenLesson ? () => onOpenLesson(lesson) : undefined}>
                        <span className="min-w-0 break-words">
                          {lesson.title}
                          {lesson.optional ? <span className="ml-1 text-xs text-fg-3">Optional</span> : null}
                        </span>
                        <span className="shrink-0 text-xs tabular-nums text-fg-3">
                          {complete.has(lesson.id) ? 'Done' : videoMinutes(lesson.endSec - lesson.startSec)}
                        </span>
                      </OutlineLesson>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          );
        })}
      </ol>
      {outline.unavailable.length > 0 ? (
        <div className="space-y-2 border-t border-line px-4 py-3">
          <h3 className="text-sm font-semibold">Unavailable videos</h3>
          <ul className="space-y-2 text-sm text-fg-2">
            {outline.unavailable.map((item, index) => (
              <li key={String(index) + item.videoId} className="break-words">
                <p>{item.title}</p>
                <p className="text-xs text-fg-3">{item.reason}</p>
                {item.url ? (
                  <a href={item.url} className="inline-flex items-center gap-1 text-xs text-accent-text underline" target="_blank" rel="noreferrer">
                    Open on YouTube <ArrowUpRight aria-hidden="true" size={12} />
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </details>
  );
}

function OutlineLesson({ active, onOpen, children }: { active: boolean; onOpen?: () => void; children: ReactNode }) {
  const row = 'flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm';
  return onOpen ? (
    <button type="button" aria-current={active ? 'step' : undefined} onClick={onOpen}
      className={row + (active ? ' bg-accent-soft text-accent-text' : ' text-fg-2 hover:bg-raised')}>
      {children}
    </button>
  ) : <div className={row + ' text-fg-2'}>{children}</div>;
}

export function CourseMeter({ label, max, value, valueText }: { label: string; max: number; value: number; valueText?: string }) {
  const bounded = Math.min(max, Math.max(0, value));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.max(1, max)}
      aria-valuenow={Math.min(max, Math.round(bounded))}
      aria-valuetext={valueText}
      className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised"
    >
      <div className="h-full rounded-full bg-accent motion-safe:transition-[width] motion-safe:duration-300 motion-safe:ease-calm"
        style={{ width: (max ? 100 * bounded / max : 0) + '%' }} />
    </div>
  );
}
