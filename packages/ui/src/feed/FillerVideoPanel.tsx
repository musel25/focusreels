import { useCallback, useEffect, useRef } from 'react';
import { DEFAULT_FILLER_PRESETS, type FillerPanelSettings } from '@focusreels/core';
import { normalizePlaybackSpeed, PLAYBACK_SPEED_STEPS, stepPlaybackSpeed } from './speed.js';

export const FILLER_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
export const FILLER_SPEED_STEPS = PLAYBACK_SPEED_STEPS;

const FALLBACK_VIDEO_ID = DEFAULT_FILLER_PRESETS[0]?.videoId ?? '';

/** Returns the video ID when valid, otherwise the first default preset ID. */
export function resolveFillerVideoId(videoId: string): string {
  return FILLER_VIDEO_ID_PATTERN.test(videoId) ? videoId : FALLBACK_VIDEO_ID;
}

/** Builds the muted, looping embed URL for a validated filler video ID with JS API enabled for speed control. */
export function buildFillerEmbedUrl(videoId: string): string {
  const safeId = resolveFillerVideoId(videoId);
  const origin =
    typeof window !== 'undefined' &&
    window.location?.origin &&
    window.location.origin !== 'null' &&
    /^https?:\/\//.test(window.location.origin)
      ? `&origin=${encodeURIComponent(window.location.origin)}`
      : '';
  return `https://www.youtube.com/embed/${safeId}?autoplay=1&mute=1&loop=1&playlist=${safeId}&controls=0&modestbranding=1&enablejsapi=1${origin}`;
}

function postFillerPlaybackRate(iframe: HTMLIFrameElement | null, rate: number): void {
  const target = iframe?.contentWindow;
  if (!target) return;
  try {
    target.postMessage(JSON.stringify({ event: 'listening' }), 'https://www.youtube.com');
    target.postMessage(
      JSON.stringify({ event: 'command', func: 'setPlaybackRate', args: [rate] }),
      'https://www.youtube.com'
    );
  } catch {
    // Ignore cross-origin or synthetic iframe errors in test environments.
  }
}

export interface FillerVideoPanelProps {
  settings: FillerPanelSettings;
  onChange: (patch: Partial<FillerPanelSettings>) => void;
  /** Compact mode embeds the filler flush inside the Shorts split-screen stage. */
  compact?: boolean;
}

const BUTTON_BASE =
  'inline-flex min-h-8 items-center justify-center rounded-full px-2.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400';
const BUTTON_IDLE = 'bg-zinc-900/80 text-zinc-200 hover:bg-zinc-800';
const BUTTON_ACTIVE = 'bg-emerald-500/25 text-emerald-200 ring-1 ring-inset ring-emerald-400/50';

/**
 * Muted, looping filler video with preset, position and visibility controls.
 * The iframe renders only when `settings.enabled` is true and the video ID is valid.
 */
export function FillerVideoPanel({ settings, onChange, compact = false }: FillerVideoPanelProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const isValidId = FILLER_VIDEO_ID_PATTERN.test(settings.videoId);
  const videoId = resolveFillerVideoId(settings.videoId);
  const preset = DEFAULT_FILLER_PRESETS.find((item) => item.videoId === videoId) ?? DEFAULT_FILLER_PRESETS[0];
  const showFrame = settings.enabled && videoId !== '';
  const speed = normalizePlaybackSpeed(settings.playbackRate);

  const applySpeedToFrame = useCallback(() => {
    postFillerPlaybackRate(iframeRef.current, speed);
  }, [speed]);

  useEffect(() => {
    if (!showFrame) return;
    applySpeedToFrame();

    const handleYouTubeMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://www.youtube.com' || event.source !== iframeRef.current?.contentWindow) {
        return;
      }
      if (typeof event.data !== 'string') return;
      try {
        const parsed = JSON.parse(event.data) as {
          event?: string;
          info?: { playbackRate?: number };
        };
        if (parsed.event === 'onReady') {
          applySpeedToFrame();
        } else if (
          parsed.event === 'infoDelivery' &&
          typeof parsed.info?.playbackRate === 'number' &&
          Math.abs(parsed.info.playbackRate - speed) > 0.01
        ) {
          applySpeedToFrame();
        }
      } catch {
        // Ignore non-JSON messages.
      }
    };

    window.addEventListener('message', handleYouTubeMessage);
    return () => window.removeEventListener('message', handleYouTubeMessage);
  }, [showFrame, videoId, speed, applySpeedToFrame]);

  const speedControl = (
    <div
      role="group"
      aria-label="Filler overlay speed"
      title="Overlay filler video playback speed"
      className="inline-flex items-center rounded-full border border-white/15 bg-zinc-950/85 p-0.5 text-xs text-zinc-100 backdrop-blur"
    >
      <button
        type="button"
        aria-label="Slower filler"
        disabled={speed <= FILLER_SPEED_STEPS[0]}
        onClick={() => onChange({ playbackRate: stepPlaybackSpeed(speed, -1) })}
        className="inline-flex size-7 items-center justify-center rounded-full text-sm font-bold hover:bg-white/10 disabled:opacity-35"
      >
        −
      </button>
      <button
        type="button"
        aria-label="Reset filler speed"
        title="Click to reset overlay filler video speed to 1x"
        onClick={() => onChange({ playbackRate: 1 })}
        className="min-w-10 px-1 text-center text-[11px] font-semibold tabular-nums hover:text-emerald-300"
      >
        {`${speed}x`}
      </button>
      <button
        type="button"
        aria-label="Faster filler"
        disabled={speed >= FILLER_SPEED_STEPS[FILLER_SPEED_STEPS.length - 1]!}
        onClick={() => onChange({ playbackRate: stepPlaybackSpeed(speed, 1) })}
        className="inline-flex size-7 items-center justify-center rounded-full text-sm font-bold hover:bg-white/10 disabled:opacity-35"
      >
        +
      </button>
    </div>
  );

  if (compact) {
    if (!showFrame) {
      return null;
    }
    const controlsAtBottom = settings.position === 'bottom';
    return (
      <section
        aria-label="Filler video"
        data-position={settings.position}
        className="relative h-full w-full overflow-hidden bg-black [container-type:size]"
      >
        <iframe
          ref={iframeRef}
          src={buildFillerEmbedUrl(videoId)}
          title={`Filler video: ${preset?.name ?? 'custom'}`}
          allow="autoplay; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={applySpeedToFrame}
          className="absolute left-1/2 top-1/2 h-[max(100cqh,calc(100cqw*9/16))] w-[max(100cqw,calc(100cqh*16/9))] -translate-x-1/2 -translate-y-1/2 border-0"
        />

        <div
          className={`pointer-events-none absolute inset-x-0 z-10 flex flex-wrap items-center justify-between gap-2 p-2 ${
            controlsAtBottom
              ? 'bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent'
              : 'top-0 bg-gradient-to-b from-black/80 via-black/35 to-transparent'
          }`}
        >
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
            <select
              aria-label="Filler preset"
              value={preset?.videoId ?? ''}
              onChange={(event) => {
                const next = DEFAULT_FILLER_PRESETS.find((item) => item.videoId === event.target.value);
                if (next) {
                  onChange({ presetName: next.name, videoId: next.videoId });
                }
              }}
              className="min-h-8 rounded-full border border-white/15 bg-zinc-950/85 px-2.5 text-xs text-zinc-100 backdrop-blur"
            >
              {DEFAULT_FILLER_PRESETS.map((item) => (
                <option key={item.videoId} value={item.videoId}>
                  {item.name}
                </option>
              ))}
            </select>
            {speedControl}
            <div role="group" aria-label="Filler position" className="inline-flex gap-1">
              <button
                type="button"
                aria-pressed={settings.position === 'top'}
                onClick={() => onChange({ position: 'top' })}
                className={`${BUTTON_BASE} ${settings.position === 'top' ? BUTTON_ACTIVE : BUTTON_IDLE}`}
              >
                Top
              </button>
              <button
                type="button"
                aria-pressed={settings.position === 'bottom'}
                onClick={() => onChange({ position: 'bottom' })}
                className={`${BUTTON_BASE} ${settings.position === 'bottom' ? BUTTON_ACTIVE : BUTTON_IDLE}`}
              >
                Bottom
              </button>
              <button
                type="button"
                aria-pressed={settings.position === 'side'}
                onClick={() => onChange({ position: 'side' })}
                className={`${BUTTON_BASE} ${settings.position === 'side' ? BUTTON_ACTIVE : BUTTON_IDLE}`}
              >
                Side
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onChange({ enabled: false })}
            className={`pointer-events-auto ${BUTTON_BASE} ${BUTTON_IDLE}`}
          >
            Hide filler
          </button>
        </div>

        {isValidId ? null : (
          <p
            role="alert"
            className="absolute bottom-2 left-2 z-10 rounded-full bg-black/80 px-2.5 py-1 text-xs text-amber-300"
          >
            Invalid video ID. Showing the default preset.
          </p>
        )}
      </section>
    );
  }

  return (
    <section
      aria-label="Filler video"
      data-position={settings.position}
      className="flex min-w-0 flex-col gap-3 rounded-2xl border border-white/10 bg-white/5 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-slate-100">Filler video</h3>
        <button
          type="button"
          onClick={() => onChange({ enabled: !settings.enabled })}
          className={`${BUTTON_BASE} ${settings.enabled ? BUTTON_IDLE : BUTTON_ACTIVE}`}
        >
          {settings.enabled ? 'Hide filler' : 'Show filler'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 items-center gap-2 text-xs text-slate-400">
          <span>Preset</span>
          <select
            aria-label="Filler preset"
            value={preset?.videoId ?? ''}
            onChange={(event) => {
              const next = DEFAULT_FILLER_PRESETS.find((item) => item.videoId === event.target.value);
              if (next) {
                onChange({ presetName: next.name, videoId: next.videoId });
              }
            }}
            className="min-h-9 min-w-0 max-w-full rounded-lg border border-white/10 bg-slate-900 px-2 text-xs text-slate-100"
          >
            {DEFAULT_FILLER_PRESETS.map((item) => (
              <option key={item.videoId} value={item.videoId}>
                {item.name}
              </option>
            ))}
          </select>
        </label>

        {speedControl}

        <div role="group" aria-label="Filler position" className="inline-flex gap-1">
          <button
            type="button"
            aria-pressed={settings.position === 'top'}
            onClick={() => onChange({ position: 'top' })}
            className={`${BUTTON_BASE} ${settings.position === 'top' ? BUTTON_ACTIVE : BUTTON_IDLE}`}
          >
            Top
          </button>
          <button
            type="button"
            aria-pressed={settings.position === 'bottom'}
            onClick={() => onChange({ position: 'bottom' })}
            className={`${BUTTON_BASE} ${settings.position === 'bottom' ? BUTTON_ACTIVE : BUTTON_IDLE}`}
          >
            Bottom
          </button>
          <button
            type="button"
            aria-pressed={settings.position === 'side'}
            onClick={() => onChange({ position: 'side' })}
            className={`${BUTTON_BASE} ${settings.position === 'side' ? BUTTON_ACTIVE : BUTTON_IDLE}`}
          >
            Side
          </button>
        </div>
      </div>

      {isValidId ? null : (
        <p role="alert" className="text-xs text-amber-300">
          Invalid video ID. Showing the default preset.
        </p>
      )}
      {preset ? <p className="text-xs text-slate-400">{preset.description}</p> : null}

      {showFrame ? (
        <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
          <iframe
            ref={iframeRef}
            src={buildFillerEmbedUrl(videoId)}
            title={`Filler video: ${preset?.name ?? 'custom'}`}
            allow="autoplay; encrypted-media"
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={applySpeedToFrame}
            className="absolute inset-0 h-full w-full border-0"
          />
        </div>
      ) : null}
    </section>
  );
}
