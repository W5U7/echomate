r"""Calibrate screen-observation thresholds against a private local dataset.

Run from ``backend_cloud``::

    .\.venv\Scripts\python.exe -m tools.screen_observation_calibration \
        .screen-observation-calibration/manifest.json \
        --output .screen-observation-calibration/report.json

Supports both:
- ``schema_version = 1``: legacy image-pair threshold calibration
- ``schema_version = 2``: Gate 1 7-scenario (S1..S7) end-to-end perception,
  Tier-1 zero-pixel gate, 8x6 grid block diff, and quantitative threshold check

The tool never uploads images and never embeds image bytes in its report.
"""

from __future__ import annotations

import argparse
import json
import math
from dataclasses import asdict, dataclass
from pathlib import Path
from time import perf_counter
from typing import Literal, Sequence

from app.screen_observation.domain.image_similarity import (
    LOCAL_MAJOR_BLOCK_CHANGED_RATIO,
    MINOR_CHANGED_PIXEL_RATIO,
    MINOR_HASH_SIMILARITY,
    UNCHANGED_CHANGED_PIXEL_RATIO,
    UNCHANGED_HASH_SIMILARITY,
    changed_pixel_ratio,
    classify_grid_change,
    dhash_similarity,
    extract_grid_luma,
    extract_image_features,
    grid_block_diff,
)


ExpectedChange = Literal["unchanged", "minor", "major"]
LocalChange = Literal["unchanged", "minor", "candidate_major"]
Route = Literal["local_reuse", "provider_dual", "provider_semantic_fallback"]

ScenarioCategory = Literal["S1", "S2", "S3", "S4", "S5", "S6", "S7"]
ExpectedDecisionV2 = Literal[
    "intercept_unchanged",
    "intercept_minor",
    "intercept_noise_or_hold",
    "intercept_transient",
    "intercept_privacy_or_self",
    "intercept_os_unavailable",
    "pass_to_vlm",
]

DWELL_THRESHOLD_MS = 8_000
CHAT_ACTIVE_SUPPRESS_MS = 180_000
IDLE_PAUSE_SECONDS = 180

DEFAULT_PRIVACY_DENYLIST_PATTERNS = (
    "1password",
    "bitwarden",
    "keepass",
    "lastpass",
    "dashlane",
    "enpass",
    "incognito",
    "inprivate",
    "无痕",
    "隐私浏览",
    "private browsing",
    "credential",
    "凭据",
    "keychain",
    "钥匙串",
    "网银",
    "网上银行",
    "支付宝",
    "wechat pay",
    "微信支付",
    "paypal",
    "private key",
    "私钥",
    "助记词",
    "seed phrase",
    "authenticator",
    "密码管理",
    "password manager",
)

_EXPECTED_CHANGES = frozenset(("unchanged", "minor", "major"))
_SCENARIO_CATEGORIES = frozenset(("S1", "S2", "S3", "S4", "S5", "S6", "S7"))
_EXPECTED_DECISIONS_V2 = frozenset(
    (
        "intercept_unchanged",
        "intercept_minor",
        "intercept_noise_or_hold",
        "intercept_transient",
        "intercept_privacy_or_self",
        "intercept_os_unavailable",
        "pass_to_vlm",
    )
)


@dataclass(frozen=True, slots=True)
class Thresholds:
    unchanged_hash_similarity: float
    unchanged_changed_pixel_ratio: float
    minor_hash_similarity: float
    minor_changed_pixel_ratio: float
    local_major_block_changed_ratio: float = LOCAL_MAJOR_BLOCK_CHANGED_RATIO


CURRENT_THRESHOLDS = Thresholds(
    unchanged_hash_similarity=UNCHANGED_HASH_SIMILARITY,
    unchanged_changed_pixel_ratio=UNCHANGED_CHANGED_PIXEL_RATIO,
    minor_hash_similarity=MINOR_HASH_SIMILARITY,
    minor_changed_pixel_ratio=MINOR_CHANGED_PIXEL_RATIO,
    local_major_block_changed_ratio=LOCAL_MAJOR_BLOCK_CHANGED_RATIO,
)


@dataclass(frozen=True, slots=True)
class CalibrationPair:
    name: str
    expected: ExpectedChange
    previous: Path
    current: Path
    reference_available: bool


@dataclass(frozen=True, slots=True)
class PairMetrics:
    name: str
    expected: ExpectedChange
    reference_available: bool
    hash_similarity: float
    changed_pixel_ratio: float
    exact_equal: bool
    local_change: LocalChange
    route: Route
    provider_calls: int
    provider_image_inputs: int


@dataclass(frozen=True, slots=True)
class CalibrationSampleV2:
    name: str
    scenario: ScenarioCategory
    expected_decision: ExpectedDecisionV2
    previous: Path | None
    current: Path | None
    app_name: str
    window_title: str
    dwell_ms: int
    is_self_window: bool
    os_locked_or_suspended: bool
    idle_seconds: int
    platform: str
    screen_permission_granted: bool
    thumbnail_empty: bool
    last_chat_activity_age_ms: int | None
    is_error_spike: bool
    is_media_noise: bool
    context_switched: bool


@dataclass(frozen=True, slots=True)
class SampleEvaluationV2:
    name: str
    scenario: ScenarioCategory
    expected_decision: ExpectedDecisionV2
    actual_decision: ExpectedDecisionV2
    passed_to_vlm: bool
    desktop_capturer_calls: int
    hash_similarity: float | None
    changed_pixel_ratio: float | None
    max_block_changed_ratio: float | None
    active_block_count: int | None
    latency_ms: float
    is_error_spike: bool
    expected_zero_capture: bool


def load_manifest(manifest_path: Path) -> tuple[CalibrationPair, ...]:
    """Load and validate a v1 manifest without allowing path traversal."""

    manifest_path = manifest_path.resolve(strict=True)
    raw = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or raw.get("schema_version") != 1:
        raise ValueError("manifest.schema_version must be 1")
    raw_pairs = raw.get("pairs")
    if not isinstance(raw_pairs, list) or not raw_pairs:
        raise ValueError("manifest.pairs must be a non-empty array")

    dataset_root = manifest_path.parent
    pairs: list[CalibrationPair] = []
    seen_names: set[str] = set()
    for index, item in enumerate(raw_pairs):
        if not isinstance(item, dict):
            raise ValueError(f"manifest.pairs[{index}] must be an object")
        name = item.get("name")
        if not isinstance(name, str) or not name.strip():
            raise ValueError(f"manifest.pairs[{index}].name must be non-empty")
        name = name.strip()
        if name in seen_names:
            raise ValueError(f"duplicate pair name: {name}")
        seen_names.add(name)

        expected = item.get("expected")
        if expected not in _EXPECTED_CHANGES:
            raise ValueError(
                f"manifest.pairs[{index}].expected must be unchanged, minor, or major"
            )
        reference_available = item.get("reference_available", True)
        if not isinstance(reference_available, bool):
            raise ValueError(
                f"manifest.pairs[{index}].reference_available must be boolean"
            )

        previous = _resolve_dataset_image(
            dataset_root,
            item.get("previous"),
            field=f"manifest.pairs[{index}].previous",
        )
        current = _resolve_dataset_image(
            dataset_root,
            item.get("current"),
            field=f"manifest.pairs[{index}].current",
        )
        pairs.append(
            CalibrationPair(
                name=name,
                expected=expected,
                previous=previous,
                current=current,
                reference_available=reference_available,
            )
        )
    return tuple(pairs)


def load_manifest_v2(manifest_path: Path) -> tuple[CalibrationSampleV2, ...]:
    """Load and validate a v2 7-scenario manifest without allowing path traversal."""

    manifest_path = manifest_path.resolve(strict=True)
    raw = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or raw.get("schema_version") != 2:
        raise ValueError("manifest.schema_version must be 2")
    raw_samples = raw.get("samples")
    if not isinstance(raw_samples, list) or not raw_samples:
        raise ValueError("manifest.samples must be a non-empty array")

    dataset_root = manifest_path.parent
    samples: list[CalibrationSampleV2] = []
    seen_names: set[str] = set()
    for index, item in enumerate(raw_samples):
        if not isinstance(item, dict):
            raise ValueError(f"manifest.samples[{index}] must be an object")
        name = item.get("name")
        if not isinstance(name, str) or not name.strip():
            raise ValueError(f"manifest.samples[{index}].name must be non-empty")
        name = name.strip()
        if name in seen_names:
            raise ValueError(f"duplicate sample name: {name}")
        seen_names.add(name)

        scenario = item.get("scenario")
        if scenario not in _SCENARIO_CATEGORIES:
            raise ValueError(f"manifest.samples[{index}].scenario must be S1..S7")

        expected_decision = item.get("expected_decision")
        if expected_decision not in _EXPECTED_DECISIONS_V2:
            raise ValueError(f"manifest.samples[{index}].expected_decision is invalid")

        prev_raw = item.get("previous")
        curr_raw = item.get("current")
        previous = (
            _resolve_dataset_image(
                dataset_root,
                prev_raw,
                field=f"manifest.samples[{index}].previous",
            )
            if prev_raw is not None
            else None
        )
        current = (
            _resolve_dataset_image(
                dataset_root,
                curr_raw,
                field=f"manifest.samples[{index}].current",
            )
            if curr_raw is not None
            else None
        )

        last_chat_age = item.get("last_chat_activity_age_ms")
        if last_chat_age is not None and not isinstance(last_chat_age, int):
            raise ValueError(
                f"manifest.samples[{index}].last_chat_activity_age_ms must be int or null"
            )

        samples.append(
            CalibrationSampleV2(
                name=name,
                scenario=scenario,
                expected_decision=expected_decision,
                previous=previous,
                current=current,
                app_name=str(item.get("app_name", "Code.exe")),
                window_title=str(item.get("window_title", "main.ts - Visual Studio Code")),
                dwell_ms=int(item.get("dwell_ms", DWELL_THRESHOLD_MS)),
                is_self_window=bool(item.get("is_self_window", False)),
                os_locked_or_suspended=bool(item.get("os_locked_or_suspended", False)),
                idle_seconds=int(item.get("idle_seconds", 0)),
                platform=str(item.get("platform", "win32")),
                screen_permission_granted=bool(item.get("screen_permission_granted", True)),
                thumbnail_empty=bool(item.get("thumbnail_empty", False)),
                last_chat_activity_age_ms=last_chat_age,
                is_error_spike=bool(item.get("is_error_spike", False)),
                is_media_noise=bool(item.get("is_media_noise", False)),
                context_switched=bool(item.get("context_switched", False)),
            )
        )
    return tuple(samples)


def evaluate_pairs(
    pairs: Sequence[CalibrationPair],
    *,
    thresholds: Thresholds = CURRENT_THRESHOLDS,
) -> tuple[PairMetrics, ...]:
    """Evaluate local routing and provider image-count cost for every v1 pair."""

    results: list[PairMetrics] = []
    for pair in pairs:
        previous_features = extract_image_features(pair.previous.read_bytes())
        current_features = extract_image_features(pair.current.read_bytes())
        hash_similarity = dhash_similarity(
            previous_features.dhash_fingerprint,
            current_features.dhash_fingerprint,
        )
        if hash_similarity is None:
            raise ValueError(f"pair {pair.name} produced incompatible fingerprints")
        pixel_ratio = changed_pixel_ratio(
            previous_features.thumbnail_rgb,
            current_features.thumbnail_rgb,
        )
        exact_equal = (
            previous_features.canonical.width == current_features.canonical.width
            and previous_features.canonical.height == current_features.canonical.height
            and previous_features.canonical.rgb_bytes
            == current_features.canonical.rgb_bytes
        )
        local_change = classify_with_thresholds(
            hash_similarity,
            pixel_ratio,
            thresholds=thresholds,
        )
        if pair.reference_available:
            route: Route = (
                "provider_dual"
                if local_change == "candidate_major"
                else "local_reuse"
            )
        else:
            route = (
                "local_reuse"
                if exact_equal
                else "provider_semantic_fallback"
            )
        results.append(
            PairMetrics(
                name=pair.name,
                expected=pair.expected,
                reference_available=pair.reference_available,
                hash_similarity=hash_similarity,
                changed_pixel_ratio=pixel_ratio,
                exact_equal=exact_equal,
                local_change=local_change,
                route=route,
                provider_calls=0 if route == "local_reuse" else 1,
                provider_image_inputs=2 if route == "provider_dual" else int(route != "local_reuse"),
            )
        )
    return tuple(results)


def evaluate_samples_v2(
    samples: Sequence[CalibrationSampleV2],
    *,
    thresholds: Thresholds = CURRENT_THRESHOLDS,
) -> tuple[SampleEvaluationV2, ...]:
    """Evaluate Manifest v2 samples with Tier-1 zero-pixel gate and 8x6 grid local diff."""

    evaluations: list[SampleEvaluationV2] = []
    for sample in samples:
        started_at = perf_counter()
        expected_zero_capture = (
            sample.scenario == "S6"
            or (
                sample.scenario == "S7"
                and not sample.thumbnail_empty
                and sample.expected_decision == "intercept_os_unavailable"
            )
            or (
                sample.last_chat_activity_age_ms is not None
                and 0 <= sample.last_chat_activity_age_ms < CHAT_ACTIVE_SUPPRESS_MS
            )
            or sample.dwell_ms < DWELL_THRESHOLD_MS
        )

        # Tier-1 Step 1: OS permission (darwin only), lock/suspend/idle(180s), chat active(180s)
        if sample.platform == "darwin" and not sample.screen_permission_granted:
            evaluations.append(
                _v2_result(sample, "intercept_os_unavailable", 0, started_at, expected_zero_capture)
            )
            continue
        if sample.os_locked_or_suspended or sample.idle_seconds >= IDLE_PAUSE_SECONDS:
            evaluations.append(
                _v2_result(sample, "intercept_os_unavailable", 0, started_at, expected_zero_capture)
            )
            continue
        if (
            sample.last_chat_activity_age_ms is not None
            and 0 <= sample.last_chat_activity_age_ms < CHAT_ACTIVE_SUPPRESS_MS
        ):
            evaluations.append(
                _v2_result(sample, "intercept_transient", 0, started_at, expected_zero_capture)
            )
            continue

        # Tier-1 Step 2: Self window & privacy denylist (0 desktopCapturer calls)
        if sample.is_self_window or _matches_privacy_denylist(
            sample.app_name, sample.window_title
        ):
            evaluations.append(
                _v2_result(sample, "intercept_privacy_or_self", 0, started_at, expected_zero_capture)
            )
            continue

        # Tier-1 Step 3: Window dwell & transient media/scroll debounce (0 desktopCapturer calls)
        if sample.dwell_ms < DWELL_THRESHOLD_MS:
            decision: ExpectedDecisionV2 = (
                "intercept_noise_or_hold" if sample.is_media_noise else "intercept_transient"
            )
            evaluations.append(
                _v2_result(sample, decision, 0, started_at, expected_zero_capture)
            )
            continue

        # Tier-2: Single desktopCapturer call
        desktop_capturer_calls = 1
        if sample.thumbnail_empty or sample.current is None:
            evaluations.append(
                _v2_result(
                    sample,
                    "intercept_os_unavailable",
                    desktop_capturer_calls,
                    started_at,
                    expected_zero_capture,
                )
            )
            continue

        current_features = extract_image_features(sample.current.read_bytes())
        if sample.previous is None or sample.context_switched:
            evaluations.append(
                _v2_result(
                    sample,
                    "pass_to_vlm",
                    desktop_capturer_calls,
                    started_at,
                    expected_zero_capture,
                )
            )
            continue

        previous_features = extract_image_features(sample.previous.read_bytes())
        hash_sim = dhash_similarity(
            previous_features.dhash_fingerprint,
            current_features.dhash_fingerprint,
        )
        prev_w, prev_h, prev_luma = extract_grid_luma(previous_features.canonical)
        curr_w, curr_h, curr_luma = extract_grid_luma(current_features.canonical)
        if (prev_w, prev_h) != (curr_w, curr_h):
            evaluations.append(
                _v2_result(
                    sample,
                    "pass_to_vlm",
                    desktop_capturer_calls,
                    started_at,
                    expected_zero_capture,
                    hash_similarity_val=hash_sim,
                )
            )
            continue

        exact_equal = prev_luma == curr_luma
        grid_diff = grid_block_diff(prev_luma, curr_luma, curr_w, curr_h)
        local_level = classify_grid_change(
            hash_sim,
            grid_diff,
            exact_equal=exact_equal,
            unchanged_hash_similarity=thresholds.unchanged_hash_similarity,
            unchanged_changed_pixel_ratio=thresholds.unchanged_changed_pixel_ratio,
            minor_hash_similarity=thresholds.minor_hash_similarity,
            minor_changed_pixel_ratio=thresholds.minor_changed_pixel_ratio,
            local_major_block_ratio=thresholds.local_major_block_changed_ratio,
        )
        if local_level == "unchanged":
            actual_decision: ExpectedDecisionV2 = "intercept_unchanged"
        elif local_level == "minor":
            actual_decision = "intercept_minor"
        elif sample.is_media_noise:
            actual_decision = "intercept_noise_or_hold"
        else:
            actual_decision = "pass_to_vlm"

        evaluations.append(
            _v2_result(
                sample,
                actual_decision,
                desktop_capturer_calls,
                started_at,
                expected_zero_capture,
                hash_similarity_val=hash_sim,
                changed_pixel_ratio_val=grid_diff.changed_pixel_ratio,
                max_block_changed_ratio_val=grid_diff.max_block_changed_ratio,
                active_block_count_val=grid_diff.active_block_count,
            )
        )

    return tuple(evaluations)


def build_report_v2(evaluations: Sequence[SampleEvaluationV2]) -> dict[str, object]:
    """Compute Gate 1 quantitative metrics and pass/fail verdicts for Manifest v2."""

    noise_samples = [
        item
        for item in evaluations
        if item.scenario in {"S1", "S2", "S3"}
        or (item.scenario == "S5" and item.expected_decision != "pass_to_vlm")
    ]
    s1_samples = [item for item in evaluations if item.scenario == "S1"]
    actionable_samples = [
        item
        for item in evaluations
        if item.scenario in {"S4", "S5"} and item.expected_decision == "pass_to_vlm"
    ]
    error_spike_samples = [
        item for item in actionable_samples if item.is_error_spike
    ]
    non_actionable_samples = [
        item for item in evaluations if item.expected_decision != "pass_to_vlm"
    ]
    privacy_and_os_samples = [
        item
        for item in evaluations
        if item.scenario in {"S6", "S7"} and item.expected_decision != "pass_to_vlm"
    ]
    tier1_zero_capture_samples = [
        item for item in evaluations if item.expected_zero_capture
    ]

    fpr_noise = (
        sum(item.passed_to_vlm for item in noise_samples) / len(noise_samples)
        if noise_samples
        else 0.0
    )
    s1_static_fpr = (
        sum(item.passed_to_vlm for item in s1_samples) / len(s1_samples)
        if s1_samples
        else 0.0
    )
    fnr_actionable = (
        sum(not item.passed_to_vlm for item in actionable_samples) / len(actionable_samples)
        if actionable_samples
        else 0.0
    )
    s4_error_spike_fnr = (
        sum(not item.passed_to_vlm for item in error_spike_samples) / len(error_spike_samples)
        if error_spike_samples
        else 0.0
    )
    upload_suppression_rate = (
        1.0
        - (
            sum(item.passed_to_vlm for item in non_actionable_samples)
            / len(non_actionable_samples)
        )
        if non_actionable_samples
        else 1.0
    )
    privacy_and_self_intercept_rate = (
        sum(not item.passed_to_vlm for item in privacy_and_os_samples)
        / len(privacy_and_os_samples)
        if privacy_and_os_samples
        else 1.0
    )
    tier1_zero_capture_calls = all(
        item.desktop_capturer_calls == 0 for item in tier1_zero_capture_samples
    )

    latencies = sorted(item.latency_ms for item in evaluations)
    p50_ms = latencies[len(latencies) // 2] if latencies else 0.0
    p95_ms = latencies[min(len(latencies) - 1, int(len(latencies) * 0.95))] if latencies else 0.0

    gate_checks = {
        "fpr_noise_le_0_05": fpr_noise <= 0.05,
        "s1_static_fpr_eq_0": s1_static_fpr == 0.0,
        "fnr_actionable_le_0_05": fnr_actionable <= 0.05,
        "s4_error_spike_fnr_le_0_03": s4_error_spike_fnr <= 0.03,
        "upload_suppression_rate_ge_0_95": upload_suppression_rate >= 0.95,
        "privacy_and_self_intercept_rate_eq_1": privacy_and_self_intercept_rate == 1.0,
        "tier1_zero_capture_calls": tier1_zero_capture_calls,
        "latency_p95_le_45ms": p95_ms <= 45.0,
    }

    return {
        "schema_version": 2,
        "privacy": {
            "images_embedded": False,
            "paths_embedded": False,
            "upload_performed": False,
        },
        "current_thresholds": asdict(CURRENT_THRESHOLDS),
        "summary": {
            "sample_count": len(evaluations),
            "scenario_counts": {
                category: sum(item.scenario == category for item in evaluations)
                for category in sorted(_SCENARIO_CATEGORIES)
            },
            "fpr_noise": round(fpr_noise, 6),
            "s1_static_fpr": round(s1_static_fpr, 6),
            "fnr_actionable": round(fnr_actionable, 6),
            "s4_error_spike_fnr": round(s4_error_spike_fnr, 6),
            "upload_suppression_rate": round(upload_suppression_rate, 6),
            "privacy_and_self_intercept_rate": round(privacy_and_self_intercept_rate, 6),
            "tier1_zero_capture_calls": tier1_zero_capture_calls,
            "latency_p50_ms": round(p50_ms, 3),
            "latency_p95_ms": round(p95_ms, 3),
            "gate_checks": gate_checks,
            "gate_passed": all(gate_checks.values()),
        },
        "samples": [asdict(item) for item in evaluations],
    }


def classify_with_thresholds(
    hash_similarity: float,
    pixel_ratio: float,
    *,
    thresholds: Thresholds,
) -> LocalChange:
    _validate_thresholds(thresholds)
    if (
        hash_similarity >= thresholds.unchanged_hash_similarity
        and pixel_ratio <= thresholds.unchanged_changed_pixel_ratio
    ):
        return "unchanged"
    if (
        hash_similarity >= thresholds.minor_hash_similarity
        and pixel_ratio <= thresholds.minor_changed_pixel_ratio
    ):
        return "minor"
    return "candidate_major"


def recommend_thresholds(metrics: Sequence[PairMetrics]) -> Thresholds | None:
    """Grid-search conservative thresholds when all three labels are represented."""

    available_metrics = [metric for metric in metrics if metric.reference_available]
    if {metric.expected for metric in available_metrics} != _EXPECTED_CHANGES:
        return None

    best: tuple[float, float, Thresholds] | None = None
    for unchanged_hash in _decimal_grid(0.94, 1.00, 0.01):
        for unchanged_ratio in _decimal_grid(0.00, 0.03, 0.005):
            for minor_hash in _decimal_grid(0.80, 0.98, 0.01):
                if unchanged_hash < minor_hash:
                    continue
                for minor_ratio in _decimal_grid(0.02, 0.15, 0.01):
                    if unchanged_ratio > minor_ratio:
                        continue
                    candidate = Thresholds(
                        unchanged_hash_similarity=unchanged_hash,
                        unchanged_changed_pixel_ratio=unchanged_ratio,
                        minor_hash_similarity=minor_hash,
                        minor_changed_pixel_ratio=minor_ratio,
                    )
                    score = sum(_classification_penalty(metric, candidate) for metric in available_metrics)
                    distance = _threshold_distance(candidate, CURRENT_THRESHOLDS)
                    ranking = (score, distance, candidate)
                    if best is None or ranking[:2] < best[:2]:
                        best = ranking
    return best[2] if best is not None else None


def build_report(
    metrics: Sequence[PairMetrics],
    *,
    recommended: Thresholds | None,
) -> dict[str, object]:
    provider_calls = sum(metric.provider_calls for metric in metrics)
    provider_image_inputs = sum(metric.provider_image_inputs for metric in metrics)
    local_reuses = sum(metric.route == "local_reuse" for metric in metrics)
    naive_provider_calls = len(metrics)
    major_total = sum(metric.expected == "major" for metric in metrics)
    major_routed = sum(
        metric.expected == "major" and metric.route != "local_reuse"
        for metric in metrics
    )
    return {
        "schema_version": 1,
        "privacy": {
            "images_embedded": False,
            "paths_embedded": False,
            "upload_performed": False,
        },
        "current_thresholds": {
            "unchanged_hash_similarity": CURRENT_THRESHOLDS.unchanged_hash_similarity,
            "unchanged_changed_pixel_ratio": CURRENT_THRESHOLDS.unchanged_changed_pixel_ratio,
            "minor_hash_similarity": CURRENT_THRESHOLDS.minor_hash_similarity,
            "minor_changed_pixel_ratio": CURRENT_THRESHOLDS.minor_changed_pixel_ratio,
        },
        "recommended_thresholds": (
            {
                "unchanged_hash_similarity": recommended.unchanged_hash_similarity,
                "unchanged_changed_pixel_ratio": recommended.unchanged_changed_pixel_ratio,
                "minor_hash_similarity": recommended.minor_hash_similarity,
                "minor_changed_pixel_ratio": recommended.minor_changed_pixel_ratio,
            }
            if recommended is not None
            else None
        ),
        "summary": {
            "pair_count": len(metrics),
            "local_reuses": local_reuses,
            "provider_calls": provider_calls,
            "provider_dual_calls": sum(metric.route == "provider_dual" for metric in metrics),
            "provider_semantic_fallback_calls": sum(
                metric.route == "provider_semantic_fallback" for metric in metrics
            ),
            "provider_image_inputs": provider_image_inputs,
            "naive_provider_calls": naive_provider_calls,
            "provider_calls_saved": naive_provider_calls - provider_calls,
            "provider_call_reduction_ratio": (
                (naive_provider_calls - provider_calls) / naive_provider_calls
                if naive_provider_calls
                else 0.0
            ),
            "major_route_recall": major_routed / major_total if major_total else None,
        },
        "pairs": [asdict(metric) for metric in metrics],
        "warnings": (
            []
            if recommended is not None
            else [
                "Threshold recommendation requires at least one retained-reference pair "
                "for each label: unchanged, minor, and major."
            ]
        ),
    }


def run(manifest_path: Path, *, output_path: Path | None = None) -> dict[str, object]:
    resolved = manifest_path.resolve(strict=True)
    raw = json.loads(resolved.read_text(encoding="utf-8"))
    schema_version = raw.get("schema_version") if isinstance(raw, dict) else None
    if schema_version == 2:
        samples = load_manifest_v2(resolved)
        evaluations = evaluate_samples_v2(samples)
        report = build_report_v2(evaluations)
    else:
        pairs = load_manifest(resolved)
        metrics = evaluate_pairs(pairs)
        report = build_report(metrics, recommended=recommend_thresholds(metrics))
    rendered = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if output_path is None:
        print(rendered, end="")
    else:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(rendered, encoding="utf-8")
    return report


def _v2_result(
    sample: CalibrationSampleV2,
    actual_decision: ExpectedDecisionV2,
    desktop_capturer_calls: int,
    started_at: float,
    expected_zero_capture: bool,
    *,
    hash_similarity_val: float | None = None,
    changed_pixel_ratio_val: float | None = None,
    max_block_changed_ratio_val: float | None = None,
    active_block_count_val: int | None = None,
) -> SampleEvaluationV2:
    return SampleEvaluationV2(
        name=sample.name,
        scenario=sample.scenario,
        expected_decision=sample.expected_decision,
        actual_decision=actual_decision,
        passed_to_vlm=actual_decision == "pass_to_vlm",
        desktop_capturer_calls=desktop_capturer_calls,
        hash_similarity=hash_similarity_val,
        changed_pixel_ratio=changed_pixel_ratio_val,
        max_block_changed_ratio=max_block_changed_ratio_val,
        active_block_count=active_block_count_val,
        latency_ms=round((perf_counter() - started_at) * 1000.0, 3),
        is_error_spike=sample.is_error_spike,
        expected_zero_capture=expected_zero_capture,
    )


def _matches_privacy_denylist(app_name: str, window_title: str) -> bool:
    haystacks = [text.lower() for text in (app_name, window_title) if text and text.strip()]
    return any(
        pattern in haystack
        for haystack in haystacks
        for pattern in DEFAULT_PRIVACY_DENYLIST_PATTERNS
    )


def _resolve_dataset_image(dataset_root: Path, value: object, *, field: str) -> Path:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{field} must be a non-empty relative path")
    candidate = (dataset_root / value).resolve(strict=True)
    if not candidate.is_relative_to(dataset_root):
        raise ValueError(f"{field} must stay within the dataset directory")
    if not candidate.is_file():
        raise ValueError(f"{field} must point to a file")
    return candidate


def _validate_thresholds(thresholds: Thresholds) -> None:
    values = asdict(thresholds).values()
    if any(not math.isfinite(value) or not 0 <= value <= 1 for value in values):
        raise ValueError("thresholds must be finite values between 0 and 1")
    if thresholds.unchanged_hash_similarity < thresholds.minor_hash_similarity:
        raise ValueError("unchanged hash threshold must be at least the minor threshold")
    if thresholds.unchanged_changed_pixel_ratio > thresholds.minor_changed_pixel_ratio:
        raise ValueError("unchanged pixel threshold must not exceed the minor threshold")


def _decimal_grid(start: float, stop: float, step: float) -> tuple[float, ...]:
    count = int(round((stop - start) / step))
    return tuple(round(start + index * step, 6) for index in range(count + 1))


def _classification_penalty(metric: PairMetrics, thresholds: Thresholds) -> int:
    classified = classify_with_thresholds(
        metric.hash_similarity,
        metric.changed_pixel_ratio,
        thresholds=thresholds,
    )
    if metric.expected == "major":
        return 0 if classified == "candidate_major" else 100
    if metric.expected == "unchanged":
        return {"unchanged": 0, "minor": 1, "candidate_major": 3}[classified]
    return {"unchanged": 1, "minor": 0, "candidate_major": 3}[classified]


def _threshold_distance(left: Thresholds, right: Thresholds) -> float:
    return sum(
        abs(left_value - right_value)
        for left_value, right_value in zip(
            asdict(left).values(),
            asdict(right).values(),
            strict=True,
        )
    )


def _parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Evaluate screen-observation thresholds on a private local image-pair manifest."
    )
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--output", type=Path)
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = _parse_args(argv)
    run(args.manifest, output_path=args.output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
