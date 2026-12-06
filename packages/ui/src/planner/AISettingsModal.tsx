import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { AIProviderConfig, AppSettings } from '@focusreels/core';

export interface AISettingsModalProps {
  isOpen: boolean;
  settings: AppSettings;
  onSave: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
}

type ProviderId = AIProviderConfig['provider'];

const PROVIDER_OPTIONS: ReadonlyArray<{ value: ProviderId; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'gemini', label: 'Gemini' },
  { value: 'openai-compatible', label: 'OpenAI-compatible' },
  { value: 'ollama', label: 'Ollama' }
];

const BASE_URL_PLACEHOLDERS: Partial<Record<ProviderId, string>> = {
  'openai-compatible': 'https://api.openai.com/v1',
  ollama: 'http://localhost:11434'
};

const SPEED_OPTIONS = [1.5, 2.0, 2.5, 3.0] as const;

const SESSION_KEY_NOTE = 'API keys stay in memory for this session and are never saved to localStorage.';

const inputClass =
  'w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400';
const labelClass = 'mb-1 block text-sm font-medium text-zinc-300';
const choiceClass =
  'cursor-pointer rounded-full border border-zinc-700 px-3 py-1.5 text-sm text-zinc-200 has-[:checked]:border-sky-400 has-[:checked]:bg-sky-500/15 has-[:checked]:text-sky-200 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-400';

/**
 * Settings dialog for the AI provider, filler playback speed, and sound.
 * The API key is kept in component state only and is never written to storage here.
 */
export function AISettingsModal({ isOpen, settings, onSave, onClose }: AISettingsModalProps) {
  if (!isOpen) {
    return null;
  }
  return <AISettingsDialog settings={settings} onSave={onSave} onClose={onClose} />;
}

type DialogProps = Omit<AISettingsModalProps, 'isOpen'>;

/** Mounted only while open, so every opening starts from the latest settings. */
function AISettingsDialog({ settings, onSave, onClose }: DialogProps) {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const providerId = `${baseId}-provider`;
  const baseUrlId = `${baseId}-base-url`;
  const modelId = `${baseId}-model`;
  const apiKeyId = `${baseId}-api-key`;
  const soundId = `${baseId}-sound`;
  const dialogRef = useRef<HTMLDivElement>(null);

  const [provider, setProvider] = useState<ProviderId>(settings.ai.provider);
  const [baseUrl, setBaseUrl] = useState(settings.ai.baseUrl ?? '');
  const [model, setModel] = useState(settings.ai.model ?? '');
  const [apiKey, setApiKey] = useState(settings.ai.apiKey ?? '');
  const [fillerRate, setFillerRate] = useState<number>(settings.fillerPlaybackRate);
  const [soundOn, setSoundOn] = useState(settings.soundEnabled);
  const [urlError, setUrlError] = useState<string | null>(null);
  const baseUrlErrorId = `${baseId}-base-url-error`;

  // Move focus into the dialog on open, and return it to the opener on close.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => {
      opener?.focus();
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) return;
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const showBaseUrl = provider === 'openai-compatible' || provider === 'ollama';
  const showModelAndKey = provider !== 'none';

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedUrl = baseUrl.trim();
    if (showBaseUrl && trimmedUrl !== '') {
      try {
        const parsed = new URL(trimmedUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          setUrlError('Base URL must start with http:// or https://.');
          return;
        }
      } catch {
        setUrlError('Enter a valid URL (for example, http://localhost:11434).');
        return;
      }
    }
    setUrlError(null);
    onSave({
      fillerPlaybackRate: fillerRate,
      soundEnabled: soundOn,
      ai: {
        provider,
        baseUrl: trimmedUrl,
        model: model.trim(),
        apiKey: apiKey.trim()
      }
    });
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-zinc-100 shadow-2xl focus:outline-none"
      >
        <form onSubmit={handleSubmit} noValidate className="space-y-5">
          <h2 id={titleId} className="text-lg font-semibold">
            AI settings
          </h2>

          <div>
            <label htmlFor={providerId} className={labelClass}>
              AI provider
            </label>
            <select
              id={providerId}
              value={provider}
              onChange={(event) => setProvider(event.target.value as ProviderId)}
              className={inputClass}
            >
              {PROVIDER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          {showBaseUrl ? (
            <div>
              <label htmlFor={baseUrlId} className={labelClass}>
                Base URL
              </label>
              <input
                id={baseUrlId}
                type="url"
                autoComplete="off"
                placeholder={BASE_URL_PLACEHOLDERS[provider]}
                value={baseUrl}
                aria-invalid={urlError ? 'true' : undefined}
                aria-describedby={urlError ? baseUrlErrorId : undefined}
                onChange={(event) => {
                  setBaseUrl(event.target.value);
                  setUrlError(null);
                }}
                className={inputClass}
              />
              {urlError ? (
                <p id={baseUrlErrorId} role="alert" className="mt-1 text-xs text-red-400">
                  {urlError}
                </p>
              ) : null}
            </div>
          ) : null}

          {showModelAndKey ? (
            <>
              <div>
                <label htmlFor={modelId} className={labelClass}>
                  Model
                </label>
                <input
                  id={modelId}
                  type="text"
                  autoComplete="off"
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor={apiKeyId} className={labelClass}>
                  API key (this session only)
                </label>
                <input
                  id={apiKeyId}
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  className={inputClass}
                />
                <p className="mt-1 text-xs text-zinc-400">{SESSION_KEY_NOTE}</p>
              </div>
            </>
          ) : null}

          <fieldset>
            <legend className={labelClass}>Filler playback speed</legend>
            <div className="flex flex-wrap gap-2">
              {SPEED_OPTIONS.map((rate) => (
                <label key={rate} className={choiceClass}>
                  <input
                    type="radio"
                    name={`${baseId}-speed`}
                    value={rate.toFixed(1)}
                    checked={fillerRate === rate}
                    onChange={() => setFillerRate(rate)}
                    className="sr-only"
                  />
                  {`${rate.toFixed(1)}x`}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex items-center justify-between gap-3">
            <label htmlFor={soundId} className="text-sm font-medium text-zinc-300">
              Reel sound
            </label>
            <input
              id={soundId}
              type="checkbox"
              role="switch"
              checked={soundOn}
              onChange={(event) => setSoundOn(event.target.checked)}
              className="h-5 w-9 accent-sky-400"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-zinc-700 px-4 py-2 text-sm font-medium text-zinc-200 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
            >
              Save settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
