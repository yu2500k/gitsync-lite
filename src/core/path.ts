/** Normalize a vault-relative path to forward slashes without leading/trailing slashes. */
export function normalizePath(input: string): string {
  const parts: string[] = [];
  for (const part of (input || '').replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join('/');
}

export function dirname(input: string): string {
  const path = normalizePath(input);
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

export function basename(input: string): string {
  const path = normalizePath(input);
  const index = path.lastIndexOf('/');
  return index < 0 ? path : path.slice(index + 1);
}

export function extname(input: string): string {
  const name = basename(input);
  const index = name.lastIndexOf('.');
  return index <= 0 ? '' : name.slice(index);
}

/** Dot files and dot directories are never synced (matches Obsidian's own indexing). */
export function isHiddenPath(input: string): boolean {
  return normalizePath(input)
    .split('/')
    .some((segment) => segment.startsWith('.') && segment !== '.' && segment !== '..');
}

const globCache = new Map<string, RegExp>();

function globToRegex(pattern: string): RegExp {
  const cached = globCache.get(pattern);
  if (cached) return cached;

  let path = pattern.replace(/\\/g, '/');
  const anchored = path.startsWith('/');
  path = path.replace(/^\/+/, '');
  if (path.endsWith('/')) path += '**';
  const hasSlash = anchored || path.includes('/');

  let regex = '';
  for (let i = 0; i < path.length; i++) {
    const char = path[i];
    if (char === '*') {
      if (path[i + 1] === '*') {
        if (path[i + 2] === '/') {
          regex += '(?:.*/)?';
          i += 2;
        } else {
          regex += '.*';
          i += 1;
        }
      } else {
        regex += '[^/]*';
      }
    } else if (char === '?') {
      regex += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(char)) {
      regex += `\\${char}`;
    } else {
      regex += char;
    }
  }

  const prefix = hasSlash ? '^' : '(?:^|.*/)';
  const suffix = hasSlash ? '$' : '(?:/.*)?$';
  const compiled = new RegExp(prefix + regex + suffix);
  globCache.set(pattern, compiled);
  return compiled;
}

/**
 * Glob-ish exclusion matcher.
 * - `*.canvas` matches at any depth.
 * - `folder/**` matches the folder and everything inside it.
 * - Leading `/` and `#` comments are tolerated.
 * Negation (`!`) is intentionally not supported.
 */
export function isExcluded(path: string, patterns: readonly string[]): boolean {
  const normalized = normalizePath(path);
  for (const raw of patterns) {
    const pattern = raw.trim();
    if (!pattern || pattern.startsWith('#') || pattern.startsWith('!')) continue;
    if (globToRegex(pattern).test(normalized)) return true;
  }
  return false;
}

export function buildConflictPath(
  input: string,
  deviceName: string,
  timestamp: number,
  attempt = 1,
): string {
  const dir = dirname(input);
  const name = basename(input);
  const ext = extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  const safeDevice = (deviceName || 'device').replace(/[^\w-]+/g, '_').slice(0, 24);
  const suffix = attempt > 1 ? `-${attempt}` : '';
  const fileName = `${stem}.conflict-${safeDevice}-${stamp}${suffix}${ext}`;
  return dir ? `${dir}/${fileName}` : fileName;
}
