# ComfyUI-Doctor

[繁中](README.zh-TW.md) | [简中](README.zh-CN.md) | 日本語 | [한국어](README.ko.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Español](README.es.md) | [English](../../README.md) |

<div align="center">
<img src="../../assets/icon.png" alt="ComfyUI Doctor">
</div>

ComfyUI-Doctor は、ComfyUI 向けのリアルタイム診断およびデバッグ支援ツールです。実行時エラーを取得し、関連する可能性が高いノードコンテキストを特定し、実行可能なローカル提案を表示します。必要に応じて、LLM チャット workflow を使ったより深いトラブルシューティングも利用できます。

## 最新更新

最新更新は英語版 README を基準にしています。[Latest Updates](../../README.md#latest-updates---click-to-expand) を参照してください。

## 主な機能

- 起動時から ComfyUI の console/error 出力をリアルタイムに取得します。
- 22 個の core pattern と 36 個の community-extension pattern を含む、58 個の JSON ベースのエラーパターン提案を内蔵しています。
- ComfyUI が十分なイベントデータを提供している場合、直近の workflow 実行エラーからノードコンテキストを検証付きで抽出します。
- 公開 graph の根拠がある場合、対象のネストされた validation error を外側の subgraph に表示し、元のノード情報を保持します。
- モデル資産診断は ComfyUI の live model registry を優先し、ネストされた subgraph とカスタム拡張子を上限付きで検査します。
- モデルパスには real-path containment を適用し、`Authorization` と `X-API-Key` の値は常にマスクします。
- Doctor settings は host setting-change telemetry を無効化し、Desktop runtime identity と private state storage source を個別に判定します。
- Doctor サイドバーには **チャット**、**統計**、**設定** のページがあり、**エラーレポート** パネルと同様に ComfyUI のライトテーマ／ダークテーマに従います。
- OpenAI-compatible services、Anthropic、Gemini、xAI、OpenRouter、Ollama、LMStudio による任意の LLM 分析に対応し、統一された provider request/response 処理を使います。
- 外部 LLM リクエスト向けに、パス、キー、メールアドレス、IP のサニタイズモードを含むプライバシー制御を提供します。
- 任意のサーバー側 credential store は、admin guarding と encryption-at-rest をサポートします。
- ローカル診断、統計、plugin trust report、telemetry 制御、community feedback のプレビュー/送信ツールを提供します。
- Doctor API の失敗応答は、一貫した JSON error envelope を使用します。
- UI と提案は、英語、繁体字中国語、簡体字中国語、日本語、韓国語、ドイツ語、フランス語、イタリア語、スペイン語に対応しています。
- コロンや特殊文字を含む数値／不透明文字列のノード ID を保持し、Locate と許可された修正では正確な対象を解決します。曖昧な対象への修正は拒否します。
- コアの Switch／Branch ノードの任意入力を認識し、実際の必須入力不足や broken link の診断は維持します。
- チャットの質問にはワークフローは含まれません。Settings で「チャットの質問にワークフローを同送する」を有効にした場合のみ送信されます（既定はオフ）。チャットの返信は許可リスト方式のサニタイザーで表示され、返信内の画像は表示されません。エラーが現在開いているものとは別のワークフローで発生した場合は、有効にしても送信されません。
- ノード ID が不正または重複しているノードも診断結果は保持されます（Locate や修正の対象にはなりません）。1 つの異常なフィールドで workflow lint 全体が中断されることもなくなりました。

## スクリーンショット

<div align="center">
<img src="../../assets/chat-ui.png" alt="Doctor chat interface">
</div>

<div align="center">
<img src="../../assets/doctor-side-bar.png" alt="Doctor sidebar">
</div>

## インストール

### ComfyUI-Manager

1. ComfyUI を開き、**Manager** をクリックします。
2. **Install Custom Nodes** を選択します。
3. `ComfyUI-Doctor` を検索します。
4. インストール後、ComfyUI を再起動します。

### 手動インストール

```bash
cd ComfyUI/custom_nodes/
git clone https://github.com/rookiestar28/ComfyUI-Doctor.git
```

Clone 後に ComfyUI を再起動してください。Doctor は起動診断を出力し、`Doctor` サイドバー項目を登録します。

## 基本的な使い方

### 自動診断

インストール後、Doctor は ComfyUI の実行時出力を受動的に記録し、traceback を検出し、既知のエラーパターンと照合して、最新の診断をサイドバーと任意の右側レポートパネルに表示します。
任意の LLM 分析を使用する場合、Doctor はサニタイズ、ノードコンテキスト、実行ログ、workflow pruning、システム情報を扱う同じ構造化 pipeline から prompt context を構築します。

右側の **エラーレポート** パネルには **最新の診断** が **提案** と **キャンバス上のノードを見つける** とともに表示されます。**チャット** タブの対応するエラーカードには **AIで分析する** が加わります。

<div align="center">
<img src="../../assets/error-report.png" alt="Doctor error report panel">
</div>

<div align="center">
<img src="../../assets/Analyze%20with%20AI.png" alt="Doctor chat error card with Locate Node on Canvas and Analyze with AI">
</div>

### Doctor サイドバー

ComfyUI の左サイドバーで **Doctor** を開きます。タイトルバーにはステータスの点、Doctor のバージョン、**GitHub** リンクが表示され、**チャット**、**統計**、**設定** でページを切り替えます。サイドバーと **エラーレポート** パネルは ComfyUI のライトテーマ／ダークテーマに従います。

- **チャット**：最新のエラーコンテキストを確認し、**キャンバス上のノードを見つける** または **AIで分析する** を使い、追加のデバッグ質問を行い、**修正案** ボックスの **適用** で提案された修正を適用し、実行中の返信を **生成を停止** で止め、最新の返信の下の **最後に再生成** を使います。
- **統計**：最近のエラー傾向（**エラー統計**）、**診断**、**信頼と健全性**、telemetry 制御、フィードバックツール（**クイックコミュニティフィードバック (GitHub PR)**）を確認します。**診断を実行** は、途中で停止した、または実行できなかったチェックを示し、スコアは完了したチェックのみを対象にします。実行中は 2 回目の実行が拒否されます。**確認** と **無視** は再実行後も保持されます。
- **設定**：言語、LLM provider、base URL、model、privacy mode、自動オープン動作、任意のサーバー側 credential storage を選択します。
  設定は **一般**（言語と **Doctor を有効にする (再起動が必要)**）、**AI 接続**、**プライバシーと動作** にまとめられています。**設定を保存** で変更を保存します。多くの変更は UI を更新すると反映され、Doctor の有効化には再起動が必要です。**アドバンスドキーストア (サーバーサイド)** は **設定を保存** の下にある折りたたみ式のセクションです。
  base URL は ComfyUI サーバーで承認された LLM 宛先である必要があります：組み込みの公式 provider、ローカルの Ollama/LM Studio、またはサーバー管理者が `DOCTOR_LLM_ALLOWED_BASE_URLS` に列挙した URL です（[Configuration and Security](../CONFIGURATION_SECURITY.md#llm-destinations) を参照）。サーバー側に保存されたキーは、その所属先にのみ送信されます。

**キャンバス上のノードを見つける** と **適用** は、エラーが発生したワークフローに対してのみ動作します。別のワークフローが開いている場合は通知を表示して実行を拒否します（「このエラーは、現在開いているワークフローとは別のワークフローで発生しました」または「この修正は、現在開いているワークフローとは別のワークフロー向けです」）。元のワークフローが不明な場合は、ノードクラスの確認のみが適用されます。

<div align="center">
<img src="../../assets/statistics_panel.png" alt="Doctor statistics tab">
</div>

<div align="center">
<img src="../../assets/Diagnostics.png" alt="Doctor diagnostics and Trust and Health cards">
</div>

<div align="center">
<img src="../../assets/feedback.png" alt="Doctor community feedback form">
</div>

<div align="center">
<img src="../../assets/settings.png" alt="Doctor settings tab">
</div>

### Smart Debug Node

Canvas を右クリックして **Smart Debug Node** を追加し、workflow output を変更せずに通過データを確認するため workflow 内に配置します。

## 任意の LLM 設定

クラウド provider では、session-only UI field、環境変数、または任意の admin-gated server store から credential を提供する必要があります。Ollama や LMStudio などのローカル provider は、クラウド credential なしで実行できます。
Doctor は OpenAI-compatible APIs、Anthropic、Ollama の provider-specific request/response 形式を正規化し、chat、single-shot analysis、model listing、connectivity check が同じバックエンド動作を共有できるようにします。
任意のサーバー側ストアは設定の **アドバンスドキーストア (サーバーサイド)** です。開くと、各 provider のキーの取得元（**環境変数**、**サーバー**、**未設定**）が表示されます。

<div align="center">
<img src="../../assets/key_store.png" alt="Doctor advanced key store">
</div>

推奨デフォルト：

- クラウド provider では **プライバシーモード** を **基本（推奨）** または **厳格（最大プライバシー）** に設定します。
- 共有環境または production に近い環境では環境変数を使用します。
- 共有サーバーでは `DOCTOR_ADMIN_TOKEN` と `DOCTOR_REQUIRE_ADMIN_TOKEN=1` を設定します。トークンはページを読み込むたびに一度、**アドバンスドキーストア (サーバーサイド)** で入力します。印字可能な ASCII 文字のみを使用してください。
- local-only loopback convenience mode は、単一ユーザーのデスクトップ用途のみに限定してください。接続元アドレスを信頼するため、同じマシン上のリバースプロキシ経由では遠隔からのリクエストもローカルに見え、失敗した管理者認証の試行にはレート制限がありません。

## ドキュメント

- [User Guide](../USER_GUIDE.md)：UI walkthrough、診断、privacy mode、LLM setup、feedback flow。
- [Architecture](../ARCHITECTURE.md)：host startup、backend/frontend boundaries、data flows、security/storage boundaries、test lanes。
- [Configuration and Security](../CONFIGURATION_SECURITY.md)：環境変数、admin guard behavior、credential storage、outbound safety、telemetry、CSP notes。
- [API Reference](../API_REFERENCE.md)：公開 Doctor endpoint と debugger endpoint。
- [OpenAPI Contract](../openapi.json)：machine-readable API contract。
- [Validation Guide](../VALIDATION.md)：ローカル full-gate コマンドと任意の focused、integration、stress、compatibility、coverage、audit lanes。
- [Security Audit](../SECURITY_AUDIT.md)：quarterly audit cadence、report template、manual checks、optional external scanners、evidence handling。
- [Plugin Guide](../PLUGIN_GUIDE.md)：community plugin trust model と plugin authoring notes。
- [Plugin Migration](../PLUGIN_MIGRATION.md)：plugin manifest と allowlist の migration tooling。
- [Outbound Safety](../OUTBOUND_SAFETY.md)：static checker と outbound request safety rules。
- [Contributing](../../CONTRIBUTING.md)：setup、development workflow、validation expectations、PR readiness。

## 対応エラーパターン

Pattern は `patterns/` 以下の JSON ファイルとして保存されており、コード変更なしで更新できます。

| Pack | Count |
| --- | ---: |
| Core builtin patterns | 22 |
| Community extension patterns | 36 |
| **Total** | **58** |

Community pack は現在、ControlNet、LoRA、VAE、AnimateDiff、IPAdapter、FaceRestore、checkpoint、sampler、scheduler、CLIP の一般的な失敗モードを対象にしています。

## 検証

ローカル CI-parity 検証には、プロジェクトの full-test script を使用します。

```powershell
powershell -File scripts/run_full_tests_windows.ps1
```

```bash
bash scripts/run_full_tests_linux.sh
```

Full gate は supply-chain checks、secrets detection、pre-commit hooks、host-like startup validation、backend unit tests、frontend unit tests、frontend Playwright E2E tests を対象にします。明示的な段階別コマンドと任意 lanes は [Validation Guide](../VALIDATION.md) を参照してください。

## 要件

- ComfyUI custom-node 環境。
- Python 3.10 以上。
- Node.js は開発時の検証にのみ必要です。Full gate には 22.12 以降の 22.x または 24.x、`npm test` 単体（frontend E2E）には `>=18 <26` が必要です。
- ComfyUI の bundled environment と Python standard library 以外に、runtime Python package dependency は不要です。
- ComfyUI がリバースプロキシのサブパス配下で提供されている場合も Doctor は動作します。すべてのバックエンド呼び出しはホスト自身の API を経由するため、プロキシは `<base>/api/...` を転送する必要があります。

## ライセンス

MIT License

## コントリビューション

エラーパターンとドキュメントの貢献を歓迎します。コード変更の場合は、pull request を開く前に full validation gate を実行し、生成されたローカル状態、ログ、credential、内部 planning file をコミットしないでください。
