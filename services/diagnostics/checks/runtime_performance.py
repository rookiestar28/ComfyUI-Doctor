"""
F14 Proactive Diagnostics - Runtime Performance Check

Analyzes workflow for potential runtime performance issues:
1. VRAM risk estimation (resolution * batch size vs available VRAM)
2. Excessive batch sizes
3. Extreme resolutions
4. Optimization suggestions (tiled VAE, etc.)

This check is the only owner of the latent resource rules (resolution, side length and batch size).
The workflow lint check used to flag the same settings with its own thresholds, so one setting cost the
score twice; it now leaves them to this check. One setting yields at most one finding here, and the VRAM
estimate rides along as evidence on that finding instead of adding a third one.
"""

import logging
import math
from dataclasses import dataclass
from typing import Dict, Any, List, Optional, Tuple

from ..models import (
    HealthIssue,
    HealthCheckRequest,
    IssueCategory,
    IssueSeverity,
    IssueTarget,
)
from . import register_check
from .env_deps import _get_env_info

logger = logging.getLogger("comfyui-doctor.diagnostics.checks.runtime_performance")


# ============================================================================
# Configuration & Heuristics
# ============================================================================

# Resolution thresholds (width * height)
RES_SD15_OPTIMAL = 512 * 512
RES_SDXL_OPTIMAL = 1024 * 1024
RES_WARNING_THRESHOLD = 2048 * 2048  # 4MP
RES_CRITICAL_THRESHOLD = 4096 * 4096  # 16MP

# A side longer than this is risky on its own, even when the pixel count is modest (8192x64).
SIDE_WARNING_THRESHOLD = 4096

# Batch size thresholds: more than 16 is usually a mistake, 32 and up multiplies VRAM use sharply.
BATCH_ELEVATED_THRESHOLD = 16
BATCH_CRITICAL_THRESHOLD = 32

# VRAM Heuristics (Estimates)
VRAM_SYSTEM_OVERHEAD_GB = 1.5  # OS + Display + ComfyUI base
VRAM_MODEL_SD15_GB = 3.0       # UNet + VAE + CLIP
VRAM_MODEL_SDXL_GB = 8.0       # Base + Refiner approx
VRAM_MODEL_FLUX_GB = 16.0      # Large model

# Node types of interest. Exact type names only: a substring match also caught unrelated nodes whose
# widgets happen to be numbers (and would read a count or a seed as a width).
LATENT_SIZE_NODES = frozenset({"EmptyLatentImage", "EmptySD3LatentImage"})
IMAGE_NODES = {"LoadImage", "ImageScale", "ImageResize"}
BATCH_NODES = {"RepeatImage", "ImageBatch"}


# ============================================================================
# Check Implementation
# ============================================================================

@dataclass(frozen=True)
class _LatentSettings:
    """The latent resource settings of a workflow, taken across all of its latent nodes."""

    area_dims: Tuple[int, int] = (0, 0)  # width, height of the node with the most pixels (both readable)
    # width, height of the node with the longest readable side; the other side may be unreadable (None)
    side_dims: Tuple[Optional[int], Optional[int]] = (None, None)
    batch: int = 1  # largest readable batch size


@dataclass(frozen=True)
class _VramEstimate:
    total_gb: float
    available_gb: float

    @property
    def ratio(self) -> float:
        return self.total_gb / self.available_gb


@register_check("runtime_performance")
async def check_runtime_performance(
    workflow: Dict[str, Any],
    request: HealthCheckRequest,
) -> List[HealthIssue]:
    """
    Check workflow for runtime performance risks.

    Returns list of HealthIssues for detected problems.
    """
    # Get environment info (VRAM, etc.)
    env = _get_env_info()
    total_vram_gb = env.get("gpu_memory_gb", 0) or 0
    has_gpu = env.get("cuda_available", False) or env.get("mps_available", False)

    settings = _analyze_latents(workflow)
    issues: List[HealthIssue] = []
    issues.extend(_check_resolution(settings))
    issues.extend(_check_batch_size(settings.batch))

    # VRAM estimate (rough heuristic), only when we know the GPU.
    estimate = None
    if has_gpu and total_vram_gb > 0:
        estimate = _estimate_vram(settings, total_vram_gb)

    if estimate is not None and estimate.ratio > 0.9:
        if issues:
            # The size or batch finding already explains the risk: add the estimate to it.
            note = (
                f"Estimated VRAM: ~{estimate.total_gb:.1f} GB of {estimate.available_gb:.1f} GB available "
                "(SDXL worst-case heuristic)"
            )
            for issue in issues:
                issue.evidence.append(note)
        else:
            issues.extend(_vram_issue(settings, estimate))

    return issues


def _positive_int(value: Any) -> Optional[int]:
    """A widget value as a positive integer, or None. Booleans, NaN/Infinity and non-numbers are rejected."""
    if isinstance(value, bool):
        return None
    try:
        if isinstance(value, float):
            if not math.isfinite(value):
                return None
            number = int(value)
        elif isinstance(value, (int, str)):
            number = int(value)
        else:
            return None
    except (ValueError, TypeError, OverflowError):
        return None
    return number if number > 0 else None


def _latent_values(node: Dict[str, Any]) -> Tuple[Optional[int], Optional[int], Optional[int]]:
    """(width, height, batch_size) of a latent node; a field that cannot be read is None.

    IMPORTANT (R75/R80): each field is read on its own. One unreadable widget (NaN, Infinity, a boolean,
    zero, a missing slot) must disable only the rules that need that field and never hide the readable
    ones: a NaN width must not hide a 8192 height or a huge batch. A named widget value wins over the
    serialized positional order [width, height, batch_size] when it is readable.
    """
    named = node.get("widgets_values_named")
    named = named if isinstance(named, dict) else {}
    widgets_values = node.get("widgets_values", [])
    positional = widgets_values if isinstance(widgets_values, list) else []

    values: List[Optional[int]] = []
    for index, key in enumerate(("width", "height", "batch_size")):
        value = _positive_int(named.get(key))
        if value is None and index < len(positional):
            value = _positive_int(positional[index])
        values.append(value)
    return values[0], values[1], values[2]


def _analyze_latents(workflow: Dict[str, Any]) -> _LatentSettings:
    """Find the largest resolution, longest side and largest batch among the latent nodes."""
    nodes = workflow.get("nodes", [])
    if not isinstance(nodes, list):
        return _LatentSettings()

    area_dims = (0, 0)
    side_dims: Tuple[Optional[int], Optional[int]] = (None, None)
    longest_side = 0
    max_batch = 1
    for node in nodes:
        if not isinstance(node, dict) or node.get("type") not in LATENT_SIZE_NODES:
            continue
        width, height, batch = _latent_values(node)
        if width is not None and height is not None and width * height > area_dims[0] * area_dims[1]:
            area_dims = (width, height)
        node_side = max(width or 0, height or 0)
        if node_side > longest_side:
            longest_side = node_side
            side_dims = (width, height)
        if batch is not None:
            max_batch = max(max_batch, batch)

    return _LatentSettings(area_dims=area_dims, side_dims=side_dims, batch=max_batch)


def _check_resolution(settings: _LatentSettings) -> List[HealthIssue]:
    """One finding at most for the resolution setting: extreme, then a very long side, then high."""
    width, height = settings.area_dims
    pixels = width * height
    target = IssueTarget(setting="resolution")
    side_width, side_height = settings.side_dims
    long_side = max(side_width or 0, side_height or 0) > SIDE_WARNING_THRESHOLD
    # An unreadable side is written "?" so the id and the text stay honest about what was read.
    side_label = f"{side_width if side_width is not None else '?'}x{side_height if side_height is not None else '?'}"

    if pixels >= RES_CRITICAL_THRESHOLD:
        return [HealthIssue(
            issue_id=HealthIssue.generate_issue_id("extreme_resolution", target, f"{width}x{height}"),
            category=IssueCategory.PERFORMANCE,
            severity=IssueSeverity.WARNING,
            title="Extreme Resolution Detected",
            summary=f"Workflow uses very high resolution: {width}x{height} ({pixels/1e6:.1f} MP)",
            evidence=[
                f"Max Dimensions: {width}x{height}",
                f"Pixel Count: {pixels}",
                "Significantly exceeds standard generation sizes"
            ],
            recommendation=[
                "Ensure you have sufficient VRAM (typically >24GB for this size)",
                "Consider using Tiled VAE Decoding to prevent OOM",
                "Consider generating at lower res and upscaling"
            ],
            target=target
        )]

    if long_side:
        return [HealthIssue(
            issue_id=HealthIssue.generate_issue_id("extreme_side", target, side_label),
            category=IssueCategory.PERFORMANCE,
            severity=IssueSeverity.WARNING,
            title="Very High Resolution Side",
            summary=(
                f"Workflow has a latent with a side above {SIDE_WARNING_THRESHOLD}px: "
                f"{side_label}"
            ),
            evidence=[
                f"Dimensions: {side_label}",
                f"Threshold per side: {SIDE_WARNING_THRESHOLD}px",
            ],
            recommendation=[
                "Consider using a lower resolution and upscaling afterwards",
                "Very long sides can cause VRAM issues or slow generation",
            ],
            target=target
        )]

    if pixels >= RES_WARNING_THRESHOLD:
        return [HealthIssue(
            issue_id=HealthIssue.generate_issue_id("high_resolution", target, f"{width}x{height}"),
            category=IssueCategory.PERFORMANCE,
            severity=IssueSeverity.INFO,
            title="High Resolution",
            summary=f"Workflow uses high resolution: {width}x{height}",
            evidence=[
                f"Dimensions: {width}x{height}",
                "Exceeds typical SDXL native resolution"
            ],
            recommendation=[
                "Verify VAE Decode capability",
                "Use Tiled VAE if you encounter Out of Memory errors"
            ],
            target=target
        )]

    return []


def _check_batch_size(batch_size: int) -> List[HealthIssue]:
    """One finding at most for the batch size: review at 32 and up, very high from 17."""
    target = IssueTarget(setting="batch_size")

    if batch_size >= BATCH_CRITICAL_THRESHOLD:
        return [HealthIssue(
            issue_id=HealthIssue.generate_issue_id("critical_batch_size", target, str(batch_size)),
            category=IssueCategory.PERFORMANCE,
            severity=IssueSeverity.WARNING,
            title="Review Batch Size",
            summary=f"Large batch size detected: {batch_size}",
            evidence=[
                f"Batch Size: {batch_size}",
                "Can cause significant VRAM spikes"
            ],
            recommendation=[
                "Reduce batch size if OOM occurs",
                "Ensure total VRAM usage stays within limits"
            ],
            target=target
        )]

    if batch_size > BATCH_ELEVATED_THRESHOLD:
        return [HealthIssue(
            issue_id=HealthIssue.generate_issue_id("elevated_batch_size", target, str(batch_size)),
            category=IssueCategory.PERFORMANCE,
            severity=IssueSeverity.WARNING,
            title="Very High Batch Size",
            summary=f"Batch size {batch_size} multiplies VRAM usage",
            evidence=[
                f"Batch Size: {batch_size}",
                f"Threshold: {BATCH_ELEVATED_THRESHOLD}",
                "Each batch item requires additional VRAM",
            ],
            recommendation=[
                f"Consider reducing batch size to {BATCH_ELEVATED_THRESHOLD} or below",
                "Generate images sequentially if VRAM is limited",
            ],
            target=target
        )]

    return []


def _estimate_vram(settings: _LatentSettings, available_vram: float) -> Optional[_VramEstimate]:
    """Rough peak VRAM for the largest latent, or None when the workflow has no readable latent."""
    width, height = settings.area_dims
    if width == 0 or height == 0:
        return None

    # Heuristic:
    # VRAM ~= Baseline + Model(avg) + (Pixels * Batch * BytesPerPixel * ProcessMultiplier)
    # Empirically: 1024x1024 batch=1 takes ~2GB over model size on SDXL. Assume the worst case (SDXL).
    mp = (width * height) / 1e6
    # Rough formula: Extra VRAM = (MP * Batch * 1.5) GB
    estimated_working_gb = mp * settings.batch * 1.5
    total = VRAM_SYSTEM_OVERHEAD_GB + VRAM_MODEL_SDXL_GB + estimated_working_gb
    return _VramEstimate(total_gb=total, available_gb=available_vram)


def _vram_issue(settings: _LatentSettings, estimate: _VramEstimate) -> List[HealthIssue]:
    """The standalone VRAM finding, used only when no size or batch finding explains the risk."""
    width, height = settings.area_dims
    batch_size = settings.batch
    target = IssueTarget(setting="vram_estimate")
    # IMPORTANT (R82): the id is built from integers only. It used to hash the float risk ratio, so a
    # device that reported 4.0 GB one time and 4.001 GB the next got a new id, and a status the user
    # had set on the finding was lost.
    content = f"{width}x{height}x{batch_size}:{round(estimate.total_gb)}"

    if estimate.ratio > 1.1:  # >110% of VRAM
        return [HealthIssue(
            issue_id=HealthIssue.generate_issue_id("vram_oom_risk", target, content),
            category=IssueCategory.PERFORMANCE,
            severity=IssueSeverity.WARNING,
            title="High Risk of Out-of-Memory (OOM)",
            summary=(
                f"Estimated VRAM usage ({estimate.total_gb:.1f}GB) exceeds available "
                f"({estimate.available_gb:.1f}GB)"
            ),
            evidence=[
                f"Available VRAM: {estimate.available_gb:.1f} GB",
                f"Estimated Usage: ~{estimate.total_gb:.1f} GB",
                f"Resolution: {width}x{height}",
                f"Batch Size: {batch_size}",
                "Based on SDXL checks (worst-case heuristic)"
            ],
            recommendation=[
                "Reduce resolution or batch size",
                "Use --lowvram command line argument if not enabled",
                "Close other GPU applications"
            ],
            target=target
        )]

    # Caller guarantees ratio > 0.9 here.
    return [HealthIssue(
        issue_id=HealthIssue.generate_issue_id("vram_tight_risk", target, content),
        category=IssueCategory.PERFORMANCE,
        severity=IssueSeverity.INFO,
        title="High VRAM Usage Expected",
        summary=(
            f"Estimated VRAM usage is close to limit "
            f"({estimate.total_gb:.1f}/{estimate.available_gb:.1f} GB)"
        ),
        evidence=[
            f"Available VRAM: {estimate.available_gb:.1f} GB",
            f"Estimated Usage: ~{estimate.total_gb:.1f} GB"
        ],
        recommendation=[
            "Monitor VRAM usage during generation",
            "Close browser tabs/apps to free up shared GPU memory"
        ],
        target=target
    )]
