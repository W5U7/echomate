# EchoMate

EchoMate is a desktop AI character companion consisting of a FastAPI cloud
backend (`backend_cloud/`) and an Electron + Vue desktop client (`frontend/`).
Chat is not a raw token stream to the UI: the backend persists the user
message, merges short bursts in Redis, a worker generates a full structured
reply, and the client renders delayed slices over SSE.

This public repository is a **self-hosted** project. You supply your own API
keys. The desktop companion renders a built-in Canvas pixel pet (`cat`, `dog`,
`slime`) with no proprietary third-party runtime required.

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
terms and brand asset boundaries are listed in [NOTICE](NOTICE).

## Repository layout

```text
backend_cloud/   FastAPI + PostgreSQL + Redis + worker (see backend_cloud/README.md)
frontend/        Electron + Vue + TypeScript desktop client (see frontend/README.md)
```

- Backend guide: [backend_cloud/README.md](backend_cloud/README.md)
- Frontend guide: [frontend/README.md](frontend/README.md)

## What leaves your machine

- Chat text is sent to the OpenAI-compatible text model endpoint and API key
  configured by the user in **设置 → 模型与密钥** (for example DeepSeek or
  OpenAI).
- Screen observation is **off** until you enable it. When enabled, window
  screenshots go to this backend and to the OpenAI-compatible multimodal vision
  endpoint and API key configured by the user in **设置 → 模型与密钥** (for
  example Alibaba Cloud DashScope Qwen-VL).
- There is no third-party product analytics in this codebase.

See [SECURITY.md](SECURITY.md) to report vulnerabilities privately.

## Requirements

- Python 3.12, [uv](https://docs.astral.sh/uv/), PostgreSQL, Redis
- Node.js 24 (`>=24.0.0`), `pnpm` `10.18.3` (`>=10.0.0`)
- Windows desktop builds/dev: `get-windows` currently provides a prebuilt
  native binding for **Windows x64** (`win32/x64`)
- An OpenAI-compatible chat model API key (e.g. DeepSeek), configured in the
  app under **设置 → 模型与密钥**
- Optional: a multimodal vision API key (e.g. Alibaba Cloud DashScope Qwen-VL)
  for screen observation, also configured in **设置 → 模型与密钥**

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
```

`postgres:123456` is a **local development** example only.

Optional overrides in `backend_cloud/.env`:

- `CORS_ALLOW_ORIGINS` / `CORS_ALLOW_ORIGIN_REGEX`: In `ENV=production`,
  wildcard CORS is disabled by default and wildcard `*` or catch-all regexes are
  rejected; configure explicit origins if cross-origin browser access is needed.
- `COOKIE_SECURE`: Override cookie `Secure` flag (defaults to `true` in
  `ENV=production`).

After signing in to the desktop client, open **设置 → 模型与密钥** to configure
and test your text chat model and (optionally) vision observation model API keys.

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

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
Do not commit `.env`, secrets, or unpublished artwork.
