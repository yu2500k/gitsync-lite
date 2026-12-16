## GitSync Liteについて
このObsidianプラグインは、Gitの知識がなくてもGitHubアカウント1つだけで全てのデバイスでGitで同期できるようにってのを目的にしたプラグインです。
元々は自分と友人のためにプラグインを作りましたが、世の中の迷えるObsidianユーザーにも使ってもらいたいと思い、公開しました。

## 使い方
1. GitHubアカウントにサインインする
2. プライベートリポジトリを作成


<p align="center"><img src="readme0.jpg" alt="リポジトリ作成"></p>


3. トークン発行


<p align="center"><img src="readme1.jpg" alt="トークン発行"></p>


4. GitSync Liteに戻って、トークンとリポジトリURLを打つ


<p align="center"><img src="readme2.jpg" alt="トークンとURL入力"></p>


5. 接続完了！

## GitSync Lite 機能詳細
- GitHubトークン1つでPC・スマホのVaultを同期（Git不要）
- Pull / Push / 完全同期（Pull→Push）に対応
- 差分同期で変更ファイルだけ送信
- 自動Pull（起動時・アプリ復帰時、ON/OFF可）
- 競合時は両方保持（.conflict-端末名-日時 を作成）
- 設定ファイル同期は「しない / 書式のみ / すべて」から選択
- workspace.json・data.json・プラグイン自身は常に除外
- 操作: リボン、コマンドパレット、右下ボタン、設定画面
- セキュリティ: 通信はGitHub APIのみ・トークンは端末内保存・テレメトリなし
- ブランチは main 固定、UIは日本語、モバイル対応
