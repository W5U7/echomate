# EchoMate

EchoMate is a desktop AI character companion consisting of a FastAPI cloud
backend (`backend_cloud/`) and an Electron + Vue desktop client (`frontend/`).
Chat is not a raw token stream to the UI: the backend persists the user
message, merges short bursts in Redis, a worker generates a full structured
reply, and the client renders delayed slices over SSE.

This public repository is a **self-hosted** project. You supply your own API
keys. Live2D Cubism Core and official Live2D sample models are **not** included.

```text
user message
  -> API writes PostgreSQL
  -> Redis merge window
  -> MessageWindowWorker generates a reply
  -> slice + delay
  -> Redis Stream SSE
  -> desktop client
```

## License

Original source code is licensed under [Apache License 2.0](LICENSE).
Copyright 2026 W5U7. Trademarks and brand icons are not licensed; third-party
terms, brand asset boundaries, and Live2D notices are listed in
[NOTICE](NOTICE).

## Repository layout

```text
backend_cloud/   FastAPI + PostgreSQL + Redis + worker (see backend_cloud/README.md)
frontend/        Electron + Vue + TypeScript desktop client (see frontend/README.md)
docs/            Public setup documentation (Live2D runtime)
```

- Backend guide: [backend_cloud/README.md](backend_cloud/README.md)
- Frontend guide: [frontend/README.md](frontend/README.md)
- Live2D setup: [docs/live2d-setup.md](docs/live2d-setup.md)

## What leaves your machine

- Chat text is sent to DeepSeek (`https://api.deepseek.com/v1` by default, or
  `DEEPSEEK_BASE_URL`) using `DEEPSEEK_API_KEY` (required for replies).
- Screen observation is **off** until you enable it. When enabled, window
  screenshots go to this backend and to Alibaba Cloud DashScope
  (`https://dashscope.aliyuncs.com/compatible-mode/v1` and `qwen3-vl-flash` by
  default, or `QWEN_VL_BASE_URL` / `QWEN_VL_MODEL`) using `QWEN_VL_API_KEY`.
- There is no third-party product analytics in this codebase.

See [SECURITY.md](SECURITY.md) to report vulnerabilities privately.

## Requirements

- Python 3.12, [uv](https://docs.astral.sh/uv/), PostgreSQL, Redis
- Node.js 24 (`>=24.0.0`), `pnpm` `10.18.3` (`>=10.0.0`)
- Windows desktop builds/dev: `get-windows` currently provides a prebuilt
  native binding for **Windows x64** (`win32/x64`)
- A DeepSeek API key for chat (`DEEPSEEK_API_KEY`)
- Optional: Alibaba Cloud DashScope key for screen observation (`QWEN_VL_API_KEY`)
- Optional: Cubism SDK for Web Core 4.x and your own `.model3.json` models
  ([docs/live2d-setup.md](docs/live2d-setup.md))

## Local run

### 1. Infrastructure

Start PostgreSQL and Redis on localhost. Copy the example environment file and
generate a unique `SECRET_KEY`:

```powershell
cd backend_cloud
Copy-Item .env.example .env
```

Set at least:

```text
ENV=development
SECRET_KEY=<32+ random chars, not the example placeholder>
DATABASE_URL=postgresql+asyncpg://postgres:123456@127.0.0.1:5432/echomate
REDIS_URL=redis://127.0.0.1:6379/0
DEEPSEEK_API_KEY=<your key>
```

`postgres:123456` is a **local development** example only.

Optional overrides in `backend_cloud/.env`:

- `CORS_ALLOW_ORIGINS` / `CORS_ALLOW_ORIGIN_REGEX`: In `ENV=production`,
  wildcard CORS is disabled by default and wildcard `*` or catch-all regexes are
  rejected; configure explicit origins if cross-origin browser access is needed.
- `DEEPSEEK_BASE_URL`, `DEEPSEEK_CHAT_MODEL`: Override the DeepSeek OpenAI-compatible
  endpoint and chat model name.
- `QWEN_VL_BASE_URL`, `QWEN_VL_MODEL`: Override the vision model endpoint and
  model name used by screen observation analysis.

### 2. API

```powershell
cd backend_cloud
uv sync --locked
uv run uvicorn main:app --reload
```

In `ENV=development`, the API runs `alembic upgrade head` on startup. `test`
and `production` must run migrations separately. See
[backend_cloud/README.md](backend_cloud/README.md) for details.

### 3. Worker

A second process is required for chat replies, or user messages remain queued
with no assistant response:

```powershell
cd backend_cloud
uv run python -m app.message.worker.runner
```

### 4. Desktop client

```powershell
cd frontend
pnpm install --frozen-lockfile
pnpm dev
```

Default API origin is `http://localhost:8000`. Override with `VITE_API_ORIGIN`
at build time. See [frontend/README.md](frontend/README.md) for desktop client
details, `ELECTRON_MIRROR`, and `get-windows` verification.

Without Cubism Core or a model `manifest.json`, chat still works. The Live2D
workbench shows an empty state until you follow
[docs/live2d-setup.md](docs/live2d-setup.md).

## Tests and checks

Backend (`backend_cloud/`):

```powershell
cd backend_cloud
uv run pytest -q
```

Full CI-parity backend suite (requires Redis and `POSTGRES_ADMIN_URL`):

```powershell
cd backend_cloud
$env:POSTGRES_ADMIN_URL="postgresql+asyncpg://<user>:<password>@127.0.0.1:5432/postgres"
uv run pytest -q --require-redis --require-postgres
Remove-Item Env:POSTGRES_ADMIN_URL
```

Frontend (`frontend/`):

```powershell
cd frontend
pnpm test
pnpm lint --max-warnings=0
pnpm typecheck
pnpm build
pnpm test:sandbox
```

`pnpm test:sandbox` runs cleanly in degraded empty-state mode when Live2D Cubism
Core or models are absent; pass `--require-live2d` to `electron tools/electron-sandbox-smoke.cjs`
when verifying an installation with local Live2D assets.

## Shipping a desktop installer

Apache-2.0 covers this repository's original source code. A build that bundles
Cubism Core is a Live2D derivative work. General users and small-scale
enterprises (latest-year sales under 10 million yen) may be exempt from a
separate Publication License; above that threshold, contact Live2D. See
[docs/live2d-setup.md](docs/live2d-setup.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
Do not commit `.env`, secrets, Cubism Core, official Live2D sample models, or
unpublished artwork.
