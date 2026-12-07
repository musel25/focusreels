import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { CourseFrame } from '@focusreels/core';
import { Hono } from 'hono';
import { CourseFramesUnsupportedError } from '../courses/visual-context';
import { credentialStore } from './credentials';
import {
  ChatGptError,
  DYNAMIC_CLIENT,
  ISSUER,
  OAuthError,
  RESOURCE,
  SCOPES,
  exchangeTokens,
  issuedClientId,
  planGranted,
  revokeSession,
  verifyIdentity
} from './protocol';
import { analysisError, requiresRefresh, responsesClient } from './responses';

const CALLBACK_PATH = '/auth/callback';
const CALLBACK_TIMEOUT_MS = 5 * 60_000;
const REFRESH_WINDOW_MS = 60_000;
const ANALYSIS_TIMEOUT_MS = 85_000;
const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const NEED_SIGN_IN = 'Connect ChatGPT to use course analysis.';
const NEED_PLAN_PERMISSION = 'Allow ChatGPT plan usage to use course analysis.';

interface Options {
  directory: string;
  fetchImpl?: typeof fetch;
  model?: string;
  frontendOrigin?: string;
  now?: () => number;
}

export function isLocalChatGptRequest(request: Request, frontendOrigin?: string): boolean {
  const url = new URL(request.url);
  const forwardedHost = request.headers.get('x-forwarded-host');
  const host = request.headers.get('host');
  if (!LOOPBACK_HOST.test(url.host) || (host !== null && !LOOPBACK_HOST.test(host)) ||
      (forwardedHost !== null && !LOOPBACK_HOST.test(forwardedHost)) || request.headers.has('forwarded')) {
    return false;
  }

  const origin = request.headers.get('origin');
  if (origin === null) return request.headers.get('sec-fetch-site') !== 'cross-site';
  if (origin === url.origin) return request.headers.get('sec-fetch-site') !== 'cross-site';
  if (!frontendOrigin) return false;

  const allowed = URL.canParse(frontendOrigin) ? new URL(frontendOrigin) : undefined;
  return Boolean(allowed && LOOPBACK_HOST.test(allowed.host) && origin === allowed.origin);
}

function randomToken() {
  return randomBytes(32).toString('base64url');
}

function equalState(received: string | null, expected: string) {
  if (!received) return false;
  const candidate = Buffer.from(received);
  const saved = Buffer.from(expected);
  return candidate.length === saved.length && timingSafeEqual(candidate, saved);
}

function sendCallback(response: ServerResponse, status: number, message: string) {
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'text/plain; charset=utf-8',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    Connection: 'close'
  });
  response.end(message);
}

async function loopbackListener(onResult: (params: URLSearchParams, callbackUri: string) => Promise<string>, state: string) {
  let callbackUri = '';
  let used = false;
  let closed = false;

  const server = createServer({
    requestTimeout: 10_000,
    headersTimeout: 5_000,
    connectionsCheckingInterval: 1_000,
    maxHeaderSize: 8 * 1024
  }, (request: IncomingMessage, response: ServerResponse) => {
    const base = new URL(callbackUri);
    const target = request.url && URL.canParse(request.url, base) ? new URL(request.url, base) : undefined;
    if (request.method !== 'GET' || request.headers.host !== base.host || target?.origin !== base.origin ||
        target.pathname !== CALLBACK_PATH || request.headers.forwarded || request.headers['x-forwarded-host']) {
      sendCallback(response, 404, 'Page not found.');
      return;
    }

    const params = target.searchParams;
    if (closed || used || ['state', 'code', 'client_id', 'error'].some((key) => params.getAll(key).length > 1) ||
        !equalState(params.get('state'), state)) {
      sendCallback(response, 400, 'This ChatGPT sign-in request is invalid or has expired.');
      return;
    }

    used = true;
    void onResult(params, callbackUri).then(
      (message) => sendCallback(response, 200, message),
      () => sendCallback(response, 400, 'ChatGPT sign-in could not be completed. Return to FocusReels and try again.')
    ).finally(close);
  });

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(expiry);
    server.close();
  }

  const expiry = setTimeout(close, CALLBACK_TIMEOUT_MS);
  expiry.unref();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    server.on('error', close);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('The ChatGPT callback listener has no port.');
    callbackUri = `http://127.0.0.1:${address.port}${CALLBACK_PATH}`;
  } catch (error) {
    close();
    throw error;
  }

  server.unref();
  return { callbackUri, close, active: () => !closed };
}

export function createChatGptProvider({
  directory,
  fetchImpl = fetch,
  model,
  frontendOrigin,
  now = Date.now
}: Options) {
  const router = new Hono();
  const credentials = credentialStore(directory);
  const responses = responsesClient(fetchImpl, model);
  const analyses = new Set<AbortController>();
  let pending: Awaited<ReturnType<typeof loopbackListener>> | undefined;
  let retryClientId: string | undefined;
  let retryConsent = false;
  let signOutTask: Promise<boolean> | undefined;
  let needsReauthorization = false;
  let message: string | undefined;

  router.use('*', async (context, next) => {
    if (!isLocalChatGptRequest(context.req.raw, frontendOrigin)) {
      return context.json({ message: 'This ChatGPT connection is only available on this computer.' }, 403);
    }
    context.header('Cache-Control', 'no-store');
    await next();
  });

  async function startSignIn(): Promise<string> {
    return credentials.locked(async () => {
      pending?.close();
      const stored = await credentials.read();
      const record = stored ?? { hostId: `urn:uuid:${randomUUID()}` };
      if (!stored) await credentials.write(record);
      const registration = record.registration;
      const selectedClientId = registration?.clientId ?? retryClientId;
      const nonce = randomToken();
      const state = randomToken();
      const verifier = randomToken();

      message = undefined;
      const listener = await loopbackListener(async (params, callbackUri) => {
        try {
          return await credentials.locked(async () => {
            if (!listener.active()) throw new Error('The ChatGPT sign-in was canceled.');
            const current = await credentials.read();
            if (!current || current.registration?.clientId !== registration?.clientId ||
                current.registration?.subject !== registration?.subject) {
              throw new Error('The selected ChatGPT registration changed during sign-in.');
            }
            if (params.has('error')) {
              if (params.get('error') === 'access_denied') {
                retryConsent = true;
                message = 'ChatGPT sign-in was declined.';
                return `${message} Return to FocusReels to continue.`;
              }
              throw new Error('ChatGPT declined this authorization.');
            }

            const callbackClientId = params.get('client_id');
            const clientId = callbackClientId ?? selectedClientId;
            const code = params.get('code');
            if (!code || !issuedClientId(clientId) || (selectedClientId && selectedClientId !== clientId)) {
              throw new Error('The ChatGPT callback did not match this registration.');
            }

            const tokens = await exchangeTokens(fetchImpl, {
              grant_type: 'authorization_code',
              client_id: clientId,
              code,
              code_verifier: verifier,
              redirect_uri: callbackUri
            }, now).catch((error: unknown) => {
              if (error instanceof OAuthError && error.code === 'invalid_grant') retryClientId = clientId;
              throw error;
            });
            if (!tokens.idToken) throw new Error('ChatGPT did not return an ID token.');
            const identity = await verifyIdentity(fetchImpl, tokens.idToken, clientId, now, nonce);
            if (registration && identity.subject !== registration.subject) {
              throw new Error('The ChatGPT account does not match the selected registration.');
            }

            if (!listener.active()) throw new Error('The ChatGPT sign-in was canceled.');
            await credentials.write({ hostId: current.hostId, registration: { clientId, ...identity, tokens } });
            needsReauthorization = false;
            responses.clearModel();
            retryClientId = undefined;
            retryConsent = false;
            message = planGranted(tokens.scopes) ? undefined : NEED_PLAN_PERMISSION;
            return message ? `${message} Return to FocusReels to continue.` : 'ChatGPT is connected. Return to FocusReels.';
          });
        } catch (error) {
          if (pending === listener) message = 'ChatGPT sign-in failed. Try again.';
          throw error;
        } finally {
          if (pending === listener) pending = undefined;
        }
      }, state);
      pending = listener;

      const authorization = new URL(`${ISSUER}/api/accounts/authorize`);
      authorization.search = new URLSearchParams({
        client_id: selectedClientId ?? DYNAMIC_CLIENT,
        ext_agent_host_id: record.hostId,
        response_type: 'code',
        redirect_uri: listener.callbackUri,
        scope: SCOPES,
        resource: RESOURCE,
        state,
        nonce,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256'
      }).toString();
      if (!selectedClientId) authorization.searchParams.set('agent_name_hint', 'FocusReels');
      if (retryConsent || (registration?.tokens && !planGranted(registration.tokens.scopes))) {
        authorization.searchParams.set('prompt', 'consent');
      }
      return authorization.toString();
    });
  }

  async function accessToken(rejected?: string): Promise<string> {
    function check(record: Awaited<ReturnType<typeof credentials.read>>) {
      const registration = record?.registration;
      const tokens = registration?.tokens;
      if (!record || !registration || !tokens) throw new ChatGptError('needs-sign-in', NEED_SIGN_IN);
      if (!planGranted(tokens.scopes)) throw new ChatGptError('needs-sign-in', NEED_PLAN_PERMISSION);
      if (!tokens.accessToken || !tokens.refreshToken) throw new ChatGptError('needs-sign-in', NEED_SIGN_IN);
      return { record, registration, tokens, access: tokens.accessToken, refresh: tokens.refreshToken };
    }

    const current = check(await credentials.load());
    if (current.tokens.expiresAt > now() + REFRESH_WINDOW_MS && current.access !== rejected) return current.access;

    return credentials.locked(async () => {
      const { record, registration, tokens, access, refresh } = check(await credentials.read());
      if (tokens.expiresAt > now() + REFRESH_WINDOW_MS && access !== rejected) return access;

      const next = await exchangeTokens(fetchImpl, {
        grant_type: 'refresh_token',
        client_id: registration.clientId,
        refresh_token: refresh
      }, now, tokens).catch(async (error: unknown) => {
        if (error instanceof OAuthError && error.unusableRefresh) {
          await credentials.write({ ...record, registration: { ...registration, tokens: undefined } });
          responses.clearModel();
          throw new ChatGptError('needs-sign-in', 'The ChatGPT session ended. Sign in again.');
        }
        throw error;
      });

      if (next.idToken) {
        const identity = await verifyIdentity(fetchImpl, next.idToken, registration.clientId, now);
        if (identity.subject !== registration.subject) {
          throw new Error('The renewed ChatGPT identity does not match this registration.');
        }
      }

      await credentials.write({
        ...record,
        registration: { ...registration, tokens: { ...next, idToken: next.idToken ?? tokens.idToken } }
      });
      if (!planGranted(next.scopes)) throw new ChatGptError('needs-sign-in', NEED_PLAN_PERMISSION);
      if (!next.accessToken) throw new ChatGptError('needs-sign-in', NEED_SIGN_IN);
      return next.accessToken;
    });
  }

  function signOut(): Promise<boolean> {
    if (signOutTask) return signOutTask;
    for (const analysis of analyses) analysis.abort();
    signOutTask = credentials.locked(async () => {
      pending?.close();
      pending = undefined;
      retryClientId = undefined;
      retryConsent = false;
      responses.clearModel();
      const record = await credentials.read();
      const registration = record?.registration;
      const tokens = registration?.tokens;
      if (!record || !registration || !tokens) {
        message = undefined;
        return true;
      }

      const revoked = !tokens.refreshToken || await revokeSession(fetchImpl, registration.clientId, tokens.refreshToken);
      await credentials.write({ ...record, registration: { ...registration, tokens: undefined } });
      message = revoked
        ? undefined
        : 'Signed out here. ChatGPT did not confirm remote sign-out. You can disconnect FocusReels in ChatGPT settings.';
      return revoked;
    }).finally(() => { signOutTask = undefined; });
    return signOutTask;
  }

  router.get('/status', async (context) => {
    try {
      const tokens = (await credentials.load())?.registration?.tokens;
      const connected = Boolean(tokens?.accessToken && tokens.refreshToken && planGranted(tokens.scopes) &&
        !signOutTask && !needsReauthorization);
      const status = message ?? (tokens && !planGranted(tokens.scopes) ? NEED_PLAN_PERMISSION : undefined);
      return context.json({ connected, message: status });
    } catch {
      return context.json({ connected: false, message: 'FocusReels could not read the local ChatGPT connection.' }, 500);
    }
  });

  router.post('/start', async (context) => {
    try {
      return context.json({ url: await startSignIn() });
    } catch {
      return context.json({ message: 'FocusReels could not start the local ChatGPT sign-in.' }, 500);
    }
  });

  router.post('/sign-out', async (context) => {
    try {
      await signOut();
      return context.json({ connected: false as const, message });
    } catch {
      return context.json({ message: 'FocusReels could not clear the local ChatGPT connection.' }, 500);
    }
  });

  async function analyze(
    prompt: string,
    responseSchema: Record<string, unknown>,
    frames?: readonly CourseFrame[]
  ): Promise<string> {
    if (signOutTask) throw new ChatGptError('needs-sign-in', NEED_SIGN_IN);
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(ANALYSIS_TIMEOUT_MS)]);
    analyses.add(controller);
    async function request(token: string) {
      signal.throwIfAborted();
      const text = await responses.analyze(token, prompt, responseSchema, signal, frames);
      signal.throwIfAborted();
      return text;
    }
    try {
      const token = await accessToken();
      try {
        return await request(token);
      } catch (error) {
        if (!requiresRefresh(error)) throw error;
        signal.throwIfAborted();
        return await request(await accessToken(token));
      }
    } catch (error) {
      if (controller.signal.aborted) throw new ChatGptError('needs-sign-in', NEED_SIGN_IN);
      if (error instanceof CourseFramesUnsupportedError) throw error;
      const failure = analysisError(error, now);
      if (failure.code === 'needs-sign-in') {
        needsReauthorization = true;
        message = failure.message;
      }
      throw failure;
    } finally {
      analyses.delete(controller);
    }
  }

  return { router, analyze };
}
