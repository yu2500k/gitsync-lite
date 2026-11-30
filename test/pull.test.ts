import { describe, expect, it } from 'vitest';
import { pull } from '../src/sync/pull';
import type { PullDeps } from '../src/sync/pull';
import { emptySyncState } from '../src/sync/state';
import type { SyncState } from '../src/sync/types';
import { FakeGitHub, MemoryFs, asApi } from './helpers';

function setup(state: SyncState = emptySyncState(), deviceName = 'pc') {
  const fs = new MemoryFs();
  const gh = new FakeGitHub();
  const deps: PullDeps = {
    api: asApi(gh),
    fs,
    state,
    now: 1_700_000_100_000,
    deviceName,
    isSyncable: (path) => !path.startsWith('.'),
  };
  return { fs, gh, deps };
}

describe('pull engine', () => {
  it('downloads remote files and records their blob shas', async () => {
    const { fs, gh, deps } = setup();
    gh.remoteSet('a.md', 'A');
    gh.remoteSet('dir/b.md', 'B');

    const result = await pull(deps);

    expect(fs.text('a.md')).toBe('A');
    expect(fs.text('dir/b.md')).toBe('B');
    expect(result.downloaded).toBe(2);
    expect(result.conflicts).toBe(0);
    expect(result.remoteEmpty).toBe(false);
    expect(result.state.files['a.md'].sha).toBe(gh.remoteSha('a.md'));
    expect(result.state.commit).toBe(gh.head);
  });

  it('reports an empty repository without throwing', async () => {
    const { deps } = setup();
    const result = await pull(deps);
    expect(result.remoteEmpty).toBe(true);
    expect(result.headCommit).toBeNull();
  });

  it('surfaces a missing repository instead of reporting an empty one', async () => {
    const { gh, deps } = setup();
    gh.repoMissing = true;
    await expect(pull(deps)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('still detects a local edit on the run after it was preserved', async () => {
    const { fs, gh, deps } = setup();
    gh.remoteSet('a.md', 'base');
    const first = await pull(deps);

    fs.put('a.md', 'local edit');
    const second = await pull({ ...deps, state: first.state });
    expect(second.localChanges).toBe(1);

    // The remote changes later; the local edit must not be silently lost.
    gh.remoteSet('a.md', 'remote');
    const third = await pull({ ...deps, state: second.state });

    expect(fs.text('a.md')).toBe('remote');
    const conflicts = fs.conflictFiles();
    expect(conflicts).toHaveLength(1);
    expect(fs.text(conflicts[0])).toBe('local edit');
    expect(third.conflicts).toBe(1);
  });

  it('cleans local files deleted on the remote', async () => {
    const { fs, gh, deps } = setup();
    gh.remoteSet('a.md', 'A');
    gh.remoteSet('b.md', 'B');
    const first = await pull(deps);

    gh.remoteDelete('b.md');
    const second = await pull({ ...deps, state: first.state });

    expect(await fs.exists('b.md')).toBe(false);
    expect(await fs.exists('a.md')).toBe(true);
    expect(second.deleted).toBe(1);
    expect(second.state.files['b.md']).toBeUndefined();
  });

  it('does not overwrite local edits when the remote is unchanged', async () => {
    const { fs, gh, deps } = setup();
    gh.remoteSet('a.md', 'remote');
    const first = await pull(deps);

    fs.put('a.md', 'local edit');
    const second = await pull({ ...deps, state: first.state });

    expect(fs.text('a.md')).toBe('local edit');
    expect(second.downloaded).toBe(0);
    expect(second.localChanges).toBe(1);
    expect(second.state.files['a.md'].sha).toBe(gh.remoteSha('a.md'));
  });

  it('downloads remote updates when the local file is untouched', async () => {
    const { fs, gh, deps } = setup();
    gh.remoteSet('a.md', 'v1');
    const first = await pull(deps);

    gh.remoteSet('a.md', 'v2');
    const second = await pull({ ...deps, state: first.state });

    expect(fs.text('a.md')).toBe('v2');
    expect(second.downloaded).toBe(1);
    expect(second.conflicts).toBe(0);
  });

  it('keeps both versions on a real conflict (remote main, local conflict copy)', async () => {
    const { fs, gh, deps } = setup(emptySyncState(), 'iphone');
    gh.remoteSet('note.md', 'base');
    const first = await pull(deps);

    fs.put('note.md', 'local');
    gh.remoteSet('note.md', 'remote');

    const second = await pull({ ...deps, state: first.state });

    expect(fs.text('note.md')).toBe('remote');
    const conflicts = fs.conflictFiles();
    expect(conflicts).toHaveLength(1);
    expect(fs.text(conflicts[0])).toBe('local');
    expect(conflicts[0]).toContain('.conflict-iphone-');
    expect(second.conflicts).toBe(1);
    expect(second.state.files['note.md'].sha).toBe(gh.remoteSha('note.md'));
  });

  it('restores a remote update over a local deletion', async () => {
    const { fs, gh, deps } = setup();
    gh.remoteSet('a.md', 'v1');
    const first = await pull(deps);

    fs.remove('a.md');
    gh.remoteSet('a.md', 'v2');

    const second = await pull({ ...deps, state: first.state });

    expect(fs.text('a.md')).toBe('v2');
    expect(second.conflicts).toBe(1);
    expect(second.state.files['a.md'].sha).toBe(gh.remoteSha('a.md'));
  });

  it('keeps a locally edited file when the remote deleted it', async () => {
    const { fs, gh, deps } = setup();
    gh.remoteSet('a.md', 'v1');
    const first = await pull(deps);

    fs.put('a.md', 'local edit');
    gh.remoteDelete('a.md');

    const second = await pull({ ...deps, state: first.state });

    expect(fs.text('a.md')).toBe('local edit');
    expect(second.state.files['a.md']).toBeUndefined();
    expect(second.conflicts).toBe(1);
  });

  it('skips excluded files entirely', async () => {
    const { fs, gh, deps } = setup();
    gh.remoteSet('keep.md', 'keep');
    gh.remoteSet('skip.canvas', 'canvas');
    const result = await pull({
      ...deps,
      isSyncable: (path) => !path.endsWith('.canvas'),
    });

    expect(await fs.exists('keep.md')).toBe(true);
    expect(await fs.exists('skip.canvas')).toBe(false);
    expect(result.state.files['skip.canvas']).toBeUndefined();
  });

  it('marks pre-existing local-only files as pending', async () => {
    const { fs, gh, deps } = setup();
    gh.remoteSet('remote.md', 'R');
    fs.put('local-only.md', 'L');

    const result = await pull(deps);

    expect(fs.text('local-only.md')).toBe('L');
    expect(result.localChanges).toBe(1);
  });

  it('is idempotent when nothing changed', async () => {
    const { gh, deps } = setup();
    gh.remoteSet('a.md', 'A');
    const first = await pull(deps);
    const second = await pull({ ...deps, state: first.state });
    expect(second.downloaded).toBe(0);
    expect(second.deleted).toBe(0);
    expect(second.conflicts).toBe(0);
    expect(second.localChanges).toBe(0);
  });

  it('overwrites the local file without a conflict copy when conflictCopies is false', async () => {
    const { fs, gh, deps } = setup(emptySyncState(), 'iphone');
    const syncable = { ...deps, isSyncable: () => true };
    gh.remoteSet('.obsidian/appearance.json', 'base');
    const first = await pull(syncable);

    fs.put('.obsidian/appearance.json', 'local');
    gh.remoteSet('.obsidian/appearance.json', 'remote');

    const second = await pull({
      ...syncable,
      state: first.state,
      conflictCopies: false,
    });

    expect(fs.text('.obsidian/appearance.json')).toBe('remote');
    expect(fs.conflictFiles()).toHaveLength(0);
    expect(second.conflicts).toBe(1);
  });
});
