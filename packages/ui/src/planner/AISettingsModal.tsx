import { useId, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { AIProviderConfig, AppSettings } from '@focusreels/core';
import {
  ALERT_TEXT,
  BTN_GHOST,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CHOICE_CHIP,
  FIELD,
  FIELD_LABEL,
  SCRIM
} from '../primitives/controls.js';
import { useDialog } from '../primitives/useDialog.js';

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

  useDialog({ isOpen: true, onClose, dialogRef });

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
      className={`${SCRIM} flex items-end justify-center p-0 sm:items-center sm:p-4`}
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
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-xl border border-line bg-surface text-fg shadow-float outline-none motion-safe:animate-rise-in sm:rounded-xl"
      >
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 id={titleId} className="text-base font-semibold tracking-tight text-fg">
            AI settings
          </h2>
          <button type="button" aria-label="Close" onClick={onClose} className={BTN_GHOST}>
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-5 overflow-y-auto px-6 py-5">
            <div>
              <label htmlFor={providerId} className={FIELD_LABEL}>
                AI provider
              </label>
              <select
                id={providerId}
                value={provider}
                onChange={(event) => setProvider(event.target.value as ProviderId)}
                className={FIELD}
              >
                {PROVIDER_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value} className="bg-surface text-fg">
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            {showBaseUrl ? (
              <div>
                <label htmlFor={baseUrlId} className={FIELD_LABEL}>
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
                  className={FIELD}
                />
                {urlError ? (
                  <p id={baseUrlErrorId} role="alert" className={`mt-1.5 ${ALERT_TEXT}`}>
                    {urlError}
                  </p>
                ) : null}
              </div>
            ) : null}

            {showModelAndKey ? (
              <>
                <div>
                  <label htmlFor={modelId} className={FIELD_LABEL}>
                    Model
                  </label>
                  <input
                    id={modelId}
                    type="text"
                    autoComplete="off"
                    value={model}
                    onChange={(event) => setModel(event.target.value)}
                    className={FIELD}
                  />
                </div>

                <div>
                  <label htmlFor={apiKeyId} className={FIELD_LABEL}>
                    API key (this session only)
                  </label>
                  <input
                    id={apiKeyId}
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    className={FIELD}
                  />
                  <p className="mt-1.5 text-xs text-fg-3">{SESSION_KEY_NOTE}</p>
                </div>
              </>
            ) : null}

            <fieldset className="border-t border-line pt-4">
              <legend className={FIELD_LABEL}>Filler playback speed</legend>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {SPEED_OPTIONS.map((rate) => (
                  <label key={rate} className={CHOICE_CHIP}>
                    <input
                      type="radio"
                      name={`${baseId}-speed`}
                      value={rate.toFixed(1)}
                      checked={fillerRate === rate}
                      onChange={() => setFillerRate(rate)}
                      className="sr-only"
                    />
                    <span className="tabular-nums">{`${rate.toFixed(1)}x`}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
              <label htmlFor={soundId} className="cursor-pointer text-sm font-medium text-fg-2">
                Reel sound
              </label>
              <label className="relative inline-flex cursor-pointer items-center">
                <input
                  id={soundId}
                  type="checkbox"
                  role="switch"
                  checked={soundOn}
                  onChange={(event) => setSoundOn(event.target.checked)}
                  className="peer sr-only"
                />
                <span className="relative h-5 w-9 rounded-full border border-line-strong bg-sunken transition-colors duration-150 peer-checked:border-accent/60 peer-checked:bg-accent-soft peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus after:absolute after:left-0.5 after:top-0.5 after:size-3.5 after:rounded-full after:bg-fg-2 after:transition-transform after:duration-150 motion-reduce:after:transition-none peer-checked:after:translate-x-4 peer-checked:after:bg-accent-text" />
              </label>
            </div>
          </div>

          <div className="sticky bottom-0 flex justify-end gap-2 border-t border-line bg-surface px-6 py-4">
            <button type="button" onClick={onClose} className={BTN_SECONDARY}>
              Cancel
            </button>
            <button type="submit" className={BTN_PRIMARY}>
              Save settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
