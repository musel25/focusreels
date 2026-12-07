import { useEffect, useRef, useState, type RefObject } from 'react';
import { Maximize, Minimize } from 'lucide-react';
import './LessonVideo.css';

export function LessonVideo({ mount }: { mount: RefObject<HTMLDivElement | null> }) {
  const frame = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    function updateFullScreen() {
      setFullScreen(document.fullscreenElement === frame.current);
    }
    document.addEventListener('fullscreenchange', updateFullScreen);
    return () => document.removeEventListener('fullscreenchange', updateFullScreen);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const { style } = document.body;
    const previousOverflow = style.overflow;
    style.overflow = 'hidden';
    button.current?.focus({ preventScroll: true });

    function exitOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setExpanded(false);
    }
    function keepFocus(event: FocusEvent) {
      if (event.target instanceof Node && !frame.current?.contains(event.target)) {
        button.current?.focus({ preventScroll: true });
      }
    }
    document.addEventListener('keydown', exitOnEscape);
    document.addEventListener('focusin', keepFocus);
    return () => {
      style.overflow = previousOverflow;
      document.removeEventListener('keydown', exitOnEscape);
      document.removeEventListener('focusin', keepFocus);
    };
  }, [expanded]);

  async function toggleFullScreen() {
    const node = frame.current;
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
      if (frame.current === node && !document.fullscreenElement) setExpanded(true);
    }
  }

  const isFullScreen = fullScreen || expanded;
  const label = isFullScreen ? 'Exit full screen' : 'Full screen';
  const Icon = isFullScreen ? Minimize : Maximize;
  return (
    <div ref={frame} className="lesson-video relative" data-expanded={expanded || undefined}
      role={expanded ? 'dialog' : undefined} aria-label={expanded ? 'Lesson video' : undefined}
      aria-modal={expanded || undefined}>
      <div ref={mount} data-lesson-video className="aspect-video min-h-[200px] w-full overflow-hidden rounded-xl bg-sunken" />
      <button ref={button} type="button" aria-label={label} title={label}
        className="absolute right-2 top-2 z-10 grid size-11 place-items-center rounded-lg bg-black/80 text-white hover:bg-black"
        onClick={() => void toggleFullScreen()}>
        <Icon aria-hidden="true" size={18} />
      </button>
    </div>
  );
}
