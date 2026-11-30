import { base64ToBytes, bytesToBase64 } from '../core/base64';
import { GitHubError } from '../core/errors';
import type { HttpClient, HttpResponse } from './http';

const API_BASE = 'https://api.github.com';
const USER_AGENT = 'gitsync-lite';

export interface GitHubConfig {
  token: string;
  owner: string;
  repo: string;
  branch: string;
}

export interface HeadRef {
  commit: string;
  tree: string;
}

export interface GitTreeEntry {
  path: string;
  mode: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
  size?: number;
}

export interface GitTree {
  sha: string;
  tree: GitTreeEntry[];
  truncated: boolean;
}

export interface TreeChange {
  path: string;
  mode: string;
  type: 'blob';
  sha: string | null;
}

export interface GitHubUser {
  login: string;
}

export interface GitHubRepo {
  full_name: string;
  default_branch: string;
  private: boolean;
}

export class GitHubApi {
  constructor(
    private readonly http: HttpClient,
    private readonly config: GitHubConfig,
  ) {}

  get branch(): string {
    return this.config.branch;
  }

  private repoPath(): string {
    return `${encodeURIComponent(this.config.owner)}/${encodeURIComponent(this.config.repo)}`;
  }

  private refPath(): string {
    return `/repos/${this.repoPath()}/git/ref/heads/${this.encodedBranch()}`;
  }

  /** Ref update/delete lives under /git/refs (plural); reading uses /git/ref. */
  private refsPath(): string {
    return `/repos/${this.repoPath()}/git/refs/heads/${this.encodedBranch()}`;
  }

  private encodedBranch(): string {
    return this.config.branch
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/');
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    options?: { noCache?: boolean },
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': USER_AGENT,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    // GitHub marks API responses as cacheable for 60 seconds. Obsidian's
    // requestUrl (Electron) honors that, which makes the ref look stale right
    // after a successful push and breaks every subsequent fast-forward.
    let requestPath = path;
    if (options?.noCache && method === 'GET') {
      const separator = path.includes('?') ? '&' : '?';
      requestPath = `${path}${separator}cachebust=${Date.now()}`;
      headers['Cache-Control'] = 'no-cache';
      headers.Pragma = 'no-cache';
    }

    const response = await this.http.request({
      url: `${API_BASE}${requestPath}`,
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    if (response.status >= 200 && response.status < 300) {
      return response.json as T;
    }
    throw toGitHubError(response, method, path);
  }

  async getUser(): Promise<GitHubUser> {
    return this.request<GitHubUser>('GET', '/user');
  }

  async getRepo(): Promise<GitHubRepo> {
    return this.request<GitHubRepo>('GET', `/repos/${this.repoPath()}`);
  }

  async createRepo(name: string, isPrivate: boolean): Promise<GitHubRepo> {
    return this.request<GitHubRepo>('POST', '/user/repos', {
      name,
      private: isPrivate,
      auto_init: false,
    });
  }

  /** Returns null when the branch does not exist yet (empty repository). */
  async getHead(): Promise<HeadRef | null> {
    let ref: { object?: { sha?: string } };
    try {
      ref = await this.request('GET', this.refPath(), undefined, {
        noCache: true,
      });
    } catch (error) {
      if (error instanceof GitHubError && (error.status === 404 || error.status === 409)) {
        return null;
      }
      throw error;
    }

    const commit = ref.object?.sha;
    if (!commit) return null;

    const commitData = await this.request<{ tree?: { sha?: string } }>(
      'GET',
      `/repos/${this.repoPath()}/git/commits/${commit}`,
    );
    const tree = commitData.tree?.sha;
    if (!tree) throw new GitHubError(500, 'コミットのツリーを取得できませんでした');
    return { commit, tree };
  }

  async getTree(treeSha: string, recursive = true): Promise<GitTree> {
    const query = recursive ? '?recursive=1' : '';
    const data = await this.request<{
      sha: string;
      tree?: GitTreeEntry[];
      truncated?: boolean;
    }>('GET', `/repos/${this.repoPath()}/git/trees/${treeSha}${query}`);
    return {
      sha: data.sha ?? treeSha,
      tree: data.tree ?? [],
      truncated: Boolean(data.truncated),
    };
  }

  async getBlob(sha: string): Promise<Uint8Array> {
    const data = await this.request<{ content?: string; encoding?: string }>(
      'GET',
      `/repos/${this.repoPath()}/git/blobs/${sha}`,
    );
    // The empty blob (0 bytes) comes back as `content: ""`, which is falsy.
    // Check the type explicitly so empty files are not rejected.
    if (typeof data.content !== 'string' || data.encoding !== 'base64') {
      throw new GitHubError(500, `Blob ${sha} の形式が不正です`);
    }
    return base64ToBytes(data.content);
  }

  async createBlob(data: Uint8Array): Promise<string> {
    const result = await this.request<{ sha?: string }>(
      'POST',
      `/repos/${this.repoPath()}/git/blobs`,
      { content: bytesToBase64(data), encoding: 'base64' },
    );
    if (!result.sha) throw new GitHubError(500, 'Blob の作成に失敗しました');
    return result.sha;
  }

  async createTree(baseTree: string | null, changes: TreeChange[]): Promise<string> {
    const body: Record<string, unknown> = { tree: changes };
    if (baseTree) body.base_tree = baseTree;
    const result = await this.request<{ sha?: string }>(
      'POST',
      `/repos/${this.repoPath()}/git/trees`,
      body,
    );
    if (!result.sha) throw new GitHubError(500, 'Tree の作成に失敗しました');
    return result.sha;
  }

  async createCommit(
    message: string,
    tree: string,
    parents: string[],
  ): Promise<string> {
    const result = await this.request<{ sha?: string }>(
      'POST',
      `/repos/${this.repoPath()}/git/commits`,
      { message, tree, parents },
    );
    if (!result.sha) throw new GitHubError(500, 'コミットの作成に失敗しました');
    return result.sha;
  }

  async updateRef(commitSha: string, force = false): Promise<void> {
    await this.request('PATCH', this.refsPath(), { sha: commitSha, force });
  }

  async createRef(commitSha: string): Promise<void> {
    await this.request('POST', `/repos/${this.repoPath()}/git/refs`, {
      ref: `refs/heads/${this.config.branch}`,
      sha: commitSha,
    });
  }
}

function toGitHubError(
  response: HttpResponse,
  method: string,
  path: string,
): GitHubError {
  const data = response.json as { message?: string; documentation_url?: string } | null;
  const raw =
    (data && data.message) ||
    response.text?.slice(0, 300) ||
    `HTTP ${response.status}`;

  let hint = '';
  switch (response.status) {
    case 401:
      hint = 'トークンが無効か期限切れです。設定を確認してください。';
      break;
    case 403: {
      const remaining = response.headers?.['x-ratelimit-remaining'];
      hint =
        remaining === '0'
          ? 'GitHub API のレート制限に達しました。しばらく待ってから再試行してください。'
          : '権限不足の可能性があります。トークンに Contents: Read and write 権限があるか確認してください。';
      break;
    }
    case 404:
      hint =
        'リポジトリ/ブランチが見つからないか、トークンに対象リポジトリの Contents 権限がありません。Owner / Repo / Branch とトークンの権限（Contents: Read and write）を確認してください。';
      break;
    case 409:
      hint = 'リポジトリが空です。初回保存で初期コミットを作成します。';
      break;
    case 422:
      hint = 'ブランチが他の端末で更新されました。再試行します。';
      break;
  }

  return new GitHubError(
    response.status,
    [`${raw} [${method} ${path}]`, hint].filter(Boolean).join(' / '),
  );
}
