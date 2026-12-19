"use strict";

const { Plugin, PluginSettingTab, Setting, Notice, Platform, setIcon } = require("obsidian");
const { execFile } = require("child_process");

const DEFAULT_SETTINGS = {
  repoUrl: "",
  token: "",
  branch: "main",
  showFloatingButton: true,
  ctrlSToPush: true,
};

class GitSyncLite extends Plugin {
  async onload() {
    this.busy = false;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) || {});
    // 旧設定（owner / repo）から URL を補完
    if (!this.settings.repoUrl && this.settings.owner && this.settings.repo) {
      this.settings.repoUrl = "https://github.com/" + this.settings.owner + "/" + this.settings.repo;
    }
    this.fabEls = [];

    this.statusEl = this.addStatusBarItem();
    this.statusEl.addClass("sgs-status");
    this.statusText = this.statusEl.createSpan({ cls: "sgs-status-text", text: "GitSync: 待機" });
    this.statusEl.addEventListener("click", () => this.runPush());

    this.addRibbonIcon("cloud-upload", "Push（git add/commit/push）", () => this.runPush());
    this.addRibbonIcon("cloud-download", "Pull（git fetch/reset/clean）", () => this.runPull());

    this.addCommand({
      id: "git-push",
      name: "Push（git add -A / commit / push --force）",
      callback: () => this.runPush(),
    });
    this.addCommand({
      id: "git-pull",
      name: "Pull（git fetch / reset --hard / clean）",
      callback: () => this.runPull(),
    });
    this.addCommand({
      id: "git-full-sync",
      name: "完全同期（Pull → Push）",
      callback: async () => {
        await this.runPull();
        await this.runPush();
      },
    });

    this.addSettingTab(new GitSyncLiteSettingTab(this.app, this));

    this.setupFab();

    this.registerDomEvent(document, "keydown", (evt) => {
      if (!this.settings.ctrlSToPush) return;
      const mod = evt.ctrlKey || evt.metaKey;
      if (mod && (evt.key === "s" || evt.key === "S")) {
        evt.preventDefault();
        this.runPush();
      }
    });
  }

  onunload() {
    this.removeFab();
  }

  vaultPath() {
    const ad = this.app.vault.adapter;
    if (!ad) return null;
    if (ad.basePath) return ad.basePath;
    if (typeof ad.getBasePath === "function") return ad.getBasePath();
    return null;
  }

  canRunGit() {
    if (Platform.isMobile) {
      new Notice("GitSync Lite: git コマンド同期は PC（デスクトップ）専用です。");
      return false;
    }
    if (!this.vaultPath()) {
      new Notice("GitSync Lite: Vault のパスを取得できませんでした。");
      return false;
    }
    return true;
  }

  git(args) {
    return new Promise((resolve) => {
      execFile(
        "git",
        args,
        { cwd: this.vaultPath(), windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
        (err, stdout, stderr) => {
          resolve({ ok: !err, stdout: stdout || "", stderr: stderr || "", err });
        }
      );
    });
  }

  // 入力された URL + トークンから認証付きリモートURLを組み立てる
  authRemoteUrl() {
    const url = (this.settings.repoUrl || "").trim();
    if (!url) return null;
    let u = url.replace(/\.git$/i, "") + ".git";
    const token = (this.settings.token || "").trim();
    if (token && /^https:\/\//i.test(u)) {
      u = u.replace(/^https:\/\//i, "https://x-access-token:" + encodeURIComponent(token) + "@");
    }
    return u;
  }

  redact(text) {
    let s = String(text || "");
    const token = (this.settings.token || "").trim();
    if (token) s = s.split(token).join("***");
    s = s.replace(/x-access-token:[^@\s/]+@/g, "x-access-token:***@");
    return s;
  }

  // git diff の --shortstat を解析して ファイル数・追加行・削除行 を返す
  async diffStat(args) {
    const r = await this.git(args);
    const s = r.ok ? r.stdout.trim() : "";
    const mf = s.match(/(\d+)\s+files? changed/);
    const mi = s.match(/(\d+)\s+insertions?\(\+\)/);
    const md = s.match(/(\d+)\s+deletions?\(-\)/);
    return {
      files: mf ? parseInt(mf[1], 10) : 0,
      ins: mi ? parseInt(mi[1], 10) : 0,
      del: md ? parseInt(md[1], 10) : 0,
      raw: s,
    };
  }

  formatStat(prefix, stat, extra) {
    let msg;
    if (!stat || (stat.files === 0 && stat.ins === 0 && stat.del === 0)) {
      msg = prefix + "完了（変更なし）";
    } else {
      msg = prefix + "完了: " + stat.files + " ファイル, +" + stat.ins + " / -" + stat.del + " 行";
    }
    if (extra) msg += " / " + extra;
    return msg;
  }

  failStep(title, step, res) {
    const last = this.redact((res.stderr || res.stdout || "").trim().split("\n").filter(Boolean).slice(-1)[0]);
    new Notice("GitSync Lite: " + title + " 失敗（" + step + "）\n" + (last || "unknown error"), 10000);
    this.setStatus("エラー: " + step, "is-error");
  }

  async doPush() {
    if (this.busy) {
      new Notice("GitSync Lite: 処理中です。");
      return;
    }
    if (!this.canRunGit()) return;
    const branch = this.settings.branch || "main";
    this.busy = true;
    this.setStatus("Push 中…", "is-syncing");
    try {
      let r = await this.git(["add", "-A"]);
      if (!r.ok) return this.failStep("Push", "add", r);

      const st = await this.git(["status", "--porcelain"]);
      const hasChanges = st.ok && st.stdout.trim().length > 0;

      let stat = { files: 0, ins: 0, del: 0 };
      if (hasChanges) {
        stat = await this.diffStat(["diff", "--cached", "--shortstat"]);
        r = await this.git(["commit", "-m", "vault update"]);
        if (!r.ok) return this.failStep("Push", "commit", r);
      }

      const remoteUrl = this.authRemoteUrl();
      const pushArgs = remoteUrl
        ? ["-c", "remote.origin.url=" + remoteUrl, "push", "--force", "origin", branch]
        : ["push", "--force", "origin", branch];
      r = await this.git(pushArgs);
      if (!r.ok) return this.failStep("Push", "push", r);

      const msg = this.formatStat("Push", hasChanges ? stat : null);
      this.setStatus(msg, "");
      new Notice("GitSync Lite: " + msg);
    } finally {
      this.busy = false;
    }
  }

  runPush() {
    return this.doPush();
  }

  async runPull() {
    if (this.busy) {
      new Notice("GitSync Lite: 処理中です。");
      return;
    }
    if (!this.canRunGit()) return;
    const branch = this.settings.branch || "main";
    this.busy = true;
    this.setStatus("Pull 中…", "is-syncing");
    try {
      const before = await this.git(["rev-parse", "HEAD"]);

      const remoteUrl = this.authRemoteUrl();
      const fetchArgs = remoteUrl
        ? ["-c", "remote.origin.url=" + remoteUrl, "fetch", "origin"]
        : ["fetch", "origin"];
      let r = await this.git(fetchArgs);
      if (!r.ok) return this.failStep("Pull", "fetch", r);

      const dry = await this.git(["clean", "-nd"]);
      const cleaned = dry.ok ? dry.stdout.split("\n").filter((l) => l.trim()).length : 0;

      r = await this.git(["reset", "--hard", "origin/" + branch]);
      if (!r.ok) return this.failStep("Pull", "reset", r);

      r = await this.git(["clean", "-fd"]);
      if (!r.ok) return this.failStep("Pull", "clean", r);

      let stat = { files: 0, ins: 0, del: 0 };
      if (before.ok) {
        stat = await this.diffStat(["diff", "--shortstat", before.stdout.trim(), "HEAD"]);
      }
      const msg = this.formatStat("Pull", stat, cleaned > 0 ? "未追跡 " + cleaned + " 件削除" : "");
      this.setStatus(msg, "");
      new Notice("GitSync Lite: " + msg);
    } finally {
      this.busy = false;
    }
  }

  setStatus(text, cls) {
    if (this.statusText) this.statusText.setText(text);
    if (!this.statusEl) return;
    this.statusEl.removeClass("is-syncing", "is-error", "is-dirty");
    if (cls) this.statusEl.addClass(cls);
  }

  setupFab() {
    this.removeFab();
    if (!this.settings.showFloatingButton) return;
    const desktop = !Platform.isMobile;
    const pull = this.makeFab("cloud-download", "Pull（git）", () => this.runPull());
    const push = this.makeFab("save", "Push（git）", () => this.runPush());
    pull.addClass("sgs-fab--pull");
    if (desktop) {
      pull.addClass("sgs-fab--desktop");
      push.addClass("sgs-fab--desktop");
    }
    document.body.appendChild(pull);
    document.body.appendChild(push);
    this.fabEls = [pull, push];
  }

  makeFab(icon, label, onClick) {
    const el = document.createElement("div");
    el.className = "sgs-fab";
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", label);
    const iconWrap = document.createElement("span");
    iconWrap.className = "sgs-fab-icon";
    setIcon(iconWrap, icon);
    el.appendChild(iconWrap);
    el.addEventListener("click", onClick);
    return el;
  }

  removeFab() {
    (this.fabEls || []).forEach((el) => el.remove());
    this.fabEls = [];
  }
}

class GitSyncLiteSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "GitSync Lite" });
    containerEl.createEl("p", {
      cls: "sgs-settings-intro",
      text:
        "Push / Pull は Vault フォルダで git コマンドを実行します（PC専用）。URL とトークンを入力するとその認証情報で push / fetch します。空欄なら git の通常認証（Git Credential Manager）を使います。",
    });

    new Setting(containerEl)
      .setName("リポジトリURL")
      .setDesc("例: https://github.com/owner/repo")
      .addText((t) =>
        t
          .setPlaceholder("https://github.com/owner/repo")
          .setValue(this.plugin.settings.repoUrl || "")
          .onChange(async (v) => {
            this.plugin.settings.repoUrl = (v || "").trim();
            await this.plugin.saveData(this.plugin.settings);
          })
      );

    new Setting(containerEl)
      .setName("トークン（PAT）")
      .setDesc("対象リポジトリの Contents: Read and write 権限。data.json に保存され同期対象外です")
      .addText((t) => {
        t.inputEl.type = "password";
        t.inputEl.autocomplete = "off";
        t.setPlaceholder("ghp_... / github_pat_...")
          .setValue(this.plugin.settings.token || "")
          .onChange(async (v) => {
            this.plugin.settings.token = (v || "").trim();
            await this.plugin.saveData(this.plugin.settings);
          });
      });

    new Setting(containerEl)
      .setName("ブランチ")
      .setDesc("push / pull の対象ブランチ")
      .addText((t) =>
        t.setValue(this.plugin.settings.branch).onChange(async (v) => {
          this.plugin.settings.branch = (v || "").trim() || "main";
          await this.plugin.saveData(this.plugin.settings);
        })
      );

    new Setting(containerEl)
      .setName("フローティングボタン")
      .setDesc("右下に Pull / Push ボタンを表示")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.showFloatingButton).onChange(async (v) => {
          this.plugin.settings.showFloatingButton = v;
          await this.plugin.saveData(this.plugin.settings);
          this.plugin.setupFab();
        })
      );

    new Setting(containerEl)
      .setName("Ctrl/Cmd+S で Push")
      .setDesc("保存キーで Push を実行")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.ctrlSToPush).onChange(async (v) => {
          this.plugin.settings.ctrlSToPush = v;
          await this.plugin.saveData(this.plugin.settings);
        })
      );

    const path = this.plugin.vaultPath();
    containerEl.createEl("p", {
      cls: "sgs-settings-status",
      text: "Vault パス: " + (path || "(取得できません)"),
    });

    new Setting(containerEl)
      .setName("接続テスト")
      .setDesc("リポジトリURLとトークンで接続できるか確認します")
      .addButton((b) =>
        b.setButtonText("テスト").onClick(async () => {
          const url = this.plugin.authRemoteUrl();
          if (!url) {
            new Notice("リポジトリURLを入力してください。");
            return;
          }
          const r = await this.plugin.git(["ls-remote", "--heads", url]);
          new Notice(
            r.ok
              ? "接続OK\n" + this.plugin.redact(r.stdout.trim()).slice(0, 500)
              : "接続失敗\n" + this.plugin.redact((r.stderr || r.stdout || "").trim()).slice(0, 500),
            8000
          );
        })
      );

    new Setting(containerEl)
      .setName("git の状態を確認")
      .setDesc("git remote -v の結果を表示します")
      .addButton((b) =>
        b.setButtonText("remote -v").onClick(async () => {
          const r = await this.plugin.git(["remote", "-v"]);
          new Notice(r.ok ? r.stdout.trim() || "(remote が未設定です)" : "git error: " + this.plugin.redact(r.stderr), 10000);
        })
      );
  }
}

module.exports = GitSyncLite;
module.exports.default = GitSyncLite;
