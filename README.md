# GitSync Lite

GitHub のトークンを1つ設定するだけで、PC と iPhone の vault を同期する Obsidian プラグインです。git クライアントは不要です。

## 特徴

- **自動 Pull**: 起動時と、アプリに戻ったときに GitHub の最新を取得
- **ワンタップ保存**: PC・モバイルの右下ボタン、または Ctrl+S / Cmd+S で Push
- **設定ファイル同期**: テーマ・スニペット（必要ならプラグインも）を Pull で取り込み
- **差分同期**: Git blob SHA で比較し、変更されたファイルだけ送受信
- **競合安全**: 両方の内容を `*.conflict-<端末>-<日時>` として保持
- **同時 Push 対応**: ブランチが進んでいたら最新の head から自動再試行
- **簡単設定**: リポジトリURLを貼るだけ（ブランチは `main` 固定）
- **iOS / Android 対応**: Obsidian の `requestUrl` を使用

## インストール

### BRAT

1. Obsidian に [BRAT](https://github.com/TfTHacker/obsidian42-brat) を入れる
2. リポジトリ `yu2500k/gitsync-lite` を追加
3. **GitSync Lite** をインストールして有効化

### 手動

`main.js`、`manifest.json`、`styles.css` を
`<vault>/.obsidian/plugins/gitsync-lite/` に置いて有効化します。

> 現在は BRAT または手動でインストールしてください。

## セットアップ

1. GitHub で **private リポジトリ** を作成
2. **Fine-grained PAT** を発行
   - Repository access: 対象リポジトリのみ
   - Permissions: **Contents: Read and write**
3. Obsidian の設定 → **GitSync Lite**
4. リポジトリURLを貼り付け（例: `https://github.com/owner/repo`）
5. トークンを貼り付けて「テスト」→「保存」

トークンは1回設定すれば、失効・削除しない限り使い回せます。

## 使い方

| 操作 | PC | モバイル |
| --- | --- | --- |
| Pull | リボン / コマンド / ステータスバーを Shift+クリック | リボン / コマンド |
| 保存（Push） | 右下の保存ボタン / **Ctrl+S** / ステータスバー | 右下の保存ボタン |
| 完全同期 | ステータスバーを右クリック / コマンド | 保存ボタンの長押し / コマンド |

- `Ctrl+S`（Mac は `Cmd+S`）での保存は設定で ON/OFF できます（既定 ON、切り替え後はプラグインを再読み込み）
- 自動 Pull はどちらも設定で OFF にできます
- 復帰時 Pull は「5秒以上離れていた場合・最短2分間隔」で動作します

## 競合したとき

- **Pull 中の競合**: GitHub 版を本体に採用し、ローカル版を競合ファイルとして保存
- **Push 中の競合**: ローカル版を本体に採用し、GitHub 版を競合ファイルとして保存
- 競合ファイルは次回保存で GitHub にもアップロードされます。内容を確認して手動で統合してください。

## 同期対象

設定の「設定ファイルを同期」で、`.obsidian` の取り込み範囲を選べます。

| モード | 同期する内容 |
| --- | --- |
| しない（既定） | vault の通常ファイルのみ |
| 書式のみ | `appearance.json` と `snippets/**`（テーマ・スニペット） |
| すべて | 上記に加えて `themes/**`・`plugins/**` などの設定一式 |

- どのモードでも、ワークスペース（`workspace.json`）・各プラグインの `data.json`（トークン等）・このプラグイン自身は同期しません
- 設定ファイルの競合はコピーを作らず、GitHub 側の内容で上書きします
- 設定の「除外パターン」（glob形式）で追加除外できます

状態・バックアップは `.obsidian/plugins/gitsync-lite/` に保存され、アップロードされません。

## ネットワークとセキュリティ

- 接続先は `https://api.github.com` のみ
- テレメトリ・解析はありません
- トークンは端末内の `data.json` に保存され、同期対象外です
- 最小権限（対象リポジトリの Contents: Read and write）を推奨

## 制限

- ブランチは `main` 固定
- `.obsidian` の同期は既定で OFF（「設定ファイルを同期」で任意に有効化）
- 1ファイル 100MB まで（大きなバイナリは非推奨）
- 大文字小文字だけが違うパスは、2つ目以降をスキップします
- UI は日本語です

## 開発

```sh
npm install
npm test
npm run typecheck
npm run build
```

## ライセンス

[MIT](LICENSE)
