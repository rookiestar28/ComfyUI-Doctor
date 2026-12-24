"""The chat with a language model provider.

`api_chat` runs named steps in a fixed order: read the request, check the destination and the key, apply the
token budget, sanitize, build the system prompt, limit the history, check the rate, send. A step takes plain
values, so it can be tested without HTTP.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from typing import Any

from ..analyzer import ErrorAnalyzer
from ..config import CONFIG
from ..llm_client import llm_request_with_retry
from ..outbound import get_outbound_sanitizer, sanitize_outbound_payload
from ..services.api_response import INTERNAL_ERROR_MESSAGE
from ..services.llm_provider_adapters import get_llm_provider_adapter_for_provider
from ..services.outbound_policy import (
    DESTINATION_NOT_ALLOWED,
    DESTINATION_NOT_ALLOWED_MESSAGE,
    is_destination_policy_error,
)
from ..services.prompt_composer import PromptComposerConfig, get_prompt_composer
from ..services.prompt_helpers import (
    categorize_error,
    collect_error_context,
    get_error_analysis_prompt,
    parse_language_code,
    validate_fix_schema,
)
from ..services.token_budget import BudgetConfig
from ..session_manager import SessionManager
from ..system_info import format_env_for_llm, get_system_environment
from ..terminal_output import emit_doctor_log
from .common import (
    _error_response,
    _failed_node_id,
    _resolve_target,
    _retry_config,
    _retry_failure_message,
    _upstream_status_message,
    bound,
    CONNECTION_FAILED_MESSAGE,
    LLMTarget,
    RouteDependencies,
)

logger = logging.getLogger("ComfyUI-Doctor-API")

CHAT_MAX_ERROR_LENGTH = 4000
# Limit conversation history to prevent token overflow
MAX_HISTORY = 10
FIX_PATTERN = re.compile(r'```json\s*(\{[^`]*?"fixes"[^`]*?\})\s*```', re.DOTALL)


@dataclass(frozen=True)
class ChatRequest:
    """The fields of a chat request body, unchecked."""

    messages: Any
    error_context: Any
    api_key: Any = field(repr=False)
    base_url: Any
    provider: Any
    model: Any
    language: Any
    stream: Any
    intent: Any
    selected_nodes: Any
    privacy_mode: Any


def _read_chat_request(data) -> ChatRequest:
    return ChatRequest(
        messages=data.get("messages", []),
        error_context=data.get("error_context", {}),
        api_key=data.get("api_key", ""),
        base_url=data.get("base_url", "https://api.openai.com/v1"),
        provider=data.get("provider", ""),
        model=data.get("model", "gpt-4o"),
        language=data.get("language", "en"),
        stream=data.get("stream", True),
        intent=data.get("intent", "chat"),  # New: intent parameter
        selected_nodes=data.get("selected_nodes", []),  # New: node selection context
        privacy_mode=data.get("privacy_mode", "basic"),  # S6: PII sanitization level
    )


def _apply_budget(budget_service, messages, error_context, is_local: bool):
    """R12: Smart Token Budget. Returns (messages, error_context, metadata); fails open."""
    r12_meta = {}
    r12_should_apply = (CONFIG.r12_enabled_remote and not is_local) or (CONFIG.r12_enabled_local and is_local)
    if not r12_should_apply:
        return messages, error_context, r12_meta

    try:
        from ..services.token_estimator import EstimatorConfig

        # Select appropriate limits and policy based on provider type
        if is_local:
            # Local mode: use local limits with local_soft policy
            soft_max = CONFIG.r12_soft_max_tokens_local
            hard_max = CONFIG.r12_hard_max_tokens_local
            policy = "local_soft"
        else:
            # Remote mode: use remote limits with configured policy
            soft_max = CONFIG.r12_soft_max_tokens_remote
            hard_max = CONFIG.r12_hard_max_tokens_remote
            policy = CONFIG.r12_policy_profile

        budget_config = BudgetConfig(
            enabled_remote=CONFIG.r12_enabled_remote,
            enabled_local=CONFIG.r12_enabled_local,
            soft_max_tokens=soft_max,
            hard_max_tokens=hard_max,
            trimming_policy=policy,
            # IMPORTANT: the field is `fallback_chars_per_token`; a `chars_per_token` keyword
            # raised TypeError on every chat and the fail-open handler below hid it.
            estimator_config=EstimatorConfig(
                fallback_chars_per_token=CONFIG.r12_estimator_fallback_cpt,
                safety_multiplier=CONFIG.r12_estimator_safety_mult
            ),
            prune_default_depth=CONFIG.r12_prune_default_depth,
            prune_default_nodes=CONFIG.r12_prune_default_nodes,
            overhead_fixed=CONFIG.r12_overhead_fixed
        )

        # Create context wrapper
        budget_context = {
            "messages": messages,
            "error_context": error_context
        }

        # Apply
        budgeted_context, r12_meta = budget_service.apply_token_budget(
            budget_context,
            is_remote_provider=not is_local,
            config=budget_config
        )

        # Update local refs with trimmed versions
        if "messages" in budgeted_context:
            messages = budgeted_context["messages"]
        if "error_context" in budgeted_context:
            error_context = budgeted_context["error_context"]
    except Exception as r12_err:
        # Fail open with the original payload, but stay observable: stable code and the
        # exception type only (exception text can carry request content).
        r12_meta = {}
        logger.warning(
            "R12 budget skipped [r12_budget_failed]: %s; proceeding with the original payload",
            type(r12_err).__name__,
        )
    return messages, error_context, r12_meta


def _sanitize_chat_input(sanitizer, messages, error_context):
    """S6: PII Sanitization. Returns (error_text, node_context, workflow); user messages are changed in place."""
    # R14: Support both "error" and "last_error" keys for compatibility
    error_text = error_context.get("error") or error_context.get("last_error", "")
    node_context = error_context.get("node_context", {})
    workflow = error_context.get("workflow", "")

    # Sanitize error context
    if error_text:
        error_text = sanitizer.sanitize(error_text).sanitized_text
    if node_context:
        node_context = sanitizer.sanitize_dict(node_context, keys_to_sanitize=[])

    # Sanitize user messages (only user role, not assistant responses)
    for msg in messages:
        if msg.get("role") == "user" and isinstance(msg.get("content"), str):
            msg["content"] = sanitizer.sanitize(msg["content"]).sanitized_text

    # Truncate to prevent token overflow
    if len(error_text) > CHAT_MAX_ERROR_LENGTH:
        error_text = error_text[:CHAT_MAX_ERROR_LENGTH] + "\n[... truncated ...]"

    # R8: Smart workflow truncation
    if workflow:
        from ..truncate_workflow import truncate_workflow_smart
        # IMPORTANT: name the failed node (as /doctor/analyze does). Without it an over-budget workflow
        # keeps its first twenty nodes and the failed node can be cut away, which is worse now that a
        # parsed dict is held to the same 2000-character budget as a JSON string.
        chat_error_node_id = (
            _failed_node_id(node_context) if isinstance(node_context, dict) and node_context else None
        )
        workflow, _ = truncate_workflow_smart(workflow, chat_error_node_id, max_chars=2000)
    return error_text, node_context, workflow


def _parse_workflow(workflow):
    """Option B Phase 1: Parse workflow data for enhanced error context."""
    if workflow:
        try:
            # If workflow is a JSON string, parse it
            if isinstance(workflow, str):
                return json.loads(workflow)
            if isinstance(workflow, dict):
                return workflow
        except json.JSONDecodeError:
            logger.warning("Failed to parse workflow JSON for enhanced context")
    return None


def _enrich_error(error_context, node_context, workflow_data):
    """Returns (enriched_context, error_category), both None without an error."""
    # R14: Support both "error" and "last_error" keys
    canonical_error = error_context.get("error") or error_context.get("last_error")
    if not (error_context and canonical_error):
        return None, None

    # Build error_data dict from error_context
    error_data = {
        "exception_message": canonical_error,
        "exception_type": error_context.get("error_type", "Unknown"),
        "node_id": node_context.get("node_id") if node_context else None,
        "display_node": node_context.get("display_node") if node_context else None,
        "parent_node": node_context.get("parent_node") if node_context else None,
        "real_node_id": node_context.get("real_node_id") if node_context else None,
        "subgraph_lineage": node_context.get("subgraph_lineage") if node_context else None,
        "traceback": error_context.get("traceback")
    }
    enriched_context = collect_error_context(error_data, workflow_data)
    # Categorize using the full error_context dict for better keyword matching
    error_category = categorize_error(error_context)
    logger.info(f"Error categorized as: {error_category['category']} (confidence: {error_category['confidence']:.0%})")
    return enriched_context, error_category


def _reply_language(language, headers) -> str:
    """Option B Phase 1: the language of the request, else the Accept-Language header."""
    if not language or language not in ["en", "zh_TW", "zh_CN", "ja", "de", "fr", "it", "es", "ko"]:
        # Try to parse from Accept-Language header if available
        return parse_language_code(headers.get("Accept-Language", "en"))
    return language


def _node_explanation_prompt(language, selected_nodes) -> str:
    """Node explanation mode - use simple prompt."""
    system_prompt = (
        "You are an expert ComfyUI node documentation assistant. ComfyUI is a node-based Stable Diffusion workflow editor.\n\n"
        "Your task is to explain how specific nodes work, their inputs/outputs, and best practices for using them.\n"
        "Be concise, clear, and provide practical examples when relevant.\n"
        f"Respond in {language}.\n\n"
    )
    if selected_nodes:
        system_prompt += f"**Selected Node(s):** {json.dumps(selected_nodes)}\n\n"
    return system_prompt


def _debug_prompt(language, error_text, node_context, workflow) -> str:
    """Fallback to simple chat/debug prompt."""
    system_prompt = (
        "You are an expert ComfyUI debugger. ComfyUI is a node-based Stable Diffusion workflow editor.\n\n"
        "You are helping the user debug an error. Be concise, helpful, and provide actionable solutions.\n"
        f"Respond in {language}.\n\n"
    )

    if error_text:
        system_prompt += f"**Current Error:**\n```\n{error_text}\n```\n\n"

    if node_context:
        system_prompt += f"**Node Context:** {json.dumps(node_context)}\n\n"

    if workflow:
        system_prompt += f"**Workflow (simplified):** {workflow}\n\n"
    return system_prompt


def _category_lines(error_category) -> str:
    return (
        f"Category: {error_category['category']}\n"
        f"Confidence: {error_category['confidence']:.0%}\n"
        f"Suggested Approach: {error_category['suggested_approach']}\n"
    )


def _composer_context_block(enriched_context, node_context, workflow, privacy_mode) -> str:
    """R14: Use PromptComposer for unified context formatting."""
    traceback_text = str(enriched_context.get('traceback') or '')
    # IMPORTANT: collect_error_context stores None (the key exists) when no failed node
    # was found, so `.get('failed_node', {})` returned None, `.get('id')` raised and
    # every chat without a found node silently dropped to the legacy prompt.
    failed_node = enriched_context.get('failed_node') or {}
    sent_node_context = node_context if isinstance(node_context, dict) else {}
    pipeline_node_context = {
        "node_id": failed_node.get('id') or sent_node_context.get('node_id'),
        "node_name": failed_node.get('title') or sent_node_context.get('node_name'),
        "node_class": failed_node.get('class_type') or sent_node_context.get('node_class'),
        "display_node": failed_node.get('display_node') or sent_node_context.get('display_node'),
        "parent_node": failed_node.get('parent_node') or sent_node_context.get('parent_node'),
        "real_node_id": failed_node.get('real_node_id') or sent_node_context.get('real_node_id'),
    }
    pipeline_context = ErrorAnalyzer.build_llm_context(
        traceback_text or enriched_context['error_message'],
        workflow_json=workflow,
        node_context=pipeline_node_context,
        execution_logs=enriched_context.get('execution_logs', []),
        settings={"privacy_mode": privacy_mode},
    )
    llm_context = pipeline_context.llm_context or {
        "error_summary": enriched_context['error_message'],
        "node_info": pipeline_node_context,
        "traceback": traceback_text,
        "execution_logs": enriched_context.get('execution_logs', []),
        "workflow_subset": enriched_context.get('workflow_structure'),
    }

    composer_config = PromptComposerConfig(use_legacy_format=CONFIG.r14_use_legacy_format)
    return get_prompt_composer().compose(llm_context, composer_config)


def _legacy_error_block(enriched_context, error_category) -> str:
    """Legacy format (fallback or when R14 disabled): the enriched error context."""
    block = "\n\n**ERROR CONTEXT**:\n"
    block += f"Error Type: {enriched_context['error_type']}\n"
    block += f"Error Message: {enriched_context['error_message']}\n"

    # Option B Phase 2: Add error category with suggested approach
    if error_category:
        block += "\n**ERROR CATEGORY** (auto-detected):\n"
        block += _category_lines(error_category)
        if error_category['keywords_matched']:
            matched_kw_str = ', '.join(error_category['keywords_matched'][:5])  # Limit to 5
            block += f"Matched Keywords: {matched_kw_str}\n"

    if enriched_context.get('traceback'):
        # Truncate traceback to prevent token overflow
        traceback_text = str(enriched_context['traceback'])
        if len(traceback_text) > 2000:
            traceback_text = traceback_text[:2000] + "\n[... truncated ...]"
        block += f"\nPython Stack Trace:\n```\n{traceback_text}\n```\n"

    if enriched_context.get('failed_node'):
        node = enriched_context['failed_node']
        block += f"\nFailed Node: {node['class_type']} (ID: {node['id']})\n"
        if node.get('title'):
            block += f"Node Title: {node['title']}\n"
        block += f"Node Inputs: {json.dumps(node['inputs'], indent=2)}\n"

    if enriched_context['workflow_structure'].get('upstream_nodes'):
        upstream_nodes = enriched_context['workflow_structure']['upstream_nodes']
        block += f"\nUpstream Nodes: {len(upstream_nodes)} connected\n"
        for up in upstream_nodes[:5]:  # Limit to 5 to prevent token overflow
            block += f"  - {up['class_type']} -> {up['connection']}\n"

    if enriched_context['workflow_structure'].get('missing_connections'):
        block += "\nMissing Required Connections:\n"
        for missing in enriched_context['workflow_structure']['missing_connections']:
            block += f"  - {missing['input']} (type: {missing['type']})\n"
    return block


def _error_analysis_prompt(enriched_context, error_category, node_context, workflow, privacy_mode, language_code):
    """Returns (system_prompt, whether PromptComposer formatted the context, environment included)."""
    # Use enhanced error analysis template with language directive
    system_prompt = get_error_analysis_prompt(language_code)
    if CONFIG.r14_use_prompt_composer:
        try:
            context_block = _composer_context_block(enriched_context, node_context, workflow, privacy_mode)
            system_prompt += f"\n\n{context_block}"

            # Add error category if available
            if error_category:
                system_prompt += "\n\n**ERROR CATEGORY** (auto-detected):\n" + _category_lines(error_category)

            logger.info("[R14/R15] PromptComposer used for context formatting with canonical system_info")
            return system_prompt, True
        except Exception as r14_err:
            # R14: the result says so to the caller; NOT global CONFIG mutation
            logger.warning(f"[R14] PromptComposer failed, falling back to legacy: {r14_err}")

    return system_prompt + _legacy_error_block(enriched_context, error_category), False


def _environment_block() -> str:
    """F10/R15: the system environment, or nothing when it cannot be collected."""
    try:
        env_info = get_system_environment()
        env_text = format_env_for_llm(env_info, max_packages=20)
        return f"\n{env_text}\n\n"
    except Exception as env_err:
        logger.warning(f"Failed to collect environment info for chat: {env_err}")
        return ""


def _build_system_prompt(chat: ChatRequest, headers, error_context, error_text, node_context, workflow) -> str:
    """The system prompt for the intent of the request, from the sanitized error context."""
    workflow_data = _parse_workflow(workflow)
    enriched_context, error_category = _enrich_error(error_context, node_context, workflow_data)
    language_code = _reply_language(chat.language, headers)

    # CRITICAL: every branch sets the flag, which decides below whether the environment block is
    # appended. A branch without it raised UnboundLocalError (HTTP 500) for explain_node and for
    # chat without an error.
    composer_succeeded = False
    if chat.intent == "explain_node":
        system_prompt = _node_explanation_prompt(chat.language, chat.selected_nodes)
    elif enriched_context and enriched_context.get("error_message"):
        # Option B Phase 1: Error analysis mode - use enhanced multi-language template
        system_prompt, composer_succeeded = _error_analysis_prompt(
            enriched_context, error_category, node_context, workflow_data or workflow, chat.privacy_mode,
            language_code,
        )
    else:
        system_prompt = _debug_prompt(chat.language, error_text, node_context, workflow)

    # R15: Only append legacy format if PromptComposer was NOT used (avoid duplicate env)
    if not composer_succeeded:
        system_prompt += _environment_block()
    return system_prompt


def _build_provider_request(target: LLMTarget, model, system_prompt: str, messages, stream):
    """Returns (adapter, request) for the approved destination and its canonical base URL."""
    recent_messages = messages[-MAX_HISTORY:] if len(messages) > MAX_HISTORY else messages
    llm_adapter = get_llm_provider_adapter_for_provider(target.destination.provider)
    provider_request = llm_adapter.build_chat_request(
        target.base_url,
        target.api_key,
        model,
        system_prompt,
        recent_messages,
        stream=stream,
        temperature=0.7,
    )
    return llm_adapter, provider_request


async def _reply_once(deps: RouteDependencies, target: LLMTarget, llm_adapter, provider_request, sanitizer, r12_meta):
    """Non-streaming fallback with retry."""
    web = deps.web
    session = await SessionManager.get_session(bypass_proxy=target.destination.is_loopback)
    payload = provider_request.payload
    payload = sanitize_outbound_payload(payload, sanitizer)

    # R6: Request with retry logic
    result = await llm_request_with_retry(
        session, "POST", provider_request.url,
        json=payload, headers=provider_request.headers,
        config=_retry_config(),
    )

    if not result.success:
        deps.close_retry_response(result)
        code, message = _retry_failure_message(result)
        logger.error(f"LLM non-stream failed after {result.attempts} attempts: {result.error or 'unknown'}")
        return _error_response(web, message, status=403 if code == DESTINATION_NOT_ALLOWED else 503, code=code)

    async with result.response as response:
        if response.status != 200:
            logger.error(f"LLM non-stream error: HTTP {response.status}")
            return _error_response(
                web,
                _upstream_status_message(response.status), status=response.status, code="llm_error"
            )

        resp_data = await response.json()
        content = llm_adapter.parse_chat_response(resp_data)
        # R19: Clean output (strip hidden reasoning)
        from ..services.providers.base import BaseProviderAdapter
        content = BaseProviderAdapter.clean_llm_output(content)

        logger.info(f"LLM response received (non-stream), length={len(content)}, attempts={result.attempts}")
        return web.json_response({"content": content, "done": True, "metadata": r12_meta})


async def _send_event(response, data: dict) -> None:
    await response.write(f"data: {json.dumps(data)}\n\n".encode('utf-8'))


async def _relay_line(response, llm_adapter, line: str) -> "tuple[bool, str]":
    """Forward one provider stream line; returns (the stream is done, the text that was forwarded)."""
    try:
        parsed_chunk = llm_adapter.parse_stream_line(line)
    except json.JSONDecodeError:
        return False, ""

    if parsed_chunk.done:
        await _send_event(response, {"delta": "", "done": True})
        return True, ""
    if parsed_chunk.skip or not parsed_chunk.delta:
        return False, ""

    await _send_event(response, {"delta": parsed_chunk.delta, "done": False})
    return False, parsed_chunk.delta


async def _relay_chunks(response, llm_response, llm_adapter) -> "tuple[str, str]":
    """Stream chunks with newline buffering to handle partial lines.

    Returns (the forwarded text, what is left after the last newline; empty once the stream said it is done).
    """
    buffer = ""
    # F7: Accumulate full content for fix detection
    full_content = ""
    async for chunk in llm_response.content.iter_chunked(1024):
        buffer += chunk.decode('utf-8', errors='ignore')

        while '\n' in buffer:
            line, buffer = buffer.split('\n', 1)
            line = line.strip()
            if not line:
                continue

            done, delta = await _relay_line(response, llm_adapter, line)
            full_content += delta
            if done:
                return full_content, ""
    return full_content, buffer


async def _send_fix_suggestion(response, full_content: str) -> None:
    """F7: Detect and send fix suggestions after stream completes."""
    fix_match = FIX_PATTERN.search(full_content)
    if fix_match:
        try:
            fix_json = json.loads(fix_match.group(1))
            if validate_fix_schema(fix_json):
                # Send as separate SSE event
                await _send_event(response, {"type": "fix_suggestion", "data": fix_json})
        except json.JSONDecodeError:
            pass  # Invalid JSON, ignore


async def _relay_provider_stream(
    deps: RouteDependencies, response, target: LLMTarget, llm_adapter, provider_request, sanitizer
) -> None:
    """Send the request and forward the provider's stream into the open response."""
    session = await SessionManager.get_session(bypass_proxy=target.destination.is_loopback)
    payload = provider_request.payload
    payload = sanitize_outbound_payload(payload, sanitizer)

    # R6: Pre-stream retry (only retry before streaming starts)
    # Once streaming begins, we cannot retry
    result = await llm_request_with_retry(
        session, "POST", provider_request.url,
        json=payload, headers=provider_request.headers,
        config=_retry_config(),
        is_streaming=True,
    )

    if not result.success or result.response is None:
        deps.close_retry_response(result)
        code, message = _retry_failure_message(result)
        logger.error(f"LLM stream connection failed after {result.attempts} attempts: {result.error or 'unknown'}")
        await _send_event(response, {"error": message, "code": code, "done": True})
        return

    # Note: From here on, NO RETRY - streaming has begun
    async with result.response as llm_response:
        if llm_response.status != 200:
            logger.error(f"LLM stream error: HTTP {llm_response.status}")
            await _send_event(
                response,
                {"error": _upstream_status_message(llm_response.status), "code": "llm_error", "done": True},
            )
            return

        full_content, leftover = await _relay_chunks(response, llm_response, llm_adapter)

    # Process any remaining buffered line if stream ended without newline
    if leftover.strip():
        _done, delta = await _relay_line(response, llm_adapter, leftover.strip())
        full_content += delta

    if full_content:
        await _send_fix_suggestion(response, full_content)


def _stream_failure(error: Exception, aiohttp) -> "tuple[str, str]":
    """The code and fixed message of the error event for a stream that broke."""
    if is_destination_policy_error(error):
        return DESTINATION_NOT_ALLOWED, DESTINATION_NOT_ALLOWED_MESSAGE
    if isinstance(error, aiohttp.ClientError):
        return "network_error", CONNECTION_FAILED_MESSAGE
    return "internal_error", INTERNAL_ERROR_MESSAGE


async def _reply_stream(
    deps: RouteDependencies, request, target: LLMTarget, llm_adapter, provider_request, sanitizer, r12_meta
):
    """SSE Streaming response."""
    logger.info("Starting SSE stream...")
    response = deps.web.StreamResponse(
        status=200,
        reason='OK',
        headers={
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no',
        }
    )
    await response.prepare(request)

    # Send R12 metadata as early SSE event if available
    if r12_meta:
        await _send_event(response, {"type": "usage_metadata", "data": r12_meta})

    try:
        await _relay_provider_stream(deps, response, target, llm_adapter, provider_request, sanitizer)
    except Exception as stream_err:
        logger.error(f"Chat stream failed: {stream_err}")
        stream_code, stream_message = _stream_failure(stream_err, deps.aiohttp)
        await _send_event(response, {"error": stream_message, "code": stream_code, "done": True})

    return response


async def api_chat(request, deps: RouteDependencies):
    """
    API endpoint for multi-turn chat with LLM (SSE streaming).

    Payload: {
        "messages": [{"role": "user|assistant", "content": "..."}],
        "error_context": {"error": "...", "node_context": {...}, "workflow": "..."},
        "api_key": str,
        "base_url": str,
        "model": str,
        "language": str,
        "stream": bool (default: true)
    }

    Response (SSE):
        data: {"delta": "token", "done": false}
        data: {"delta": "", "done": true}
    """
    web = deps.web
    aiohttp = deps.aiohttp
    try:
        chat = _read_chat_request(await request.json())

        logger.info(f"Chat API called - model={chat.model}, intent={chat.intent}, messages={len(chat.messages)}, stream={chat.stream}, privacy={chat.privacy_mode}")

        target, refusal = _resolve_target(web, request.path, chat.base_url, chat.provider, chat.api_key, "Chat")
        if refusal is not None:
            return refusal

        if not chat.messages:
            return _error_response(web, "No messages provided", status=400, code="missing_messages")

        # CRITICAL (privacy): budget, then sanitize, then build the prompt, in this order. The budget trims the
        # raw context keys, so it runs first, and the prompt is built from its result, not from the request. The
        # enriched error block still quotes the unsanitized error and traceback: the pass over the whole payload
        # just before it is sent is what covers them, so never drop or move that second pass.
        messages, error_context, r12_meta = _apply_budget(
            deps.token_budget_service, chat.messages, chat.error_context, target.is_local
        )
        sanitizer, downgraded = get_outbound_sanitizer(target.base_url, chat.privacy_mode)
        if downgraded:
            logger.warning("privacy_mode=none is only allowed for verified local providers; using basic")
        error_text, node_context, workflow = _sanitize_chat_input(sanitizer, messages, error_context)
        system_prompt = _build_system_prompt(
            chat, request.headers, error_context, error_text, node_context, workflow
        )

        llm_adapter, provider_request = _build_provider_request(
            target, chat.model, system_prompt, messages, chat.stream
        )
        logger.info(f"Connecting to LLM: {provider_request.url}")

        # R7: Rate limit check (core limiter for heavy endpoint)
        if not SessionManager.get_core_limiter().allow():
            logger.warning("Rate limit exceeded for /doctor/chat")
            return _error_response(
                web,
                "Rate limit exceeded. Please wait before retrying.",
                status=429,
                code="rate_limited",
            )

        # R7: Concurrency limit (prevent connection pool exhaustion)
        async with SessionManager.get_concurrency_limiter():
            if not chat.stream:
                return await _reply_once(deps, target, llm_adapter, provider_request, sanitizer, r12_meta)
            return await _reply_stream(deps, request, target, llm_adapter, provider_request, sanitizer, r12_meta)

    except aiohttp.ClientError as e:
        emit_doctor_log(f"Chat network error: {e}", "ERROR")
        if is_destination_policy_error(e):
            return _error_response(web, DESTINATION_NOT_ALLOWED_MESSAGE, status=403, code=DESTINATION_NOT_ALLOWED)
        return _error_response(web, CONNECTION_FAILED_MESSAGE, status=503, code="network_error")
    except Exception as e:
        emit_doctor_log(f"Chat failed: {e}", "ERROR")
        return _error_response(web, INTERNAL_ERROR_MESSAGE, status=500, code="internal_error")


def register(routes, deps: RouteDependencies) -> None:
    routes.post("/doctor/chat")(bound(api_chat, deps))
