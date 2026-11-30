import { App, Modal, Notice, PluginSettingTab, Setting, type TextComponent } from 'obsidian';
import { errorMessage } from '../core/errors';
import { parseRepoUrl } from '../core/repoUrl';
import type SimpleGitHubSyncPlugin from '../main';
import { DEFAULT_EXCLUDED_PATTERNS } from '../settings';
import type { ConfigSyncMode } from '../settings';

export class SyncSettingTab extends PluginSettingTab {
  private urlHint: HTMLElement | null = null;

  constructor(
    app: App,
    private readonly plugin: SimpleGitHubSyncPlugin,
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass('sgs-settings');
    this.urlHint = null;

    containerEl.createEl('p', {
      cls: 'sgs-settings-intro',
      text: '1つのGitHubトークンで iPhone / PC の vault を同期します。起動時に自動で pull し、保存ボタンで push します。',
    });

    this.renderStatus(containerEl);
    this.renderConnection(containerEl);
    this.renderBehavior(containerEl);
    this.renderExclusions(containerEl);
    this.renderDangerZone(containerEl);
  }

  private renderStatus(containerEl: HTMLElement): void {
    const settings = this.plugin.settings;
    const state = this.plugin.state;
    const box = containerEl.createDiv({ cls: 'sgs-settings-status' });

    const last = state.lastSync
      ? new Date(state.lastSync).toLocaleString()
      : '未同期';
    box.createEl('div', {
      cls: 'sgs-repo-line',
      text: `リモート: ${settings.owner || '(未設定)'}/${settings.repo || '(未設定)'} @ ${settings.branch || 'main'}`,
    });
    box.createEl('div', { text: `最終同期: ${last}` });
    box.createEl('div', {
      text: `追跡ファイル: ${Object.keys(state.files).length} 件`,
    });
    if (state.commit) {
      box.createEl('div', { text: `直近のコミット: ${state.commit.slice(0, 10)}` });
    }

    new Setting(containerEl)
      .setName('今すぐ同期')
      .setDesc('Pull はGitHubの内容を取得、Push はローカルの変更を保存します。')
      .addButton((button) =>
        button.setButtonText('Pull').onClick(() => void this.plugin.runPull()),
      )
      .addButton((button) =>
        button.setButtonText('Push (保存)').onClick(() => void this.plugin.runPush()),
      )
      .addButton((button) =>
        button
          .setButtonText('完全同期')
          .setCta()
          .onClick(() => void this.plugin.runFullSync()),
      );
  }

  private renderConnection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName('接続').setHeading();

    const settings = this.plugin.settings;
    let urlText: TextComponent | null = null;
    let ownerText: TextComponent | null = null;
    let repoText: TextComponent | null = null;

    const currentUrl =
      settings.owner && settings.repo
        ? `https://github.com/${settings.owner}/${settings.repo}`
        : '';

    new Setting(containerEl)
      .setName('リポジトリURL')
      .setDesc(
        'GitHubのリポジトリURLを貼り付けるだけで、オーナーとリポジトリを自動入力します（ブランチは main 固定）。',
      )
      .addText((text) => {
        urlText = text;
        text
          .setPlaceholder('https://github.com/yu2500k/test-vault')
          .setValue(currentUrl)
          .onChange(async (value) => {
            if (!value.trim()) {
              this.urlHint?.setText('');
              return;
            }
            const parsed = parseRepoUrl(value);
            if (!parsed) {
              this.urlHint?.setText(
                'URLを認識できませんでした（例: https://github.com/owner/repo）',
              );
              return;
            }

            const s = this.plugin.settings;
            s.owner = parsed.owner;
            s.repo = parsed.repo;
            await this.plugin.saveSettings();

            ownerText?.setValue(s.owner);
            repoText?.setValue(s.repo);
            this.urlHint?.setText(`→ ${s.owner}/${s.repo}（ブランチ: main）`);
            this.refreshStatusLine();
          });
      });

    this.urlHint = containerEl.createDiv({ cls: 'sgs-url-hint' });

    new Setting(containerEl)
      .setName('GitHubトークン')
      .setDesc(
        'Fine-grained PAT（対象リポジトリの Contents: Read and write）を推奨。この端末の data.json にのみ保存され、同期対象外です。',
      )
      .addText((text) => {
        text.inputEl.type = 'password';
        text
          .setPlaceholder('github_pat_...')
          .setValue(this.plugin.settings.token)
          .onChange(async (value) => {
            this.plugin.settings.token = value.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName('オーナー')
      .setDesc('URLから自動入力されます。手動で修正もできます。')
      .addText((text) => {
        ownerText = text;
        text
          .setPlaceholder('your-name')
          .setValue(this.plugin.settings.owner)
          .onChange(async (value) => {
            this.plugin.settings.owner = value.trim();
            await this.plugin.saveSettings();
            urlText?.setValue(this.buildRepoUrl());
            this.refreshStatusLine();
          });
      });

    new Setting(containerEl)
      .setName('リポジトリ名')
      .setDesc('URLから自動入力されます。手動で修正もできます。')
      .addText((text) => {
        repoText = text;
        text
          .setPlaceholder('obsidian-vault')
          .setValue(this.plugin.settings.repo)
          .onChange(async (value) => {
            this.plugin.settings.repo = value.trim();
            await this.plugin.saveSettings();
            urlText?.setValue(this.buildRepoUrl());
            this.refreshStatusLine();
          });
      });

    new Setting(containerEl)
      .setName('ブランチ')
      .setDesc('main に固定されています。');

    new Setting(containerEl)
      .setName('接続テスト')
      .setDesc('トークン・リポジトリ・ブランチと、書き込み権限（Blob作成・Ref更新）を確認します。リポジトリの内容は変更されません。')
      .addButton((button) =>
        button.setButtonText('テスト').onClick(async () => {
          button.setDisabled(true);
          try {
            new Notice(await this.plugin.testConnection(), 6000);
          } catch (error) {
            new Notice(`接続できません: ${errorMessage(error)}`, 10000);
          } finally {
            button.setDisabled(false);
          }
        }),
      )
      .addButton((button) =>
        button.setButtonText('privateリポジトリを作成').onClick(async () => {
          button.setDisabled(true);
          try {
            new Notice(await this.plugin.createRemoteRepo(), 8000);
            this.display();
          } catch (error) {
            new Notice(`作成できません: ${errorMessage(error)}`, 10000);
          } finally {
            button.setDisabled(false);
          }
        }),
      );
  }

  private buildRepoUrl(): string {
    const { owner, repo } = this.plugin.settings;
    return owner && repo ? `https://github.com/${owner}/${repo}` : '';
  }

  private refreshStatusLine(): void {
    const line = this.containerEl.querySelector<HTMLElement>('.sgs-repo-line');
    if (!line) return;
    const s = this.plugin.settings;
    line.setText(
      `リモート: ${s.owner || '(未設定)'}/${s.repo || '(未設定)'} @ ${s.branch || 'main'}`,
    );
  }

  private renderBehavior(containerEl: HTMLElement): void {
    new Setting(containerEl).setName('動作').setHeading();

    new Setting(containerEl)
      .setName('起動時にPullする')
      .setDesc('アプリ起動直後にGitHubの最新内容を取得し、リモートで削除されたファイルをローカルからも削除します。オフライン時はスキップします。')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoPullOnStartup).onChange(async (value) => {
          this.plugin.settings.autoPullOnStartup = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('アプリに戻ったときもPullする')
      .setDesc('iPhoneでアプリを開き直したときや、PCでObsidianのウィンドウに戻ったときに最新を取得します（5秒以上離れていた場合・最短2分間隔）。')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoPullOnResume).onChange(async (value) => {
          this.plugin.settings.autoPullOnResume = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('デバイス名')
      .setDesc('競合ファイル名に使われます（例: note.conflict-iphone-...md）')
      .addText((text) =>
        text
          .setPlaceholder('iphone')
          .setValue(this.plugin.settings.deviceName)
          .onChange(async (value) => {
            this.plugin.settings.deviceName = value.trim() || 'device';
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('保存ボタンを表示（PC・モバイル）')
      .setDesc('画面右下に保存（Push）ボタンを表示します。編集中いつでも押せます。')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.showFloatingButton).onChange(async (value) => {
          this.plugin.settings.showFloatingButton = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('Ctrl+Sで保存（Push）')
      .setDesc(
        'エディタで Ctrl+S（Macは Cmd+S）を押すとGitHubへ保存します。切り替えを反映するにはプラグインを再読み込みしてください。',
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.ctrlSToPush).onChange(async (value) => {
          this.plugin.settings.ctrlSToPush = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('設定ファイルを同期')
      .setDesc(
        'Pull時にテーマ・スニペット・プラグインなどを取り込む範囲を選びます。ワークスペースと各プラグインの data.json（トークン等）は同期されません。',
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOption('off', 'しない')
          .addOption('format', '書式のみ（テーマ・スニペット）')
          .addOption('all', 'すべて（プラグインを含む）')
          .setValue(this.plugin.settings.configSyncMode)
          .onChange(async (value) => {
            this.plugin.settings.configSyncMode = value as ConfigSyncMode;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('上書き前にバックアップ')
      .setDesc('Pull/Pushで上書き・削除する前に、元の内容を .obsidian/plugins/gitsync-lite/backups に保存します。')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.createBackups).onChange(async (value) => {
          this.plugin.settings.createBackups = value;
          await this.plugin.saveSettings();
        }),
      );
  }

  private renderExclusions(containerEl: HTMLElement): void {
    new Setting(containerEl).setName('除外').setHeading();

    new Setting(containerEl)
      .setName('同期から除外するパターン')
      .setDesc('1行に1つ。glob形式（例: *.canvas, private/**, attachments/large/**）。')
      .addTextArea((area) => {
        area.inputEl.rows = 8;
        area
          .setPlaceholder('*.canvas\nprivate/**')
          .setValue(this.plugin.settings.excludedPatterns.join('\n'))
          .onChange(async (value) => {
            this.plugin.settings.excludedPatterns = value
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean);
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName('除外パターンを初期値に戻す')
      .setDesc(DEFAULT_EXCLUDED_PATTERNS.join(' / '))
      .addButton((button) =>
        button.setButtonText('戻す').onClick(async () => {
          this.plugin.settings.excludedPatterns = [...DEFAULT_EXCLUDED_PATTERNS];
          await this.plugin.saveSettings();
          this.display();
        }),
      );
  }

  private renderDangerZone(containerEl: HTMLElement): void {
    new Setting(containerEl).setName('メンテナンス').setHeading();

    new Setting(containerEl)
      .setName('同期状態をリセット')
      .setDesc('次回のPullで全ファイルをGitHubと照合し直します。ローカルのファイルは削除されません。')
      .addButton((button) =>
        button
          .setWarning()
          .setButtonText('リセット')
          .onClick(() => {
            new ConfirmModal(
              this.app,
              '同期状態をリセットしますか？（ローカルファイルは削除されません）',
              () => {
                void (async () => {
                  this.plugin.resetSyncState();
                  await this.plugin.saveState();
                  new Notice('同期状態をリセットしました');
                  this.display();
                })();
              },
            ).open();
          }),
      );
  }
}

class ConfirmModal extends Modal {
  constructor(
    app: App,
    private readonly message: string,
    private readonly onConfirm: () => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.createEl('p', { text: this.message });
    new Setting(this.contentEl)
      .addButton((button) =>
        button.setButtonText('キャンセル').onClick(() => this.close()),
      )
      .addButton((button) =>
        button.setButtonText('リセット').setWarning().onClick(() => {
          this.close();
          this.onConfirm();
        }),
      );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
