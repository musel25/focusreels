import { createPublicKey, verify } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export const ISSUER = 'https://auth.openai.com';
export const RESOURCE = 'https://api.openai.com/v1';
export const DYNAMIC_CLIENT = 'dynamic_agent_client';
export const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const TOKEN_ENDPOINT = `${ISSUER}/api/accounts/oauth/token`;
const TIMEOUT_MS = 10_000;
const INVALID_REFRESH = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused'
]);

export class ChatGptError extends Error {
  declare readonly retryAt?: number;

  constructor(
    readonly code: 'needs-sign-in' | 'rate-limited' | 'provider-error',
    message: string,
    retryAt?: number
  ) {
    super(message);
    this.name = 'ChatGptError';
    if (retryAt !== undefined) this.retryAt = retryAt;
  }
}

export class OAuthError extends Error {
  constructor(readonly code: string | undefined) {
    super('ChatGPT authorization failed.');
  }

  get unusableRefresh() {
    return this.code !== undefined && INVALID_REFRESH.has(this.code);
  }
}

export function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function string(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function issuedClientId(value: unknown): value is string {
  return typeof value === 'string' && value !== DYNAMIC_CLIENT && /^[A-Za-z0-9_-]{1,256}$/.test(value);
}

export function planGranted(scopes: string[]) {
  return scopes.includes('chatgpt.tokens.use.direct') && scopes.includes('resource.invoke');
}

export interface TokenSet {
  accessToken?: string;
  refreshToken?: string;
  idToken?: string;
  expiresAt: number;
  scopes: string[];
}

export async function exchangeTokens(
  fetchImpl: typeof fetch,
  form: Record<string, string>,
  now: () => number,
  previous?: TokenSet
): Promise<TokenSet> {
  const response = await fetchImpl(TOKEN_ENDPOINT, {
    method: 'POST',
    redirect: 'error',
    body: new URLSearchParams({ ...form, resource: RESOURCE }),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const result = object(await response.json().catch(() => undefined));
  if (!response.ok) throw new OAuthError(string(result.error) ?? string(object(result.error).code));

  const scopes = typeof result.scope === 'string'
    ? result.scope.split(/\s+/).filter(Boolean)
    : (previous?.scopes ?? []);
  const accessToken = string(result.access_token);
  const refreshToken = string(result.refresh_token) ?? previous?.refreshToken;
  const idToken = string(result.id_token);
  const expiresIn = typeof result.expires_in === 'number' ? result.expires_in : 0;
  const expiresAt = expiresIn > 0 ? now() + expiresIn * 1000 : 0;
  const validExpiry = expiresAt > 0 && Number.isFinite(expiresAt);
  if (planGranted(scopes) &&
      (!accessToken || !refreshToken || !validExpiry || string(result.token_type)?.toLowerCase() !== 'bearer')) {
    throw new Error('The ChatGPT token response is incomplete.');
  }

  return {
    accessToken,
    refreshToken,
    idToken,
    expiresAt: validExpiry ? expiresAt : 0,
    scopes
  };
}

export async function verifyIdentity(
  fetchImpl: typeof fetch,
  idToken: string,
  clientId: string,
  now: () => number,
  nonce?: string
) {
  const parts = idToken.split('.');
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
    throw new Error('Malformed ChatGPT ID token.');
  }

  const [headerPart, claimsPart, signaturePart] = parts as [string, string, string];
  const header = object(JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8')));
  if (header.alg !== 'RS256' || !string(header.kid) || header.crit !== undefined) {
    throw new Error('Unsupported ChatGPT ID token signature.');
  }

  const response = await fetchImpl(`${ISSUER}/.well-known/jwks.json`, {
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!response.ok) throw new Error('Could not retrieve ChatGPT signing keys.');
  const { keys } = object(await response.json());
  const key = Array.isArray(keys)
    ? keys.map(object).find((item) => item.kid === header.kid && item.kty === 'RSA' &&
        (item.use === undefined || item.use === 'sig') && (item.alg === undefined || item.alg === 'RS256'))
    : undefined;
  if (!key || !verify(
    'RSA-SHA256',
    Buffer.from(`${headerPart}.${claimsPart}`),
    createPublicKey({ key, format: 'jwk' }),
    Buffer.from(signaturePart, 'base64url')
  )) {
    throw new Error('ChatGPT ID token signature verification failed.');
  }

  const claims = object(JSON.parse(Buffer.from(claimsPart, 'base64url').toString('utf8')));
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const subject = string(claims.sub);
  const seconds = now() / 1000;
  if (!subject || claims.iss !== ISSUER || !audience.includes(clientId) ||
      (audience.length > 1 && claims.azp !== clientId) ||
      (claims.azp !== undefined && claims.azp !== clientId) ||
      typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp <= seconds ||
      (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || !Number.isFinite(claims.nbf) || claims.nbf > seconds)) ||
      (nonce !== undefined && claims.nonce !== nonce)) {
    throw new Error('ChatGPT ID token claims did not match this authorization.');
  }

  return { issuer: ISSUER, subject, email: string(claims.email) };
}

export async function revokeSession(fetchImpl: typeof fetch, clientId: string, refreshToken: string): Promise<boolean> {
  for (const wait of [0, 250]) {
    if (wait > 0) await delay(wait);
    try {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const discovery = await fetchImpl(`${ISSUER}/.well-known/openid-configuration`, { redirect: 'error', signal });
      if (discovery.status >= 500) continue;
      if (!discovery.ok) return false;

      const config = object(await discovery.json());
      const target = new URL(String(config.revocation_endpoint));
      if (config.issuer !== ISSUER || target.origin !== ISSUER || target.username || target.password) return false;

      const response = await fetchImpl(target, {
        method: 'POST',
        redirect: 'error',
        signal,
        body: new URLSearchParams({
          token: refreshToken,
          token_type_hint: 'refresh_token',
          client_id: clientId
        })
      });
      if (response.status === 200) return true;
      if (response.status < 500) return false;
    } catch {
      // Give a temporary failure one bounded retry before clearing local credentials.
    }
  }
  return false;
}
