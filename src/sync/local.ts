import { gitBlobSha1 } from '../core/sha1';
import { normalizePath } from '../core/path';
import { sameStat } from './types';
import type { FsApi, LocalFile, SyncState } from './types';

export interface SnapshotEntry extends LocalFile {
  sha: string;
}

/** Hash a file as its Git blob id. */
export async function hashFile(fs: FsApi, path: string): Promise<string> {
  return gitBlobSha1(await fs.read(path));
}

/**
 * Snapshot the local vault. Files whose size/mtime still match the last synced
 * state reuse the known sha, so only edited files are read and hashed.
 */
export async function snapshotLocal(
  fs: FsApi,
  state: SyncState,
  isSyncable: (path: string) => boolean,
): Promise<Map<string, SnapshotEntry>> {
  const snapshot = new Map<string, SnapshotEntry>();
  for (const file of await fs.list()) {
    const path = normalizePath(file.path);
    if (!path || !isSyncable(path)) continue;
    const known = state.files[path];
    const sha = known && sameStat(file, known) ? known.sha : await hashFile(fs, path);
    snapshot.set(path, {
      path,
      size: file.size,
      mtime: file.mtime,
      sha,
    });
  }
  return snapshot;
}
