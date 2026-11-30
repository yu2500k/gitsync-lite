import { describe, expect, it } from 'vitest';
import { push } from '../src/sync/push';
import type { PushDeps } from '../src/sync/push';
import { emptySyncState } from '../src/sync/state';
import type { SyncState } from '../src/sync/types';
import { FakeGitHub, MemoryFs, asApi } from './helpers';

function setup(state: SyncState = emptySyncState(), deviceName = 'pc') {
  const fs = new MemoryFs();
  const gh = new FakeGitHub();
  const deps: PushDeps = {
    api: asApi(gh),
    fs,
    state,
    now: 1_700_000_200_000,
    deviceName,
    isSyncable: (path) => !path.startsWith('.'),
  };
  return { fs, gh, deps };
}

describe('push engine', () => {
  it('creates the initial commit for an empty repository', async () => {
    const { fs, gh, deps } = setup();
    fs.put('a.md', 'A');

    const result = await push(deps);

    expect(result.noChanges).toBe(false);
    expect(result.pushed).toBe(1);
    expect(gh.remoteText('a.md')).toBe('A');
    expect(gh.calls.createRef).toBe(1);
    expect(gh.calls.updateRef).toBe(0);
    expect(result.state.files['a.md'].sha).toBe(gh.remoteSha('a.md'));
    expect(result.state.commit).toBe(gh.head);
  });

  it('uploads only changed files', async () => {
    const { fs, gh, deps } = setup();
    fs.put('a.md', 'A');
    fs.put('b.md', 'B');
    const first = await push(deps);
    expect(first.pushed).toBe(2);

    fs.put('a.md', 'A2');
    const second = await push({ ...deps, state: first.state });

    expect(second.pushed).toBe(1);
    expect(gh.remoteText('a.md')).toBe('A2');
    expect(gh.remoteText('b.md')).toBe('B');
  });

  it('reports no changes and does not create an empty commit', async () => {
    const { fs, gh, deps } = setup();
    fs.put('a.md', 'A');
    const first = await push(deps);
    const commitsBefore = gh.calls.createCommit;

    const second = await push({ ...deps, state: first.state });

    expect(second.noChanges).toBe(true);
    expect(gh.calls.createCommit).toBe(commitsBefore);
  });

  it('deletes files removed locally that were previously synced', async () => {
    const { fs, gh, deps } = setup();
    fs.put('a.md', 'A');
    fs.put('b.md', 'B');
    const first = await push(deps);

    fs.remove('b.md');
    const second = await push({ ...deps, state: first.state });

    expect(gh.remotePaths()).toEqual(['a.md']);
    expect(second.deleted).toBe(1);
    expect(second.state.files['b.md']).toBeUndefined();
  });

  it('preserves the remote version on a push conflict (local wins, remote copy saved)', async () => {
    const { fs, gh, deps } = setup(emptySyncState(), 'pc');
    fs.put('note.md', 'v1');
    const first = await push(deps);

    fs.put('note.md', 'local');
    gh.remoteSet('note.md', 'remote');

    const second = await push({ ...deps, state: first.state });

    expect(gh.remoteText('note.md')).toBe('local');
    expect(second.conflicts).toBe(1);
    const conflicts = fs.conflictFiles();
    expect(conflicts).toHaveLength(1);
    expect(fs.text(conflicts[0])).toBe('remote');
    expect(second.state.files['note.md'].sha).toBe(gh.remoteSha('note.md'));
  });

  it('re-creates a file that was deleted remotely while edited locally', async () => {
    const { fs, gh, deps } = setup();
    fs.put('a.md', 'v1');
    const first = await push(deps);

    fs.put('a.md', 'local');
    gh.remoteDelete('a.md');

    const second = await push({ ...deps, state: first.state });

    expect(gh.remoteText('a.md')).toBe('local');
    expect(second.conflicts).toBe(1);
    expect(second.pushed).toBe(1);
  });

  it('preserves remote content when the file was deleted locally but edited remotely', async () => {
    const { fs, gh, deps } = setup();
    fs.put('a.md', 'v1');
    const first = await push(deps);

    gh.remoteSet('a.md', 'remote edit');
    fs.remove('a.md');

    const second = await push({ ...deps, state: first.state });

    expect(gh.remoteText('a.md')).toBeNull();
    const conflicts = fs.conflictFiles();
    expect(conflicts).toHaveLength(1);
    expect(fs.text(conflicts[0])).toBe('remote edit');
    expect(second.conflicts).toBe(1);
  });

  it('retries against a moved branch and keeps the other device changes', async () => {
    const { fs, gh, deps } = setup();
    fs.put('a.md', 'v1');
    const first = await push(deps);

    fs.put('a.md', 'local');
    let raced = false;
    gh.beforeUpdateRef = () => {
      raced = true;
      gh.remoteSet('b.md', 'other device');
    };

    const second = await push({ ...deps, state: first.state });

    expect(raced).toBe(true);
    expect(gh.calls.updateRef).toBe(2);
    expect(gh.remoteText('a.md')).toBe('local');
    expect(gh.remoteText('b.md')).toBe('other device');
    expect(second.pushed).toBe(1);
  });

  it('respects exclusion patterns', async () => {
    const { fs, gh, deps } = setup();
    fs.put('keep.md', 'keep');
    fs.put('skip.canvas', 'canvas');

    await push({
      ...deps,
      isSyncable: (path) => !path.endsWith('.canvas'),
    });

    expect(gh.remotePaths()).toEqual(['keep.md']);
  });

  it('round-trips with pull state (push then noop)', async () => {
    const { fs, gh, deps } = setup();
    fs.put('dir/a.md', 'A');
    fs.put('dir/b.md', 'B');
    const first = await push(deps);

    const second = await push({ ...deps, state: first.state });
    expect(second.noChanges).toBe(true);
    expect(gh.remotePaths()).toEqual(['dir/a.md', 'dir/b.md']);
  });

  it('overwrites the remote without a conflict copy when conflictCopies is false', async () => {
    const { fs, gh, deps } = setup(emptySyncState(), 'pc');
    fs.put('note.md', 'v1');
    const first = await push(deps);

    fs.put('note.md', 'local');
    gh.remoteSet('note.md', 'remote');

    const second = await push({
      ...deps,
      state: first.state,
      conflictCopies: false,
    });

    expect(gh.remoteText('note.md')).toBe('local');
    expect(second.conflicts).toBe(1);
    expect(fs.conflictFiles()).toHaveLength(0);
  });
});
