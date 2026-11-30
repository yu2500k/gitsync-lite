import { Platform, setIcon } from 'obsidian';
import type SimpleGitHubSyncPlugin from '../main';

export type UiState = 'idle' | 'syncing' | 'dirty' | 'error' | 'offline';

const ICONS: Record<UiState, string> = {
  idle: 'save',
  syncing: 'refresh-cw',
  dirty: 'save',
  error: 'alert-triangle',
  offline: 'cloud-off',
};

const LABELS: Record<UiState, string> = {
  idle: '保存済み',
  syncing: '同期中…',
  dirty: '未保存の変更',
  error: 'エラー',
  offline: 'オフライン',
};

/**
 * Desktop: status bar item (click = push, shift/right click = full sync).
 * Mobile: floating action button in the lower right corner, because Obsidian
 * on iOS has no status bar.
 */
export class SyncStatusUi {
  private statusEl: HTMLElement | null = null;
  private statusIcon: HTMLElement | null = null;
  private statusText: HTMLElement | null = null;
  private fab: HTMLElement | null = null;
  private fabIcon: HTMLElement | null = null;
  private state: UiState = 'idle';
  private label = '';

  constructor(private readonly plugin: SimpleGitHubSyncPlugin) {}

  mount(): void {
    try {
      this.statusEl = this.plugin.addStatusBarItem();
      this.statusEl.addClass('sgs-status');
      this.statusIcon = this.statusEl.createSpan({ cls: 'sgs-status-icon' });
      this.statusText = this.statusEl.createSpan({ cls: 'sgs-status-text' });
      this.statusEl.setAttr('role', 'button');
      this.statusEl.setAttr('tabindex', '0');
      this.statusEl.addEventListener('click', (event) => {
        if (event.shiftKey) void this.plugin.runFullSync();
        else void this.plugin.runPush();
      });
      this.statusEl.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        void this.plugin.runFullSync();
      });
      this.statusEl.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          void this.plugin.runPush();
        }
      });

      // Status bar items are appended in plugin load order, which is not
      // guaranteed. Move ours to the end so it sits at the far right; the
      // `order` rule in styles.css keeps it there if other plugins load later.
      this.statusEl.parentElement?.appendChild(this.statusEl);
    } catch (error) {
      // Mobile builds have no status bar; the FAB and commands still work.
      this.statusEl = null;
      this.statusIcon = null;
      this.statusText = null;
    }
    this.refresh();
  }

  /** Re-evaluates whether the floating save button should exist and redraws the icons. */
  refresh(): void {
    const wantFab = this.plugin.settings.showFloatingButton;
    if (wantFab && !this.fab) this.createFab();
    if (!wantFab && this.fab) {
      this.fab.remove();
      this.fab = null;
      this.fabIcon = null;
    }
    this.render();
  }

  setState(state: UiState, label = ''): void {
    this.state = state;
    this.label = label;
    this.render();
  }

  render(): void {
    const icon = ICONS[this.state];
    const text = this.label || LABELS[this.state];

    if (this.statusEl) {
      for (const cls of ['is-dirty', 'is-syncing', 'is-error', 'is-offline']) {
        this.statusEl.toggleClass(cls, stateClass(this.state) === cls);
      }
      const last = this.plugin.state.lastSync
        ? new Date(this.plugin.state.lastSync).toLocaleString()
        : '未同期';
      this.statusEl.setAttr('aria-label', `GitHub同期: ${text}`);
      this.statusEl.setAttr(
        'title',
        `${text}（最終同期: ${last} / クリック: 保存 / Shift+クリック: 完全同期）`,
      );
    }
    if (this.statusIcon) setIcon(this.statusIcon, icon);
    if (this.statusText) this.statusText.setText(text);

    if (this.fab) {
      for (const cls of ['is-dirty', 'is-syncing', 'is-error', 'is-offline']) {
        this.fab.toggleClass(cls, stateClass(this.state) === cls);
      }
      this.fab.setAttr('aria-label', `GitHubに保存 (${text})`);
      this.fab.setAttr('title', `GitHubに保存 (${text})`);
      if (this.fabIcon) setIcon(this.fabIcon, icon);
    }
  }

  destroy(): void {
    this.statusEl?.remove();
    this.statusEl = null;
    this.fab?.remove();
    this.fab = null;
  }

  private createFab(): void {
    const classes = ['sgs-fab'];
    if (!Platform.isMobile) classes.push('sgs-fab--desktop');
    this.fab = document.body.createDiv({
      cls: classes.join(' '),
      attr: {
        role: 'button',
        tabindex: '0',
        'aria-label': 'GitHubに保存',
      },
    });
    this.fabIcon = this.fab.createSpan({ cls: 'sgs-fab-icon' });
    this.fab.addEventListener('click', () => void this.plugin.runPush());
    this.fab.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      void this.plugin.runFullSync();
    });
    this.fab.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        void this.plugin.runPush();
      }
    });
  }
}

function stateClass(state: UiState): string {
  switch (state) {
    case 'dirty':
      return 'is-dirty';
    case 'syncing':
      return 'is-syncing';
    case 'error':
      return 'is-error';
    case 'offline':
      return 'is-offline';
    default:
      return '';
  }
}
