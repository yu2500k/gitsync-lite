import { requestUrl } from 'obsidian';
import { OfflineError } from '../core/errors';
import type { HttpClient, HttpRequest, HttpResponse } from './http';

const REQUEST_TIMEOUT_MS = 60_000;

function parseJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Obsidian's requestUrl bypasses CORS restrictions, which is what makes the
 * GitHub API usable from Obsidian on iOS where fetch() would be blocked.
 */
export class ObsidianHttpClient implements HttpClient {
  async request(request: HttpRequest): Promise<HttpResponse> {
    let timer: number | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () => reject(new OfflineError('リクエストがタイムアウトしました')),
          REQUEST_TIMEOUT_MS,
        );
      });

      const response = await Promise.race([
        requestUrl({
          url: request.url,
          method: request.method ?? 'GET',
          headers: request.headers,
          body: request.body,
          throw: false,
        }),
        timeout,
      ]);

      return {
        status: response.status,
        text: response.text,
        json: parseJson(response.text),
        headers: (response.headers ?? {}) as Record<string, string>,
      };
    } catch (error) {
      if (error instanceof OfflineError) throw error;
      throw new OfflineError(
        error instanceof Error ? error.message : 'ネットワークエラー',
      );
    } finally {
      if (timer !== undefined) window.clearTimeout(timer);
    }
  }
}
