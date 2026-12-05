import type { AIProviderConfig } from '@focusreels/core';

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

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';
const DEFAULT_OLLAMA_MODEL = 'llama3.2';

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function trimTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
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
    return {
      provider: 'gemini',
      model: nonEmpty(config.model) ?? DEFAULT_GEMINI_MODEL,
      baseUrl: undefined,
      apiKey
    };
  }

  if (provider === 'openai-compatible') {
    const apiKey = nonEmpty(config.apiKey) ?? nonEmpty(process.env.OPENAI_API_KEY);
    if (!apiKey) {
      throw new AIConfigError(
        'OpenAI-compatible API key is missing. Set apiKey in the AI settings or OPENAI_API_KEY in the server environment.'
      );
    }
    return {
      provider: 'openai-compatible',
      model: nonEmpty(config.model) ?? DEFAULT_OPENAI_MODEL,
      baseUrl: trimTrailingSlashes(nonEmpty(config.baseUrl) ?? DEFAULT_OPENAI_BASE_URL),
      apiKey
    };
  }

  if (provider === 'ollama') {
    const baseUrl =
      nonEmpty(config.baseUrl) ?? nonEmpty(process.env.OLLAMA_BASE_URL) ?? DEFAULT_OLLAMA_BASE_URL;
    return {
      provider: 'ollama',
      model: nonEmpty(config.model) ?? DEFAULT_OLLAMA_MODEL,
      baseUrl: trimTrailingSlashes(baseUrl),
      apiKey: undefined
    };
  }

  throw new AIConfigError(`Unsupported AI provider: ${provider}.`);
}

async function readErrorSnippet(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 300);
  } catch {
    return '';
  }
}

async function postJson(
  fetchImpl: typeof fetch,
  label: string,
  url: string,
  headers: Record<string, string>,
  body: unknown
): Promise<unknown> {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const snippet = await readErrorSnippet(response);
    throw new Error(
      `${label} request failed with HTTP ${response.status}${snippet ? `: ${snippet}` : '.'}`
    );
  }

  return (await response.json()) as unknown;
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
  fetchImpl: typeof fetch
): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.model}:generateContent`;
  const data = await postJson(
    fetchImpl,
    'Gemini',
    url,
    { 'x-goog-api-key': config.apiKey ?? '' },
    {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
    }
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
  fetchImpl: typeof fetch
): Promise<string> {
  const data = await postJson(
    fetchImpl,
    'OpenAI-compatible',
    `${config.baseUrl ?? DEFAULT_OPENAI_BASE_URL}/chat/completions`,
    { authorization: `Bearer ${config.apiKey ?? ''}` },
    {
      model: config.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.2
    }
  );

  const choice = isRecord(data) && Array.isArray(data.choices) ? data.choices[0] : undefined;
  const message = isRecord(choice) ? choice.message : undefined;
  const text = isRecord(message) ? message.content : undefined;

  return requireText(text, 'OpenAI-compatible');
}

async function callOllama(
  prompt: string,
  config: ResolvedAIProviderConfig,
  fetchImpl: typeof fetch
): Promise<string> {
  const data = await postJson(
    fetchImpl,
    'Ollama',
    `${config.baseUrl ?? DEFAULT_OLLAMA_BASE_URL}/api/generate`,
    {},
    { model: config.model, prompt, stream: false, format: 'json' }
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
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const resolved = resolveAIProviderConfig(config);

  switch (resolved.provider) {
    case 'gemini':
      return callGemini(prompt, resolved, fetchImpl);
    case 'openai-compatible':
      return callOpenAICompatible(prompt, resolved, fetchImpl);
    case 'ollama':
      return callOllama(prompt, resolved, fetchImpl);
  }
}
