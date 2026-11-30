import { MarkdownView, Notice, Platform, Plugin, TAbstractFile, TFile, normalizePath } from 'obsidian';
import { utf8Encode } from './core/base64';
import { GitHubApi } from './github/api';
import { ObsidianHttpClient } from './github/obsidianHttp';
import { OfflineError, errorMessage } from './core/errors';
import { isExcluded, isHiddenPath } from './core/path';
import { BackupStore } from './fs/backup';
import { ConfigFs } from './fs/configFs';
import { ObsidianFs } from './fs/obsidianFs';
import { pull } from './sync/pull';
import type { PullResult } from './sync/pull';
import { push } from './sync/push';
import type { PushResult } from './sync/push';
import { isConfigPath } from './sync/configScope';
import {
  mergePullResults,
  mergePushResults,
  splitStateByScope,
} from './sync/scope';
import {
  appendJournal,
  emptySyncState,
  parseSyncState,
} from './sync/state';
import type { JournalEntry, JournalKind, SyncState } from './sync/types';
import {
  FIXED_BRANCH,
  defaultSettings,
  mergeSettings,
  type SyncSettings,
} from './settings';
import { SyncStatusUi } from './ui/status';
import { SyncSettingTab } from './ui/settingsTab';

export default class SimpleGitHubSyncPlugin extends Plugin {
  settings: SyncSettings = defaultSettings('pc');
  state: SyncState = emptySyncState();

  private fs!: ObsidianFs;
  private backups!: BackupStore;
  private ui: SyncStatusUi | null = null;
  private busy = false;
  private suppressWatch = false;
  private suppressUntil = 0;
  private dirty = false;
  private pendingLogs: JournalEntry[] = [];
  private lastAutoPull = 0;
  private hiddenAt = 0;
  private resumeTimer: number | undefined;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.state = await this.loadState();

    this.fs = new ObsidianFs(this.app);
    this.backups = new BackupStore(
      this.app.vault.adapter,
      `${this.pluginDir()}/backups`,
    );

    this.ui = new SyncStatusUi(this);
    this.ui.mount();
    this.addSettingTab(new SyncSettingTab(this.app, this));
    this.registerCommands();
    this.registerVaultEvents();
    this.registerAutoPullTriggers();

    this.app.workspace.onLayoutReady(() => {
      this.ui?.refresh();
      void this.startupPull();
    });
  }

  onunload(): void {
    this.ui?.destroy();
    this.ui = null;
  }

  // ---------------------------------------------------------------- settings

  async loadSettings(): Promise<void> {
    const raw = await this.loadData();
    this.settings = mergeSettings(defaultSettings(detectDeviceName()), raw);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.ui?.refresh();
  }

  // ------------------------------------------------------------------- state

  async loadState(): Promise<SyncState> {
    try {
      const raw = await this.app.vault.adapter.read(this.statePath());
      return parseSyncState(JSON.parse(raw));
    } catch {
      return emptySyncState();
    }
  }

  async saveState(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      const dir = this.pluginDir();
      if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
      await adapter.write(this.statePath(), JSON.stringify(this.state, null, 2));
    } catch (error) {
      console.error('[gitsync-lite] failed to save sync state', error);
    }
  }

  resetSyncState(): void {
    this.state = emptySyncState();
    this.pendingLogs = [];
    this.dirty = false;
    this.ui?.setState('idle', '状態をリセット');
  }

  // -------------------------------------------------------------- connection

  async testConnection(): Promise<string> {
    const api = this.buildApi();
    if (!api) throw new Error('トークン・オーナー・リポジトリ名を入力してください');

    const user = await api.getUser();
    const repo = await api.getRepo();
    const head = await api.getHead();
    // Exercise the same write path a real push uses, so a read-only token is
    // caught here instead of failing later on save. This creates an orphan
    // blob that is not referenced by any commit.
    await api.createBlob(utf8Encode('gitsync-lite write test'));
    // Also exercise the ref update (PATCH /git/refs) with the current head so
    // a broken endpoint or missing permission is reported here. Same sha, so
    // the branch does not move.
    if (head) await api.updateRef(head.commit);
    const branchState = head ? 'ブランチOK' : 'ブランチは空（初回保存で作成）';
    const hint =
      repo.default_branch && repo.default_branch !== FIXED_BRANCH
        ? `（既定ブランチは ${repo.default_branch}。このプラグインは main 固定です）`
        : '';
    return `接続OK（読み書き）: ${user.login} / ${repo.full_name} / ${branchState}${hint}`;
  }

  async createRemoteRepo(): Promise<string> {
    const settings = this.settings;
    if (!settings.token) throw new Error('トークンを入力してください');
    if (!settings.repo) throw new Error('リポジトリ名を入力してください');

    const api = new GitHubApi(new ObsidianHttpClient(), {
      token: settings.token,
      owner: settings.owner || 'me',
      repo: settings.repo,
      branch: FIXED_BRANCH,
    });
    const user = await api.getUser();
    const created = await api.createRepo(settings.repo, true);

    settings.owner = user.login;
    await this.saveSettings();
    return `作成しました: ${created.full_name}（private）`;
  }

  // ------------------------------------------------------------------- sync

  async runPull(options: { startup?: boolean } = {}): Promise<boolean> {
    if (this.busy) {
      if (!options.startup) new Notice('同期処理中です。完了までお待ちください。');
      return false;
    }
    const api = this.buildApi();
    if (!api) {
      if (!options.startup) {
        new Notice('GitHub同期の設定（トークン・オーナー・リポジトリ）を完了してください。');
      }
      this.ui?.setState('idle', '未設定');
      return false;
    }

    // Make sure an open note is on disk before comparing/hashing it.
    await this.flushActiveEditor();

    this.busy = true;
    this.suppressWatch = true;
    this.ui?.setState('syncing', 'Pull中…');
    const stamp = Date.now();
    const hadDirty = this.dirty;

    try {
      const results: PullResult[] = [];
      const split = splitStateByScope(this.state, this.settings.configSyncMode);

      results.push(
        await pull({
          api,
          fs: this.fs,
          state: split.vault,
          now: stamp,
          deviceName: this.settings.deviceName,
          isSyncable: (path) => this.isSyncable(path),
          backup: this.backupFn(stamp),
          log: (kind, message) => this.log(kind, message),
        }),
      );

      const configFs = this.configFs();
      if (configFs) {
        results.push(
          await pull({
            api,
            fs: configFs,
            state: split.config,
            now: stamp,
            deviceName: this.settings.deviceName,
            isSyncable: (path) => isConfigPath(path, this.settings.configSyncMode),
            backup: this.backupFn(stamp),
            log: (kind, message) => this.log(kind, message),
            // Config files are regenerated by the apps; do not litter `.obsidian`
            // with conflict copies.
            conflictCopies: false,
          }),
        );
      }

      const result = mergePullResults(results);
      this.state = this.flushLogs(result.state);
      await this.saveState();
      this.dirty = hadDirty || result.conflicts > 0 || result.localChanges > 0;

      if (result.remoteEmpty) {
        this.ui?.setState('idle', '空のリポジトリ');
        if (!options.startup) {
          new Notice('GitHubリポジトリはまだ空です。保存すると最初のコミットを作成します。');
        }
      } else {
        this.ui?.setState(this.dirty ? 'dirty' : 'idle', this.dirty ? '未保存の変更' : '同期済み');
        if (result.conflicts > 0) {
          new Notice(
            `競合を検出しました（${result.conflicts}件）。.conflict ファイルを確認してください。`,
            9000,
          );
        } else if (result.downloaded > 0 || result.deleted > 0) {
          new Notice(
            `GitHubから取得しました（更新 ${result.downloaded} / 削除 ${result.deleted}）`,
            options.startup ? 4000 : 6000,
          );
        }
      }
      return true;
    } catch (error) {
      this.state = this.flushLogs(this.state);
      await this.saveState();
      this.handleError(error, 'Pull');
      return false;
    } finally {
      this.busy = false;
      this.suppressWatch = false;
      // File watcher events from our own writes may arrive slightly later.
      this.suppressUntil = Date.now() + 750;
      this.ui?.render();
    }
  }

  async runPush(): Promise<void> {
    if (this.busy) {
      new Notice('同期処理中です。完了までお待ちください。');
      return;
    }
    const api = this.buildApi();
    if (!api) {
      new Notice('GitHub同期の設定（トークン・オーナー・リポジトリ）を完了してください。');
      this.ui?.setState('idle', '未設定');
      return;
    }

    // A Ctrl+S save may still be in flight; flush it before hashing.
    await this.flushActiveEditor();

    this.busy = true;
    this.suppressWatch = true;
    this.ui?.setState('syncing', '保存中…');
    const stamp = Date.now();

    try {
      const results: PushResult[] = [];
      const split = splitStateByScope(this.state, this.settings.configSyncMode);

      results.push(
        await push({
          api,
          fs: this.fs,
          state: split.vault,
          now: stamp,
          deviceName: this.settings.deviceName,
          isSyncable: (path) => this.isSyncable(path),
          backup: this.backupFn(stamp),
          log: (kind, message) => this.log(kind, message),
        }),
      );

      const configFs = this.configFs();
      if (configFs) {
        results.push(
          await push({
            api,
            fs: configFs,
            state: split.config,
            now: stamp,
            deviceName: this.settings.deviceName,
            isSyncable: (path) => isConfigPath(path, this.settings.configSyncMode),
            backup: this.backupFn(stamp),
            log: (kind, message) => this.log(kind, message),
            conflictCopies: false,
          }),
        );
      }

      const result = mergePushResults(results);
      this.state = this.flushLogs(result.state);
      await this.saveState();
      this.dirty = result.conflicts > 0;
      this.ui?.setState(this.dirty ? 'dirty' : 'idle', this.dirty ? '競合あり' : '保存済み');

      if (result.conflicts > 0) {
        new Notice(
          `保存しましたが競合を検出しました（${result.conflicts}件）。.conflict ファイルを確認してください。`,
          9000,
        );
      } else if (result.noChanges) {
        new Notice('変更はありません（保存済み）');
      } else {
        new Notice(
          `GitHubに保存しました（更新 ${result.pushed} / 削除 ${result.deleted}）`,
        );
      }
    } catch (error) {
      this.state = this.flushLogs(this.state);
      await this.saveState();
      this.handleError(error, 'Push');
    } finally {
      this.busy = false;
      this.suppressWatch = false;
      this.suppressUntil = Date.now() + 750;
      this.ui?.render();
    }
  }

  async runFullSync(): Promise<void> {
    const pulled = await this.runPull();
    if (pulled) await this.runPush();
  }

  isSyncable(path: string): boolean {
    return (
      !isHiddenPath(path) && !isExcluded(path, this.settings.excludedPatterns)
    );
  }

  private registerAutoPullTriggers(): void {
    this.registerDomEvent(document, 'visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.hiddenAt = Date.now();
        return;
      }
      this.scheduleResumePull();
    });
    this.registerDomEvent(window, 'blur', () => {
      this.hiddenAt = Date.now();
    });
    this.registerDomEvent(window, 'focus', () => this.scheduleResumePull());
    this.register(() => {
      if (this.resumeTimer !== undefined) window.clearTimeout(this.resumeTimer);
    });
  }

  private async startupPull(): Promise<void> {
    if (!this.buildApi()) {
      this.ui?.setState('idle', '未設定');
      return;
    }
    if (!this.settings.autoPullOnStartup) return;
    this.lastAutoPull = Date.now();
    await this.runPull({ startup: true });
  }

  private scheduleResumePull(): void {
    if (!this.settings.autoPullOnResume) return;
    if (this.resumeTimer !== undefined) window.clearTimeout(this.resumeTimer);
    // Give Obsidian a moment to flush autosaved edits before touching files.
    this.resumeTimer = window.setTimeout(() => {
      this.resumeTimer = undefined;
      void this.autoPullOnResume();
    }, 1500);
  }

  private async autoPullOnResume(): Promise<void> {
    if (!this.settings.autoPullOnResume) return;
    if (this.busy) return;
    if (!this.buildApi()) return;
    if (!this.hiddenAt) return;

    const now = Date.now();
    const awayFor = now - this.hiddenAt;
    if (awayFor < 5000) return;
    if (now - this.lastAutoPull < 120_000) return;

    this.hiddenAt = 0;
    this.lastAutoPull = now;
    await this.runPull({ startup: true });
  }

  /** Flush the active note so a pull can compare the real on-disk content. */
  private async flushActiveEditor(): Promise<void> {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) return;
    try {
      await view.save();
    } catch {
      // Saving is best effort; pull still guards against overwriting edits.
    }
  }

  /** Config sync is active only when a mode other than `off` is selected. */
  private configFs(): ConfigFs | null {
    const mode = this.settings.configSyncMode;
    if (mode === 'off') return null;
    return new ConfigFs(this.app, (path) => isConfigPath(path, mode));
  }

  private backupFn(
    stamp: number,
  ): ((path: string, data: Uint8Array) => Promise<void>) | undefined {
    if (!this.settings.createBackups) return undefined;
    return (path, data) => this.backups.save(path, data, stamp);
  }

  private buildApi(): GitHubApi | null {
    const { token, owner, repo } = this.settings;
    if (!token || !owner || !repo) return null;
    return new GitHubApi(
      new ObsidianHttpClient(),
      {
        token,
        owner,
        repo,
        branch: FIXED_BRANCH,
      },
    );
  }

  private pluginDir(): string {
    const dir = this.manifest.dir;
    return dir
      ? normalizePath(dir)
      : `.obsidian/plugins/${this.manifest.id}`;
  }

  private statePath(): string {
    return `${this.pluginDir()}/sync-state.json`;
  }

  private log(kind: JournalKind, message: string): void {
    this.pendingLogs.push({ time: Date.now(), kind, message });
  }

  private flushLogs(state: SyncState): SyncState {
    let journal = state.journal;
    for (const entry of this.pendingLogs) {
      journal = appendJournal(journal, entry);
    }
    this.pendingLogs = [];
    return { ...state, journal };
  }

  private handleError(error: unknown, action: string): void {
    const offline = error instanceof OfflineError;
    const message = offline
      ? 'オフラインのようです。ネットワーク接続を確認してください。'
      : errorMessage(error);

    console.error(`[gitsync-lite] ${action} failed`, error);
    this.log('error', `${action}: ${message}`);
    this.state = this.flushLogs(this.state);
    void this.saveState();

    new Notice(
      `${action}できませんでした: ${message}`,
      offline ? 5000 : 9000,
    );
    this.ui?.setState(offline ? 'offline' : 'error', offline ? 'オフライン' : 'エラー');
  }

  private registerCommands(): void {
    this.addCommand({
      id: 'pull',
      name: 'GitHubから取得 (Pull)',
      callback: () => void this.runPull(),
    });
    this.addCommand({
      id: 'push',
      name: 'GitHubへ保存 (Push)',
      // Binding the standard save shortcut is opt-in; Obsidian asks plugins not
      // to override default hotkeys unless the user enables it.
      hotkeys: this.settings.ctrlSToPush
        ? [{ modifiers: ['Mod'], key: 's' }]
        : [],
      callback: () => void this.runPush(),
    });
    this.addCommand({
      id: 'full-sync',
      name: 'GitHubと完全同期 (Pull + Push)',
      callback: () => void this.runFullSync(),
    });

    this.addRibbonIcon('save', 'GitHubへ保存 (Push)', () => void this.runPush());
    this.addRibbonIcon('refresh-cw', 'GitHubから取得 (Pull)', () => void this.runPull());
  }

  private registerVaultEvents(): void {
    const mark = (file: TAbstractFile) => {
      if (this.busy || this.suppressWatch || Date.now() < this.suppressUntil) return;
      if (file instanceof TFile && !this.isSyncable(file.path)) return;
      if (!this.dirty) {
        this.dirty = true;
        this.ui?.setState('dirty', '未保存の変更');
      }
    };

    this.registerEvent(this.app.vault.on('modify', mark));
    this.registerEvent(this.app.vault.on('create', mark));
    this.registerEvent(this.app.vault.on('delete', mark));
    this.registerEvent(this.app.vault.on('rename', (file) => mark(file)));
  }
}

function detectDeviceName(): string {
  if (!Platform.isMobile) return 'pc';
  return Platform.isIosApp ? 'iphone' : 'android';
}
