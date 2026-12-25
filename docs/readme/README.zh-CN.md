# ComfyUI-Doctor

[繁中](README.zh-TW.md) | 简中 | [日本語](README.ja.md) | [한국어](README.ko.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Español](README.es.md) | [English](../../README.md) |

<div align="center">
<img src="../../assets/icon.png" alt="ComfyUI Doctor">
</div>

ComfyUI-Doctor 是 ComfyUI 的实时诊断与调试助手。它会捕获运行时错误、识别可能相关的节点上下文、显示可执行的本地建议，并可选择使用 LLM 聊天流程进行更深入的排查。

## 最新更新

最新更新内容以英文 README 为准，请参阅 [Latest Updates](../../README.md#latest-updates---click-to-expand)。

## 核心功能

- 从启动阶段开始实时捕获 ComfyUI console/error 输出。
- 内置 58 个基于 JSON 的错误模式建议，包含 22 个核心模式与 36 个社区扩展模式。
- 当 ComfyUI 提供足够事件数据时，可针对近期 workflow 执行错误提取并验证节点上下文。
- 可根据公开 graph 证据将合适的嵌套 validation error 显示在外层 subgraph，同时保留来源节点信息。
- 模型资产诊断会优先使用 ComfyUI 的实时 model registry，并以有界方式扫描嵌套 subgraph 与自定义模型扩展名。
- 模型路径会先经过 real-path containment；`Authorization` 与 `X-API-Key` 值始终会被遮蔽。
- Doctor settings 会禁用 host setting-change telemetry；Desktop 运行环境身份与私有 state 存储来源会分别判定。
- Doctor 侧边栏包含 **对话**、**统计**、**设置** 页面，与 **错误报告** 面板一样跟随 ComfyUI 的浅色或深色主题。
- 可选用 OpenAI-compatible services、Anthropic、Gemini、xAI、OpenRouter、Ollama、LMStudio 进行 LLM 分析，并使用统一的 provider request/response 处理。
- 对外 LLM 请求具备隐私控制，包含路径、密钥、邮箱、IP 的清理模式。
- 可选用服务器端凭据存储，支持 admin guard 与静态加密存储。
- 提供本地诊断、统计、plugin trust report、telemetry 控制，以及社区反馈预览/提交工具。
- Doctor API 失败响应采用一致的 JSON error envelope。
- UI 与建议支持英文、繁体中文、简体中文、日文、韩文、德文、法文、意大利文、西班牙文。
- 保留数值与不透明字符串节点 ID（包括冒号与特殊字符）；Locate 与允许的修复会精确解析目标，拒绝有歧义的修复目标。
- 识别核心 Switch／Branch 节点的可选输入，同时保留真正缺少必要输入与 broken-link 的诊断。
- 聊天提问默认不会附带 workflow；需在 Settings 中开启“聊天提问时一并发送工作流”才会发送（默认关闭）。聊天回复通过允许列表清理器渲染，且不会显示回复中的图片。当错误来自与当前打开的工作流不同的工作流时，即使开启也不会发送。
- 节点 ID 格式错误或重复的节点仍会保留其诊断结果（但不提供 Locate 或修复目标），单个异常字段不再导致整个 workflow lint 中止。

## 截图

<div align="center">
<img src="../../assets/chat-ui.png" alt="Doctor chat interface">
</div>

<div align="center">
<img src="../../assets/doctor-side-bar.png" alt="Doctor sidebar">
</div>

## 安装

### ComfyUI-Manager

1. 打开 ComfyUI 并点击 **Manager**。
2. 选择 **Install Custom Nodes**。
3. 搜索 `ComfyUI-Doctor`。
4. 安装后重启 ComfyUI。

### 手动安装

```bash
cd ComfyUI/custom_nodes/
git clone https://github.com/rookiestar28/ComfyUI-Doctor.git
```

Clone 完成后重启 ComfyUI。Doctor 应会输出启动诊断信息，并注册 `Doctor` 侧边栏入口。

## 基本使用

### 自动诊断

安装后，Doctor 会被动记录 ComfyUI 运行时输出、检测 traceback、匹配已知错误模式，并在侧边栏与可选的右侧报告面板显示最新诊断。
使用可选 LLM 分析时，Doctor 会通过同一个结构化 pipeline 构建 prompt context；该 pipeline 负责清理敏感信息、节点上下文、执行日志、workflow pruning 与系统信息。

右侧 **错误报告** 面板会显示 **最近诊断**，并附有 **建议** 与 **在画布上定位节点**；**对话** 页面中对应的错误卡片还会增加 **使用 AI 分析**。

<div align="center">
<img src="../../assets/error-report.png" alt="Doctor error report panel">
</div>

<div align="center">
<img src="../../assets/Analyze%20with%20AI.png" alt="Doctor chat error card with Locate Node on Canvas and Analyze with AI">
</div>

### Doctor 侧边栏

在 ComfyUI 左侧侧边栏打开 **Doctor**。标题栏会显示状态点、Doctor 版本和 **GitHub** 链接，并通过 **对话**、**统计**、**设置** 切换页面。侧边栏和 **错误报告** 面板跟随 ComfyUI 的浅色或深色主题。

- **对话**：查看最新错误上下文，使用 **在画布上定位节点** 或 **使用 AI 分析**，提出后续调试问题，在 **建议修复** 框中用 **应用** 应用建议的修复，用 **停止生成** 停止正在进行的回复，并在最新回复下使用 **重新生成**。
- **统计**：查看近期错误趋势（**错误统计**）、**诊断**、**信任与健康**、telemetry 控制和反馈工具（**快速社区反馈 (GitHub PR)**）。**运行诊断** 会指出提前停止或无法运行的检查，其分数只涵盖已完成的检查；已有一次运行进行时，第二次运行会被拒绝；**确认** 与 **忽略** 在重新运行后仍会保留。
- **设置**：选择语言、LLM provider、base URL、model、隐私模式、自动打开行为，以及可选的服务器端凭据存储。
  设置分为 **常规**（语言和 **启用 Doctor (需要重启)**）、**AI 连接** 和 **隐私与行为**。**保存设置** 会保存更改；大多数更改在刷新界面后生效，启用 Doctor 需要重启。**高级密钥存储 (服务器端)** 是位于 **保存设置** 下方的折叠区域。
  base URL 必须是 ComfyUI 服务器批准的 LLM 目标：内置官方 provider、本机 Ollama/LM Studio，或服务器管理员在 `DOCTOR_LLM_ALLOWED_BASE_URLS` 中列出的 URL（参见 [Configuration and Security](../CONFIGURATION_SECURITY.md#llm-destinations)）。服务器端存储的密钥只会发送到其所属的目标。

**在画布上定位节点** 与 **应用** 只作用于产生该错误的工作流。若打开的是另一个工作流，它们会拒绝并显示提示（“此错误来自与当前打开的工作流不同的工作流”或“此修复针对的不是当前打开的工作流”）。来源工作流未知时，只进行节点类别检查。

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

在 canvas 上右键，添加 **Smart Debug Node**，并将其放入 workflow 中检查流经的数据，而不改变 workflow 输出。

## 可选 LLM 设置

云端 provider 需要通过 session-only UI 字段、环境变量，或可选的 admin-gated server store 提供凭据。Ollama 与 LMStudio 等本地 provider 可在没有云端凭据的情况下运行。
Doctor 会标准化 OpenAI-compatible APIs、Anthropic、Ollama 的 provider-specific request/response 格式，让 chat、single-shot analysis、model listing、connectivity check 共用一致的后端行为。
可选的服务器端存储是设置中的 **高级密钥存储 (服务器端)**；展开后会显示每个 provider 的密钥来源（**环境变量**、**服务器** 或 **未设置**）。

<div align="center">
<img src="../../assets/key_store.png" alt="Doctor advanced key store">
</div>

推荐默认值：

- 对云端 provider，将 **隐私模式** 设为 **基本（推荐）** 或 **严格（最大隐私）**。
- 在共享或类 production 环境中使用环境变量。
- 在共享服务器上设置 `DOCTOR_ADMIN_TOKEN` 与 `DOCTOR_REQUIRE_ADMIN_TOKEN=1`。每次加载页面后，在 **高级密钥存储 (服务器端)** 输入一次令牌即可；令牌只能使用可打印的 ASCII 字符。
- 只在单用户桌面环境中保留 local-only loopback convenience mode。它信任连接方的地址，因此同一台机器上的反向代理会让远程请求看起来像本地请求，且失败的管理员尝试不受速率限制。

## 文档

- [User Guide](../USER_GUIDE.md)：UI 导览、诊断、隐私模式、LLM 设置与反馈流程。
- [Architecture](../ARCHITECTURE.md)：host startup、backend/frontend boundaries、data flows、security/storage boundaries 与 test lanes。
- [Configuration and Security](../CONFIGURATION_SECURITY.md)：环境变量、admin guard 行为、凭据存储、outbound safety、telemetry 与 CSP 注意事项。
- [API Reference](../API_REFERENCE.md)：公开的 Doctor 与 debugger endpoints。
- [OpenAPI Contract](../openapi.json)：machine-readable API contract。
- [Validation Guide](../VALIDATION.md)：本地 full-gate 命令与可选的 focused、integration、stress、compatibility、coverage、audit lanes。
- [Security Audit](../SECURITY_AUDIT.md)：季度 audit cadence、report template、manual checks、optional external scanners 与 evidence handling。
- [Plugin Guide](../PLUGIN_GUIDE.md)：社区 plugin trust model 与 plugin authoring notes。
- [Plugin Migration](../PLUGIN_MIGRATION.md)：plugin manifest 与 allowlist 的 migration tooling。
- [Outbound Safety](../OUTBOUND_SAFETY.md)：static checker 与 outbound request safety rules。
- [Contributing](../../CONTRIBUTING.md)：setup、development workflow、validation expectations 与 PR readiness。

## 支持的错误模式

错误模式以 JSON 文件存放于 `patterns/`，可在不修改代码的情况下更新。

| Pack | Count |
| --- | ---: |
| Core builtin patterns | 22 |
| Community extension patterns | 36 |
| **Total** | **58** |

社区 pack 目前涵盖常见的 ControlNet、LoRA、VAE、AnimateDiff、IPAdapter、FaceRestore、checkpoint、sampler、scheduler 与 CLIP 失败模式。

## 验证

若要执行本地 CI-parity 验证，请使用项目 full-test script：

```powershell
powershell -File scripts/run_full_tests_windows.ps1
```

```bash
bash scripts/run_full_tests_linux.sh
```

Full gate 会覆盖 supply-chain checks、secrets detection、pre-commit hooks、host-like startup validation、backend unit tests、frontend unit tests 与 frontend Playwright E2E tests。明确的分阶段命令与可选 lanes 请参阅 [Validation Guide](../VALIDATION.md)。

## 要求

- ComfyUI custom-node 环境。
- Python 3.10 或更新版本。
- 只有开发验证需要 Node.js：full gate 需要 22.12 以上的 22.x 或 24.x；单独运行 `npm test`（frontend E2E）可使用 `>=18 <26`。
- 除 ComfyUI 内置环境与 Python standard library 之外，不需要额外 runtime Python package dependency。
- ComfyUI 通过反向代理子路径提供服务时 Doctor 也能工作：所有后端调用都经由宿主自己的 API，因此代理必须转发 `<base>/api/...`。

## 许可证

MIT License

## 贡献

欢迎提交错误模式与文档贡献。若要修改代码，请在开启 pull request 前执行完整 validation gate，并避免提交生成的本地状态、日志、凭据或内部规划文件。
