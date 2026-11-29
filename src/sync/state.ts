import { normalizePath } from '../core/path';
import type { FileState, JournalEntry, JournalKind, SyncState } from './types';

export const SYNC_STATE_VERSION = 1;
export const JOURNAL_LIMIT = 200;

export function emptySyncState(): SyncState {
  return {
    version: SYNC_STATE_VERSION,
    lastSync: 0,
    commit: null,
    files: {},
    journal: [],
  };
}

/** Defensive parser: corrupted state must never prevent the plugin from loading. */
export function parseSyncState(raw: unknown): SyncState {
  const base = emptySyncState();
  if (!raw || typeof raw !== 'object') return base;

  const record = raw as Record<string, unknown>;
  const files: Record<string, FileState> = {};

  if (record.files && typeof record.files === 'object') {
    for (const [key, value] of Object.entries(record.files as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const entry = value as Record<string, unknown>;
      if (typeof entry.sha !== 'string') continue;
      const path = normalizePath(key);
      if (!path) continue;
      files[path] = {
        sha: entry.sha,
        size: Number(entry.size) || 0,
        mtime: Number(entry.mtime) || 0,
      };
    }
  }

  const journal: JournalEntry[] = [];
  if (Array.isArray(record.journal)) {
    for (const item of record.journal) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      if (typeof entry.message !== 'string') continue;
      const kind = entry.kind as JournalKind;
      if (!['pull', 'push', 'conflict', 'error', 'info'].includes(kind)) continue;
      journal.push({
        time: Number(entry.time) || 0,
        kind,
        message: entry.message,
      });
    }
  }

  return {
    version: SYNC_STATE_VERSION,
    lastSync: Number(record.lastSync) || 0,
    commit: typeof record.commit === 'string' ? record.commit : null,
    files,
    journal: journal.slice(-JOURNAL_LIMIT),
  };
}

export function appendJournal(
  journal: readonly JournalEntry[],
  entry: JournalEntry,
  limit = JOURNAL_LIMIT,
): JournalEntry[] {
  const next = journal.concat(entry);
  return next.length > limit ? next.slice(next.length - limit) : next;
}
