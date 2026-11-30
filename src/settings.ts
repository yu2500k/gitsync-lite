export const FIXED_BRANCH = 'main';

export type ConfigSyncMode = 'off' | 'format' | 'all';

export interface SyncSettings {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  deviceName: string;
  autoPullOnStartup: boolean;
  autoPullOnResume: boolean;
  showFloatingButton: boolean;
  ctrlSToPush: boolean;
  configSyncMode: ConfigSyncMode;
  createBackups: boolean;
  excludedPatterns: string[];
}

export const DEFAULT_EXCLUDED_PATTERNS = [
  '.obsidian/workspace.json',
  '.obsidian/workspace-mobile.json',
  '.obsidian/plugins/gitsync-lite/**',
  '.trash/**',
  '.gitsync-lite/**',
  'node_modules/**',
  '**/.DS_Store',
];

export function defaultSettings(deviceName: string): SyncSettings {
  return {
    token: '',
    owner: '',
    repo: '',
    branch: FIXED_BRANCH,
    deviceName,
    autoPullOnStartup: true,
    autoPullOnResume: true,
    showFloatingButton: true,
    ctrlSToPush: true,
    configSyncMode: 'off',
    createBackups: true,
    excludedPatterns: [...DEFAULT_EXCLUDED_PATTERNS],
  };
}

export function mergeSettings(
  defaults: SyncSettings,
  raw: unknown,
): SyncSettings {
  if (!raw || typeof raw !== 'object') return defaults;
  const record = raw as Record<string, unknown>;
  const merged: SyncSettings = { ...defaults };

  if (typeof record.token === 'string') merged.token = record.token.trim();
  if (typeof record.owner === 'string') merged.owner = record.owner.trim();
  if (typeof record.repo === 'string') merged.repo = record.repo.trim();
  // The branch is fixed to main to keep setup simple and avoid typos.
  merged.branch = FIXED_BRANCH;
  if (typeof record.deviceName === 'string') {
    merged.deviceName = record.deviceName.trim() || defaults.deviceName;
  }
  if (typeof record.autoPullOnStartup === 'boolean') {
    merged.autoPullOnStartup = record.autoPullOnStartup;
  }
  if (typeof record.autoPullOnResume === 'boolean') {
    merged.autoPullOnResume = record.autoPullOnResume;
  }
  if (typeof record.showFloatingButton === 'boolean') {
    merged.showFloatingButton = record.showFloatingButton;
  } else if (typeof record.showMobileButton === 'boolean') {
    // Backwards compatibility with the mobile-only setting.
    merged.showFloatingButton = record.showMobileButton;
  }
  if (typeof record.createBackups === 'boolean') {
    merged.createBackups = record.createBackups;
  }
  if (typeof record.ctrlSToPush === 'boolean') {
    merged.ctrlSToPush = record.ctrlSToPush;
  }
  if (
    record.configSyncMode === 'off' ||
    record.configSyncMode === 'format' ||
    record.configSyncMode === 'all'
  ) {
    merged.configSyncMode = record.configSyncMode;
  }
  if (Array.isArray(record.excludedPatterns)) {
    merged.excludedPatterns = record.excludedPatterns
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  return merged;
}
