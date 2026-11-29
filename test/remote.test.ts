import { describe, expect, it } from 'vitest';
import { fetchRemoteFiles } from '../src/sync/remote';
import type { GitHubApi, GitTree } from '../src/github/api';

function tree(
  sha: string,
  truncated: boolean,
  entries: Array<{ path: string; type: 'blob' | 'tree'; sha: string; size?: number }>,
): GitTree {
  return {
    sha,
    truncated,
    tree: entries.map((entry) => ({
      ...entry,
      mode: entry.type === 'tree' ? '040000' : '100644',
    })),
  };
}

describe('fetchRemoteFiles', () => {
  it('uses one recursive request when not truncated', async () => {
    const calls: Array<{ sha: string; recursive: boolean }> = [];
    const api = {
      async getTree(sha: string, recursive: boolean) {
        calls.push({ sha, recursive });
        return tree('root', false, [
          { path: 'a.md', type: 'blob', sha: 'shaA', size: 1 },
          { path: 'dir/b.md', type: 'blob', sha: 'shaB', size: 2 },
          { path: 'dir', type: 'tree', sha: 'treeDir' },
        ]);
      },
    } as unknown as GitHubApi;

    const files = await fetchRemoteFiles(api, 'root');

    expect(calls).toEqual([{ sha: 'root', recursive: true }]);
    expect([...files.keys()].sort()).toEqual(['a.md', 'dir/b.md']);
    expect(files.get('dir/b.md')).toEqual({ path: 'dir/b.md', sha: 'shaB', size: 2 });
  });

  it('walks directory trees when GitHub truncates the recursive response', async () => {
    const responses: Record<string, GitTree> = {
      root: tree('root', true, [
        { path: 'a.md', type: 'blob', sha: 'shaA', size: 1 },
        { path: 'dir', type: 'tree', sha: 'treeDir' },
      ]),
      treeDir: tree('treeDir', false, [
        { path: 'b.md', type: 'blob', sha: 'shaB', size: 2 },
        { path: 'sub', type: 'tree', sha: 'treeSub' },
      ]),
      treeSub: tree('treeSub', false, [
        { path: 'c.md', type: 'blob', sha: 'shaC', size: 3 },
      ]),
    };
    const api = {
      async getTree(sha: string) {
        const response = responses[sha];
        if (!response) throw new Error(`unexpected tree ${sha}`);
        return response;
      },
    } as unknown as GitHubApi;

    const files = await fetchRemoteFiles(api, 'root');

    expect([...files.keys()].sort()).toEqual(['a.md', 'dir/b.md', 'dir/sub/c.md']);
  });
});
