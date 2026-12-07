import { useState } from 'react';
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
  return (
    <details open={wide || reveal} className="group min-w-0 rounded-xl border border-line bg-surface">
      <summary id={headingId} className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        Course outline
        <ChevronDown aria-hidden="true" size={16} className="text-fg-3 group-open:rotate-180" />
      </summary>
      <ol className="divide-y divide-line border-t border-line">
        {outline.modules.map((module) => {
          const required = module.lessons.filter((lesson) => !lesson.optional);
          const done = required.filter((lesson) => complete.has(lesson.id)).length;
          const finished = required.length > 0 && done === required.length;
          return (
            <li key={module.id} className="space-y-2 px-4 py-3">
              <div className="flex items-start gap-2.5">
                {finished
                  ? <Check aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-accent-text" />
                  : <Circle aria-hidden="true" size={14} className="mt-1 shrink-0 text-fg-3" />}
                <div className="min-w-0">
                  <h3 className="break-words text-sm font-semibold">{module.title}</h3>
                  <p className="text-xs text-fg-3">
                    {finished ? 'Complete' : done + ' of ' + required.length + ' required lessons complete'}
                  </p>
                </div>
              </div>
              {onOpenLesson ? (
                <ul className="space-y-1 pl-6">
                  {module.lessons.map((lesson) => (
                    <li key={lesson.id}>
                      <button
                        type="button"
                        aria-current={activeLessonId === lesson.id ? 'step' : undefined}
                        className="flex min-h-9 w-full items-start justify-between gap-2 rounded-lg px-1.5 py-1.5 text-left text-sm text-fg-2 hover:bg-raised aria-current:bg-accent-soft aria-current:text-accent-text"
                        onClick={() => onOpenLesson(lesson)}
                      >
                        <span className="min-w-0 break-words">
                          {lesson.title}
                          {lesson.optional ? <span className="ml-1 text-xs text-fg-3">Optional</span> : null}
                        </span>
                        <span className="shrink-0 text-xs tabular-nums text-fg-3">
                          {complete.has(lesson.id) ? 'Done' : videoMinutes(lesson.endSec - lesson.startSec)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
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

export function CourseMeter({ label, max, value }: { label: string; max: number; value: number }) {
  const bounded = Math.min(max, Math.max(0, value));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.max(1, max)}
      aria-valuenow={Math.round(bounded)}
      className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised"
    >
      <div className="h-full rounded-full bg-accent" style={{ width: (max ? 100 * bounded / max : 0) + '%' }} />
    </div>
  );
}
