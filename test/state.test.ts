import { describe, expect, it } from 'vitest';
import {
  appendJournal,
  emptySyncState,
  parseSyncState,
} from '../src/sync/state';

describe('sync state', () => {
  it('parses an empty/garbage payload into a valid state', () => {
    expect(parseSyncState(null)).toEqual(emptySyncState());
    expect(parseSyncState('nonsense')).toEqual(emptySyncState());
    expect(parseSyncState({ files: { 'a.md': { size: 1 } } }).files).toEqual({});
  });

  it('normalizes file paths and drops unknown journal kinds', () => {
    const state = parseSyncState({
      lastSync: 123,
      commit: 'abc',
      files: { '\\folder\\a.md': { sha: 'x', size: 5, mtime: 1 } },
      journal: [
        { time: 1, kind: 'pull', message: 'ok' },
        { time: 2, kind: 'nope', message: 'bad' },
      ],
    });
    expect(state.files['folder/a.md']).toEqual({ sha: 'x', size: 5, mtime: 1 });
    expect(state.journal).toHaveLength(1);
    expect(state.commit).toBe('abc');
    expect(state.lastSync).toBe(123);
  });

  it('caps the journal length', () => {
    let journal = emptySyncState().journal;
    for (let i = 0; i < 260; i++) {
      journal = appendJournal(journal, { time: i, kind: 'info', message: `${i}` });
    }
    expect(journal).toHaveLength(200);
    expect(journal[journal.length - 1].message).toBe('259');
  });
});
