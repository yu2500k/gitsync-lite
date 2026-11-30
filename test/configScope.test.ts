import { describe, expect, it } from 'vitest';
import { isConfigPath } from '../src/sync/configScope';
import {
  mergePullResults,
  mergePushResults,
  splitStateByScope,
} from '../src/sync/scope';
import { emptySyncState } from '../src/sync/state';
import type { PullResult } from '../src/sync/pull';
import type { PushResult } from '../src/sync/push';
import type { SyncState } from '../src/sync/types';

function withFiles(paths: string[]): SyncState {
  const state = emptySyncState();
  for (const path of paths) {
    state.files[path] = { sha: `sha:${path}`, size: 1, mtime: 1 };
  }
  return state;
}

describe('isConfigPath', () => {
  it('is off when the mode is off', () => {
    expect(isConfigPath('.obsidian/appearance.json', 'off')).toBe(false);
    expect(isConfigPath('.obsidian/themes/foo/theme.css', 'off')).toBe(false);
  });

  it('keeps appearance, snippets and theme files in format mode', () => {
    expect(isConfigPath('.obsidian/appearance.json', 'format')).toBe(true);
    expect(isConfigPath('.obsidian/snippets/a.css', 'format')).toBe(true);
    expect(isConfigPath('.obsidian/themes/space-lab-blog/theme.css', 'format')).toBe(
      true,
    );
    expect(isConfigPath('.obsidian/themes/space-lab-blog/manifest.json', 'format')).toBe(
      true,
    );
    expect(isConfigPath('.obsidian/plugins/foo/main.js', 'format')).toBe(false);
    expect(isConfigPath('.obsidian/app.json', 'format')).toBe(false);
  });

  it('includes themes and plugins in all mode', () => {
    expect(isConfigPath('.obsidian/appearance.json', 'all')).toBe(true);
    expect(isConfigPath('.obsidian/themes/foo/theme.css', 'all')).toBe(true);
    expect(isConfigPath('.obsidian/plugins/foo/main.js', 'all')).toBe(true);
    expect(isConfigPath('.obsidian/app.json', 'all')).toBe(true);
  });

  it('never syncs workspace files', () => {
    expect(isConfigPath('.obsidian/workspace.json', 'all')).toBe(false);
    expect(isConfigPath('.obsidian/workspace-mobile.json', 'all')).toBe(false);
  });

  it('never syncs the plugin itself', () => {
    expect(isConfigPath('.obsidian/plugins/gitsync-lite/main.js', 'all')).toBe(false);
    expect(
      isConfigPath('.obsidian/plugins/gitsync-lite/sync-state.json', 'all'),
    ).toBe(false);
  });

  it('never syncs plugin data.json (may contain tokens)', () => {
    expect(isConfigPath('.obsidian/plugins/calendar/data.json', 'all')).toBe(false);
    expect(isConfigPath('.obsidian/plugins/calendar/main.js', 'all')).toBe(true);
  });

  it('ignores paths outside .obsidian', () => {
    expect(isConfigPath('notes/a.md', 'all')).toBe(false);
  });
});

describe('splitStateByScope', () => {
  it('separates vault and config entries', () => {
    const state = withFiles([
      'a.md',
      'folder/b.md',
      '.obsidian/appearance.json',
      '.obsidian/snippets/x.css',
      '.obsidian/plugins/foo/main.js',
    ]);

    const { vault, config } = splitStateByScope(state, 'all');

    expect(Object.keys(vault.files).sort()).toEqual(['a.md', 'folder/b.md']);
    expect(Object.keys(config.files).sort()).toEqual([
      '.obsidian/appearance.json',
      '.obsidian/plugins/foo/main.js',
      '.obsidian/snippets/x.css',
    ]);
  });

  it('drops config entries not covered by the current mode', () => {
    const state = withFiles([
      '.obsidian/appearance.json',
      '.obsidian/plugins/foo/main.js',
    ]);

    const { config } = splitStateByScope(state, 'format');

    expect(Object.keys(config.files)).toEqual(['.obsidian/appearance.json']);
  });

  it('keeps nothing for the config scope when mode is off', () => {
    const state = withFiles(['a.md', '.obsidian/appearance.json']);
    const { vault, config } = splitStateByScope(state, 'off');

    expect(Object.keys(vault.files)).toEqual(['a.md']);
    expect(Object.keys(config.files)).toEqual([]);
  });

  it('preserves metadata on both scopes', () => {
    const state: SyncState = {
      ...emptySyncState(),
      lastSync: 123,
      commit: 'abc',
    };
    const split = splitStateByScope(state, 'all');
    expect(split.vault.lastSync).toBe(123);
    expect(split.config.commit).toBe('abc');
  });
});

function pullResult(overrides: Partial<PullResult>): PullResult {
  return {
    state: emptySyncState(),
    headCommit: null,
    downloaded: 0,
    deleted: 0,
    conflicts: 0,
    localChanges: 0,
    remoteEmpty: false,
    ...overrides,
  };
}

describe('mergePullResults', () => {
  it('combines files from both scopes and sums counters', () => {
    const vault = pullResult({
      state: withFiles(['a.md']),
      downloaded: 1,
      localChanges: 2,
    });
    const config = pullResult({
      state: withFiles(['.obsidian/appearance.json']),
      downloaded: 3,
      deleted: 1,
      conflicts: 1,
    });

    const merged = mergePullResults([vault, config]);

    expect(Object.keys(merged.state.files).sort()).toEqual([
      '.obsidian/appearance.json',
      'a.md',
    ]);
    expect(merged.downloaded).toBe(4);
    expect(merged.deleted).toBe(1);
    expect(merged.conflicts).toBe(1);
    expect(merged.localChanges).toBe(2);
  });

  it('treats the repository as empty only when every scope is empty', () => {
    const empty = pullResult({ remoteEmpty: true });
    const full = pullResult({ remoteEmpty: false });

    expect(mergePullResults([empty, empty]).remoteEmpty).toBe(true);
    expect(mergePullResults([empty, full]).remoteEmpty).toBe(false);
  });
});

describe('mergePushResults', () => {
  it('sums pushed/deleted and reports noChanges across both scopes', () => {
    const vault = {
      state: { ...withFiles(['a.md']), commit: 'c1' },
      headCommit: 'c1',
      pushed: 1,
      deleted: 0,
      conflicts: 0,
      noChanges: false,
    } satisfies PushResult;
    const config = {
      state: { ...withFiles(['.obsidian/appearance.json']), commit: 'c2' },
      headCommit: 'c2',
      pushed: 0,
      deleted: 0,
      conflicts: 0,
      noChanges: true,
    } satisfies PushResult;

    const merged = mergePushResults([vault, config]);

    expect(merged.pushed).toBe(1);
    expect(merged.noChanges).toBe(false);
    expect(merged.state.commit).toBe('c2');
    expect(Object.keys(merged.state.files).sort()).toEqual([
      '.obsidian/appearance.json',
      'a.md',
    ]);
  });
});
