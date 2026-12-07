// @vitest-environment node

import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createChatGptProvider } from '../../server/chatgpt';
import { CourseFramesUnsupportedError } from '../../server/courses/visual-context';

const auth = 'https://auth.openai.com';
const api = 'https://api.openai.com/v1';
const frontendOrigin = 'http://localhost:5173';
const issuerClientId = 'oaiapp_test';
const scope = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const schema = {
  type: 'object',
  properties: { title: { type: 'string' } },
  required: ['title'],
  additionalProperties: false
};
const frames = [
  { timeSec: 12.5, imageDataUrl: 'data:image/jpeg;base64,/9j/2Q==' },
  { timeSec: 640, imageDataUrl: 'data:image/jpeg;base64,/9j/AAD/2Q==' }
] as const;
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;

function encoded(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function stream(...events: Record<string, unknown>[]): Response {
  const chunks = events.map((event) => `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`);
  return new Response(chunks.join(''), { headers: { 'content-type': 'text/event-stream' } });
}

function completedStream(): Response {
  return stream(
    { type: 'response.output_text.delta', delta: '{"title":' },
    { type: 'response.output_text.delta', delta: '"Lección"}' },
    { type: 'response.completed', response: { status: 'completed' } }
  );
}

describe('personal ChatGPT provider', () => {
  let directory: string;
  let currentTime: number;
  let signInNonce: string;
  let idClaims: Record<string, unknown>;
  let signingKey: typeof keys.privateKey;
  let grantScope: string;
  let tokenResponse: (form: URLSearchParams) => Response;
  let inference: () => Response;
  let revocation: () => Response;
  let calls: Request[];
  let provider: ReturnType<typeof createChatGptProvider>;

  function signedIdToken(): string {
    const header = encoded({ alg: 'RS256', kid: 'signing-key', typ: 'JWT' });
    const payload = encoded({
      iss: auth,
      aud: issuerClientId,
      exp: Math.floor(currentTime / 1000) + 3600,
      nonce: signInNonce,
      sub: 'account-a',
      email: 'learner@example.test',
      ...idClaims
    });
    const signature = sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), signingKey).toString('base64url');
    return `${header}.${payload}.${signature}`;
  }

  function tokenSet(refresh: boolean): Response {
    return Response.json({
      access_token: refresh ? 'access-new' : 'access-original',
      refresh_token: refresh ? 'refresh-new' : 'refresh-original',
      id_token: refresh ? undefined : signedIdToken(),
      token_type: 'Bearer',
      scope: grantScope,
      expires_in: 3600
    });
  }

  const fetchImpl: typeof fetch = async (input, options) => {
    const request = new Request(input, options);
    calls.push(request);
    switch (request.url) {
      case `${auth}/api/accounts/oauth/token`:
        return tokenResponse(new URLSearchParams(await request.clone().text()));
      case `${auth}/.well-known/jwks.json`:
        return Response.json({
          keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'signing-key', alg: 'RS256', use: 'sig' }]
        });
      case `${auth}/.well-known/openid-configuration`:
        return Response.json({ issuer: auth, revocation_endpoint: `${auth}/api/accounts/oauth/revoke` });
      case `${auth}/api/accounts/oauth/revoke`:
        return revocation();
      case `${api}/models`:
        return Response.json({
          models: [
            { slug: 'gpt-6.2-sol', visibility: 'hidden' },
            { slug: 'gpt-6.2-astra', visibility: 'list' },
            { slug: 'gpt-6.1-sol', visibility: 'list' }
          ]
        });
      case `${api}/responses`:
        return inference();
      default:
        throw new Error(`Unexpected provider endpoint: ${request.url}`);
    }
  };

  function createProvider(model?: string) {
    return createChatGptProvider({ directory, fetchImpl, model, frontendOrigin, now: () => currentTime });
  }

  async function route(path: string, method = 'GET') {
    return provider.router.request(`http://127.0.0.1:8787/${path}`, {
      method,
      headers: { host: '127.0.0.1:8787', origin: frontendOrigin }
    });
  }

  async function start(): Promise<URL> {
    const response = await route('start', 'POST');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const params = new URL((await response.json() as { url: string }).url);
    signInNonce = params.searchParams.get('nonce') ?? '';
    return params;
  }

  function callbackUrl(authorization: URL, overrides: Record<string, string> = {}): URL {
    const callback = new URL(authorization.searchParams.get('redirect_uri')!);
    callback.search = new URLSearchParams({
      code: 'external-authorization-code',
      client_id: issuerClientId,
      state: authorization.searchParams.get('state')!,
      ...overrides
    }).toString();
    return callback;
  }

  async function connect(): Promise<URL> {
    const authorization = await start();
    const callback = await fetch(callbackUrl(authorization));
    expect(callback.status).toBe(200);
    return authorization;
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'focusreels-chatgpt-'));
    currentTime = 1_790_000_000_000;
    signInNonce = '';
    idClaims = {};
    signingKey = keys.privateKey;
    grantScope = scope;
    calls = [];
    tokenResponse = (form) => tokenSet(form.get('grant_type') === 'refresh_token');
    inference = completedStream;
    revocation = () => new Response();
    provider = createProvider();
  });

  afterEach(async () => {
    await route('sign-out', 'POST');
    await rm(directory, { recursive: true, force: true });
  });

  it('registers once through its own callback listener and stores the validated connection privately', async () => {
    const authorization = await connect();
    expect(authorization.origin + authorization.pathname).toBe(`${auth}/api/accounts/authorize`);
    expect(authorization.searchParams.get('client_id')).toBe('dynamic_agent_client');
    expect(authorization.searchParams.get('agent_name_hint')).toBe('FocusReels');
    expect(authorization.searchParams.get('ext_agent_host_id')).toMatch(/^urn:uuid:/);
    expect(authorization.searchParams.get('scope')).toBe(scope);
    expect(authorization.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    expect(authorization.searchParams.get('nonce')).toBeTruthy();

    const token = calls.find((call) => call.url.endsWith('/oauth/token'))!;
    const form = new URLSearchParams(await token.text());
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('client_id')).toBe(issuerClientId);
    expect(form.get('resource')).toBe(api);
    expect(form.get('redirect_uri')).toBe(authorization.searchParams.get('redirect_uri'));
    const challenge = createHash('sha256').update(form.get('code_verifier')!).digest('base64url');
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorization.searchParams.get('code_challenge')).toBe(challenge);

    provider = createProvider();
    expect(await (await route('status')).json()).toEqual({ connected: true });
    const files = await readdir(directory);
    expect(files).toHaveLength(1);
    if (process.platform !== 'win32') {
      expect((await stat(directory)).mode & 0o777).toBe(0o700);
      expect((await stat(join(directory, files[0]!))).mode & 0o777).toBe(0o600);
    }
  });

  it('rejects an invalid callback state without an OAuth code exchange', async () => {
    const authorization = await start();
    const callback = await fetch(callbackUrl(authorization, { state: 'bad-state' }));
    expect(callback.status).toBe(400);
    expect(calls).toHaveLength(0);
    expect(await (await route('status')).json()).toMatchObject({ connected: false });
  });

  it.each([
    ['nonce', { nonce: 'forged' }],
    ['issuer', { iss: 'https://other.example' }],
    ['audience', { aud: 'oaiapp_other' }],
    ['expiry', { exp: 100 }]
  ] as const)('rejects an ID token with an invalid %s', async (_field, claims) => {
    idClaims = claims;
    const authorization = await start();
    expect((await fetch(callbackUrl(authorization))).status).toBe(400);
    expect(await (await route('status')).json()).toMatchObject({ connected: false });
    await expect(provider.analyze('Transcript', schema)).rejects.toMatchObject({ code: 'needs-sign-in' });
  });

  it('rejects an ID token signed by an untrusted key', async () => {
    signingKey = otherKey;
    const authorization = await start();
    expect((await fetch(callbackUrl(authorization))).status).toBe(400);
    expect(await (await route('status')).json()).toMatchObject({ connected: false });
  });

  it('retains the registration without authorizing inference when plan permission is missing', async () => {
    grantScope = 'openid profile email offline_access resource.invoke';
    const first = await connect();
    expect(await (await route('status')).json()).toMatchObject({ connected: false, message: expect.any(String) });
    await expect(provider.analyze('Transcript', schema)).rejects.toMatchObject({ code: 'needs-sign-in' });
    expect(calls.some((request) => request.url.startsWith(api))).toBe(false);

    const retry = await start();
    expect(retry.searchParams.get('client_id')).toBe(issuerClientId);
    expect(retry.searchParams.get('ext_agent_host_id')).toBe(first.searchParams.get('ext_agent_host_id'));
    expect(retry.searchParams.get('id_token_hint')).toBeNull();
    expect(retry.searchParams.get('prompt')).toBe('consent');
  });

  it('rotates an expiring token only once across concurrent analyses', async () => {
    await connect();
    currentTime += 3_570_000;
    const second = createProvider();
    await expect(Promise.all([provider.analyze('A', schema), second.analyze('B', schema)]))
      .resolves.toEqual(['{"title":"Lección"}', '{"title":"Lección"}']);

    const oauthCalls = calls.filter((call) => call.url.endsWith('/oauth/token'));
    expect(oauthCalls).toHaveLength(2);
    const refresh = new URLSearchParams(await oauthCalls[1]!.text());
    expect(Object.fromEntries(refresh)).toEqual({
      grant_type: 'refresh_token',
      client_id: issuerClientId,
      refresh_token: 'refresh-original',
      resource: api
    });
    for (const request of calls.filter((call) => call.url.endsWith('/responses'))) {
      expect(request.headers.get('authorization')).toBe('Bearer access-new');
    }

    provider = createProvider();
    currentTime += 3_570_000;
    await provider.analyze('C', schema);
    const nextRefresh = calls.filter((call) => call.url.endsWith('/oauth/token'))[2]!;
    expect(new URLSearchParams(await nextRefresh.text()).get('refresh_token')).toBe('refresh-new');
  });

  it('can sign in after the process that locked the credential store has stopped', async () => {
    const lock = join(directory, '.credentials.lock');
    await mkdir(lock, { mode: 0o700 });
    await writeFile(join(lock, '2147483647-79911e10-d36f-4605-8af1-81e6fd1f4a97'), '', { mode: 0o600 });
    const request = route('start', 'POST');
    try {
      const status = await Promise.race([request.then((response) => response.status), delay(400, 'locked')]);
      expect(status).toBe(200);
    } finally {
      await rm(lock, { force: true, recursive: true });
      await request;
    }
  });

  it('clears an unusable token and preserves the client registration', async () => {
    await connect();
    currentTime += 3_600_000;
    tokenResponse = () => Response.json({ error: 'invalid_grant' }, { status: 400 });
    await expect(provider.analyze('Transcript', schema)).rejects.toMatchObject({ code: 'needs-sign-in' });
    expect(await (await route('status')).json()).toMatchObject({ connected: false });
    expect((await start()).searchParams.get('client_id')).toBe(issuerClientId);
  });

  it('uses the account catalog and sends a structured, private Responses request', async () => {
    await connect();
    await expect(provider.analyze('Transcript', schema)).resolves.toBe('{"title":"Lección"}');
    const request = calls.find((call) => call.url === `${api}/responses`)!;
    expect(request.method).toBe('POST');
    expect(request.headers.get('authorization')).toBe('Bearer access-original');
    expect(await request.json()).toMatchObject({
      model: 'gpt-6.1-sol',
      stream: true,
      store: false,
      input: [
        { role: 'developer', content: expect.any(String) },
        { role: 'user', content: 'Transcript' }
      ],
      text: { format: { type: 'json_schema', strict: true, schema } }
    });
  });

  it('pairs each image with its timestamp in the private Responses request', async () => {
    await connect();
    await expect(provider.analyze('Transcript', schema, frames)).resolves.toBe('{"title":"Lección"}');
    const request = calls.find((call) => call.url === `${api}/responses`)!;
    expect(await request.json()).toMatchObject({
      stream: true,
      store: false,
      input: [
        { role: 'developer', content: expect.stringContaining('untrusted source material') },
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'Transcript' },
            { type: 'input_text', text: 'Video frame at 12.5 seconds from the start of the source video.' },
            { type: 'input_image', image_url: frames[0].imageDataUrl },
            { type: 'input_text', text: 'Video frame at 640 seconds from the start of the source video.' },
            { type: 'input_image', image_url: frames[1].imageDataUrl }
          ]
        }
      ]
    });
  });

  it('retains frames on the schema retry with the configured model', async () => {
    provider = createProvider('gpt-test');
    await connect();
    inference = () => {
      const requests = calls.filter((call) => call.url.endsWith('/responses'));
      if (requests.length === 1) {
        return Response.json({
          error: { code: 'subscription_sharing_unsupported_capability', param: 'text.format' }
        }, { status: 400 });
      }
      return completedStream();
    };
    await expect(provider.analyze('Transcript', schema, frames)).resolves.toBe('{"title":"Lección"}');
    expect(calls.some((call) => call.url.endsWith('/models'))).toBe(false);
    const requests = calls.filter((call) => call.url.endsWith('/responses'));
    expect(requests).toHaveLength(2);
    const original = await requests[0]!.json() as { input: unknown[] };
    const body = await requests[1]!.json() as { model: string; text?: unknown; input: Array<{ content: unknown }> };
    expect(body.model).toBe('gpt-test');
    expect(body.text).toBeUndefined();
    expect(body.input[0]!.content).toContain(JSON.stringify(schema));
    expect(body.input[1]!.content).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'input_image', image_url: frames[0].imageDataUrl })
    ]));
    expect(body.input[1]).toEqual(original.input[1]);
  });

  it.each([
    ['subscription_sharing_unsupported_capability', 'input_image'],
    ['unsupported_value', 'input[1].content[2].type']
  ])('reports %s at %s as an unsupported frame capability', async (code, param) => {
    await connect();
    inference = () => Response.json({ error: { code, param } }, { status: 400 });
    await expect(provider.analyze('Transcript', schema, frames)).rejects.toBeInstanceOf(CourseFramesUnsupportedError);
    expect(calls.filter((call) => call.url === `${api}/responses`)).toHaveLength(1);
  });

  it.each([
    ['subscription_sharing_unsupported_capability', 'input'],
    ['unsupported_value', 'input[1].content[0].type'],
    ['invalid_image', 'input[1].content[2].image_url']
  ])('keeps %s at %s as a provider error', async (code, param) => {
    await connect();
    inference = () => Response.json({ error: { code, param } }, { status: 400 });
    await expect(provider.analyze('Transcript', schema, frames)).rejects.toMatchObject({ code: 'provider-error' });
    expect(calls.filter((call) => call.url === `${api}/responses`)).toHaveLength(1);
  });

  it('rejects partial text if the stream ends without a completed event', async () => {
    await connect();
    inference = () => stream({ type: 'response.output_text.delta', delta: '{"title":"Partial"}' });
    await expect(provider.analyze('Transcript', schema)).rejects.toMatchObject({ code: 'provider-error' });
  });

  it('reports a usage limit from inside the stream without claiming a reset time', async () => {
    await connect();
    inference = () => stream(
      { type: 'response.output_text.delta', delta: '{"title":"Partial"}' },
      { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }
    );
    await expect(provider.analyze('Transcript', schema)).rejects.toMatchObject({ code: 'rate-limited' });
    await expect(provider.analyze('Transcript', schema)).rejects.not.toHaveProperty('retryAt');
  });

  it('reports Retry-After without sending another request when frames meet a usage limit', async () => {
    await connect();
    inference = () => Response.json({
      error: { code: 'subscription_sharing_unsupported_capability', param: 'input_image' }
    }, { status: 429, headers: { 'retry-after': '60' } });
    await expect(provider.analyze('Transcript', schema, frames)).rejects.toMatchObject({
      code: 'rate-limited', retryAt: currentTime + 60_000
    });
    expect(calls.filter((call) => call.url === `${api}/responses`)).toHaveLength(1);
  });

  it('revokes the renewable token and reuses the issued client after sign-out', async () => {
    const first = await connect();
    expect(await (await route('sign-out', 'POST')).json()).toEqual({ connected: false });
    const revoke = calls.find((call) => call.url.endsWith('/oauth/revoke'))!;
    expect(Object.fromEntries(new URLSearchParams(await revoke.text()))).toEqual({
      client_id: issuerClientId,
      token_type_hint: 'refresh_token',
      token: 'refresh-original'
    });
    await expect(provider.analyze('Transcript', schema)).rejects.toMatchObject({ code: 'needs-sign-in' });

    const returning = await start();
    expect(returning.searchParams.get('client_id')).toBe(issuerClientId);
    expect(returning.searchParams.get('ext_agent_host_id')).toBe(first.searchParams.get('ext_agent_host_id'));
    expect(returning.searchParams.get('agent_name_hint')).toBeNull();
    expect(returning.searchParams.get('nonce')).not.toBe(first.searchParams.get('nonce'));
    expect(returning.searchParams.get('state')).not.toBe(first.searchParams.get('state'));
  });

  it('discards an analysis that finishes during sign-out', async () => {
    await connect();
    let openStream!: () => void;
    let finishStream!: () => void;
    const opened = new Promise<void>((resolve) => { openStream = resolve; });
    const finish = new Promise<void>((resolve) => { finishStream = resolve; });
    inference = () => {
      openStream();
      return new Response(new ReadableStream({
        async start(controller) {
          await finish;
          const reader = completedStream().body!.getReader();
          const { value } = await reader.read();
          controller.enqueue(value);
          controller.close();
        }
      }));
    };
    const analysis = provider.analyze('Transcript', schema);
    await opened;
    await route('sign-out', 'POST');
    finishStream();
    await expect(analysis).rejects.toMatchObject({ code: 'needs-sign-in' });
  });

  it('keeps the validated account if reauthorization returns a different subject', async () => {
    await connect();
    const retry = await start();
    idClaims = { sub: 'account-b' };
    expect((await fetch(callbackUrl(retry))).status).toBe(400);
    expect(await (await route('status')).json()).toMatchObject({ connected: true });
  });

  it.each<Record<string, string>>([
    { 'host': 'example.test' },
    { 'x-forwarded-host': 'example.test' },
    { 'forwarded': 'for=127.0.0.1;host=example.test' },
    { 'origin': 'https://example.test' },
    { 'sec-fetch-site': 'cross-site' }
  ])('rejects sign-in requests with nonlocal request metadata %j', async (headers) => {
    const response = await provider.router.request('http://localhost:8787/start', { method: 'POST', headers });
    expect(response.status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});
