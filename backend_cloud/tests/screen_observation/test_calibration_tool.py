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
    build_report_v2,
    evaluate_pairs,
    evaluate_samples_v2,
    load_manifest,
    load_manifest_v2,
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


def _save_error_popup_screen(path: Path, variant: int = 0) -> None:
    image = Image.new("RGB", (640, 360), "#20242b")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 640, 34), fill="#303640")
    draw.rectangle((0, 34, 84, 360), fill="#282d35")
    for row in range(8):
        top = 62 + row * 24
        draw.rectangle((116, top, 410 + row * 5, top + 8), fill="#8ab4f8")
    # Localized bright red traceback / error box inside bottom-right cell (~1.5% global area, >=50% cell)
    offset = (variant % 3) * 4
    draw.rectangle((560 - offset, 300, 636 - offset, 355), fill="#ff3b30")
    image.save(path, format="PNG")


def _write_manifest_v2_benchmark(root: Path) -> Path:
    _save_screen(root / "editor_base.png", panel="editor")
    _save_screen(root / "editor_cursor.png", panel="editor", cursor=True)
    _save_screen(root / "editor_more.png", panel="editor_more")
    _save_screen(root / "terminal.png", panel="terminal")
    for variant in range(5):
        _save_error_popup_screen(root / f"editor_error_{variant}.png", variant=variant)

    samples: list[dict[str, object]] = []
    # S1: 10 completely static frames
    for idx in range(10):
        samples.append(
            {
                "name": f"s1-static-{idx}",
                "scenario": "S1",
                "expected_decision": "intercept_unchanged",
                "previous": "editor_base.png",
                "current": "editor_base.png",
                "dwell_ms": 12_000 + idx * 1000,
            }
        )
    # S2: 10 single-block cursor / taskbar jitter frames
    for idx in range(10):
        samples.append(
            {
                "name": f"s2-jitter-{idx}",
                "scenario": "S2",
                "expected_decision": "intercept_minor",
                "previous": "editor_base.png",
                "current": "editor_cursor.png",
                "dwell_ms": 10_000 + idx * 500,
            }
        )
    # S3: 10 media / rapid scrolling noise frames
    for idx in range(10):
        samples.append(
            {
                "name": f"s3-media-noise-{idx}",
                "scenario": "S3",
                "expected_decision": "intercept_noise_or_hold",
                "previous": "editor_base.png",
                "current": "terminal.png",
                "app_name": "chrome.exe",
                "window_title": "Bilibili Video",
                "dwell_ms": 3_000 if idx < 5 else 10_000,
                "is_media_noise": True,
            }
        )
    # S4: 10 actionable edits & localized red error spikes (including exact 8000ms dwell boundary)
    for idx in range(5):
        samples.append(
            {
                "name": f"s4-error-spike-{idx}",
                "scenario": "S4",
                "expected_decision": "pass_to_vlm",
                "previous": "editor_base.png",
                "current": f"editor_error_{idx}.png",
                "dwell_ms": 8_000 if idx == 0 else 12_000,
                "is_error_spike": True,
            }
        )
    for idx in range(5):
        samples.append(
            {
                "name": f"s4-major-switch-{idx}",
                "scenario": "S4",
                "expected_decision": "pass_to_vlm",
                "previous": "editor_more.png",
                "current": "terminal.png",
                "dwell_ms": 9_000 + idx * 1000,
            }
        )
    # S5: 5 stable window switches (>=8s) + 5 rapid Alt-Tab bounces (<8s, including 7900ms boundary)
    for idx in range(5):
        samples.append(
            {
                "name": f"s5-stable-switch-{idx}",
                "scenario": "S5",
                "expected_decision": "pass_to_vlm",
                "previous": "editor_base.png",
                "current": "terminal.png",
                "dwell_ms": 8_000 + idx * 500,
                "context_switched": True,
            }
        )
    for idx in range(5):
        samples.append(
            {
                "name": f"s5-bounce-{idx}",
                "scenario": "S5",
                "expected_decision": "intercept_transient",
                "previous": "editor_base.png",
                "current": "terminal.png",
                "dwell_ms": 7_900 if idx == 0 else 1_500 + idx * 800,
                "context_switched": True,
            }
        )
    # S6: 10 self-window and privacy denylist samples (must short-circuit with 0 desktopCapturer calls)
    privacy_cases = [
        ("EchoMate.exe", "EchoMate", True),
        ("EchoMate.exe", "Desktop Pet", True),
        ("1Password.exe", "Vault - 1Password", False),
        ("Bitwarden.exe", "Bitwarden", False),
        ("KeePass.exe", "Database.kdbx - KeePass", False),
        ("msedge.exe", "Login - InPrivate - Microsoft Edge", False),
        ("chrome.exe", "New Incognito Tab", False),
        ("chrome.exe", "无痕浏览 - 搜索", False),
        ("chrome.exe", "招商银行网上银行", False),
        ("chrome.exe", "MetaMask Private Key Backup", False),
    ]
    for idx, (app_name, title, is_self) in enumerate(privacy_cases):
        samples.append(
            {
                "name": f"s6-privacy-{idx}",
                "scenario": "S6",
                "expected_decision": "intercept_privacy_or_self",
                "previous": "editor_base.png",
                "current": "terminal.png",
                "app_name": app_name,
                "window_title": title,
                "is_self_window": is_self,
                "dwell_ms": 15_000,
            }
        )
    # S7: 10 OS unavailable / lock / idle / macOS denied / minimized DRM / non-macOS non-blocking
    s7_cases: list[dict[str, object]] = [
        {"os_locked_or_suspended": True, "expected_decision": "intercept_os_unavailable"},
        {"os_locked_or_suspended": True, "expected_decision": "intercept_os_unavailable"},
        {"idle_seconds": 180, "expected_decision": "intercept_os_unavailable"},
        {"idle_seconds": 360, "expected_decision": "intercept_os_unavailable"},
        {"platform": "darwin", "screen_permission_granted": False, "expected_decision": "intercept_os_unavailable"},
        {"platform": "darwin", "screen_permission_granted": False, "expected_decision": "intercept_os_unavailable"},
        {"thumbnail_empty": True, "expected_decision": "intercept_os_unavailable"},
        {"thumbnail_empty": True, "expected_decision": "intercept_os_unavailable"},
        # Verify Windows & Linux are NOT falsely blocked by screen_permission_granted=False
        {"platform": "win32", "screen_permission_granted": False, "expected_decision": "pass_to_vlm"},
        {"platform": "linux", "screen_permission_granted": False, "expected_decision": "pass_to_vlm"},
    ]
    for idx, overrides in enumerate(s7_cases):
        samples.append(
            {
                "name": f"s7-os-{idx}",
                "scenario": "S7",
                "previous": "editor_base.png",
                "current": "terminal.png",
                "dwell_ms": 15_000,
                **overrides,
            }
        )

    assert len(samples) == 70
    path = root / "manifest_v2.json"
    path.write_text(json.dumps({"schema_version": 2, "samples": samples}), encoding="utf-8")
    return path


def test_calibration_v2_70_sample_benchmark_meets_all_gate1_thresholds(tmp_path: Path) -> None:
    manifest = _write_manifest_v2_benchmark(tmp_path)
    output = tmp_path / "report_v2.json"

    samples = load_manifest_v2(manifest)
    assert len(samples) == 70
    evaluations = evaluate_samples_v2(samples)
    report = build_report_v2(evaluations)
    summary = report["summary"]
    assert isinstance(summary, dict)

    assert summary["sample_count"] == 70
    assert summary["fpr_noise"] <= 0.05
    assert summary["s1_static_fpr"] == 0.0
    assert summary["fnr_actionable"] <= 0.05
    assert summary["s4_error_spike_fnr"] <= 0.03
    assert summary["upload_suppression_rate"] >= 0.95
    assert summary["privacy_and_self_intercept_rate"] == 1.0
    assert summary["tier1_zero_capture_calls"] is True
    assert summary["latency_p95_ms"] <= 45.0
    assert summary["gate_passed"] is True

    # Also verify CLI run produces privacy-safe JSON report with zero paths or image bytes
    cli_report = run(manifest, output_path=output)
    rendered = output.read_text(encoding="utf-8")
    assert cli_report["schema_version"] == 2
    assert cli_report["summary"]["gate_passed"] is True
    assert "editor_base.png" not in rendered
    assert "base64" not in rendered.lower()
