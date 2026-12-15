"""Freeze the service-backed CI gates required by the modularization baseline."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml
from sqlalchemy.engine import make_url


REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
CI_WORKFLOW_PATH = REPOSITORY_ROOT / ".github" / "workflows" / "ci.yml"


def test_backend_ci_requires_redis_and_disposable_postgresql() -> None:
    backend = _job("backend")
    services = backend["services"]
    postgres = services["postgres"]
    redis = services["redis"]
    backend_environment = backend["env"]
    postgres_environment = postgres["env"]

    assert postgres["image"] == "postgres:17.10-alpine3.23"
    assert postgres["ports"] == ["5432:5432"]
    assert postgres_environment == {
        "POSTGRES_USER": "ci",
        "POSTGRES_PASSWORD": "ci",
        "POSTGRES_DB": "echomate_ci",
    }
    assert 'pg_isready -U ci -d echomate_ci' in postgres["options"]

    database_url = make_url(backend_environment["DATABASE_URL"])
    admin_url = make_url(backend_environment["POSTGRES_ADMIN_URL"])
    assert database_url.database == admin_url.database == postgres_environment["POSTGRES_DB"]
    assert database_url.username == admin_url.username == postgres_environment["POSTGRES_USER"]
    assert database_url.password == admin_url.password == postgres_environment["POSTGRES_PASSWORD"]
    assert database_url.host == admin_url.host == "127.0.0.1"
    assert database_url.port == admin_url.port == 5432

    assert redis["image"] == "redis:7.4.9-alpine3.21"
    assert redis["ports"] == ["6379:6379"]
    assert 'redis-cli ping' in redis["options"]
    assert backend_environment["REDIS_URL"] == "redis://127.0.0.1:6379/0"
    assert _named_step(backend, "Run tests")["run"] == (
        "uv run --no-sync pytest -q --require-redis --require-postgres"
    )


def test_frontend_ci_warning_budget_matches_the_reviewed_baseline() -> None:
    frontend = _job("frontend")

    assert _named_step(frontend, "Run tests")["run"] == "pnpm run test"
    assert _named_step(frontend, "Run lint")["run"] == "pnpm run lint --max-warnings=0"
    assert _named_step(frontend, "Typecheck and build")["run"] == "pnpm run build"


def test_frontend_windows_ci_verifies_native_binding_and_packaging() -> None:
    frontend_windows = _job("frontend-windows")

    assert frontend_windows["runs-on"] == "windows-latest"
    assert (
        _named_step(frontend_windows, "Verify get-windows binding")["run"]
        == "node tools/verify-get-windows-binding.cjs"
    )
    assert _named_step(frontend_windows, "Run tests")["run"] == "pnpm run test"
    assert _named_step(frontend_windows, "Typecheck and build")["run"] == "pnpm run build"
    assert _named_step(frontend_windows, "Package unpacked app")["run"] == "pnpm run build:unpack"


def test_audit_ci_checks_backend_and_frontend_vulnerabilities_and_licenses() -> None:
    audit = _job("audit")

    hygiene_step = _named_step(audit, "Repository hygiene and secret scan")
    assert not hygiene_step.get("continue-on-error")
    hygiene_run = hygiene_step["run"]
    assert ".env.example" in hygiene_run
    assert "live2dcubismcore" in hygiene_run
    assert "git" in hygiene_run and "grep" in hygiene_run

    backend_vuln_step = _named_step(audit, "Backend vulnerability audit")
    assert backend_vuln_step.get("continue-on-error") is True
    backend_vuln_run = backend_vuln_step["run"]
    assert "uv export --frozen --no-emit-project" in backend_vuln_run
    assert "pip-audit" in backend_vuln_run

    backend_license_step = _named_step(audit, "Backend license audit")
    assert not backend_license_step.get("continue-on-error")
    backend_license_run = backend_license_step["run"]
    assert "certifi" in backend_license_run
    assert "MPL-2.0" in backend_license_run

    frontend_vuln_step = _named_step(audit, "Frontend vulnerability audit")
    assert frontend_vuln_step.get("continue-on-error") is True
    assert frontend_vuln_step["run"] == "pnpm audit --prod --audit-level=high"

    frontend_license_step = _named_step(audit, "Frontend license audit")
    assert not frontend_license_step.get("continue-on-error")
    assert "pnpm licenses list --prod --json" in frontend_license_step["run"]


def _job(name: str) -> dict[str, Any]:
    workflow = yaml.safe_load(CI_WORKFLOW_PATH.read_text(encoding="utf-8"))
    assert isinstance(workflow, dict)
    jobs = workflow.get("jobs")
    assert isinstance(jobs, dict)
    job = jobs.get(name)
    assert isinstance(job, dict)
    return job


def _named_step(job: dict[str, Any], name: str) -> dict[str, Any]:
    steps = job.get("steps")
    assert isinstance(steps, list)
    matching_steps = [step for step in steps if isinstance(step, dict) and step.get("name") == name]
    assert len(matching_steps) == 1
    return matching_steps[0]
