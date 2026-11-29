import type { GitHubApi } from '../github/api';

export interface RemoteFile {
  path: string;
  sha: string;
  size: number;
}

/**
 * Fetch the complete remote file list for a tree.
 * The recursive tree API is capped (100k entries / 7MB); when GitHub reports
 * `truncated` we walk directory trees one by one instead.
 */
export async function fetchRemoteFiles(
  api: GitHubApi,
  rootTreeSha: string,
): Promise<Map<string, RemoteFile>> {
  const first = await api.getTree(rootTreeSha, true);
  if (!first.truncated) {
    return collect(first.tree, '');
  }

  const files = new Map<string, RemoteFile>();
  const walk = async (treeSha: string, prefix: string): Promise<void> => {
    const result = await api.getTree(treeSha, false);
    for (const entry of result.tree) {
      const path = prefix ? `${prefix}/${entry.path}` : entry.path;
      if (entry.type === 'tree') {
        await walk(entry.sha, path);
      } else if (entry.type === 'blob') {
        files.set(path, { path, sha: entry.sha, size: entry.size ?? 0 });
      }
    }
  };
  await walk(rootTreeSha, '');
  return files;
}

function collect(
  entries: ReadonlyArray<{
    path: string;
    type: string;
    sha: string;
    size?: number;
  }>,
  prefix: string,
): Map<string, RemoteFile> {
  const files = new Map<string, RemoteFile>();
  for (const entry of entries) {
    if (entry.type !== 'blob') continue;
    const path = prefix ? `${prefix}/${entry.path}` : entry.path;
    files.set(path, { path, sha: entry.sha, size: entry.size ?? 0 });
  }
  return files;
}
