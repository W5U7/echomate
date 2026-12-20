# backend_cloud pytest suite

This directory mirrors the `app/` package layout so tests stay easy to locate.

## Prerequisites

`app/core/config.py` instantiates `Settings()` at module import time using
`backend_cloud/.env`. Before running `pytest` in a fresh clone, copy
`.env.example` to `.env` (or provide `ENV`, `SECRET_KEY`, and `DATABASE_URL`
via environment variables):

```powershell
cd backend_cloud
Copy-Item .env.example .env
uv sync --locked
```

## Test Directory Layout

```text
tests/
  conftest.py
  api/                     HTTP API, middleware, CORS, SSE, LLM settings/usage, and upload tests
  architecture/            Module boundary & dependency direction tests
  character_config/        Character config rules tests
  character_runtime/       Runtime state, intent, and structured reply tests
  contracts/               OpenAPI route, Alembic, bootstrap, and CI contracts
  conversation/            Conversation endpoint & history query tests
  core/                    Settings, security, and core helper tests
  db/                      Database session/migration helper tests
  live2d_proactive/        In-memory proactive trigger, policy state, and reply guard tests
  llm_gateway/             LLM runtime, provider, and retry client tests
  llm_settings/            Encrypted slot config, probe, security, and usage summary tests
  lorebook/                Lorebook matching and API tests
  memory/                  Long-term memory extraction and API tests
  message/                 Merge window, processor, chunking, sender, and worker tests
  models/                  ORM model constraints & mapping tests
  prompting/               Prompt assembler & report tests
  schemas/                 Pydantic schema validation tests
  screen_observation/      In-memory image safety and working memory tests
  services/                Application service tests
  support/                 Shared test doubles and fixtures
  user_persona/            Account persona derivation tests
```

## Running Tests

Run the local unit and contract suite:

```powershell
cd backend_cloud
uv run pytest -q
```

Run targeted modules:

```powershell
uv run pytest tests/message/window -q
uv run pytest tests/message/sender -q
uv run pytest tests/message/worker -q
uv run pytest tests/contracts -q
```

## Redis & PostgreSQL Enforcement Flags

Redis-backed tests use a unique key prefix per test run and clean up their own
keys before and after execution. If Redis is unavailable at `REDIS_URL`, those
tests are skipped by default.

Disposable PostgreSQL bootstrap tests (`tests/contracts/test_postgresql_development_bootstrap.py`)
require `POSTGRES_ADMIN_URL` and are skipped locally unless it is provided (or
`--require-postgres` is passed).

To match CI and fail on missing Redis or PostgreSQL instead of skipping:

```powershell
cd backend_cloud
$env:POSTGRES_ADMIN_URL="postgresql+asyncpg://<user>:<password>@127.0.0.1:5432/postgres"
uv run pytest -q --require-redis --require-postgres
Remove-Item Env:POSTGRES_ADMIN_URL
```
