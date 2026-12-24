# API Reference

This document lists the public ComfyUI-Doctor HTTP endpoints. Exact response payloads can evolve, but the endpoint roles and admin-guard expectations are stable public behavior.

Machine-readable contract: [`openapi.json`](openapi.json).

## Route Forms and Host Aliases

The canonical Doctor route form is `/doctor/...`. Current ComfyUI hosts may also expose `/api/doctor/...` as a host-provided alias where ComfyUI route duplication applies.

Doctor documentation and examples use canonical `/doctor/...` paths. Clients running inside a current ComfyUI host may use `/api/doctor/...` when their integration layer expects the host API prefix, but Doctor does not own ComfyUI's global alias behavior.

The shipped sidebar sends every backend call through the host's own API module, so it requests the host-prefixed form `<base>/api/doctor/...` (and `<base>/api/debugger/...`), where `<base>` is the path under which ComfyUI is served. A reverse proxy that serves ComfyUI under a sub-path must therefore forward `<base>/api/...` to ComfyUI.

## Prompt Usage-Source Policy

Doctor does not currently queue host prompts directly. If a future Doctor feature queues a host prompt, it should identify itself only with a non-secret source string such as `comfyui-doctor`.

Usage-source metadata must not include secrets, raw prompts, private paths, cookies, credentials, tokens, API keys, private URLs, or equivalent sensitive material.

## Admin-Gated Writes

Write-sensitive endpoints require admin authorization unless desktop loopback convenience mode applies. For shared servers, configure `DOCTOR_ADMIN_TOKEN` and `DOCTOR_REQUIRE_ADMIN_TOKEN=1`.

JSON error responses use a consistent envelope:

```json
{
  "success": false,
  "error": "machine_or_legacy_error_text",
  "message": "Human-readable error message"
}
```

Some endpoint-specific failure payloads may include additional fields such as `models`, `is_local`, `field_errors`, or `statistics`; existing success payloads keep their documented shapes.

`error` is a machine code on most replies; show `message` to people.

- An unexpected server error answers `500` with `error: "internal_error"` and a fixed `message`. The cause is only in the ComfyUI server log.
- A change that could not be written to disk is not answered as a success. `/debugger/clear_history` and `/doctor/statistics/reset` answer `500` `clear_history_failed`, `/doctor/telemetry/clear` answers `500` `telemetry_clear_failed` (the data is still on disk), and `/doctor/mark_resolved` and `/doctor/health_ack` answer `500` `status_not_saved` (the new status holds for this session only).
- A request body that is not valid JSON answers `400` with `invalid_json`; so does a `/doctor/telemetry/track` body that is no object.
- A `time_range_days`, `limit` or `offset` that is no integer answers `400` with `invalid_parameter`.
- Feedback submission answers `github_not_configured` without a server token, and `github_error` (naming the HTTP status only) when GitHub refuses.

Denied writes use:

- `401` for missing or invalid token authorization.
- `403` for policy-denied remote administration.

## Debugger Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/debugger/last_analysis` | Return current Doctor status, latest error, suggestion, language, and node context when available. `log_path` needs admin authorization and is `null` without it. |
| `GET` | `/debugger/history` | Return recent error-analysis history. |
| `POST` | `/debugger/set_language` | Change the suggestion language. |
| `POST` | `/debugger/clear_history` | Clear recorded error history. Needs admin authorization, like `/doctor/statistics/reset`. |

## LLM and Chat Endpoints

Doctor normalizes provider-specific behavior for OpenAI-compatible APIs, Anthropic, and Ollama behind a shared backend adapter layer. The route endpoints still enforce the operator-approved destination list (requests for any other base URL return `destination_not_allowed`; see [Configuration and Security](CONFIGURATION_SECURITY.md#llm-destinations)), credential resolution, privacy sanitization, retry/concurrency limits, and streaming response handling.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/doctor/provider_defaults` | Return provider default base URLs. |
| `POST` | `/doctor/analyze` | Run single-shot LLM analysis for an error context. |
| `POST` | `/doctor/chat` | Run the interactive chat flow, including SSE streaming when requested. |
| `POST` | `/doctor/verify_key` | Validate provider connectivity and credential availability. |
| `POST` | `/doctor/list_models` | List models from the selected provider when supported. |
| `GET` | `/doctor/ui_text` | Return localized UI text for the frontend. |

LLM failure responses use the standard JSON error envelope. The chat streaming path reports stream connection or provider errors as terminal SSE events.

`/doctor/chat` and `/doctor/analyze` accept an optional workflow as a JSON string or an object, either in the
host's serialized-graph shape (`{"nodes": [...], "links": [...]}`) or as an API prompt keyed by node id. The
failed node is looked up by its exact execution id first (for example `12:3`) and then by its last segment;
a workflow in which it cannot be found, or one that is not valid JSON, never fails the request: the prompt is
built from the error text alone. A workflow longer than the request budget is shortened to the failed node and
its connected neighbors (the largest neighborhood that fits), or cut to the budget when even the node alone does
not fit.

The shipped sidebar sends no workflow with `/doctor/chat` by default. When the user turns on
"Send the workflow with chat questions" (off by default) it adds the serialized root graph as
`error_context.workflow`, a JSON string; a graph longer than 256,000 characters is left out whole rather than cut.
The workflow text is sanitized with the rest of the request according to the request's privacy mode, like any
other outbound text. The graph is not attached when the error came from a workflow other than the one that is open:
the request then carries the error text only, with a one-line note at its start, even when the setting is on.

### Chat stream events

A streaming `/doctor/chat` reply is a Server-Sent Events stream. Every event is one `data:` line that holds a JSON object:

| Event | Shape | Meaning |
| --- | --- | --- |
| Content | `{"delta": "<text>", "done": false}` | A fragment of the reply, in order. |
| End | `{"delta": "", "done": true}` | The provider finished the reply. |
| Error | `{"error": "<message>", "code": "<code>", "done": true}` | The stream failed; this is the terminal event. |
| Usage metadata | `{"type": "usage_metadata", "data": {...}}` | Optional, at most once, sent before the first content fragment when the token budget produced metadata. |
| Fix suggestion | `{"type": "fix_suggestion", "data": {"fixes": [...]}}` | Optional, at most once, after the `done` event. |

When the complete reply contains a fenced `json` block with a `fixes` list in which every entry is an object with the keys `node_id`, `widget`, `from`, `to` and `reason`, the route writes one `fix_suggestion` event after the `done` event. Its `data` is that block's parsed JSON; only the first matching block is used. Nothing is written when the block is missing, is not valid JSON, or fails that check. The event has neither `delta` nor `done`, so a client that stops reading at `done` never sees it. The shipped sidebar reads only `delta`, `done` and `error` and ignores it. Non-streaming replies never carry it.

## Credential Store Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/doctor/secrets/status` | Return provider credential source status without exposing secret values. |
| `PUT` | `/doctor/secrets` | Save a provider credential to the optional server-side store. |
| `DELETE` | `/doctor/secrets/{provider}` | Delete a stored provider credential. |

`GET /doctor/secrets/status` also reports `store.state` (`ok`, `empty`, `locked_key_required`, `locked_key_mismatch` or `corrupt`). While an encrypted store is locked, `PUT` and `DELETE` return HTTP 409 with error code `secret_store_locked` and leave the store file unchanged.

## Statistics, Feedback, and Health Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/doctor/statistics` | Return error statistics for the dashboard. |
| `POST` | `/doctor/statistics/reset` | Clear statistics/history data. |
| `POST` | `/doctor/mark_resolved` | Mark the latest matching error as resolved, unresolved, or ignored. |
| `POST` | `/doctor/feedback/preview` | Build and sanitize a community feedback preview. |
| `POST` | `/doctor/feedback/submit` | Submit sanitized feedback through the configured GitHub flow. |
| `GET` | `/doctor/health` | Return Doctor runtime health, path diagnostics, and bounded nonfatal host advisories. Path values need admin authorization. |
| `GET` | `/doctor/plugins` | Return scan-only plugin trust information. |

Both routes are open. Local path values go only to callers that pass the admin check (see
[Admin Guard](CONFIGURATION_SECURITY.md#admin-guard)): without it `health.storage.data_dir`, the path fields of
`health.storage.path_diagnostics` and `log_path` are `null`, and `health.storage.paths_hidden` is `true`. The error
text and suggestion of an analysis can still name the files of the failure.

Path diagnostics in `/doctor/health` report runtime identity separately from
storage evidence. For example, a managed Desktop runtime can report
`install_mode=desktop` while `storage_source` identifies ComfyUI's private
system-user API.

The optional `dynamic_vram_advisory` member is `{"active": false}` when no
supported fallback warning has been observed. When active, it contains only
allowlisted reason codes, fixed nonfatal guidance, a bounded repeat count, and
UTC timestamps. It is triggered only by three exact supported ComfyUI
DynamicVRAM source messages: the prior/current PyTorch fallback forms and the
`comfy-aimdo` fallback. It does not expose the raw host log line, infer
activation from a version or device name alone, or replace
`/debugger/last_analysis`.

## Telemetry Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/doctor/telemetry/status` | Return telemetry enabled/disabled state. |
| `GET` | `/doctor/telemetry/buffer` | Return local telemetry buffer contents. |
| `POST` | `/doctor/telemetry/track` | Add a telemetry event when telemetry is enabled. |
| `POST` | `/doctor/telemetry/clear` | Clear telemetry buffer. |
| `GET` | `/doctor/telemetry/export` | Export local telemetry buffer. |
| `POST` | `/doctor/telemetry/toggle` | Enable or disable telemetry. |

## Jobs and External Provider Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/doctor/jobs/{job_id}` | Return resumable job state. |
| `POST` | `/doctor/jobs/{job_id}/resume` | Resume an eligible failed, cancelled, or pending job. |
| `POST` | `/doctor/jobs/{job_id}/cancel` | Cancel an eligible job. |
| `GET` | `/doctor/providers/{provider_id}/status` | Return external enrichment provider capability status. |

## Diagnostics Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/doctor/health_check` | Run local diagnostics for a workflow/context payload. |
| `GET` | `/doctor/health_report` | Return the latest diagnostics report. |
| `GET` | `/doctor/health_history` | Return diagnostics history. |
| `POST` | `/doctor/health_ack` | Acknowledge, ignore, or resolve diagnostics issues. |

`POST /doctor/health_check` reads these fields of its JSON body: `workflow` (an object), `scope` (`manual`, `schedule`, `pre_exec` or `workflow_change`; any other value counts as `manual`) and `options` with `include_intent` (default `true`) and `max_paths` (default `50`). The privacy and key checks read the settings that the sidebar puts in `workflow.extra.doctor_metadata` (for example `privacy_mode`, `base_url` and `has_session_key`). Without that object they are skipped and the report carries an informational `Privacy Settings Not Provided` finding.

Diagnostics reports are produced by concrete local checks such as workflow linting, dependency checks, model asset checks, privacy/security checks, runtime performance checks, and signature-pack checks.

Checks run on a bounded worker pool, never on the host's event loop, with a per-check budget (2 s) and a
global budget (5 s) for the checks, then a 2 s budget for the intent signature. A check that finishes is
always kept. Every report carries two fields that say whether the run was complete:

- `partial` is `true` when at least one check did not finish, so the score and the issue list cover only what completed.
- `incomplete_checks` lists those checks as `{"name", "reason"}`. The reason is `timeout` (it was still running when its budget ended and was abandoned), `not_started` (the pool stayed busy until the global budget ended), `deadline` (it returned after its own deadline, so its results are kept but its scan was cut short), or `error` (it raised; the report never quotes the exception text). The intent signature appears under the name `intent_signature`.

Each diagnostics run reads the current host state, so a result is never reused for a later request.

Issue statuses are `open`, `acknowledged`, `ignored` and `resolved`, and the report you receive always has the
statuses the user already chose applied, together with the score they imply. Ignored and resolved issues are not
scored and are not counted in `counts`; acknowledged issues still count. `status_counts` gives the number of issues
in each status. A `resolved` issue that a later run detects again re-opens; `ignored` and `acknowledged` stay.
`POST /doctor/health_ack` accepts those four values (`open` re-opens an issue); a missing `status` means
`acknowledged`, and any other value returns HTTP `400` with the error code `invalid_status` and changes nothing.
Statuses are kept only while a retained report still contains the issue.

`GET /doctor/health_report` answers with the last report of this run, or, after a restart, with the newest stored report and `"source": "history"`. When no report exists it answers `"report": null`. `GET /doctor/health_history` takes `limit` (1 to 100, default 50; other values are clamped) and `offset` (0 or more, default 0), and every row carries `report_id`, `timestamp`, `scope`, `workflow_hash`, `health_score`, `counts` and `status_counts`.

A report without the completeness fields (stored by an earlier version) reads as complete. Only one diagnostics run executes at a time:
`POST /doctor/health_check` waits for a running one up to the global budget and then returns HTTP `409` with the error code `diagnostics_busy`.

An issue target's `node_id` may be a nonnegative safe integer or an opaque string of up to 1024
Unicode code points. Strings preserve their exact spelling, including colons and leading zeros;
surrounding whitespace, control characters and unpaired surrogates are rejected. The backend and the
sidebar use one list of surrounding-whitespace characters (space, U+0085, U+00A0, U+1680, U+2000-U+200A,
U+2028, U+2029, U+202F, U+205F, U+3000 and U+FEFF), so an ID one side accepts is accepted by the other.
Intent-signal evidence (`node_ids`) lists IDs exactly as the workflow spells them, and an ID that is not
valid is ignored. Clients must not
cast these IDs to integers or split them on colons. A target may be absent when no safe target is
available. Ambiguous targets cannot authorize a fix. A workflow node whose ID is malformed or shared
with another node keeps its findings, but they carry no `node_id` and are described by their position
in the workflow (for example `unidentified node at nodes[2]`), so a client cannot locate or fix the
wrong node. Each group of nodes that share an ID is reported once as a `Duplicate Node ID` warning.

Model asset diagnostics use the current host's registered model roots and
extensions when available, including custom folders and `.pt2`/`.sft`
artifacts. They also inspect bounded nested subgraph definitions while
preserving visible-host and concrete source-loader provenance for promoted
first-party model, image, video, output-image, and audio values. Positional
widget values remain authoritative and uniquely matched named values are
fallback only. Input media/caption-pair and registered dataset folders are
contained without content enumeration. Unknown custom upload-loader semantics
are not guessed without authoritative node-definition flags. Older hosts
retain bounded legacy folder fallbacks, and every filesystem candidate must
remain contained within an authoritative root before it is probed.
The exact first-party `SAM3DBody_Loader` resolves `model_file` through the
registered `detection` category and never substitutes checkpoints when that
category is unavailable.
