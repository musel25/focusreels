import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ISSUER, issuedClientId, object, string, type TokenSet } from './protocol';

interface Registration {
  clientId: string;
  issuer: string;
  subject: string;
  email?: string;
  tokens?: TokenSet;
}

export interface CredentialRecord {
  hostId: string;
  registration?: Registration;
}

function fileError(error: unknown, code: string): boolean {
  return object(error).code === code;
}

function lockBusy(error: unknown): boolean {
  return fileError(error, 'EEXIST') || fileError(error, 'ENOTEMPTY');
}

function checkOwner(info: { uid: number; mode: number }): void {
  if (typeof process.getuid === 'function' &&
      (info.uid !== process.getuid() || (info.mode & 0o077) !== 0)) {
    throw new Error('ChatGPT credentials require owner-only permissions.');
  }
}

function readTokens(input: unknown): TokenSet {
  const value = object(input);
  if (typeof value.expiresAt !== 'number' || !Number.isFinite(value.expiresAt) ||
      !Array.isArray(value.scopes) || value.scopes.some((scope) => typeof scope !== 'string')) {
    throw new Error('Invalid ChatGPT token record.');
  }
  return {
    accessToken: string(value.accessToken),
    refreshToken: string(value.refreshToken),
    idToken: string(value.idToken),
    expiresAt: value.expiresAt,
    scopes: value.scopes as string[]
  };
}

export function credentialStore(location: string) {
  const directory = resolve(location);
  const file = join(directory, 'credentials.json');
  const lock = join(directory, '.credentials.lock');

  async function ensureDirectory(): Promise<void> {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const info = await lstat(directory);
    if (!info.isDirectory()) throw new Error('The ChatGPT credential path must be a directory.');
    checkOwner(info);
  }

  async function read(): Promise<CredentialRecord | undefined> {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW).catch((error: unknown) => {
      if (fileError(error, 'ENOENT')) return undefined;
      throw error;
    });
    if (!handle) return undefined;

    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > 128 * 1024) throw new Error('Invalid ChatGPT credential file.');
      checkOwner(info);
      const stored = object(JSON.parse(await handle.readFile('utf8')));
      const hostId = string(stored.hostId);
      if (!hostId?.startsWith('urn:uuid:')) throw new Error('Invalid ChatGPT host ID.');
      if (stored.registration === undefined) return { hostId };

      const { clientId, issuer, subject, email, tokens } = object(stored.registration);
      if (!issuedClientId(clientId) || issuer !== ISSUER || typeof subject !== 'string' || !subject) {
        throw new Error('Invalid ChatGPT registration.');
      }
      return {
        hostId,
        registration: {
          clientId,
          issuer,
          subject,
          email: string(email),
          tokens: tokens === undefined ? undefined : readTokens(tokens)
        }
      };
    } finally {
      await handle.close();
    }
  }

  async function write(record: CredentialRecord): Promise<void> {
    const temporary = join(directory, `.credentials-${randomUUID()}.tmp`);
    const handle = await open(temporary, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(JSON.stringify(record));
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, file);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  async function locked<T>(operation: () => Promise<T>): Promise<T> {
    await ensureDirectory();
    const owner = `${process.pid}-${randomUUID()}`;
    const candidate = join(directory, `.lock-${owner}`);
    await mkdir(candidate, { mode: 0o700 });

    try {
      await writeFile(join(candidate, owner), '', { mode: 0o600, flag: 'wx' });
      const deadline = performance.now() + 25_000;
      for (;;) {
        try {
          // A nonempty directory can replace an empty lock but never another owner.
          await rename(candidate, lock);
          break;
        } catch (error) {
          if (!lockBusy(error)) throw error;
          await clearAbandonedLock();
        }
        if (performance.now() >= deadline) throw new Error('The ChatGPT credential file is in use.');
        await delay(50);
      }
      try {
        return await operation();
      } finally {
        await releaseLock(owner);
      }
    } finally {
      await rm(candidate, { force: true, recursive: true });
    }
  }

  async function releaseLock(owner: string): Promise<void> {
    await unlink(join(lock, owner)).catch((error: unknown) => {
      if (!fileError(error, 'ENOENT')) throw error;
    });
    await rmdir(lock).catch((error: unknown) => {
      if (!fileError(error, 'ENOENT') && !lockBusy(error)) throw error;
    });
  }

  async function clearAbandonedLock(): Promise<void> {
    const owners = await readdir(lock).catch((error: unknown) => {
      if (fileError(error, 'ENOENT')) return [];
      throw error;
    });
    const owner = owners[0];
    const match = owner && /^(\d+)-[0-9a-f-]{36}$/.exec(owner);
    if (owners.length !== 1 || !owner || !match) return;

    try {
      process.kill(Number(match[1]), 0);
    } catch (error) {
      if (fileError(error, 'ESRCH')) await releaseLock(owner);
    }
  }

  async function load(): Promise<CredentialRecord | undefined> {
    await ensureDirectory();
    return read();
  }

  return { locked, load, read, write };
}
