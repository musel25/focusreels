import { useCallback, useEffect, useRef } from 'react';
import { DEFAULT_FILLER_PRESETS, type FillerPanelSettings } from '@focusreels/core';
import { TACTILE_PRESS } from '../primitives/controls.js';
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
  /** Compact mode embeds the filler flush inside the split-screen stage with quiet hover-reveal controls. */
  compact?: boolean;
}

const PILL_BASE = `inline-flex h-8 items-center justify-center rounded-full border px-2.5 text-xs font-medium ${TACTILE_PRESS}`;
const PILL_IDLE = 'border-line bg-overlay text-fg-2 backdrop-blur-md hover:bg-raised hover:text-fg';
const PILL_ACTIVE = 'border-accent/50 bg-accent-soft text-accent-text backdrop-blur-md';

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
      className="inline-flex h-8 items-center rounded-full border border-line bg-overlay p-0.5 text-xs text-fg backdrop-blur-md"
    >
      <button
        type="button"
        aria-label="Slower filler"
        disabled={speed <= FILLER_SPEED_STEPS[0]}
        onClick={() => onChange({ playbackRate: stepPlaybackSpeed(speed, -1) })}
        className={`inline-flex size-7 items-center justify-center rounded-full text-sm font-medium text-fg-2 hover:bg-raised hover:text-fg disabled:opacity-50 ${TACTILE_PRESS}`}
      >
        −
      </button>
      <button
        type="button"
        aria-label="Reset filler speed"
        title="Click to reset overlay filler video speed to 1x"
        onClick={() => onChange({ playbackRate: 1 })}
        className="min-w-10 px-1 text-center text-xs font-medium tabular-nums text-fg hover:text-accent-text"
      >
        {`${speed}x`}
      </button>
      <button
        type="button"
        aria-label="Faster filler"
        disabled={speed >= FILLER_SPEED_STEPS[FILLER_SPEED_STEPS.length - 1]!}
        onClick={() => onChange({ playbackRate: stepPlaybackSpeed(speed, 1) })}
        className={`inline-flex size-7 items-center justify-center rounded-full text-sm font-medium text-fg-2 hover:bg-raised hover:text-fg disabled:opacity-50 ${TACTILE_PRESS}`}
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
        className="group/filler relative h-full w-full overflow-hidden bg-sunken [container-type:size]"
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

        {/* Quiet controls fade away until hovered, focused, or used on touch */}
        <div
          className={`pointer-events-none absolute inset-x-0 z-10 flex flex-wrap items-center justify-between gap-2 p-2 opacity-0 transition-opacity duration-200 ease-calm group-hover/filler:opacity-100 group-focus-within/filler:opacity-100 pointer-coarse:opacity-85 ${
            controlsAtBottom
              ? 'bottom-0 bg-gradient-to-t from-canvas/85 via-canvas/40 to-transparent'
              : 'top-0 bg-gradient-to-b from-canvas/85 via-canvas/40 to-transparent'
          }`}
        >
          <div className="pointer-events-none flex flex-wrap items-center gap-1.5 group-hover/filler:pointer-events-auto group-focus-within/filler:pointer-events-auto pointer-coarse:pointer-events-auto">
            <select
              aria-label="Filler preset"
              value={preset?.videoId ?? ''}
              onChange={(event) => {
                const next = DEFAULT_FILLER_PRESETS.find((item) => item.videoId === event.target.value);
                if (next) {
                  onChange({ presetName: next.name, videoId: next.videoId });
                }
              }}
              className="h-8 rounded-full border border-line bg-overlay px-2.5 text-xs text-fg backdrop-blur-md"
            >
              {DEFAULT_FILLER_PRESETS.map((item) => (
                <option key={item.videoId} value={item.videoId} className="bg-surface text-fg">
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
                className={`${PILL_BASE} ${settings.position === 'top' ? PILL_ACTIVE : PILL_IDLE}`}
              >
                Top
              </button>
              <button
                type="button"
                aria-pressed={settings.position === 'bottom'}
                onClick={() => onChange({ position: 'bottom' })}
                className={`${PILL_BASE} ${settings.position === 'bottom' ? PILL_ACTIVE : PILL_IDLE}`}
              >
                Bottom
              </button>
              <button
                type="button"
                aria-pressed={settings.position === 'side'}
                onClick={() => onChange({ position: 'side' })}
                className={`${PILL_BASE} ${settings.position === 'side' ? PILL_ACTIVE : PILL_IDLE}`}
              >
                Side
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onChange({ enabled: false })}
            className={`pointer-events-none group-hover/filler:pointer-events-auto group-focus-within/filler:pointer-events-auto pointer-coarse:pointer-events-auto ${PILL_BASE} ${PILL_IDLE}`}
          >
            Hide filler
          </button>
        </div>

        {isValidId ? null : (
          <p
            role="alert"
            className="absolute bottom-2 left-2 z-10 rounded-full border border-tone-alert/30 bg-overlay px-2.5 py-1 text-xs font-medium text-tone-alert backdrop-blur-md"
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
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-surface p-4 text-fg"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-fg">Filler video</h3>
        <button
          type="button"
          onClick={() => onChange({ enabled: !settings.enabled })}
          className={`${PILL_BASE} ${settings.enabled ? PILL_IDLE : PILL_ACTIVE}`}
        >
          {settings.enabled ? 'Hide filler' : 'Show filler'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 items-center gap-2 text-xs text-fg-3">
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
            className="h-9 min-w-0 max-w-full rounded-lg border border-field bg-sunken px-2.5 text-xs text-fg"
          >
            {DEFAULT_FILLER_PRESETS.map((item) => (
              <option key={item.videoId} value={item.videoId} className="bg-surface text-fg">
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
            className={`${PILL_BASE} ${settings.position === 'top' ? PILL_ACTIVE : PILL_IDLE}`}
          >
            Top
          </button>
          <button
            type="button"
            aria-pressed={settings.position === 'bottom'}
            onClick={() => onChange({ position: 'bottom' })}
            className={`${PILL_BASE} ${settings.position === 'bottom' ? PILL_ACTIVE : PILL_IDLE}`}
          >
            Bottom
          </button>
          <button
            type="button"
            aria-pressed={settings.position === 'side'}
            onClick={() => onChange({ position: 'side' })}
            className={`${PILL_BASE} ${settings.position === 'side' ? PILL_ACTIVE : PILL_IDLE}`}
          >
            Side
          </button>
        </div>
      </div>

      {isValidId ? null : (
        <p role="alert" className="text-xs font-medium text-tone-alert">
          Invalid video ID. Showing the default preset.
        </p>
      )}
      {preset ? <p className="text-xs text-fg-3">{preset.description}</p> : null}

      {showFrame ? (
        <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-sunken">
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
