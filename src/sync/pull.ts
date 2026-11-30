import { gitBlobSha1 } from '../core/sha1';
import { normalizePath } from '../core/path';
import { GitHubError } from '../core/errors';
import type { GitHubApi, HeadRef } from '../github/api';
import { writeConflictCopy } from './conflict';
import { fetchRemoteFiles } from './remote';
import type { RemoteFile } from './remote';
import { SYNC_STATE_VERSION } from './state';
import { sameStat } from './types';
import type { FileState, FsApi, LocalFile, Logger, SyncState } from './types';

export interface PullDeps {
  api: GitHubApi;
  fs: FsApi;
  state: SyncState;
  now: number;
  deviceName: string;
  isSyncable: (path: string) => boolean;
  backup?: (path: string, data: Uint8Array) => Promise<void>;
  log?: Logger;
  /** When false, conflicts overwrite the local file without creating a copy. */
  conflictCopies?: boolean;
}

export interface PullResult {
  state: SyncState;
  headCommit: string | null;
  downloaded: number;
  deleted: number;
  conflicts: number;
  /** Local edits/deletions that still need a push. */
  localChanges: number;
  remoteEmpty: boolean;
}

interface LocalCheck {
  exists: boolean;
  modified: boolean;
  sha: string | null;
  stat: LocalFile | null;
}

/**
 * Pull engine.
 *
 * Rules:
 * - Remote-only files are downloaded.
 * - Files untouched locally since the last sync are updated or cleaned.
 * - Local edits that do not collide with remote edits are preserved for push.
 * - On a real conflict the remote version becomes the main file and the local
 *   version is preserved as a `*.conflict-*` copy.
 */
export async function pull(deps: PullDeps): Promise<PullResult> {
  const { api, fs, state, now, deviceName, isSyncable, backup, log } = deps;

  let head: HeadRef | null = null;
  try {
    head = await api.getHead();
  } catch (error) {
    if (!(error instanceof GitHubError && error.status === 404)) throw error;
  }

  if (!head) {
    // A 404 from the ref endpoint can also mean the repository itself is
    // missing; make sure we do not silently treat a typo as an empty repo.
    try {
      await api.getRepo();
    } catch (error) {
      if (error instanceof GitHubError && error.status === 404) {
        throw new GitHubError(
          404,
          'リポジトリが見つかりません。Owner / Repo の設定を確認してください。',
        );
      }
      throw error;
    }
    return {
      state: { ...state, version: SYNC_STATE_VERSION, lastSync: now },
      headCommit: null,
      downloaded: 0,
      deleted: 0,
      conflicts: 0,
      localChanges: 0,
      remoteEmpty: true,
    };
  }

  const remote = await fetchRemoteFiles(api, head.tree);
  const nextFiles: Record<string, FileState> = {};
  let downloaded = 0;
  let deleted = 0;
  let conflicts = 0;
  let localChanges = 0;

  const seenLower = new Map<string, string>();

  for (const path of [...remote.keys()].sort()) {
    if (!isSyncable(path)) continue;

    // iOS/Windows filesystems are case-insensitive: two remote paths that only
    // differ by case cannot coexist locally.
    const lower = path.toLowerCase();
    const collision = seenLower.get(lower);
    if (collision !== undefined) {
      log?.('info', `大文字小文字が衝突するためスキップ: ${path}（${collision}）`);
      continue;
    }
    seenLower.set(lower, path);

    const remoteFile = remote.get(path) as RemoteFile;
    const base = state.files[path];
    const local = await readLocal(fs, path, base);
    const remoteChanged = !base || base.sha !== remoteFile.sha;

    if (!remoteChanged) {
      // Remote did not move; keep the local version (it may be dirty, or
      // deleted locally) and let push propagate it.
      if (!local.exists) {
        if (base) localChanges++;
        nextFiles[path] = base as FileState;
      } else if (local.modified) {
        // Keep the OLD stat here on purpose: if we recorded the modified
        // file's mtime with the remote sha, the next run would wrongly treat
        // the edited content as unchanged and overwrite it without a conflict.
        localChanges++;
        nextFiles[path] = base as FileState;
      } else {
        nextFiles[path] = local.stat
          ? { sha: (base as FileState).sha, size: local.stat.size, mtime: local.stat.mtime }
          : (base as FileState);
      }
      continue;
    }

    if (!local.exists) {
      if (base) {
        // Deleted locally but changed remotely: remote must not be lost.
        nextFiles[path] = await writeRemote(api, fs, remoteFile);
        downloaded++;
        conflicts++;
        log?.(
          'conflict',
          `ローカルで削除済みだったがリモートで更新されていたため復元: ${path}`,
        );
      } else {
        nextFiles[path] = await writeRemote(api, fs, remoteFile);
        downloaded++;
      }
      continue;
    }

    const locallyModified = !base || local.sha !== base.sha;

    if (!locallyModified) {
      nextFiles[path] = await writeRemote(api, fs, remoteFile);
      downloaded++;
      continue;
    }

    if (local.sha === remoteFile.sha) {
      // Same content written independently on both sides.
      nextFiles[path] = toFileState(remoteFile.sha, await fs.stat(path));
      continue;
    }

    // True conflict (or both sides created the same path): remote wins and the
    // local version is preserved next to the file.
    const localBytes = await fs.read(path);
    if (backup) {
      try {
        await backup(path, localBytes);
      } catch {
        // Backups are best effort.
      }
    }
    let conflictPath: string | null = null;
    if (deps.conflictCopies !== false) {
      conflictPath = await writeConflictCopy(
        fs,
        path,
        localBytes,
        deviceName,
        now,
      );
    }
    nextFiles[path] = await writeRemote(api, fs, remoteFile);
    downloaded++;
    conflicts++;
    log?.(
      'conflict',
      conflictPath
        ? `競合: リモート版を採用し、ローカル版を ${conflictPath} に保存 (${path})`
        : `競合: リモート版で上書きしました（バックアップ済み）: ${path}`,
    );
  }

  // State entries missing from the remote tree = deletions made elsewhere.
  for (const path of Object.keys(state.files).sort()) {
    if (remote.has(path)) continue;
    if (!isSyncable(path)) continue;

    const base = state.files[path];
    const stat = await fs.stat(path);
    if (!stat) continue;

    if (sameStat(stat, base)) {
      await safeRemove(fs, path, backup);
      deleted++;
      continue;
    }

    const bytes = await fs.read(path);
    if (gitBlobSha1(bytes) === base.sha) {
      await safeRemove(fs, path, backup);
      deleted++;
    } else {
      // Local edits beat a remote deletion; forget the state entry so the
      // next push re-creates the file instead of deleting it.
      conflicts++;
      localChanges++;
      log?.(
        'conflict',
        `リモートで削除されていたがローカル変更を保持: ${path}`,
      );
    }
  }

  // Local files that exist neither remotely nor in the state are pending adds
  // (including conflict copies written above). Count them so the UI can show
  // "unsaved changes" right after a startup pull.
  for (const file of await fs.list()) {
    const path = normalizePath(file.path);
    if (!path || !isSyncable(path)) continue;
    if (remote.has(path) || state.files[path]) continue;
    localChanges++;
  }

  return {
    state: {
      version: SYNC_STATE_VERSION,
      lastSync: now,
      commit: head.commit,
      files: nextFiles,
      journal: state.journal,
    },
    headCommit: head.commit,
    downloaded,
    deleted,
    conflicts,
    localChanges,
    remoteEmpty: false,
  };
}

async function readLocal(
  fs: FsApi,
  path: string,
  base: FileState | undefined,
): Promise<LocalCheck> {
  const stat = await fs.stat(path);
  if (!stat) return { exists: false, modified: false, sha: null, stat: null };
  if (base && sameStat(stat, base)) {
    return { exists: true, modified: false, sha: base.sha, stat };
  }
  const sha = gitBlobSha1(await fs.read(path));
  return { exists: true, modified: !base || sha !== base.sha, sha, stat };
}

async function writeRemote(
  api: GitHubApi,
  fs: FsApi,
  remoteFile: RemoteFile,
): Promise<FileState> {
  const bytes = await api.getBlob(remoteFile.sha);
  const actual = gitBlobSha1(bytes);
  if (actual !== remoteFile.sha) {
    throw new Error(
      `Blob の検証に失敗しました: ${remoteFile.path} (expected ${remoteFile.sha}, got ${actual})`,
    );
  }
  const written = await fs.write(remoteFile.path, bytes);
  return { sha: remoteFile.sha, size: written.size, mtime: written.mtime };
}

function toFileState(sha: string, stat: LocalFile | null): FileState {
  return {
    sha,
    size: stat?.size ?? 0,
    mtime: stat?.mtime ?? Date.now(),
  };
}

async function safeRemove(
  fs: FsApi,
  path: string,
  backup?: (path: string, data: Uint8Array) => Promise<void>,
): Promise<void> {
  if (backup) {
    try {
      await backup(path, await fs.read(path));
    } catch {
      // Backups are best effort.
    }
  }
  await fs.remove(path);
}
