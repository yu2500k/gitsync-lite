/** Thrown when the network is unreachable (or a request times out). */
export class OfflineError extends Error {
  constructor(message = 'Network request failed') {
    super(message);
    this.name = 'OfflineError';
  }
}

/** Thrown when the GitHub API responds with a non-2xx status. */
export class GitHubError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'GitHubError';
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
