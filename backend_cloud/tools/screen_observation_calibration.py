r"""Calibrate screen-observation thresholds against a private local dataset.

Run from ``backend_cloud``::

    .\.venv\Scripts\python.exe -m tools.screen_observation_calibration \
        .screen-observation-calibration/manifest.json \
        --output .screen-observation-calibration/report.json

The tool never uploads images and never embeds image bytes in its report.
"""

from __future__ import annotations

import argparse
import json
import math
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal, Sequence

from app.screen_observation.domain.image_similarity import (
    MINOR_CHANGED_PIXEL_RATIO,
    MINOR_HASH_SIMILARITY,
    UNCHANGED_CHANGED_PIXEL_RATIO,
    UNCHANGED_HASH_SIMILARITY,
    changed_pixel_ratio,
    dhash_similarity,
    extract_image_features,
)


ExpectedChange = Literal["unchanged", "minor", "major"]
LocalChange = Literal["unchanged", "minor", "candidate_major"]
Route = Literal["local_reuse", "provider_dual", "provider_semantic_fallback"]

_EXPECTED_CHANGES = frozenset(("unchanged", "minor", "major"))


@dataclass(frozen=True, slots=True)
class Thresholds:
    unchanged_hash_similarity: float
    unchanged_changed_pixel_ratio: float
    minor_hash_similarity: float
    minor_changed_pixel_ratio: float


CURRENT_THRESHOLDS = Thresholds(
    unchanged_hash_similarity=UNCHANGED_HASH_SIMILARITY,
    unchanged_changed_pixel_ratio=UNCHANGED_CHANGED_PIXEL_RATIO,
    minor_hash_similarity=MINOR_HASH_SIMILARITY,
    minor_changed_pixel_ratio=MINOR_CHANGED_PIXEL_RATIO,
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


def load_manifest(manifest_path: Path) -> tuple[CalibrationPair, ...]:
    """Load and validate a versioned manifest without allowing path traversal."""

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


def evaluate_pairs(
    pairs: Sequence[CalibrationPair],
    *,
    thresholds: Thresholds = CURRENT_THRESHOLDS,
) -> tuple[PairMetrics, ...]:
    """Evaluate local routing and provider image-count cost for every pair."""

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
        "current_thresholds": asdict(CURRENT_THRESHOLDS),
        "recommended_thresholds": asdict(recommended) if recommended is not None else None,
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
    pairs = load_manifest(manifest_path)
    metrics = evaluate_pairs(pairs)
    report = build_report(metrics, recommended=recommend_thresholds(metrics))
    rendered = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if output_path is None:
        print(rendered, end="")
    else:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(rendered, encoding="utf-8")
    return report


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
