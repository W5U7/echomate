# Contributing

Thank you for helping with EchoMate (`W5U7/echomate`). Please read this guide
and our [Code of Conduct](CODE_OF_CONDUCT.md) before opening a pull request
against [W5U7/echomate](https://github.com/W5U7/echomate).

## What belongs in this repository

Original application code, tests, assets, and documentation under Apache License
2.0 (Copyright 2026 W5U7).

Do **not** commit:

- `.env` or `.env.*.local` files, API keys, tokens, private keys, or certificates
- Proprietary third-party SDK redistributables, unlicensed model assets, or
  third-party character art
- Partner decks, internal strategy notes, or unpublished assets
- `node_modules/`, build output (`dist/`, `out/`), `.eslintcache`, or local IDE
  settings

EchoMate ships with a built-in Canvas 2D pixel desktop pet engine (`cat`, `dog`,
`slime`) in `frontend/src/renderer/src/pet/pixel/` and does **not** require any
external proprietary SDK or sample downloads.

## Prerequisites

- **Backend (`backend_cloud/`)**: Python 3.12, [uv](https://docs.astral.sh/uv/),
  PostgreSQL 17+, Redis 7+
- **Self-hosted container stack (optional)**: Docker Engine & Docker Compose v2
- **Desktop Frontend (`frontend/`)**: Node.js 24 (`>=24.0.0`), `pnpm` `10.18.3`
  (`>=10.0.0`)
- **Windows desktop**: `get-windows` provides a prebuilt native binding for
  Windows x64 (`win32/x64`), verified during `pnpm install`

## Development

### Backend

```powershell
cd backend_cloud
Copy-Item .env.example .env
# Set SECRET_KEY, DATABASE_URL, and REDIS_URL.
# DEEPSEEK_API_KEY and QWEN_VL_API_KEY are optional when users configure BYOK keys in Settings.
uv sync --locked
uv run pytest -q
```

Run the API server and message window worker in separate terminals during local
development:

```powershell
# Terminal 1: API + embedded proactive/retention workers
cd backend_cloud
uv run uvicorn main:app --host 127.0.0.1 --port 8000 --reload

# Terminal 2: Redis merge-window message worker
cd backend_cloud
uv run python -m app.message.worker.runner
```

To run the full CI-parity backend suite (requires Redis and `POSTGRES_ADMIN_URL`):

```powershell
cd backend_cloud
$env:POSTGRES_ADMIN_URL="postgresql+asyncpg://<user>:<password>@127.0.0.1:5432/postgres"
uv run pytest -q --require-redis --require-postgres
Remove-Item Env:POSTGRES_ADMIN_URL
```

### Self-Hosted Docker Compose Stack

```powershell
Copy-Item .env.example .env
# Edit .env and set a strong SECRET_KEY (at least 32 characters) and POSTGRES_PASSWORD
docker compose up -d --build
```

The Compose stack runs PostgreSQL 17, Redis 7, a one-shot Alembic migration job,
the FastAPI backend (with a live `/api/system/ready` healthcheck), and the
independent message window worker.

### Desktop Frontend

```powershell
cd frontend
pnpm install --frozen-lockfile
pnpm test
pnpm lint --max-warnings=0
pnpm typecheck
pnpm build
pnpm test:sandbox
```

`pnpm test:sandbox` verifies the production preload bundle, three-window sandbox
isolation (`startup`, `main`, `live2d-pet`), IPC boundaries, screen-capture
pipeline, drag physics, and built-in pixel pet renderer.

To point the desktop client at a different backend instance without rebuilding,
configure the server address directly from the startup/login screen or under
**设置 → 桌面与应用 → 服务器连接**.

## Pull requests

- Target `main` on `W5U7/echomate`.
- Keep changes reviewable: one focused concern per PR.
- Include tests when changing behavior. Backend tests live under
  `backend_cloud/tests/`. Frontend tests are Vitest files named `*.test.ts`.
- Do not include real or synthetic plaintext API keys matching `sk-...` in test
  fixtures; construct synthetic key strings dynamically so the CI secret scan
  remains clean.
- By opening a PR, you agree that your contribution is licensed under
  Apache-2.0 (see [LICENSE](LICENSE)). A `Signed-off-by` trailer (Developer
  Certificate of Origin) is welcome but not required.
