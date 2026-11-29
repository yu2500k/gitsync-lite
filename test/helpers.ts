import { gitBlobSha1 } from '../src/core/sha1';
import { utf8Decode, utf8Encode } from '../src/core/base64';
import { GitHubError } from '../src/core/errors';
import { normalizePath } from '../src/core/path';
import type { TreeChange } from '../src/github/api';
import type { FsApi, LocalFile } from '../src/sync/types';
import type { GitHubApi } from '../src/github/api';

interface StoredFile {
  data: Uint8Array;
  mtime: number;
}

export class MemoryFs implements FsApi {
  readonly files = new Map<string, StoredFile>();
  private clock = 1_700_000_000_000;

  async list(): Promise<LocalFile[]> {
    return [...this.files.entries()].map(([path, file]) => ({
      path,
      size: file.data.byteLength,
      mtime: file.mtime,
    }));
  }

  async stat(path: string): Promise<LocalFile | null> {
    const normalized = normalizePath(path);
    const file = this.files.get(normalized);
    if (!file) return null;
    return {
      path: normalized,
      size: file.data.byteLength,
      mtime: file.mtime,
    };
  }

  async read(path: string): Promise<Uint8Array> {
    const file = this.files.get(normalizePath(path));
    if (!file) throw new Error(`ENOENT: ${path}`);
    return file.data;
  }

  async write(path: string, data: Uint8Array): Promise<LocalFile> {
    const normalized = normalizePath(path);
    this.clock += 1;
    const copy = new Uint8Array(data);
    this.files.set(normalized, { data: copy, mtime: this.clock });
    return { path: normalized, size: copy.byteLength, mtime: this.clock };
  }

  async remove(path: string): Promise<void> {
    this.files.delete(normalizePath(path));
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(normalizePath(path));
  }

  /** Test helper: write a text file synchronously. */
  put(path: string, content: string | Uint8Array): void {
    const normalized = normalizePath(path);
    this.clock += 1;
    const data =
      typeof content === 'string' ? utf8Encode(content) : new Uint8Array(content);
    this.files.set(normalized, { data, mtime: this.clock });
  }

  text(path: string): string {
    const file = this.files.get(normalizePath(path));
    if (!file) throw new Error(`ENOENT: ${path}`);
    return utf8Decode(file.data);
  }

  paths(): string[] {
    return [...this.files.keys()].sort();
  }

  conflictFiles(): string[] {
    return this.paths().filter((path) => path.includes('.conflict-'));
  }
}

/**
 * In-memory implementation of the subset of GitHubApi used by the sync
 * engines. It models git trees/commits well enough to exercise fast-forward
 * checks and concurrent pushes.
 */
export class FakeGitHub {
  readonly blobs = new Map<string, Uint8Array>();
  readonly trees = new Map<string, Map<string, string>>();
  readonly commits = new Map<string, { tree: string; parents: string[] }>();
  head: string | null = null;

  readonly calls = {
    getBlob: 0,
    createBlob: 0,
    createTree: 0,
    createCommit: 0,
    updateRef: 0,
    createRef: 0,
  };

  /** Runs just before a ref update, e.g. to simulate another device's push. */
  beforeUpdateRef?: () => void | Promise<void>;
  /** When true, getRepo behaves like the repository does not exist. */
  repoMissing = false;

  private counter = 0;

  async getRepo(): Promise<{
    full_name: string;
    default_branch: string;
    private: boolean;
  }> {
    if (this.repoMissing) throw new GitHubError(404, 'Not Found');
    return { full_name: 'owner/repo', default_branch: 'main', private: true };
  }

  async getHead(): Promise<{ commit: string; tree: string } | null> {
    if (!this.head) return null;
    const commit = this.commits.get(this.head);
    if (!commit) return null;
    return { commit: this.head, tree: commit.tree };
  }

  async getTree(treeSha: string): Promise<{
    sha: string;
    truncated: boolean;
    tree: Array<{ path: string; mode: string; type: 'blob'; sha: string; size: number }>;
  }> {
    const tree = this.trees.get(treeSha);
    if (!tree) throw new GitHubError(404, `tree not found: ${treeSha}`);
    return {
      sha: treeSha,
      truncated: false,
      tree: [...tree.entries()].map(([path, sha]) => ({
        path,
        mode: '100644',
        type: 'blob' as const,
        sha,
        size: this.blobs.get(sha)?.byteLength ?? 0,
      })),
    };
  }

  async getBlob(sha: string): Promise<Uint8Array> {
    this.calls.getBlob += 1;
    const blob = this.blobs.get(sha);
    if (!blob) throw new GitHubError(404, `blob not found: ${sha}`);
    return blob;
  }

  async createBlob(data: Uint8Array): Promise<string> {
    this.calls.createBlob += 1;
    const sha = gitBlobSha1(data);
    this.blobs.set(sha, new Uint8Array(data));
    return sha;
  }

  async createTree(baseTree: string | null, changes: TreeChange[]): Promise<string> {
    this.calls.createTree += 1;
    const base = baseTree
      ? new Map(this.trees.get(baseTree) ?? [])
      : new Map<string, string>();
    for (const change of changes) {
      if (change.sha === null) base.delete(change.path);
      else base.set(change.path, change.sha);
    }
    const id = `tree${++this.counter}`;
    this.trees.set(id, base);
    return id;
  }

  async createCommit(
    _message: string,
    tree: string,
    parents: string[],
  ): Promise<string> {
    this.calls.createCommit += 1;
    const id = `commit${++this.counter}`;
    this.commits.set(id, { tree, parents });
    return id;
  }

  async updateRef(sha: string, force = false): Promise<void> {
    if (this.beforeUpdateRef) {
      const hook = this.beforeUpdateRef;
      this.beforeUpdateRef = undefined;
      await hook();
    }
    this.calls.updateRef += 1;
    const commit = this.commits.get(sha);
    if (!commit) throw new GitHubError(422, 'unknown commit');
    if (!force && commit.parents.length > 0 && commit.parents[0] !== this.head) {
      throw new GitHubError(422, 'Update is not a fast forward');
    }
    this.head = sha;
  }

  async createRef(sha: string): Promise<void> {
    this.calls.createRef += 1;
    if (this.head) throw new GitHubError(422, 'Reference already exists');
    this.head = sha;
  }

  /** Test helper: simulate another device committing files. */
  remoteSet(path: string, content: string | Uint8Array): void {
    const data = typeof content === 'string' ? utf8Encode(content) : content;
    const sha = gitBlobSha1(data);
    this.blobs.set(sha, new Uint8Array(data));
    this.commitChanges([{ path, mode: '100644', type: 'blob', sha }]);
  }

  remoteDelete(path: string): void {
    this.commitChanges([{ path, mode: '100644', type: 'blob', sha: null }]);
  }

  remotePaths(): string[] {
    const tree = this.head ? this.trees.get(this.commits.get(this.head)!.tree) : undefined;
    return tree ? [...tree.keys()].sort() : [];
  }

  remoteText(path: string): string | null {
    if (!this.head) return null;
    const tree = this.trees.get(this.commits.get(this.head)!.tree);
    const sha = tree?.get(path);
    if (!sha) return null;
    return utf8Decode(this.blobs.get(sha) as Uint8Array);
  }

  remoteSha(path: string): string | null {
    if (!this.head) return null;
    const tree = this.trees.get(this.commits.get(this.head)!.tree);
    return tree?.get(path) ?? null;
  }

  private commitChanges(changes: TreeChange[]): void {
    const baseTree = this.head ? this.commits.get(this.head)!.tree : null;
    const base = baseTree
      ? new Map(this.trees.get(baseTree) ?? [])
      : new Map<string, string>();
    for (const change of changes) {
      if (change.sha === null) base.delete(change.path);
      else base.set(change.path, change.sha);
    }
    const treeId = `tree${++this.counter}`;
    this.trees.set(treeId, base);
    const commitId = `commit${++this.counter}`;
    this.commits.set(commitId, {
      tree: treeId,
      parents: this.head ? [this.head] : [],
    });
    this.head = commitId;
  }
}

export function asApi(fake: FakeGitHub): GitHubApi {
  return fake as unknown as GitHubApi;
}
