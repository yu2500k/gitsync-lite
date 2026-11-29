export interface ParsedRepoUrl {
  owner: string;
  repo: string;
  branch?: string;
}

const OWNER_REPO_RE = /^[A-Za-z0-9._-]+$/;

/**
 * Parse the common ways a GitHub repository is copied:
 *
 * - https://github.com/owner/repo
 * - https://github.com/owner/repo.git
 * - https://github.com/owner/repo/tree/develop
 * - git@github.com:owner/repo.git
 * - owner/repo
 * - github.com/owner/repo
 */
export function parseRepoUrl(input: string): ParsedRepoUrl | null {
  const raw = (input || '').trim();
  if (!raw) return null;

  let value = raw;
  if (/^(www\.)?github\.com\//i.test(value)) {
    value = `https://${value}`;
  }

  let path: string;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    if (!/^(www\.)?github\.com$/i.test(url.hostname)) return null;
    path = decodeURIComponent(url.pathname);
  } else if (/^git@github\.com:/i.test(value)) {
    path = value.slice('git@github.com:'.length);
  } else if (/^[^/\s]+\/[^/\s]+/.test(value)) {
    path = value;
  } else {
    return null;
  }

  path = path.split('?')[0].split('#')[0];
  const parts = path
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;

  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!OWNER_REPO_RE.test(owner) || !OWNER_REPO_RE.test(repo)) return null;
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') return null;

  let branch: string | undefined;
  const marker = parts[2];
  if ((marker === 'tree' || marker === 'commits') && parts.length >= 4) {
    branch = parts.slice(3).join('/');
  } else if (marker === 'blob' && parts.length >= 5) {
    // github.com/o/r/blob/<branch>/<path...> — only the first segment is
    // reliably the branch, since branch names may also contain slashes.
    branch = parts[3];
  }

  return branch ? { owner, repo, branch } : { owner, repo };
}
