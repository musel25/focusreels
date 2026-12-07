import { useEffect, useRef, type ReactNode } from 'react';
import './CourseStudyView.css';

interface Props {
  heading: ReactNode;
  progress: ReactNode;
  outline: ReactNode;
  activeLessonId: string;
  children: ReactNode;
}

export function CourseStudyView({ heading, progress, outline, activeLessonId, children }: Props) {
  const outlinePanel = useRef<HTMLElement>(null);

  useEffect(() => {
    const panel = outlinePanel.current;
    const current = panel?.querySelector('[aria-current="step"]');
    if (!panel || !current || panel.scrollHeight <= panel.clientHeight) return;
    const visible = panel.getBoundingClientRect();
    const lesson = current.getBoundingClientRect();
    if (lesson.top < visible.top) panel.scrollTop -= visible.top - lesson.top;
    else if (lesson.bottom > visible.bottom) panel.scrollTop += lesson.bottom - visible.bottom;
  }, [activeLessonId]);
  return (
    <section className="min-w-0 space-y-4" aria-label="Lesson study">
      {heading}
      {progress}
      <div className="course-study-grid">
        <div className="min-w-0 space-y-4">{children}</div>
        <aside ref={outlinePanel} className="course-study-outline min-w-0" aria-label="Course outline">
          {outline}
        </aside>
      </div>
    </section>
  );
}
