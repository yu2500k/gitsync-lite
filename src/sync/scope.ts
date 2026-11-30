import type { ConfigSyncMode } from '../settings';
import { isConfigPath } from './configScope';
import type { PullResult } from './pull';
import type { PushResult } from './push';
import type { FileState, SyncState } from './types';

export interface ScopedState {
  vault: SyncState;
  config: SyncState;
}

/**
 * Split the sync state into the vault scope (everything outside `.obsidian`)
 * and the config scope (`.obsidian/**`, filtered by the current mode).
 *
 * Entries that the current mode no longer covers are dropped: they stop being
 * synced on this device without being deleted from the remote.
 */
export function splitStateByScope(
  state: SyncState,
  mode: ConfigSyncMode,
): ScopedState {
  const vaultFiles: Record<string, FileState> = {};
  const configFiles: Record<string, FileState> = {};

  for (const [path, entry] of Object.entries(state.files)) {
    if (path.startsWith('.obsidian/')) {
      if (isConfigPath(path, mode)) configFiles[path] = entry;
    } else {
      vaultFiles[path] = entry;
    }
  }

  const base = {
    version: state.version,
    lastSync: state.lastSync,
    commit: state.commit,
    journal: state.journal,
  };

  return {
    vault: { ...base, files: vaultFiles },
    config: { ...base, files: configFiles },
  };
}

export interface MergedPullResult {
  state: SyncState;
  downloaded: number;
  deleted: number;
  conflicts: number;
  localChanges: number;
  remoteEmpty: boolean;
}

export interface MergedPushResult {
  state: SyncState;
  pushed: number;
  deleted: number;
  conflicts: number;
  noChanges: boolean;
}

function mergeStates(results: readonly SyncState[]): SyncState {
  const first = results[0];
  const files: Record<string, FileState> = {};
  let commit: string | null = null;
  let lastSync = 0;

  for (const result of results) {
    // The two scopes never share paths, so a shallow merge is safe.
    Object.assign(files, result.files);
    if (result.commit) commit = result.commit;
    lastSync = Math.max(lastSync, result.lastSync);
  }

  return {
    version: first.version,
    lastSync,
    commit: commit ?? first.commit,
    files,
    journal: first.journal,
  };
}

function sum<T>(items: readonly T[], pick: (item: T) => number): number {
  return items.reduce((total, item) => total + pick(item), 0);
}

export function mergePullResults(results: readonly PullResult[]): MergedPullResult {
  return {
    state: mergeStates(results.map((result) => result.state)),
    downloaded: sum(results, (r) => r.downloaded),
    deleted: sum(results, (r) => r.deleted),
    conflicts: sum(results, (r) => r.conflicts),
    localChanges: sum(results, (r) => r.localChanges),
    remoteEmpty: results.every((r) => r.remoteEmpty),
  };
}

export function mergePushResults(results: readonly PushResult[]): MergedPushResult {
  return {
    state: mergeStates(results.map((result) => result.state)),
    pushed: sum(results, (r) => r.pushed),
    deleted: sum(results, (r) => r.deleted),
    conflicts: sum(results, (r) => r.conflicts),
    noChanges: results.every((r) => r.noChanges),
  };
}
