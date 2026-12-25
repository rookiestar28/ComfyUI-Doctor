# ComfyUI-Doctor User Guide

This guide keeps the detailed user-facing workflow out of the main README while preserving the practical operating notes for daily use.

## Runtime Diagnostics

Doctor starts with ComfyUI and passively monitors runtime output. When it sees a traceback or known failure pattern, it records the event, matches the best local suggestion, and updates the Doctor UI.

Captured context can include:

- Python traceback text.
- Matched JSON pattern ID and localized suggestion.
- Recent ComfyUI execution/progress event context.
- Validated node ID, node name, node class, subgraph lineage, and custom-node path when available.
- Prompt-validation details normalized into safe local display summaries when ComfyUI reports structured validation errors.
- System context useful for debugging, such as Python, PyTorch, CUDA, and package information.

When optional LLM analysis is enabled, Doctor builds the LLM prompt context from the same analysis pipeline. That structured context can include the sanitized traceback, failed-node details, recent execution logs, a pruned workflow subset, and canonical system information.
Known host validation failures use Doctor's local catalog copy and grouping so repeated validation/runtime reports are easier to scan. Current aggregate validation groups, missing model/media/swap-node states, and duplicate validation/runtime reports are normalized for display; account precondition failures are filtered from the runtime error list. Unknown validation types fall back to generic safe copy while preserving enough detail for local debugging.
For nested workflows, eligible input-level validation failures can be surfaced
to the visible outer subgraph when public raw errors and graph links prove the
boundary. The displayed error retains its concrete source execution ID and
input provenance, and ambiguous topology stays on the source node.

## Doctor Sidebar

Open the **Doctor** entry from ComfyUI's left sidebar.

The title bar shows a status dot (**Status: error detected** or **Status: no errors**), the **Doctor** title, the Doctor version when it is known, a **GitHub** link, and the page switch with **Chat**, **Statistics** and **Settings**. Doctor follows the light or dark theme of ComfyUI.

### Chat Tab

The **Chat** tab shows the latest error as a card and supports optional LLM-assisted debugging.

With no error, the tab says **No errors detected** and **System running smoothly**. When an error is captured, the card shows the failing node's name (or **Unknown Error** when the error names no node), an **Error** chip, the time and category when known, the error text, the **Built-in suggestion:**, and **Show full error details**, which holds the whole error text and stays collapsed until you open it. Two buttons follow: **Locate Node on Canvas** (when the error names a node) and **Analyze with AI**. Until you analyze, the message list reads **Click "Analyze with AI" to start debugging**; after you clear the conversation it reads **Chat cleared. Click "Analyze with AI" to start again**.

A row of chips holds the AI provider, which you can switch there, and, once an analysis is available, the privacy mode (for example **Privacy: Basic**) and whether personal information was removed (**PII removed** or **No PII detected**). Each answer is a card labeled **AI Analysis** with its time.

Use it when:

- The built-in suggestion is not enough.
- You need a multi-turn explanation of a traceback.
- You want to compare likely causes across workflow, model, and environment context.

Cloud providers require a credential. Local providers such as Ollama and LMStudio can be used without a cloud credential.
Provider-specific request and response formats are normalized by Doctor's backend for chat, single-shot analysis, model listing, and connectivity checks.

Chat also works before any error has been captured. Type in the box (**Ask AI about this error...**) and press **Send**; **Clear** empties the conversation, and **Regenerate Last** below the last answer asks again. While a reply is being generated, a **Stop Generating** button cancels it; a failed request is shown as an error message in the conversation. Long workflow and traceback context is trimmed to the configured token budget before it is sent.
By default a chat question carries the latest error context but not your workflow. While it is off, a line under the box says so (**Questions send only the error content. To send the workflow too, turn it on in Settings.**). To let the assistant see the nodes around the failure, turn on **Send the workflow with chat questions** in the Settings tab: the workflow graph (node types, connections and widget values such as prompts and file names) is then sent with your questions to the selected AI provider, after the privacy mode has been applied. It is off by default, and a graph that is too large to send whole is left out.
Replies are rendered as markdown with code highlighting from Doctor's own bundled files; if those files are unavailable, replies are shown as plain text.
Fix suggestions appear as a **Suggested fix** box with an **Apply** button on assistant replies only. Applying one changes only the exact node the suggestion names, and values that do not fit the input are rejected.

### Statistics Tab

The **Statistics** tab (**Error Statistics**) groups operational views as cards:

- The header, with **Last updated** and a **Refresh** button.
- Recent error counts: **Total (30d)** and **Last 24h**.
- **Resolution Rate**, with the counts of **Resolved**, **Unresolved** and **Ignored** errors, and the **Mark as** controls for the latest error.
- **Top Error Patterns** and **Categories** (**Memory**, **Model Loading**, **Workflow**, **Framework** and **Generic**).
- **Diagnostics**: **Run Diagnostics** checks the open workflow and shows its **Health** score, the **Issues** found with their **Recommendation**, and the **Likely intent** signature checks.
- **Trust & Health**: a report for the Doctor runtime, plugin state, and supported nonfatal host fallback guidance.
- **Anonymous Telemetry**: optional local telemetry controls.
- **Quick Community Feedback (GitHub PR)**: preview and submit tools.
- **Reset statistics**, which clears all error history and cannot be undone.

Marking an error, acknowledging a diagnostics issue, changing or clearing telemetry, submitting feedback and resetting statistics are protected actions. When the server refuses one, Doctor shows the reason, for example that the server needs the admin token. A change that could not be saved to disk is shown as a failure.

When current ComfyUI reports that automatic DynamicVRAM fell back to the
legacy model patcher, Trust & Health can show fixed local guidance. Automatic
DynamicVRAM requires PyTorch 2.8 or later and working `comfy-aimdo`; this does
not change ComfyUI's base PyTorch 2.7 support. ComfyUI recommends PyTorch 2.12
or later for DynamicVRAM. Doctor does not turn these exact fallback warnings
into a runtime error or send the raw host message to an LLM/provider.

### Settings Tab

Use **Settings** for routine configuration. The settings are grouped, and **Save Settings** stores them; Doctor then asks you to refresh the interface to apply the changes:

- **General**: **Language** (the UI and suggestion language) and the **Enable Doctor (requires restart)** switch.
- **AI connection**: **AI Provider**, **Base URL**, a session-only **API Key** (cleared on reload), and **Model Name**, picked from a list that has a refresh button or typed in after **Enter model name manually**.
- **Privacy and behavior**: **Privacy Mode**, **Auto-open error report panel on new errors**, and whether chat questions also carry your workflow (**Send the workflow with chat questions**, off by default).
- **Advanced Key Store (Server-side)**, below the groups: optional server-side credential storage, with **Provider**, **API Key**, **Admin Token (used for all protected actions)**, **Save to Server** and **Delete**, and a **Provider Status:** list that shows whether each provider's key comes from the environment (**ENV**), the server store (**Server**) or nowhere (**None**). If the store is encrypted and the configured key is missing or different, it stays locked: saved keys are not used and saving or deleting is refused until the original key is restored (see [Server-Side Credential Store](CONFIGURATION_SECURITY.md#server-side-credential-store)). On a server that asks for an admin token, enter it here (or in the feedback form) once per page load: it is then used for marking errors, resetting statistics, acknowledging diagnostics issues, telemetry, feedback and the key store. It is not saved (see [Admin Guard](CONFIGURATION_SECURITY.md#admin-guard)).

Doctor also registers compatibility defaults through the current ComfyUI frontend settings API so modern frontend builds retain expected defaults. The sidebar Settings tab remains the recommended surface for normal use.
All Doctor-owned frontend settings explicitly disable the host frontend's
setting-change telemetry. This is separate from Doctor's own local, opt-in
telemetry controls in the Statistics tab.

## Right-Side Latest Diagnosis Panel

Doctor can show a compact right-side panel, **Error report**, when a new error is detected. Under **Latest diagnosis** it displays:

- A status dot (**Status: error detected** or **Status: no errors**) and an **Error** chip.
- The failing node's name, with its node number, the time and the category when known.
- The latest error summary.
- The **Suggestion**.
- **Show full error details**, only when the error text is longer than 500 characters; it opens the whole traceback.
- **Locate Node on Canvas** when the error names a node.

With no error, the panel says **No active errors detected.** The close control (**Close error report**) closes it. The auto-open behavior is the **Auto-open error report panel on new errors** switch under **Doctor -> Settings -> Privacy and behavior**.
When host canvas APIs are available, locate actions focus the resolved node
bounds and can switch into the relevant graph or real subgraph for nested
execution IDs. Executable group IDs continue to focus their group host rather
than being treated as subgraphs.
After navigation, Doctor checks that the canvas, workflow, and target still
match the request before focusing. A newer locate request or closing the
sidebar cancels pending focus.

Numeric and opaque string node IDs are preserved, including IDs containing colons or special
characters. Locate resolves the exact live node, and permitted fixes reject ambiguous targets.
Node IDs in the panel are kept as inert data rather than HTML attributes built from raw text.

## Smart Debug Node

The **Smart Debug Node** can be inserted inline with workflow connections. It passes data through unchanged and logs useful inspection details such as type, shape, dtype, device, and value statistics when available.

Use it for debugging data flow problems where a traceback does not clearly identify the bad intermediate value.

## LLM Providers

The Settings UI supports:

- OpenAI-compatible APIs.
- Anthropic.
- DeepSeek.
- Groq.
- Google Gemini.
- xAI.
- OpenRouter.
- Ollama.
- LMStudio.

Provider defaults are fetched from Doctor's backend. Ollama and LMStudio base URLs can be overridden with environment variables when Windows, WSL2, Docker, or remote-host layouts need explicit routing. Doctor only sends LLM requests to approved destinations: the built-in providers, local Ollama/LM Studio, and the exact URLs set in `OLLAMA_BASE_URL`, `LMSTUDIO_BASE_URL`, `DOCTOR_LLM_BASE_URL` or `DOCTOR_LLM_ALLOWED_BASE_URLS` on the ComfyUI server. Any other base URL shows an operator guidance message instead of contacting the endpoint; see [LLM Destinations](CONFIGURATION_SECURITY.md#llm-destinations).
OpenAI-compatible providers, Anthropic, and Ollama use dedicated backend adapters so request payloads, non-stream responses, streaming chunks, and model lists are parsed consistently.

## Privacy Modes

Privacy mode controls how much sensitive context is removed before sending an LLM request.

| Mode | Use Case | Behavior |
| --- | --- | --- |
| `none` | Verified local LLM only | Preserves debugging context, but always redacts named sensitive headers. |
| `basic` | Default cloud-provider use | Removes common local paths, credential-looking values, emails, private IPs, and URL credentials. |
| `strict` | Shared or compliance-sensitive use | Applies stronger masking for additional network and identity-like values. |

In a path below `C:\Users`, the part up to and including the user name is replaced with `<USER_PATH>`, also when the path is written with doubled backslashes (JSON, Python error text) or forward slashes, and when the name holds spaces or non-English letters. The rest of the path stays. When plain text names only the user folder and the name holds a space, the part after the space can remain; a few words that follow such a bare folder can be masked with it.

Error messages, node names, model names, and workflow structure may remain because they are often required to diagnose the issue. The workflow itself is not sent with chat questions unless you turn on **Send the workflow with chat questions** in the Settings tab, and even then it is left out when the error came from a different workflow than the one that is open.

## Diagnostics and Signature Packs

Diagnostics can run without an LLM call. Built-in JSON signature packs provide deterministic checks for common workflow and environment problems, including:

- Model path anomalies.
- Current ComfyUI model asset folder and loader expectations sourced from the
  live host model registry when available, including custom registered roots
  and extensions such as `.pt2` and `.sft`.
- Exact `SAM3DBody_Loader` model-file resolution against the registered
  `detection` root, without accepting a checkpoints copy when detection is
  unavailable.
- Bounded nested `definitions.subgraphs` scanning for promoted and
  non-promoted model references with visible-host and source-node provenance.
- First-party promoted image, video, output-image, and audio checks that keep
  the visible host as the user-facing target while retaining the concrete
  source loader. Unknown custom upload loaders are not guessed from filename
  extensions when authoritative node-definition flags are unavailable.
- Contained first-party input media/caption-pair folders and registered
  training dataset folders. Doctor checks the folder itself without reading
  or enumerating dataset content.
- Real-path containment that rejects external, traversal, cross-drive,
  null-byte, and symlink-escape candidates before any asset probe.
- Missing assets or placeholder values.
- First-party Switch nodes may leave either optional branch disconnected;
  first-party Branch nodes may leave canonical `autogrow.branch0` through
  `autogrow.branch31` inputs unused too. Doctor still reports broken links and
  missing required inputs. ComfyUI validates whether the selected branch is connected.
- Node configuration anti-patterns.
- Environment mismatch hints, including Python 3.10+ support and conservative
  PyTorch-below-2.7 guidance when the version is parseable.
- Missing optional xFormers alone does not create a health issue or generic
  installation recommendation. Explicit xFormers runtime failures remain
  available to the normal error-diagnostics path, and the independent Triton
  advisory is unchanged.

Diagnostic matches include confidence and provenance metadata so results can be reviewed without treating them as a security or malware verdict.
The diagnostics registry only runs concrete production checks; obsolete placeholder checks are not included in health reports.

A node whose ID is malformed or shared with another node keeps its findings, but they carry no
Locate or fix target, and each group of nodes that share an ID is reported once as a
`Duplicate Node ID` warning. After upgrading from an older version, an acknowledged issue for a
numeric-string node ID may appear once again because issue identifiers now preserve the original ID type.
Issue statuses that you set on the latent-size and batch-size findings of the workflow lint, which the performance check now reports alone, and on the earlier VRAM findings, whose identifiers changed, do not carry over to the new findings.

Frontend error and credential-store status messages are displayed as literal
text. Backend or exception strings are not treated as trusted markup.

## Quick Community Feedback

The Statistics tab includes a feedback flow for preparing sanitized pattern suggestions.

Typical flow:

1. Open **Doctor -> Statistics**.
2. Review or edit the generated candidate.
3. Preview the sanitized payload.
4. Submit when server-side GitHub configuration and admin authorization are available.
5. Review the generated pull request on GitHub.

Submit actions are admin-gated. Preview is intended to help users inspect what will be sent before any write action occurs.

## Data Locations

Doctor resolves runtime state paths through ComfyUI's private system-user
directory when the host exposes that API. Older `user/ComfyUI-Doctor` layouts
remain readable through fallback and migration behavior. Runtime identity is
reported separately from storage selection, so a managed ComfyUI Desktop
`.venv` remains identified as Desktop while its Doctor state stays in the
private system-user path. The health endpoint exposes both identity and
storage-source diagnostics for standard, portable, and Desktop layouts.

A damaged error history file is moved aside with a `.corrupt-` suffix, and recording goes on with a new file.

Runtime-generated timestamps are serialized as UTC with a trailing `Z`. Older persisted records with naive timestamps remain readable for compatibility.
