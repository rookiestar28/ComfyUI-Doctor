# ComfyUI-Doctor

繁中 | [简中](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Español](README.es.md) | [English](../../README.md) |

<div align="center">
<img src="../../assets/icon.png" alt="ComfyUI Doctor">
</div>

ComfyUI-Doctor 是 ComfyUI 的即時診斷與除錯助手。它會擷取執行期錯誤、辨識可能相關的節點脈絡、顯示可操作的本機建議，並可選擇透過 LLM 聊天流程進行更深入的疑難排解。

## 最新更新

最新更新內容以英文 README 為準，請參閱 [Latest Updates](../../README.md#latest-updates---click-to-expand)。

## 核心功能

- 從啟動階段開始即時擷取 ComfyUI console/error 輸出。
- 內建 58 個 JSON 錯誤模式建議，包含 22 個核心模式與 36 個社群擴充模式。
- 當 ComfyUI 提供足夠事件資料時，會針對近期 workflow 執行錯誤擷取並驗證節點脈絡。
- 可依公開 graph 證據將合適的巢狀 validation error 顯示在外層 subgraph，同時保留來源節點資訊。
- 模型資產診斷會優先採用 ComfyUI 的即時 model registry，並以受限方式掃描巢狀 subgraph 與自訂模型副檔名。
- 模型路徑會先通過 real-path containment；`Authorization` 與 `X-API-Key` 值則一律遮蔽。
- Doctor settings 會停用 host setting-change telemetry；Desktop 執行環境身分與私有 state 儲存來源則分開判定。
- Doctor 側邊欄包含 **對話**、**統計**、**設定** 頁面，與 **錯誤報告** 面板一樣跟隨 ComfyUI 的淺色或深色主題。
- 可選用 OpenAI-compatible services、Anthropic、Gemini、xAI、OpenRouter、Ollama、LMStudio 進行 LLM 分析，並使用統一的 provider request/response 處理。
- 對外 LLM 請求具備隱私控制，包含路徑、金鑰、Email、IP 的清理模式。
- 可選用伺服器端憑證儲存，支援 admin guard 與靜態加密儲存。
- 提供本機診斷、統計、plugin trust report、telemetry 控制，以及社群回饋預覽/提交工具。
- Doctor API 失敗回應採用一致的 JSON error envelope。
- UI 與建議支援英文、繁體中文、簡體中文、日文、韓文、德文、法文、義大利文、西班牙文。
- 保留數值與不透明字串節點 ID（包括冒號與特殊字元）；Locate 與允許的修復會精確解析目標，拒絕有歧義的修復目標。
- 辨識核心 Switch／Branch 節點的可選輸入，同時保留真正缺少必要輸入與 broken-link 的診斷。
- 聊天提問預設不會附帶 workflow；需在 Settings 開啟「聊天提問時一併傳送工作流程」才會傳送（預設關閉）。聊天回覆以允許清單清理器呈現，且不會顯示回覆中的圖片。當錯誤來自與目前開啟的工作流程不同的工作流程時，即使開啟也不會傳送。
- 節點 ID 格式錯誤或重複的節點仍會保留其診斷結果（但不提供 Locate 或修復目標），單一異常欄位不再使整個 workflow lint 中止。

## 截圖

<div align="center">
<img src="../../assets/chat-ui.png" alt="Doctor chat interface">
</div>

<div align="center">
<img src="../../assets/doctor-side-bar.png" alt="Doctor sidebar">
</div>

## 安裝

### ComfyUI-Manager

1. 開啟 ComfyUI 並點選 **Manager**。
2. 選擇 **Install Custom Nodes**。
3. 搜尋 `ComfyUI-Doctor`。
4. 安裝後重新啟動 ComfyUI。

### 手動安裝

```bash
cd ComfyUI/custom_nodes/
git clone https://github.com/rookiestar28/ComfyUI-Doctor.git
```

Clone 完成後重新啟動 ComfyUI。Doctor 應會輸出啟動診斷資訊，並註冊 `Doctor` 側邊欄入口。

## 基本使用

### 自動診斷

安裝後，Doctor 會被動記錄 ComfyUI 執行期輸出、偵測 traceback、比對已知錯誤模式，並在側邊欄與可選的右側報告面板顯示最新診斷。
使用可選 LLM 分析時，Doctor 會透過同一個結構化 pipeline 建立 prompt context；該 pipeline 負責清理敏感資訊、節點脈絡、執行紀錄、workflow pruning 與系統資訊。

右側 **錯誤報告** 面板會顯示 **最近診斷**，並附有 **建議** 與 **在畫布上定位節點**；**對話** 頁面中對應的錯誤卡片還會增加 **使用 AI 分析**。

<div align="center">
<img src="../../assets/error-report.png" alt="Doctor error report panel">
</div>

<div align="center">
<img src="../../assets/Analyze%20with%20AI.png" alt="Doctor chat error card with Locate Node on Canvas and Analyze with AI">
</div>

### Doctor 側邊欄

在 ComfyUI 左側側邊欄開啟 **Doctor**。標題列會顯示狀態點、Doctor 版本與 **GitHub** 連結，並以 **對話**、**統計**、**設定** 切換頁面。側邊欄與 **錯誤報告** 面板跟隨 ComfyUI 的淺色或深色主題。

- **對話**：檢視最新錯誤脈絡，使用 **在畫布上定位節點** 或 **使用 AI 分析**，提出後續除錯問題，在 **建議修正** 方塊中以 **套用** 套用建議的修正，用 **停止生成** 停止進行中的回覆，並在最新回覆下使用 **重新生成**。
- **統計**：查看近期錯誤趨勢（**錯誤統計**）、**診斷**、**信任與健康**、telemetry 控制與回饋工具（**快速社群回饋 (GitHub PR)**）。**執行診斷** 會指出提前停止或無法執行的檢查，其分數只涵蓋已完成的檢查；已有一次執行進行中時，第二次執行會被拒絕；**確認** 與 **忽略** 在重新執行後仍會保留。
- **設定**：選擇語言、LLM provider、base URL、model、隱私模式、自動開啟行為，以及可選的伺服器端憑證儲存。
  設定分為 **一般**（語言與 **啟用 Doctor（需要重啟）**）、**AI 連線** 與 **隱私與行為**。**儲存設定** 會儲存變更；多數變更在重新整理介面後生效，啟用 Doctor 需要重啟。**進階金鑰儲存 (伺服器端)** 是位於 **儲存設定** 下方的摺疊區段。
  base URL 必須是 ComfyUI 伺服器核准的 LLM 目的地：內建官方 provider、本機 Ollama/LM Studio，或伺服器管理者在 `DOCTOR_LLM_ALLOWED_BASE_URLS` 列出的 URL（請參閱 [Configuration and Security](../CONFIGURATION_SECURITY.md#llm-destinations)）。伺服器端儲存的金鑰只會送往其所屬的目的地。

**在畫布上定位節點** 與 **套用** 只作用於產生該錯誤的工作流程。若開啟的是另一個工作流程，它們會拒絕並顯示提示（「此錯誤來自與目前開啟的工作流程不同的工作流程」或「此修正針對的不是目前開啟的工作流程」）。來源工作流程未知時，只進行節點類別檢查。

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

在 canvas 上按右鍵，新增 **Smart Debug Node**，並將它放入 workflow 中以檢查流經的資料，而不改變 workflow 輸出。

## 可選 LLM 設定

雲端 provider 需要透過 session-only UI 欄位、環境變數，或可選的 admin-gated server store 提供憑證。Ollama 與 LMStudio 等本機 provider 可在沒有雲端憑證的情況下運作。
Doctor 會標準化 OpenAI-compatible APIs、Anthropic、Ollama 的 provider-specific request/response 格式，讓 chat、single-shot analysis、model listing、connectivity check 共用一致的後端行為。
可選的伺服器端儲存是設定中的 **進階金鑰儲存 (伺服器端)**；展開後會顯示每個 provider 的金鑰來源（**環境變數**、**伺服器** 或 **未設定**）。

<div align="center">
<img src="../../assets/key_store.png" alt="Doctor advanced key store">
</div>

建議預設值：

- 對雲端 provider，將 **隱私模式** 設為 **基本（建議）** 或 **嚴格（最大隱私）**。
- 在共享或類 production 環境中使用環境變數。
- 在共享伺服器上設定 `DOCTOR_ADMIN_TOKEN` 與 `DOCTOR_REQUIRE_ADMIN_TOKEN=1`。每次載入頁面後，在 **進階金鑰儲存 (伺服器端)** 輸入一次憑證即可；憑證只能使用可列印的 ASCII 字元。
- 只在單使用者桌面環境中保留 local-only loopback convenience mode。它信任連線方的位址，因此同一台機器上的反向代理會讓遠端請求看起來像本機請求，且失敗的管理員嘗試不受速率限制。

## 文件

- [User Guide](../USER_GUIDE.md)：UI 導覽、診斷、隱私模式、LLM 設定與回饋流程。
- [Architecture](../ARCHITECTURE.md)：host startup、backend/frontend boundaries、data flows、security/storage boundaries 與 test lanes。
- [Configuration and Security](../CONFIGURATION_SECURITY.md)：環境變數、admin guard 行為、憑證儲存、outbound safety、telemetry 與 CSP 注意事項。
- [API Reference](../API_REFERENCE.md)：公開的 Doctor 與 debugger endpoints。
- [OpenAPI Contract](../openapi.json)：machine-readable API contract。
- [Validation Guide](../VALIDATION.md)：本機 full-gate 指令與可選的 focused、integration、stress、compatibility、coverage、audit lanes。
- [Security Audit](../SECURITY_AUDIT.md)：季度 audit cadence、report template、manual checks、optional external scanners 與 evidence handling。
- [Plugin Guide](../PLUGIN_GUIDE.md)：社群 plugin trust model 與 plugin authoring notes。
- [Plugin Migration](../PLUGIN_MIGRATION.md)：plugin manifest 與 allowlist 的 migration tooling。
- [Outbound Safety](../OUTBOUND_SAFETY.md)：static checker 與 outbound request safety rules。
- [Contributing](../../CONTRIBUTING.md)：setup、development workflow、validation expectations 與 PR readiness。

## 支援的錯誤模式

錯誤模式以 JSON 檔案存放於 `patterns/`，可在不修改程式碼的情況下更新。

| Pack | Count |
| --- | ---: |
| Core builtin patterns | 22 |
| Community extension patterns | 36 |
| **Total** | **58** |

社群 pack 目前涵蓋常見的 ControlNet、LoRA、VAE、AnimateDiff、IPAdapter、FaceRestore、checkpoint、sampler、scheduler 與 CLIP 失敗模式。

## 驗證

若要執行本機 CI-parity 驗證，請使用專案 full-test script：

```powershell
powershell -File scripts/run_full_tests_windows.ps1
```

```bash
bash scripts/run_full_tests_linux.sh
```

Full gate 會涵蓋 supply-chain checks、secrets detection、pre-commit hooks、host-like startup validation、backend unit tests、frontend unit tests 與 frontend Playwright E2E tests。明確的分階段指令與可選 lanes 請參閱 [Validation Guide](../VALIDATION.md)。

## 需求

- ComfyUI custom-node 環境。
- Python 3.10 或更新版本。
- 只有開發驗證需要 Node.js：full gate 需要 22.12 以上的 22.x 或 24.x；單獨執行 `npm test`（frontend E2E）可使用 `>=18 <26`。
- 除 ComfyUI 內建環境與 Python standard library 之外，不需要額外 runtime Python package dependency。
- ComfyUI 透過反向代理子路徑提供服務時 Doctor 也能運作：所有後端呼叫都經由主機自己的 API，因此代理必須轉發 `<base>/api/...`。

## 授權

MIT License

## 貢獻

歡迎提交錯誤模式與文件貢獻。若要修改程式碼，請在開啟 pull request 前執行完整 validation gate，並避免提交產生的本機狀態、log、憑證或內部規劃檔案。
