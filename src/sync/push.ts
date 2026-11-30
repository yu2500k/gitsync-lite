import { GitHubError } from '../core/errors';
import type { GitHubApi, TreeChange } from '../github/api';
import { writeConflictCopy } from './conflict';
import { snapshotLocal } from './local';
import type { SnapshotEntry } from './local';
import { fetchRemoteFiles } from './remote';
import type { RemoteFile } from './remote';
import { SYNC_STATE_VERSION } from './state';
import type { FileState, FsApi, Logger, SyncState } from './types';

export interface PushDeps {
  api: GitHubApi;
  fs: FsApi;
  state: SyncState;
  now: number;
  deviceName: string;
  isSyncable: (path: string) => boolean;
  backup?: (path: string, data: Uint8Array) => Promise<void>;
  log?: Logger;
  conflictCopies?: boolean;
  maxAttempts?: number;
}

export interface PushResult {
  state: SyncState;
  headCommit: string | null;
  pushed: number;
  deleted: number;
  conflicts: number;
  noChanges: boolean;
}

/**
 * Push engine.
 *
 * - Only files whose content differs from the last synced state are uploaded.
 * - Deletions are only applied to files this device previously synced.
 * - If the branch moved while we were preparing the commit, the whole plan is
 *   recomputed against the new head (up to `maxAttempts` times).
 * - On a real conflict the local version wins (the user pressed save) and the
 *   remote version is preserved as a `*.conflict-*` file.
 */
export async function push(deps: PushDeps): Promise<PushResult> {
  const maxAttempts = deps.maxAttempts ?? 4;
  const preserved = new Map<string, string>();

  for (let attempt = 1; ; attempt++) {
    try {
      return await pushOnce(deps, preserved);
    } catch (error) {
      const retryable =
        error instanceof GitHubError && (error.status === 422 || error.status === 409);
      if (retryable && attempt < maxAttempts) {
        deps.log?.(
          'info',
          `ブランチが他の端末で更新されていたため再試行します (${attempt}/${maxAttempts})`,
        );
        await sleep(Math.min(2000, 300 * 2 ** (attempt - 1)));
        continue;
      }
      throw error;
    }
  }
}

async function pushOnce(
  deps: PushDeps,
  preserved: Map<string, string>,
): Promise<PushResult> {
  const { api, fs, state, now, deviceName, isSyncable, log } = deps;

  const head = await api.getHead();
  const remote = head
    ? await fetchRemoteFiles(api, head.tree)
    : new Map<string, RemoteFile>();
  const remoteShas = new Set<string>();
  for (const file of remote.values()) remoteShas.add(file.sha);

  const snapshot = await snapshotLocal(fs, state, isSyncable);
  const nextFiles: Record<string, FileState> = {};
  for (const [path, entry] of snapshot) {
    nextFiles[path] = { sha: entry.sha, size: entry.size, mtime: entry.mtime };
  }

  const changes: TreeChange[] = [];
  const blobCache = new Set<string>();
  let pushed = 0;
  let deleted = 0;
  let conflicts = 0;

  for (const [path, local] of snapshot) {
    const base = state.files[path];
    if (base && base.sha === local.sha) continue;

    const remoteFile = remote.get(path);
    if (remoteFile && remoteFile.sha === local.sha) continue;

    if (remoteFile) {
      if (!base) {
        const copied =
          deps.conflictCopies === false
            ? null
            : await preserveRemote(deps, path, remoteFile, preserved);
        conflicts++;
        log?.(
          'conflict',
          copied
            ? `同じパスがリモートにも存在したため、リモート版を ${copied} に保存 (${path})`
            : `同じパスがリモートにも存在したため、ローカル版で上書き (${path})`,
        );
      } else if (remoteFile.sha !== base.sha) {
        const copied =
          deps.conflictCopies === false
            ? null
            : await preserveRemote(deps, path, remoteFile, preserved);
        conflicts++;
        log?.(
          'conflict',
          copied
            ? `リモートも更新されていたため、リモート版を ${copied} に保存しローカル版を採用 (${path})`
            : `リモートも更新されていたため、ローカル版で上書き (${path})`,
        );
      }
    } else if (base) {
      conflicts++;
      log?.('conflict', `リモートで削除されていたファイルをローカル版で復元: ${path}`);
    }

    await ensureBlob(api, fs, local, remoteShas, blobCache);
    changes.push({ path, mode: '100644', type: 'blob', sha: local.sha });
    pushed++;
  }

  for (const path of Object.keys(state.files).sort()) {
    if (!isSyncable(path)) continue;
    if (snapshot.has(path)) continue;

    const base = state.files[path];
    const remoteFile = remote.get(path);
    if (!remoteFile) continue;

    if (remoteFile.sha === base.sha) {
      changes.push({ path, mode: '100644', type: 'blob', sha: null });
      deleted++;
      continue;
    }

    // The remote edited a file we deleted locally. Preserve the remote content
    // as a conflict copy before deleting it from the branch, unless conflict
    // copies are disabled (config sync).
    const copied =
      deps.conflictCopies === false
        ? null
        : await preserveRemote(deps, path, remoteFile, preserved);
    conflicts++;
    log?.(
      'conflict',
      copied
        ? `ローカルで削除済みのファイルがリモートで更新されていたため、リモート版を ${copied} に保存して削除 (${path})`
        : `ローカルで削除済みのファイルがリモートで更新されていたため、リモート版を破棄して削除 (${path})`,
    );
    changes.push({ path, mode: '100644', type: 'blob', sha: null });
    deleted++;
  }

  const baseState: SyncState = {
    version: SYNC_STATE_VERSION,
    lastSync: now,
    commit: head ? head.commit : state.commit,
    files: nextFiles,
    journal: state.journal,
  };

  if (changes.length === 0) {
    return {
      state: baseState,
      headCommit: head ? head.commit : null,
      pushed: 0,
      deleted: 0,
      conflicts,
      noChanges: true,
    };
  }

  const tree = await api.createTree(head ? head.tree : null, changes);
  const message = buildCommitMessage(deviceName, pushed, deleted);
  const commit = await api.createCommit(message, tree, head ? [head.commit] : []);

  if (head) {
    await api.updateRef(commit, false);
  } else {
    await api.createRef(commit);
  }

  return {
    state: { ...baseState, commit },
    headCommit: commit,
    pushed,
    deleted,
    conflicts,
    noChanges: false,
  };
}

async function ensureBlob(
  api: GitHubApi,
  fs: FsApi,
  local: SnapshotEntry,
  remoteShas: Set<string>,
  cache: Set<string>,
): Promise<void> {
  if (cache.has(local.sha) || remoteShas.has(local.sha)) {
    cache.add(local.sha);
    return;
  }
  const bytes = await fs.read(local.path);
  const created = await api.createBlob(bytes);
  if (created !== local.sha) {
    throw new Error(
      `Blob の検証に失敗しました: ${local.path} (expected ${local.sha}, got ${created})`,
    );
  }
  cache.add(local.sha);
  remoteShas.add(local.sha);
}

async function preserveRemote(
  deps: PushDeps,
  path: string,
  remoteFile: RemoteFile,
  preserved: Map<string, string>,
): Promise<string> {
  const key = `${path}\u0000${remoteFile.sha}`;
  const cached = preserved.get(key);
  if (cached) return cached;

  const bytes = await deps.api.getBlob(remoteFile.sha);
  const conflictPath = await writeConflictCopy(
    deps.fs,
    path,
    bytes,
    deps.deviceName,
    deps.now,
  );
  preserved.set(key, conflictPath);
  return conflictPath;
}

function buildCommitMessage(
  deviceName: string,
  updated: number,
  deleted: number,
): string {
  return `Sync from ${deviceName} (${updated} updated, ${deleted} deleted)`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
