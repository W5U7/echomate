"""Verify core CI workflow jobs and service-backed gates stay wired."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml
from sqlalchemy.engine import make_url


REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
CI_WORKFLOW_PATH = REPOSITORY_ROOT / ".github" / "workflows" / "ci.yml"


def test_backend_ci_configures_postgres_redis_and_strict_pytest_flags() -> None:
    backend = _job("backend")
    services = backend["services"]
    postgres = services["postgres"]
    redis = services["redis"]
    backend_environment = backend["env"]
    postgres_environment = postgres["env"]

    assert str(postgres["image"]).startswith("postgres:")
    assert str(redis["image"]).startswith("redis:")

    database_url = make_url(backend_environment["DATABASE_URL"])
    admin_url = make_url(backend_environment["POSTGRES_ADMIN_URL"])
    assert database_url.database == admin_url.database == postgres_environment["POSTGRES_DB"]
    assert database_url.username == admin_url.username == postgres_environment["POSTGRES_USER"]
    assert database_url.password == admin_url.password == postgres_environment["POSTGRES_PASSWORD"]
    assert "REDIS_URL" in backend_environment

    run_commands = _run_commands(backend)
    assert any(
        "pytest" in cmd and "--require-redis" in cmd and "--require-postgres" in cmd
        for cmd in run_commands
    )


def test_frontend_ci_runs_tests_lint_build_and_windows_packaging() -> None:
    frontend = _job("frontend")
    frontend_runs = _run_commands(frontend)
    assert any("pnpm run test" in cmd for cmd in frontend_runs)
    assert any("pnpm run lint" in cmd and "--max-warnings=0" in cmd for cmd in frontend_runs)
    assert any("pnpm run build" in cmd for cmd in frontend_runs)

    frontend_windows = _job("frontend-windows")
    assert "windows" in str(frontend_windows["runs-on"])
    windows_runs = _run_commands(frontend_windows)
    assert any("verify-get-windows-binding.cjs" in cmd for cmd in windows_runs)
    assert any("pnpm run test" in cmd for cmd in windows_runs)
    assert any("pnpm run build" in cmd for cmd in windows_runs)
    assert any("pnpm run test:sandbox" in cmd for cmd in windows_runs)
    assert any("pnpm run build:unpack" in cmd for cmd in windows_runs)


def test_audit_ci_keeps_blocking_hygiene_and_license_checks() -> None:
    audit = _job("audit")
    blocking_runs = [
        str(step.get("run", ""))
        for step in audit.get("steps", [])
        if isinstance(step, dict) and step.get("run") and not step.get("continue-on-error")
    ]
    assert any("live2dcubismcore" in cmd for cmd in blocking_runs)
    assert any("MPL-2.0" in cmd for cmd in blocking_runs)
    assert any("pnpm licenses list" in cmd for cmd in blocking_runs)


def _job(name: str) -> dict[str, Any]:
    workflow = yaml.safe_load(CI_WORKFLOW_PATH.read_text(encoding="utf-8"))
    assert isinstance(workflow, dict)
    jobs = workflow.get("jobs")
    assert isinstance(jobs, dict)
    job = jobs.get(name)
    assert isinstance(job, dict)
    return job


def _run_commands(job: dict[str, Any]) -> list[str]:
    steps = job.get("steps")
    assert isinstance(steps, list)
    return [
        str(step["run"])
        for step in steps
        if isinstance(step, dict) and isinstance(step.get("run"), str)
    ]
