"""The requests to a language model provider other than the chat."""

from __future__ import annotations

import json
import logging

from ..analyzer import ErrorAnalyzer
from ..config import CONFIG
from ..llm_client import RetryConfig, llm_request_with_retry
from ..outbound import get_outbound_sanitizer, sanitize_outbound_payload
from ..services.api_response import INTERNAL_ERROR_MESSAGE
from ..services.llm_keys import resolve_api_key
from ..services.llm_provider_adapters import get_llm_provider_adapter_for_provider
from ..services.outbound_policy import (
    DESTINATION_NOT_ALLOWED,
    DESTINATION_NOT_ALLOWED_MESSAGE,
    is_destination_policy_error,
)
from ..services.prompt_composer import PromptComposerConfig, get_prompt_composer
from ..session_manager import SessionManager
from ..system_info import format_env_for_llm, get_system_environment
from .common import (
    _error_response,
    _local_llm_auth_placeholder,
    _match_destination,
    _retry_failure_message,
    _upstream_status_message,
    bound,
    CONNECTION_FAILED_MESSAGE,
    RouteDependencies,
)

logger = logging.getLogger("ComfyUI-Doctor-API")


async def api_analyze_error(request, deps: RouteDependencies):
    """
    API endpoint to analyze error with LLM.
    Payload: { "error": str, "node_context": dict, "api_key": str, "base_url": str, "model": str, "language": str }

    Security: API key is transmitted but never logged or persisted.
    """
    web = deps.web
    aiohttp = deps.aiohttp
    _close_retry_response = deps.close_retry_response
    try:
        data = await request.json()
        error_text = data.get("error")
        node_context = data.get("node_context", {})
        workflow = data.get("workflow")  # F3: Workflow context from frontend
        api_key = data.get("api_key")
        base_url = data.get("base_url", "https://api.openai.com/v1")
        provider = data.get("provider", "")
        model = data.get("model", "gpt-4o")
        language = data.get("language", "en")
        privacy_mode = data.get("privacy_mode", "basic")  # S6: PII sanitization level

        logger.info(f"Analyze API called - error_length={len(error_text) if error_text else 0}, has_workflow={bool(workflow)}, model={model}, privacy={privacy_mode}")

        # S29: only operator-approved destinations (exact match before any DNS or socket use)
        destination = _match_destination(base_url, request.path)
        if destination is None:
            return _error_response(web, DESTINATION_NOT_ALLOWED_MESSAGE, status=403, code=DESTINATION_NOT_ALLOWED)
        base_url = destination.base_url

        # Resolve API key via request -> ENV -> server store
        api_key, key_source, resolved_provider, is_local = resolve_api_key(
            base_url=base_url,
            provider_hint=provider,
            request_api_key=api_key,
            destination=destination,
        )
        if not api_key and not is_local:
            return _error_response(web, "Missing API Key", status=401, code="missing_api_key")
        logger.info(f"Analyze key source={key_source}, provider={resolved_provider or 'unknown'}, local={is_local}")

        if not error_text:
            return _error_response(web, "No error text provided", status=400, code="missing_error_text")

        # S6: PII Sanitization - Remove sensitive info before sending to LLM
        sanitizer, downgraded = get_outbound_sanitizer(base_url, privacy_mode)
        if downgraded:
            logger.warning("privacy_mode=none is only allowed for verified local providers; using basic")

        # Sanitize error text
        sanitization_result = sanitizer.sanitize(error_text)
        error_text = sanitization_result.sanitized_text

        # Log sanitization metadata (for audit)
        if sanitization_result.pii_found:
            logger.info(f"PII sanitized: {sanitization_result.replacements}")

        # Sanitize node context (paths, custom_node_path)
        if node_context:
            node_context = sanitizer.sanitize_dict(node_context, keys_to_sanitize=[])

        # Truncate error text to prevent token overflow (roughly 8000 chars ≈ 2000 tokens)
        MAX_ERROR_LENGTH = 8000
        if len(error_text) > MAX_ERROR_LENGTH:
            error_text = error_text[:MAX_ERROR_LENGTH] + "\n\n[... truncated ...]"

        # R8: Smart workflow truncation (preserves error-related nodes)
        if workflow:
            from ..truncate_workflow import truncate_workflow_smart
            error_node_id = (
                node_context.get("display_node")
                or node_context.get("node_id")
                or node_context.get("real_node_id")
                or node_context.get("id")
            ) if node_context else None
            workflow, truncation_meta = truncate_workflow_smart(workflow, error_node_id, max_chars=4000)
            if truncation_meta.get("truncation_method") != "none":
                logger.info(f"Workflow truncated: {truncation_meta}")

        # Construct Prompt - Enhanced for ComfyUI debugging
        system_prompt = (
            "You are an expert ComfyUI debugger and Python specialist. "
            "ComfyUI is a node-based Stable Diffusion workflow editor where users connect nodes "
            "(e.g., 'KSampler', 'VAEDecode', 'CheckpointLoaderSimple', 'CLIPTextEncode') to build image generation pipelines.\n\n"
            "Common ComfyUI error categories:\n"
            "- **OOM (Out of Memory)**: Reduce batch_size, lower resolution, use --lowvram or --cpu flags\n"
            "- **Missing Models**: Check if the model exists in a configured or registered model folder, verify filename spelling\n"
            "- **Type Mismatch**: Ensure connected nodes have compatible data types (MODEL, CLIP, VAE, LATENT, IMAGE)\n"
            "- **CUDA/cuDNN Errors**: Often driver version issues, try updating GPU drivers or PyTorch\n"
            "- **Shape Mismatch**: Usually caused by incompatible image sizes or LoRA/model combinations\n"
            "- **Module Not Found**: Missing Python dependencies, run 'pip install <module>' in ComfyUI environment\n\n"
            "Analyze the error and provide:\n"
            "1. **Root Cause** (1-2 sentences, be specific)\n"
            "2. **Solution Steps** (numbered list, actionable commands if applicable)\n"
            "3. **Prevention Tips** (optional, if the error is common)\n\n"
            f"Respond in {language}. Be concise but thorough."
        )

        # R14: Use PromptComposer for unified context formatting
        if CONFIG.r14_use_prompt_composer:
            try:
                pipeline_context = ErrorAnalyzer.build_llm_context(
                    error_text,
                    workflow_json=workflow,
                    node_context=node_context,
                    settings={"privacy_mode": privacy_mode},
                )
                llm_context = pipeline_context.llm_context or {
                    "traceback": error_text,
                    "node_info": node_context if node_context else {},
                }

                composer_config = PromptComposerConfig(use_legacy_format=CONFIG.r14_use_legacy_format)
                prompt_composer = get_prompt_composer()
                user_prompt = prompt_composer.compose(llm_context, composer_config)

                logger.info("[R14] PromptComposer used for /doctor/analyze")
            except Exception as r14_err:
                logger.warning(f"[R14] PromptComposer failed in /doctor/analyze, falling back to legacy: {r14_err}")
                # Fall through to legacy format
                user_prompt = None
        else:
            user_prompt = None

        # Legacy format (fallback or when R14 disabled)
        if user_prompt is None:
            user_prompt = f"Error:\n{error_text}\n\n"
            if node_context:
                user_prompt += f"Node Context: {json.dumps(node_context, indent=2)}\n\n"

            # F3: Include workflow context if available
            if workflow:
                user_prompt += f"Workflow Structure (simplified):\n{workflow}\n\n"

            # F10: Include system environment context for better debugging
            try:
                env_info = get_system_environment()
                env_text = format_env_for_llm(env_info, max_packages=30)
                user_prompt += f"{env_text}\n\n"
            except Exception as env_err:
                # Don't fail the entire analysis if env collection fails
                logger.warning(f"Failed to collect environment info: {env_err}")
                user_prompt += "[System environment info unavailable]\n\n"

        # S29: adapter and outbound URL come from the approved destination entry only
        llm_adapter = get_llm_provider_adapter_for_provider(destination.provider)
        provider_request = llm_adapter.build_chat_request(
            base_url,
            api_key,
            model,
            system_prompt,
            [{"role": "user", "content": user_prompt}],
            stream=False,
            temperature=0.5,
        )
        url = provider_request.url
        headers = provider_request.headers
        payload = provider_request.payload

        # R7: Rate limit check (core limiter for heavy endpoint)
        if not SessionManager.get_core_limiter().allow():
            logger.warning("Rate limit exceeded for /doctor/analyze")
            return _error_response(
                web,
                "Rate limit exceeded. Please wait before retrying.",
                status=429,
                code="rate_limited",
            )

        # R7: Concurrency limit (prevent connection pool exhaustion)
        async with SessionManager.get_concurrency_limiter():
            session = await SessionManager.get_session(bypass_proxy=destination.is_loopback)
            payload = sanitize_outbound_payload(payload, sanitizer)

            # R6: Request with retry logic
            retry_config = RetryConfig(
                max_retries=CONFIG.llm_max_retries,
                request_timeout_seconds=CONFIG.llm_request_timeout,
                total_timeout_seconds=CONFIG.llm_total_timeout,
                retry_on_5xx=False,  # Conservative for non-streaming
            )
            result = await llm_request_with_retry(
                session, "POST", url,
                json=payload, headers=headers,
                config=retry_config,
            )

            if not result.success:
                _close_retry_response(result)
                code, message = _retry_failure_message(result)
                logger.error(f"LLM request failed after {result.attempts} attempts: {result.error or 'unknown'}")
                return _error_response(web, message, status=403 if code == DESTINATION_NOT_ALLOWED else 503, code=code)

            async with result.response as response:
                if response.status != 200:
                    logger.error(f"LLM provider returned HTTP {response.status} for analyze")
                    return _error_response(
                        web,
                        _upstream_status_message(response.status),
                        status=response.status,
                        code="llm_provider_error",
                    )

                # Safely parse JSON response
                try:
                    resp_data = await response.json()
                    content = llm_adapter.parse_chat_response(resp_data)
                    if not content:
                        return _error_response(web, "Empty response from LLM", status=502, code="empty_llm_response")

                    # R19: Clean output (strip hidden reasoning)
                    from ..services.providers.base import BaseProviderAdapter
                    content = BaseProviderAdapter.clean_llm_output(content)

                    logger.info(f"Analysis successful, response length={len(content)}, attempts={result.attempts}")
                    return web.json_response({"analysis": content})
                except (json.JSONDecodeError, KeyError, IndexError) as parse_err:
                    logger.error(f"Failed to parse LLM response: {parse_err}")
                    return _error_response(
                        web,
                        "The LLM provider response could not be parsed.",
                        status=502,
                        code="llm_parse_error",
                    )

    except aiohttp.ClientError as e:
        # Network-level errors (timeout, connection refused, policy refusal, etc.)
        logger.error(f"LLM Network Error: {str(e)}")
        if is_destination_policy_error(e):
            return _error_response(web, DESTINATION_NOT_ALLOWED_MESSAGE, status=403, code=DESTINATION_NOT_ALLOWED)
        return _error_response(web, CONNECTION_FAILED_MESSAGE, status=503, code="network_error")
    except Exception as e:
        logger.error(f"LLM Analysis Failed: {str(e)}")
        return _error_response(web, INTERNAL_ERROR_MESSAGE, status=500, code="internal_error")


async def api_get_provider_defaults(request, deps: RouteDependencies):
    """
    API endpoint to get default URLs for LLM providers.
    Supports environment variable overrides for cross-platform compatibility.

    Returns:
        JSON with provider default URLs.
    """
    web = deps.web
    OLLAMA_BASE_URL = deps.ollama_base_url
    LMSTUDIO_BASE_URL = deps.lmstudio_base_url
    return web.json_response({
        "ollama": OLLAMA_BASE_URL,
        "lmstudio": LMSTUDIO_BASE_URL,
        "openai": "https://api.openai.com/v1",
        "anthropic": "https://api.anthropic.com",
        "deepseek": "https://api.deepseek.com/v1",
        "groq": "https://api.groq.com/openai/v1",
        "gemini": "https://generativelanguage.googleapis.com/v1beta/openai",
        "xai": "https://api.x.ai/v1",
        "openrouter": "https://openrouter.ai/api/v1"
    })


async def api_verify_key(request, deps: RouteDependencies):
    """
    API endpoint to verify LLM API key validity.
    Tests by calling the /models endpoint.

    Payload: { "base_url": str, "api_key": str }
    Returns: { "success": bool, "message": str, "is_local": bool }
    """
    web = deps.web
    aiohttp = deps.aiohttp
    DOCTOR_LLM_BASE_URL = deps.doctor_llm_base_url
    destination = None
    try:
        data = await request.json()
        base_url = data.get("base_url", DOCTOR_LLM_BASE_URL)
        api_key = data.get("api_key", "")
        provider = data.get("provider", "")

        # S29: only operator-approved destinations (exact match before any DNS or socket use)
        destination = _match_destination(base_url, request.path)
        if destination is None:
            return _error_response(
                web,
                DESTINATION_NOT_ALLOWED_MESSAGE,
                status=200,
                code=DESTINATION_NOT_ALLOWED,
                extra={"is_local": False},
            )
        base_url = destination.base_url

        api_key, key_source, resolved_provider, is_local = resolve_api_key(
            base_url=base_url,
            provider_hint=provider,
            request_api_key=api_key,
            destination=destination,
        )
        if not api_key and not is_local:
            return _error_response(
                web,
                "No API key provided",
                status=200,
                code="missing_api_key",
                extra={"is_local": False},
            )
        logger.info(f"Verify key source={key_source}, provider={resolved_provider or 'unknown'}, local={is_local}")

        # Normalize base URL
        base_url = base_url.rstrip("/")

        # Use placeholder for local LLMs without key
        if is_local and not api_key:
            api_key = _local_llm_auth_placeholder()

        llm_adapter = get_llm_provider_adapter_for_provider(destination.provider)
        provider_request = llm_adapter.build_models_request(base_url, api_key)

        # R7: Rate limit check (light limiter for quick requests)
        if not SessionManager.get_light_limiter().allow():
            logger.warning("Rate limit exceeded for /doctor/verify_key")
            return _error_response(
                web,
                "Rate limit exceeded. Please wait before retrying.",
                status=200,
                code="rate_limited",
                extra={"is_local": is_local},
            )

        session = await SessionManager.get_session(bypass_proxy=destination.is_loopback)
        async with session.get(provider_request.url, headers=provider_request.headers, allow_redirects=False) as response:
            if response.status == 200:
                msg = "API key is valid" if not is_local else "Local LLM connection successful"
                logger.info(f"API key verification successful - base_url={base_url}, is_local={is_local}")
                return web.json_response({
                    "success": True,
                    "message": msg,
                    "is_local": is_local
                })
            else:
                logger.warning(f"API key verification failed - status={response.status}, base_url={base_url}")
                return _error_response(
                    web,
                    f"Verification failed. {_upstream_status_message(response.status)}",
                    status=200,
                    code="verification_failed",
                    extra={"is_local": is_local},
                )

    except aiohttp.ClientError as e:
        logger.warning(f"API key verification connection error: {e}")
        local_flag = bool(destination is not None and destination.is_loopback)
        if is_destination_policy_error(e):
            return _error_response(
                web,
                DESTINATION_NOT_ALLOWED_MESSAGE,
                status=200,
                code=DESTINATION_NOT_ALLOWED,
                extra={"is_local": local_flag},
            )
        return _error_response(
            web,
            CONNECTION_FAILED_MESSAGE,
            status=200,
            code="connection_error",
            extra={"is_local": local_flag},
        )
    except Exception as e:
        logger.error(f"API key verification failed: {e}")
        return _error_response(web, INTERNAL_ERROR_MESSAGE, status=200, code="internal_error", extra={"is_local": False})


async def api_list_models(request, deps: RouteDependencies):
    """
    API endpoint to list available LLM models.

    Payload: { "base_url": str, "api_key": str }
    Returns: { "success": bool, "models": list[{name, id}], "message": str }
    """
    web = deps.web
    aiohttp = deps.aiohttp
    DOCTOR_LLM_BASE_URL = deps.doctor_llm_base_url
    destination = None
    try:
        data = await request.json()
        base_url = data.get("base_url", DOCTOR_LLM_BASE_URL)
        api_key = data.get("api_key", "")
        provider = data.get("provider", "")

        # S29: only operator-approved destinations (exact match before any DNS or socket use)
        destination = _match_destination(base_url, request.path)
        if destination is None:
            return _error_response(
                web,
                DESTINATION_NOT_ALLOWED_MESSAGE,
                status=200,
                code=DESTINATION_NOT_ALLOWED,
                extra={"models": []},
            )
        base_url = destination.base_url

        api_key, key_source, resolved_provider, is_local = resolve_api_key(
            base_url=base_url,
            provider_hint=provider,
            request_api_key=api_key,
            destination=destination,
        )
        if not api_key and not is_local:
            return _error_response(
                web,
                "No API key provided",
                status=200,
                code="missing_api_key",
                extra={"models": []},
            )
        logger.info(f"List-models key source={key_source}, provider={resolved_provider or 'unknown'}, local={is_local}")

        base_url = base_url.rstrip("/")
        if is_local and not api_key:
            api_key = _local_llm_auth_placeholder()

        llm_adapter = get_llm_provider_adapter_for_provider(destination.provider)
        provider_request = llm_adapter.build_models_request(base_url, api_key)

        # R7: Rate limit check (light limiter for quick requests)
        if not SessionManager.get_light_limiter().allow():
            logger.warning("Rate limit exceeded for /doctor/list_models")
            return _error_response(
                web,
                "Rate limit exceeded. Please wait before retrying.",
                status=200,
                code="rate_limited",
                extra={"models": []},
            )

        session = await SessionManager.get_session(bypass_proxy=destination.is_loopback)
        async with session.get(provider_request.url, headers=provider_request.headers, allow_redirects=False) as response:
            if response.status != 200:
                return _error_response(
                    web,
                    f"Failed to fetch models ({response.status})",
                    status=200,
                    code="model_fetch_failed",
                    extra={"models": []},
                )

            try:
                result = await response.json()
                models = llm_adapter.parse_models_response(result)

                logger.info(f"Retrieved {len(models)} models from {provider_request.url}")
                return web.json_response({
                    "success": True,
                    "models": models,
                    "message": f"Found {len(models)} models"
                })

            except (json.JSONDecodeError, KeyError) as e:
                logger.warning(f"Failed to parse model list: {e}")
                return _error_response(
                    web,
                    "The model list could not be parsed.",
                    status=200,
                    code="model_parse_failed",
                    extra={"models": []},
                )

    except aiohttp.ClientError as e:
        logger.warning(f"Model list connection error: {e}")
        if is_destination_policy_error(e):
            return _error_response(
                web,
                DESTINATION_NOT_ALLOWED_MESSAGE,
                status=200,
                code=DESTINATION_NOT_ALLOWED,
                extra={"models": []},
            )
        return _error_response(
            web,
            CONNECTION_FAILED_MESSAGE,
            status=200,
            code="connection_error",
            extra={"models": []},
        )
    except Exception as e:
        logger.error(f"Model list failed: {e}")
        return _error_response(web, INTERNAL_ERROR_MESSAGE, status=200, code="internal_error", extra={"models": []})


def register(routes, deps: RouteDependencies) -> None:
    routes.post("/doctor/analyze")(bound(api_analyze_error, deps))
    routes.get("/doctor/provider_defaults")(bound(api_get_provider_defaults, deps))
    routes.post("/doctor/verify_key")(bound(api_verify_key, deps))
    routes.post("/doctor/list_models")(bound(api_list_models, deps))
