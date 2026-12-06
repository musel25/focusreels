import { DEFAULT_FILLER_PRESETS, type FillerPanelSettings } from '@focusreels/core';

export const FILLER_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

const FALLBACK_VIDEO_ID = DEFAULT_FILLER_PRESETS[0]?.videoId ?? '';

/** Returns the video ID when valid, otherwise the first default preset ID. */
export function resolveFillerVideoId(videoId: string): string {
  return FILLER_VIDEO_ID_PATTERN.test(videoId) ? videoId : FALLBACK_VIDEO_ID;
}

/** Builds the muted, looping embed URL for a validated filler video ID. */
export function buildFillerEmbedUrl(videoId: string): string {
  const safeId = resolveFillerVideoId(videoId);
  return `https://www.youtube.com/embed/${safeId}?autoplay=1&mute=1&loop=1&playlist=${safeId}&controls=0&modestbranding=1`;
}

export interface FillerVideoPanelProps {
  settings: FillerPanelSettings;
  onChange: (patch: Partial<FillerPanelSettings>) => void;
}

const BUTTON_BASE =
  'inline-flex min-h-9 items-center justify-center rounded-full px-3 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400';
const BUTTON_IDLE = 'bg-white/5 text-slate-300 hover:bg-white/10';
const BUTTON_ACTIVE = 'bg-emerald-500/20 text-emerald-200 ring-1 ring-inset ring-emerald-400/50';

/**
 * Muted, looping filler video with preset, position and visibility controls.
 * The iframe renders only when `settings.enabled` is true and the video ID is valid.
 */
export function FillerVideoPanel({ settings, onChange }: FillerVideoPanelProps) {
  const isValidId = FILLER_VIDEO_ID_PATTERN.test(settings.videoId);
  const videoId = resolveFillerVideoId(settings.videoId);
  const preset = DEFAULT_FILLER_PRESETS.find((item) => item.videoId === videoId) ?? DEFAULT_FILLER_PRESETS[0];
  const showFrame = settings.enabled && videoId !== '';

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

        <div role="group" aria-label="Filler position" className="inline-flex gap-1">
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
      {preset ? <p className="text-xs text-slate-500">{preset.description}</p> : null}

      {showFrame ? (
        <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
          <iframe
            src={buildFillerEmbedUrl(videoId)}
            title={`Filler video: ${preset?.name ?? 'custom'}`}
            allow="autoplay; encrypted-media"
            referrerPolicy="strict-origin-when-cross-origin"
            className="absolute inset-0 h-full w-full border-0"
          />
        </div>
      ) : null}
    </section>
  );
}
