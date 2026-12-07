import type { AIProviderConfig } from '@focusreels/core';
import type { YouTubeClip } from './courses/outline';
import { sourceVideoUrl } from './courses/sources';

export class AIConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AIConfigError';
  }
}

export interface ResolvedAIProviderConfig {
  provider: 'gemini' | 'openai-compatible' | 'ollama';
  model: string;
  baseUrl: string | undefined;
  apiKey: string | undefined;
}

export interface CallAIOptions {
  /** Optional JSON Schema enforced by providers that support structured output. */
  responseSchema?: Record<string, unknown>;
  /** Override request timeout in milliseconds. */
  timeoutMs?: number;
  youtubeClip?: YouTubeClip;
}

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';
const DEFAULT_OLLAMA_MODEL = 'llama3.2';

const MODEL_NAME_PATTERN = /^[A-Za-z0-9._:-]+$/;
const AI_TIMEOUT_MS = 60_000;
const OLLAMA_TIMEOUT_MS = 600_000;

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function trimTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '[::1]' || lower === '::1';
}

function isPrivateOrLinkLocalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (lower === '0.0.0.0' || lower.endsWith('.local') || lower.endsWith('.internal')) {
    return true;
  }
  // IPv6 ULA (fc00::/7), link-local (fe80::/10), unspecified (::), IPv4-mapped (::ffff:)
  if (
    lower === '::' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb') ||
    lower.startsWith('::ffff:')
  ) {
    return true;
  }
  const parts = lower.split('.').map(Number);
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a = -1, b = -1] = parts;
    if (a === 10 || a === 0) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

function validateModelName(model: string): string {
  if (!MODEL_NAME_PATTERN.test(model) || model.includes('..')) {
    throw new AIConfigError('AI model name contains invalid characters.');
  }
  return model;
}

function validateBaseUrl(rawUrl: string, kind: 'openai-compatible' | 'ollama'): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AIConfigError('aiConfig.baseUrl must be a valid HTTP(S) URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AIConfigError('aiConfig.baseUrl must use http or https.');
  }
  if (parsed.username || parsed.password) {
    throw new AIConfigError('aiConfig.baseUrl must not embed credentials.');
  }
  if (kind === 'ollama') {
    const envOllama = nonEmpty(process.env.OLLAMA_BASE_URL);
    let envHost: string | undefined;
    try {
      envHost = envOllama ? new URL(envOllama).host.toLowerCase() : undefined;
    } catch {
      envHost = undefined;
    }
    if (!isLoopbackHost(parsed.hostname) && parsed.host.toLowerCase() !== envHost) {
      throw new AIConfigError('Ollama baseUrl is restricted to localhost or OLLAMA_BASE_URL.');
    }
  } else {
    if (isPrivateOrLinkLocalHost(parsed.hostname)) {
      throw new AIConfigError('aiConfig.baseUrl cannot target private or link-local addresses.');
    }
    if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
      throw new AIConfigError('Remote openai-compatible baseUrl must use https.');
    }
  }
  return trimTrailingSlashes(parsed.toString());
}

/**
 * Applies environment fallbacks and defaults to an AI provider config.
 * Throws AIConfigError when the provider is disabled, unknown, or missing its key.
 */
export function resolveAIProviderConfig(config: AIProviderConfig): ResolvedAIProviderConfig {
  const provider: string = config.provider;

  if (provider === 'none') {
    throw new AIConfigError(
      'AI provider is set to "none". Choose gemini, openai-compatible, or ollama before analyzing a video.'
    );
  }

  if (provider === 'gemini') {
    const apiKey = nonEmpty(config.apiKey) ?? nonEmpty(process.env.GEMINI_API_KEY);
    if (!apiKey) {
      throw new AIConfigError(
        'Gemini API key is missing. Set apiKey in the AI settings or GEMINI_API_KEY in the server environment.'
      );
    }
    const model = validateModelName(nonEmpty(config.model) ?? DEFAULT_GEMINI_MODEL);
    return {
      provider: 'gemini',
      model,
      baseUrl: undefined,
      apiKey
    };
  }

  if (provider === 'openai-compatible') {
    const customBaseUrl = nonEmpty(config.baseUrl);
    const baseUrl = customBaseUrl
      ? validateBaseUrl(customBaseUrl, 'openai-compatible')
      : DEFAULT_OPENAI_BASE_URL;
    const isDefaultHost = baseUrl === DEFAULT_OPENAI_BASE_URL;
    // Never leak server OPENAI_API_KEY to a client-supplied custom host.
    const apiKey = nonEmpty(config.apiKey) ?? (isDefaultHost ? nonEmpty(process.env.OPENAI_API_KEY) : undefined);
    if (!apiKey) {
      throw new AIConfigError(
        isDefaultHost
          ? 'OpenAI-compatible API key is missing. Set apiKey in the AI settings or OPENAI_API_KEY in the server environment.'
          : 'An explicit apiKey is required when using a custom openai-compatible baseUrl.'
      );
    }
    const model = validateModelName(nonEmpty(config.model) ?? DEFAULT_OPENAI_MODEL);
    return {
      provider: 'openai-compatible',
      model,
      baseUrl,
      apiKey
    };
  }

  if (provider === 'ollama') {
    const rawBaseUrl =
      nonEmpty(config.baseUrl) ?? nonEmpty(process.env.OLLAMA_BASE_URL) ?? DEFAULT_OLLAMA_BASE_URL;
    const baseUrl = validateBaseUrl(rawBaseUrl, 'ollama');
    const model = validateModelName(nonEmpty(config.model) ?? DEFAULT_OLLAMA_MODEL);
    return {
      provider: 'ollama',
      model,
      baseUrl,
      apiKey: undefined
    };
  }

  throw new AIConfigError(`Unsupported AI provider: ${provider}.`);
}

async function postJson(
  fetchImpl: typeof fetch,
  label: string,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error(`${label} request timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw error;
  }

  if (!response.ok) {
    throw new Error(`${label} request failed with HTTP ${response.status}.`);
  }

  try {
    return (await response.json()) as unknown;
  } catch {
    throw new Error(`${label} returned invalid JSON.`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function requireText(text: unknown, label: string): string {
  if (typeof text !== 'string' || text.trim() === '') {
    throw new Error(`${label} response did not contain any text.`);
  }
  return text;
}

async function callGemini(
  prompt: string,
  config: ResolvedAIProviderConfig,
  fetchImpl: typeof fetch,
  options: CallAIOptions
): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`;
  const generationConfig: Record<string, unknown> = {
    temperature: 0.2,
    maxOutputTokens: 8192,
    responseMimeType: 'application/json'
  };
  if (options.responseSchema) {
    generationConfig.responseJsonSchema = options.responseSchema;
  }

  const inputParts: Record<string, unknown>[] = [];
  if (options.youtubeClip) {
    const { videoId, startSec, endSec } = options.youtubeClip;
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId) || !Number.isFinite(startSec) || !Number.isFinite(endSec) ||
        startSec < 0 || endSec <= startSec || endSec - startSec > 1200) {
      throw new AIConfigError('Use a valid YouTube video and a clip of up to 20 minutes.');
    }
    inputParts.push({
      fileData: { fileUri: sourceVideoUrl(videoId), mimeType: 'video/*' },
      videoMetadata: { startOffset: `${startSec}s`, endOffset: `${endSec}s` }
    });
  }
  inputParts.push({ text: prompt });

  const data = await postJson(
    fetchImpl,
    'Gemini',
    url,
    { 'x-goog-api-key': config.apiKey ?? '' },
    {
      contents: [{ parts: inputParts }],
      generationConfig
    },
    options.timeoutMs ?? AI_TIMEOUT_MS
  );

  const candidate = isRecord(data) && Array.isArray(data.candidates) ? data.candidates[0] : undefined;
  const content = isRecord(candidate) ? candidate.content : undefined;
  const parts = isRecord(content) ? content.parts : undefined;
  const text = Array.isArray(parts)
    ? parts.map((part) => (isRecord(part) && typeof part.text === 'string' ? part.text : '')).join('')
    : undefined;

  return requireText(text, 'Gemini');
}

async function callOpenAICompatible(
  prompt: string,
  config: ResolvedAIProviderConfig,
  fetchImpl: typeof fetch,
  options: CallAIOptions
): Promise<string> {
  const payload: Record<string, unknown> = {
    model: config.model,
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.2
  };
  if (options.responseSchema) {
    payload.response_format = {
      type: 'json_schema',
      json_schema: {
        name: 'topic_segments',
        strict: true,
        schema: options.responseSchema
      }
    };
  }

  const data = await postJson(
    fetchImpl,
    'OpenAI-compatible',
    `${config.baseUrl ?? DEFAULT_OPENAI_BASE_URL}/chat/completions`,
    { authorization: `Bearer ${config.apiKey ?? ''}` },
    payload,
    options.timeoutMs ?? AI_TIMEOUT_MS
  );

  const choice = isRecord(data) && Array.isArray(data.choices) ? data.choices[0] : undefined;
  const message = isRecord(choice) ? choice.message : undefined;
  const text = isRecord(message) ? message.content : undefined;

  return requireText(text, 'OpenAI-compatible');
}

async function callOllama(
  prompt: string,
  config: ResolvedAIProviderConfig,
  fetchImpl: typeof fetch,
  options: CallAIOptions
): Promise<string> {
  const estimatedCtx = Math.max(4096, Math.min(32768, Math.ceil(prompt.length / 2.5) + 2048));
  const data = await postJson(
    fetchImpl,
    'Ollama',
    `${config.baseUrl ?? DEFAULT_OLLAMA_BASE_URL}/api/generate`,
    {},
    {
      model: config.model,
      prompt,
      stream: false,
      think: false,
      format: options.responseSchema ?? 'json',
      options: {
        temperature: 0.2,
        num_ctx: estimatedCtx
      }
    },
    options.timeoutMs ?? OLLAMA_TIMEOUT_MS
  );

  const text = isRecord(data) ? data.response : undefined;
  return requireText(text, 'Ollama');
}

/**
 * Sends one prompt to the configured AI provider and returns the text reply.
 * Throws AIConfigError for configuration problems and Error for upstream failures.
 */
export async function callAIProvider(
  prompt: string,
  config: AIProviderConfig,
  fetchImpl: typeof fetch = fetch,
  options: CallAIOptions = {}
): Promise<string> {
  const resolved = resolveAIProviderConfig(config);

  switch (resolved.provider) {
    case 'gemini':
      return callGemini(prompt, resolved, fetchImpl, options);
    case 'openai-compatible':
      return callOpenAICompatible(prompt, resolved, fetchImpl, options);
    case 'ollama':
      return callOllama(prompt, resolved, fetchImpl, options);
  }
}
