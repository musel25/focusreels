import type { StorageAdapter } from '@focusreels/core';

/** Key-value map used by `chrome.storage` for get and set calls. */
export type ChromeStorageItems = Record<string, unknown>;

/**
 * Minimal view of a `chrome.storage` area, such as `chrome.storage.local`.
 *
 * Each method works in two styles:
 * - Promise style: call without a callback, then await the returned promise (MV3).
 * - Callback style: pass a callback, which runs when the call ends.
 *
 * The adapter always passes a callback. It also accepts a returned promise,
 * so it works with both styles.
 */
export interface ChromeStorageAreaLike {
  get(keys: string | string[] | null, callback?: (items: ChromeStorageItems) => void): Promise<ChromeStorageItems> | void;
  set(items: ChromeStorageItems, callback?: () => void): Promise<void> | void;
  remove(keys: string | string[], callback?: () => void): Promise<void> | void;
}

interface ChromeGlobalLike {
  storage?: { local?: ChromeStorageAreaLike };
  runtime?: { lastError?: { message?: string } };
}

/**
 * Creates a `StorageAdapter` over `chrome.storage.local`.
 *
 * Pass `area` in tests or other hosts. When omitted, the adapter uses
 * `globalThis.chrome.storage.local`, which exists in extension contexts.
 * Throws when no area is given and `chrome.storage.local` is not available.
 */
export function createChromeStorageAdapter(area?: ChromeStorageAreaLike): StorageAdapter {
  const target = area ?? resolveChromeLocalArea();
  if (!target) {
    throw new Error(
      'chrome.storage.local is not available. Pass a storage area to createChromeStorageAdapter.'
    );
  }

  return {
    async getItem(key) {
      assertKey(key);
      const items = await callArea<ChromeStorageItems>((done) => target.get(key, done));
      const value = items?.[key];
      return typeof value === 'string' ? value : null;
    },
    async setItem(key, value) {
      assertKey(key);
      if (typeof value !== 'string') {
        throw new TypeError('Storage value must be a string.');
      }
      await callArea<void>((done) => target.set({ [key]: value }, done));
    },
    async removeItem(key) {
      assertKey(key);
      await callArea<void>((done) => target.remove(key, done));
    }
  };
}

function assertKey(key: unknown): asserts key is string {
  if (typeof key !== 'string' || key.length === 0) {
    throw new TypeError('Storage key must be a non-empty string.');
  }
}

/**
 * Runs one storage call and resolves with its result.
 * Settles once: the first of the callback or the returned promise wins.
 */
function callArea<T>(run: (done: (value?: T) => void) => Promise<T> | void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;

    const succeed = (value: T): void => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    const fail = (error: unknown): void => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    };

    const done = (value?: T): void => {
      const lastError = readLastError();
      if (lastError !== undefined) {
        fail(new Error(lastError));
        return;
      }
      succeed(value as T);
    };

    let returned: Promise<T> | void;
    try {
      returned = run(done);
    } catch (error) {
      fail(error);
      return;
    }
    if (isPromiseLike(returned)) {
      returned.then(succeed, fail);
    }
  });
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return typeof value === 'object' && value !== null && typeof (value as PromiseLike<T>).then === 'function';
}

function readLastError(): string | undefined {
  const lastError = getChromeGlobal()?.runtime?.lastError;
  if (lastError === undefined) {
    return undefined;
  }
  return lastError.message || 'Unknown chrome.storage error.';
}

function resolveChromeLocalArea(): ChromeStorageAreaLike | undefined {
  return getChromeGlobal()?.storage?.local;
}

function getChromeGlobal(): ChromeGlobalLike | undefined {
  try {
    return (globalThis as unknown as { chrome?: ChromeGlobalLike }).chrome;
  } catch {
    return undefined;
  }
}
