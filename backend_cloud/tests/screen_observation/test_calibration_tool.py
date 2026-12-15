from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest
from PIL import Image, ImageDraw

from tools.screen_observation_calibration import (
    CURRENT_THRESHOLDS,
    build_report,
    evaluate_pairs,
    load_manifest,
    recommend_thresholds,
    run,
)


def _save_screen(path: Path, *, panel: str, cursor: bool = False) -> None:
    image = Image.new("RGB", (640, 360), "#20242b")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 640, 34), fill="#303640")
    draw.rectangle((0, 34, 84, 360), fill="#282d35")
    if panel == "editor":
        for row in range(8):
            top = 62 + row * 24
            draw.rectangle((116, top, 410 + row * 5, top + 8), fill="#8ab4f8")
    elif panel == "editor_more":
        for row in range(9):
            top = 62 + row * 24
            draw.rectangle((116, top, 410 + row * 5, top + 8), fill="#8ab4f8")
    elif panel == "terminal":
        draw.rectangle((84, 34, 640, 360), fill="#0b0f14")
        for row in range(7):
            top = 68 + row * 28
            draw.rectangle((112, top, 360 + row * 12, top + 9), fill="#6ee7a8")
    else:
        raise ValueError(panel)
    if cursor:
        draw.rectangle((520, 250, 526, 268), fill="white")
    image.save(path, format="PNG")


def _write_manifest(root: Path) -> Path:
    _save_screen(root / "same.png", panel="editor")
    _save_screen(root / "cursor.png", panel="editor", cursor=True)
    _save_screen(root / "more.png", panel="editor_more")
    _save_screen(root / "terminal.png", panel="terminal")
    manifest = {
        "schema_version": 1,
        "pairs": [
            {
                "name": "same-editor",
                "expected": "unchanged",
                "previous": "same.png",
                "current": "same.png",
            },
            {
                "name": "cursor-only",
                "expected": "minor",
                "previous": "same.png",
                "current": "cursor.png",
            },
            {
                "name": "task-switch",
                "expected": "major",
                "previous": "more.png",
                "current": "terminal.png",
            },
            {
                "name": "deleted-reference",
                "expected": "major",
                "previous": "same.png",
                "current": "terminal.png",
                "reference_available": False,
            },
        ],
    }
    path = root / "manifest.json"
    path.write_text(json.dumps(manifest), encoding="utf-8")
    return path


def test_calibration_report_counts_local_dual_and_fallback_costs(tmp_path: Path) -> None:
    manifest = _write_manifest(tmp_path)

    pairs = load_manifest(manifest)
    metrics = evaluate_pairs(pairs)
    report = build_report(metrics, recommended=recommend_thresholds(metrics))

    assert [metric.local_change for metric in metrics] == [
        "unchanged",
        "minor",
        "candidate_major",
        "candidate_major",
    ]
    assert [metric.route for metric in metrics] == [
        "local_reuse",
        "local_reuse",
        "provider_dual",
        "provider_semantic_fallback",
    ]
    assert report["summary"] == {
        "pair_count": 4,
        "local_reuses": 2,
        "provider_calls": 2,
        "provider_dual_calls": 1,
        "provider_semantic_fallback_calls": 1,
        "provider_image_inputs": 3,
        "naive_provider_calls": 4,
        "provider_calls_saved": 2,
        "provider_call_reduction_ratio": 0.5,
        "major_route_recall": 1.0,
    }
    assert report["privacy"] == {
        "images_embedded": False,
        "paths_embedded": False,
        "upload_performed": False,
    }
    assert report["recommended_thresholds"] is not None
    assert report["warnings"] == []


def test_run_writes_metrics_without_image_paths_or_bytes(tmp_path: Path) -> None:
    manifest = _write_manifest(tmp_path)
    output = tmp_path / "reports" / "calibration.json"

    report = run(manifest, output_path=output)
    rendered = output.read_text(encoding="utf-8")

    assert report["current_thresholds"] == {
        "unchanged_hash_similarity": CURRENT_THRESHOLDS.unchanged_hash_similarity,
        "unchanged_changed_pixel_ratio": CURRENT_THRESHOLDS.unchanged_changed_pixel_ratio,
        "minor_hash_similarity": CURRENT_THRESHOLDS.minor_hash_similarity,
        "minor_changed_pixel_ratio": CURRENT_THRESHOLDS.minor_changed_pixel_ratio,
    }
    assert "same.png" not in rendered
    assert "terminal.png" not in rendered
    assert "base64" not in rendered.lower()


def test_manifest_rejects_path_traversal(tmp_path: Path) -> None:
    outside = tmp_path.parent / "outside.png"
    _save_screen(outside, panel="editor")
    manifest = tmp_path / "manifest.json"
    manifest.write_text(
        json.dumps(
            {
                "schema_version": 1,
                "pairs": [
                    {
                        "name": "escape",
                        "expected": "unchanged",
                        "previous": "../outside.png",
                        "current": "../outside.png",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )

    with pytest.raises(ValueError, match="must stay within the dataset directory"):
        load_manifest(manifest)


def test_module_cli_help_starts_from_backend_root() -> None:
    backend_root = Path(__file__).resolve().parents[2]

    completed = subprocess.run(
        [
            sys.executable,
            "-m",
            "tools.screen_observation_calibration",
            "--help",
        ],
        cwd=backend_root,
        check=False,
        capture_output=True,
        text=True,
    )

    assert completed.returncode == 0
    assert "private local image-pair manifest" in completed.stdout
