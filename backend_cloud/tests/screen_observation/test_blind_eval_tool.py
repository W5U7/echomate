"""Gate 3 标准化双盲效果对比评测脚本回归校验。"""

from __future__ import annotations

import json
from pathlib import Path

from tools.screen_observation_blind_eval import run_blind_evaluation


def test_blind_evaluation_meets_all_gate3_thresholds(tmp_path: Path) -> None:
    samples_path = tmp_path / "blind_eval_samples.jsonl"
    report = run_blind_evaluation(seed=20260524, samples_out=samples_path)

    assert report["total_samples"] >= 30
    assert len(report["categories"]) == 5
    assert report["all_passed"] is True
    assert all(report["gate_checks"].values())
    assert report["candidate"]["visual_detail_grounding_rate"] >= 0.85
    assert report["grounding_delta_pp"] >= 25.0
    assert report["candidate"]["semantic_duplicate_rate"] <= 0.05
    assert report["candidate"]["length_compliance_rate"] >= 0.95
    assert report["candidate"]["persona_score_mean"] >= 4.3
    assert report["candidate"]["hallucination_rate"] <= 0.02
    assert report["candidate"]["emotion_valid_rate"] == 1.0

    # 验证盲测样本 JSONL 含随机化 mapping_key 且剥离模型标识
    lines = samples_path.read_text(encoding="utf-8").strip().splitlines()
    assert len(lines) == report["total_samples"]
    seen_orders = set()
    for line in lines:
        row = json.loads(line)
        assert set(row.keys()) == {
            "sample_id",
            "category",
            "candidate_a_output",
            "candidate_b_output",
            "mapping_key",
        }
        seen_orders.add((row["mapping_key"]["A"], row["mapping_key"]["B"]))
    assert seen_orders == {("baseline", "candidate"), ("candidate", "baseline")}
