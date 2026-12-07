import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize, Minimize } from 'lucide-react';
import { BTN_SECONDARY } from '@focusreels/ui';
import './CourseStudyView.css';

interface Props {
  heading: ReactNode;
  progress: ReactNode;
  outline: ReactNode;
  activeLessonId: string;
  children: ReactNode;
}

export function CourseStudyView({ heading, progress, outline, activeLessonId, children }: Props) {
  const surface = useRef<HTMLElement>(null);
  const outlinePanel = useRef<HTMLElement>(null);
  const fullScreenButton = useRef<HTMLButtonElement>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    function updateFullScreen() {
      setFullScreen(document.fullscreenElement === surface.current);
    }
    document.addEventListener('fullscreenchange', updateFullScreen);
    return () => document.removeEventListener('fullscreenchange', updateFullScreen);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const { style } = document.body;
    const overflow = style.overflow;
    style.overflow = 'hidden';
    fullScreenButton.current?.focus({ preventScroll: true });

    function exitOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setExpanded(false);
    }
    function keepFocus(event: FocusEvent) {
      if (event.target instanceof Node && !surface.current?.contains(event.target)) {
        fullScreenButton.current?.focus({ preventScroll: true });
      }
    }
    document.addEventListener('keydown', exitOnEscape);
    document.addEventListener('focusin', keepFocus);
    return () => {
      style.overflow = overflow;
      document.removeEventListener('keydown', exitOnEscape);
      document.removeEventListener('focusin', keepFocus);
    };
  }, [expanded]);

  useEffect(() => {
    const panel = outlinePanel.current;
    const current = panel?.querySelector('[aria-current="step"]');
    if (!panel || !current || panel.scrollHeight <= panel.clientHeight) return;
    const visible = panel.getBoundingClientRect();
    const lesson = current.getBoundingClientRect();
    if (lesson.top < visible.top) panel.scrollTop -= visible.top - lesson.top;
    else if (lesson.bottom > visible.bottom) panel.scrollTop += lesson.bottom - visible.bottom;
  }, [activeLessonId, fullScreen, expanded]);

  async function toggleFullScreen() {
    const node = surface.current;
    if (!node) return;
    if (document.fullscreenElement === node) {
      await document.exitFullscreen().catch(() => undefined);
    } else if (expanded) {
      setExpanded(false);
    } else {
      try {
        if (typeof node.requestFullscreen === 'function') {
          await node.requestFullscreen();
          return;
        }
      } catch {
        // Some mobile browsers and embedded contexts reject element fullscreen.
      }
      if (surface.current === node && !document.fullscreenElement) setExpanded(true);
    }
  }

  const isFullScreen = fullScreen || expanded;
  return (
    <section ref={surface} className="course-study min-w-0" aria-label="Lesson study"
      role={expanded ? 'dialog' : undefined} aria-modal={expanded || undefined} data-expanded={expanded || undefined}>
      <div className="course-study-content space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-48">{heading}</div>
          <button ref={fullScreenButton} type="button" className={BTN_SECONDARY + ' min-h-11 shrink-0'}
            onClick={() => void toggleFullScreen()}>
            {isFullScreen ? <Minimize aria-hidden="true" size={16} /> : <Maximize aria-hidden="true" size={16} />}
            {isFullScreen ? 'Exit full screen' : 'Full screen'}
          </button>
        </div>
        {progress}
        <div className="course-study-grid">
          <div className="min-w-0 space-y-4">{children}</div>
          <aside ref={outlinePanel} className="course-study-outline min-w-0" aria-label="Course outline">
            {outline}
          </aside>
        </div>
      </div>
    </section>
  );
}
