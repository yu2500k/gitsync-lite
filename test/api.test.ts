import { describe, expect, it } from 'vitest';
import { utf8Encode } from '../src/core/base64';
import { GitHubError } from '../src/core/errors';
import { GitHubApi } from '../src/github/api';
import type { HttpClient, HttpRequest, HttpResponse } from '../src/github/http';
import { gitBlobSha1 } from '../src/core/sha1';

function json(status: number, data: unknown): HttpResponse {
  return { status, text: JSON.stringify(data), json: data, headers: {} };
}

class FakeHttp implements HttpClient {
  readonly requests: HttpRequest[] = [];

  constructor(
    private readonly handler: (request: HttpRequest) => HttpResponse,
  ) {}

  async request(request: HttpRequest): Promise<HttpResponse> {
    this.requests.push(request);
    return this.handler(request);
  }
}

function createApi(handler: (request: HttpRequest) => HttpResponse, branch = 'main') {
  const http = new FakeHttp(handler);
  const api = new GitHubApi(http, {
    token: 'token',
    owner: 'me',
    repo: 'vault',
    branch,
  });
  return { api, http };
}

describe('GitHubApi', () => {
  it('returns null for a branch that does not exist yet', async () => {
    const { api } = createApi(() => json(404, { message: 'Not Found' }));
    await expect(api.getHead()).resolves.toBeNull();
  });

  it('resolves the head commit and its tree', async () => {
    const { api, http } = createApi((request) => {
      if (request.url.includes('/git/ref/')) {
        return json(200, { object: { sha: 'commit-sha', type: 'commit' } });
      }
      return json(200, { tree: { sha: 'tree-sha' } });
    });

    await expect(api.getHead()).resolves.toEqual({
      commit: 'commit-sha',
      tree: 'tree-sha',
    });
    expect(http.requests[0].url).toContain('/repos/me/vault/git/ref/heads/main');
    expect(http.requests[0].headers?.Authorization).toBe('Bearer token');
  });

  it('keeps slashes in branch names', async () => {
    const { api, http } = createApi(
      (request) =>
        request.url.includes('/git/ref/')
          ? json(200, { object: { sha: 'c' } })
          : json(200, { tree: { sha: 't' } }),
      'feature/sync',
    );
    await api.getHead();
    expect(http.requests[0].url).toContain('/git/ref/heads/feature/sync');
  });

  it('requests recursive trees and reports truncation', async () => {
    const { api, http } = createApi(() =>
      json(200, { sha: 't', truncated: true, tree: [] }),
    );
    const tree = await api.getTree('t');
    expect(http.requests[0].url).toContain('?recursive=1');
    expect(tree.truncated).toBe(true);
  });

  it('decodes blobs that contain embedded newlines', async () => {
    const content = 'hello';
    const encoded = Buffer.from(content).toString('base64');
    const { api } = createApi(() =>
      json(200, { content: `${encoded.slice(0, 4)}\n${encoded.slice(4)}`, encoding: 'base64' }),
    );
    const bytes = await api.getBlob('sha');
    expect(Buffer.from(bytes).toString()).toBe(content);
  });

  it('decodes the empty blob (0 bytes) instead of rejecting it', async () => {
    const { api } = createApi(() =>
      json(200, { content: '', encoding: 'base64' }),
    );
    const bytes = await api.getBlob('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
    expect(bytes.byteLength).toBe(0);
  });

  it('creates blobs with base64 content and verifies the returned sha', async () => {
    const data = utf8Encode('payload');
    const expected = gitBlobSha1(data);
    const { api, http } = createApi(() => json(201, { sha: expected }));

    await expect(api.createBlob(data)).resolves.toBe(expected);
    const body = JSON.parse(http.requests[0].body as string);
    expect(body.encoding).toBe('base64');
    expect(Buffer.from(body.content, 'base64').toString()).toBe('payload');
  });

  it('sends a non-forced ref update to the plural refs endpoint', async () => {
    const { api, http } = createApi(() => json(200, {}));
    await api.updateRef('commit-sha');
    expect(http.requests[0].method).toBe('PATCH');
    expect(http.requests[0].url).toContain('/git/refs/heads/main');
    expect(JSON.parse(http.requests[0].body as string)).toEqual({
      sha: 'commit-sha',
      force: false,
    });
  });

  it('creates the initial ref for an empty repository', async () => {
    const { api, http } = createApi(() => json(201, {}));
    await api.createRef('commit-sha');
    expect(http.requests[0].method).toBe('POST');
    expect(JSON.parse(http.requests[0].body as string)).toEqual({
      ref: 'refs/heads/main',
      sha: 'commit-sha',
    });
  });

  it('maps auth failures to actionable errors', async () => {
    const { api } = createApi(() => json(401, { message: 'Bad credentials' }));
    const error = await api.getUser().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GitHubError);
    expect((error as GitHubError).status).toBe(401);
    expect((error as Error).message).toContain('Bad credentials');
    expect((error as Error).message).toContain('トークン');
  });
});
