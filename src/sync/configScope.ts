import { normalizePath } from '../core/path';
import type { ConfigSyncMode } from '../settings';

/**
 * Paths that are always excluded from config sync, regardless of mode:
 * - Workspace layouts are device-specific and must not be transferred.
 * - GitSync Lite must not overwrite itself while running.
 */
const ALWAYS_EXCLUDED = [
  '.obsidian/workspace.json',
  '.obsidian/workspace-mobile.json',
  '.obsidian/plugins/gitsync-lite',
  '.obsidian/plugins/simple-github-sync',
];

/** Plugin settings often contain tokens; never upload them implicitly. */
const PLUGIN_DATA_FILE = /^\.obsidian\/plugins\/[^/]+\/data\.json$/;

export function isConfigPath(path: string, mode: ConfigSyncMode): boolean {
  if (mode === 'off') return false;

  const normalized = normalizePath(path);
  if (!normalized.startsWith('.obsidian/')) return false;

  for (const excluded of ALWAYS_EXCLUDED) {
    if (normalized === excluded || normalized.startsWith(`${excluded}/`)) {
      return false;
    }
  }
  if (PLUGIN_DATA_FILE.test(normalized)) return false;

  if (mode === 'format') {
    return (
      normalized === '.obsidian/appearance.json' ||
      normalized.startsWith('.obsidian/snippets/') ||
      normalized.startsWith('.obsidian/themes/')
    );
  }

  return true;
}
