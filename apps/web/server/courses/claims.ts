import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function fileError(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === code;
}

function claimBusy(error: unknown): boolean {
  return fileError(error, 'EEXIST') || fileError(error, 'ENOTEMPTY');
}

async function removeEmptyClaim(path: string) {
  await rmdir(path).catch((error: unknown) => {
    if (!fileError(error, 'ENOENT') && !claimBusy(error)) throw error;
  });
}

async function releaseClaim(path: string, owner: string) {
  await unlink(join(path, owner)).catch((error: unknown) => {
    if (!fileError(error, 'ENOENT')) throw error;
  });
  await removeEmptyClaim(path);
}

async function clearAbandonedClaim(path: string): Promise<boolean> {
  const owners = await readdir(path).catch((error: unknown) => {
    if (fileError(error, 'ENOENT')) return [];
    throw error;
  });
  if (owners.length === 0) {
    await removeEmptyClaim(path);
    return true;
  }
  const owner = owners[0];
  const pid = owner && /^([1-9]\d*)-[0-9a-f-]{36}$/.exec(owner)?.[1];
  if (owners.length !== 1 || !owner || !pid) return false;
  try {
    process.kill(Number(pid), 0);
    return false;
  } catch (error) {
    if (!fileError(error, 'ESRCH')) return false;
    await releaseClaim(path, owner);
    return true;
  }
}

export async function claimJob(directory: string, id: string): Promise<(() => Promise<void>) | undefined> {
  const path = join(directory, `${id}.lock`);
  if (!await clearAbandonedClaim(path)) return undefined;
  const owner = `${process.pid}-${randomUUID()}`;
  const candidate = join(directory, `.${id}.${owner}.claim`);

  await mkdir(candidate, { mode: 0o700 });
  try {
    await writeFile(join(candidate, owner), '', { mode: 0o600, flag: 'wx' });
    try {
      // Publish a nonempty directory atomically. Rename cannot replace another owner's marker.
      await rename(candidate, path);
    } catch (error) {
      if (claimBusy(error)) return undefined;
      throw error;
    }
    return () => releaseClaim(path, owner);
  } finally {
    await rm(candidate, { force: true, recursive: true });
  }
}
