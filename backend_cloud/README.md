# backend_cloud

`backend_cloud` is the EchoMate cloud backend built with FastAPI, SQLAlchemy
async, Alembic, PostgreSQL, and Redis. It serves both the Electron desktop
client and future mobile/web clients.

Tech stack:

- Python 3.12
- FastAPI + Pydantic v2 (`pydantic-settings`)
- SQLAlchemy 2 (async) + `asyncpg` + Alembic
- PostgreSQL + Redis
- `httpx` (DeepSeek & DashScope HTTP clients)
- `pytest` + `pytest-asyncio`
- `uv`

## Core Responsibilities

- Account registration, login, refresh token rotation, password reset, logout, and user profile/avatar management
- Character creation, listing, configuration updates, avatar uploads, and Lorebook trigger rules
- Long-term character memory CRUD (create, edit, pin/unpin, delete) and rolling conversation summaries
- Conversation and message persistence (`chat` and `live2d` channels)
- Redis message merge window and atomic CAS claiming
- Separate `MessageWindowWorker` consuming due merge windows
- Lightweight in-memory async proactive trigger executor (`Live2DProactiveTriggerExecutor`) sharing unified cooldown state (`proactive_policy_state`) with screen observation
- Screen observation in-memory validation, vision model analysis, and proactive observe orchestration
- Per-user BYOK LLM slot configuration (`/api/settings/llm*`) and lightweight token usage summary (`/api/usage/summary`)
- Redis Streams SSE event bridge (`/api/aichat/events/stream`)
- Structured JSON LLM trace logging gated by local `DEBUG_LLM_TRACE=true` switch

## Runtime Architecture

The backend runs as two cooperating processes:

```text
API process
  uvicorn main:app
  FastAPI + ChatFlowService + Live2DProactiveTriggerExecutor + ProactiveObserveExecutor

Worker process
  python -m app.message.worker.runner
  MessageWindowWorker
```

Data flow between API and Worker via PostgreSQL and Redis:

```text
API
  -> PostgreSQL: persist user message
  -> Redis: enqueue into message merge window

MessageWindowWorker
  -> Redis: claim due merge window via version CAS
  -> PostgreSQL: persist merge_history + assistant messages
  -> Redis Stream: publish SSE events

API SSE endpoint
  -> Redis Stream (XREAD)
  -> StreamingResponse to client
```

Proactive text triggers (`Live2DProactiveTriggerExecutor`) and screen-observation triggers (`ProactiveObserveExecutor`) both run as lightweight detached in-memory async tasks inside the API process, sharing per-character `proactive_policy_state` cooldown timestamps and AIMD backoff.

## Directory Structure

```text
backend_cloud/
  alembic/                  Database migrations (001 baseline + incremental revisions)
  app/
    api/                    FastAPI routers, dependencies, middleware, response wrappers
    character_config/       Character configuration domain rules
    character_runtime/      Runtime state, intent planning, structured reply orchestration
    contracts/              Cross-module ports, DTOs, and type aliases
    conversation/           Conversation query/management helpers
    core/                   Settings, security/JWT/cookies, storage paths, errors, trace IDs
    crud/                   Database persistence helpers
    db/                     SQLAlchemy async engine/session and migration check helpers
    live2d_proactive/       Lightweight in-memory proactive trigger executor, policy state, and delivery policies
    llm_gateway/            LLM contracts, resilient retrying client, BYOK runtime, DeepSeek & VL providers
    llm_output/             Structured LLM output schemas
    llm_settings/           Encrypted per-user LLM slot configs, endpoint probing, and usage summary
    lorebook/               Lorebook matching and preview engine
    memory/                 Unified character memory extraction, retrieval, and CRUD repository
    message/                Message merge window, processor, chunker, sender, and worker (see app/message/README.md)
    models/                 SQLAlchemy ORM models and enums (see app/models/README.md)
    prompting/              Prompt assembly and prompt report generation
    schemas/                Pydantic request/response schemas
    screen_observation/     In-memory image safety validation and L1 working memory
    services/               Application services (auth, chat flow, VLM-First screen observe executor, etc.)
    user_persona/           Account-level derived persona helpers (western zodiac / four elements)
  tests/                    Pytest unit, integration, architecture, and contract suites (see tests/README.md)
  .env.example
  alembic.ini
  main.py                   FastAPI entrypoint
  pyproject.toml            Python dependencies and pytest settings
  uv.lock
```

## Configuration

Copy the example environment file before running the API, worker, or tests:

```powershell
cd backend_cloud
Copy-Item .env.example .env
```

Core variables:

```text
ENV=development
SECRET_KEY=<replace with 32+ random characters, not the .env.example placeholder>
DATABASE_URL=postgresql+asyncpg://postgres:123456@127.0.0.1:5432/echomate
REDIS_URL=redis://127.0.0.1:6379/0
```

Optional HTTP/CORS overrides (unknown environment keys are rejected because
`Settings` uses `extra="forbid"`):

- `CORS_ALLOW_ORIGINS`: Comma-separated list or JSON array of allowed origins
  (e.g. `https://app.example.com,https://admin.example.com`).
- `CORS_ALLOW_ORIGIN_REGEX`: Optional regex pattern for allowed origins.
- `COOKIE_SECURE`: Optional boolean override for cookie `Secure` attribute.
- `DEBUG_LLM_TRACE`: Optional boolean (default `false`); when `true`, emits structured JSON prompt & LLM trace logs to logger `echomate.llm_trace`.
- `LLM_ALLOW_PRIVATE_ENDPOINTS`: Optional boolean (default `true`); controls whether custom LLM base URLs may target localhost / private LAN endpoints (e.g. Ollama, LM Studio, LAN vLLM). Cloud metadata endpoints are always blocked.

Security notes:

- Model endpoints and API keys are configured per user in **设置 → 模型与密钥**
  and encrypted at rest via AES-256-GCM derived from `SECRET_KEY`.
- `postgres:123456` is for **local development** only.
- In `ENV=production`, `Settings` rejects the `.env.example` placeholder
  `SECRET_KEY`, disables wildcard CORS by default (`allow_origins=[]`,
  `allow_origin_regex=None`), and rejects `*` or catch-all regex patterns
  (`.*`, `.+`, `^.*$`, `^.+$`).
- In `ENV=development` and `ENV=test`, if neither `CORS_ALLOW_ORIGINS` nor
  `CORS_ALLOW_ORIGIN_REGEX` is set, CORS defaults to `allow_origin_regex=r".*"`
  with credentials for local Electron and browser clients.

### Redis Keys

Message merge window:

```text
mw:window:{conversation_id}
mw:meta:{conversation_id}
mw:due
```

Window claims use atomic `version` CAS rather than a separate lock key.

SSE event stream:

```text
sse:stream:user:{user_id}
```

## Installation

```powershell
cd backend_cloud
uv sync --locked
```

## Running the API

```powershell
cd backend_cloud
uv run uvicorn main:app --reload
```

Default URL: `http://localhost:8000` (API prefix `/api`).

On startup, the API lifespan runs:

- `prepare_database(auto_upgrade=settings.ENV == "development")`: runs
  `alembic upgrade head` in `development`, or verifies Alembic revision head in
  `test`/`production`
- `llm_runtime.startup()`
- `chat_flow_service.startup()` (Redis connection)
- `live2d_proactive_executor.configure(...)` & `proactive_observe_executor.configure(...)` (in-memory proactive trigger & screen observation wiring)

### Database Migration & Startup Policy

- `001` is a complete static DDL baseline replayable from an empty PostgreSQL
  database; subsequent revisions record incremental schema changes only.
- Always manage schema via `uv run alembic upgrade head` (runtime never calls
  `Base.metadata.create_all()`).
- In `ENV=development`, API and `MessageWindowWorker` run `upgrade head` on
  startup and verify revision state.
- In `ENV=test` or `ENV=production`, processes only verify that the database
  is already at head; run `uv run alembic upgrade head` before starting them.
- Non-empty databases without an Alembic revision are never auto-stamped;
  verify physical schema before manually recovering revision state.

#### Disposable PostgreSQL Verification

CI runs a dedicated PostgreSQL service and enforces the full bootstrap contract
with `--require-postgres`:

```text
disposable empty database (echomate_bootstrap_*)
  -> alembic upgrade head
  -> verify physical tables, columns, and revision
  -> alembic check
  -> rerun alembic upgrade head (idempotency check)
  -> drop disposable database
```

Locally, this test runs only when `POSTGRES_ADMIN_URL` is explicitly provided
and uses disposable databases prefixed with `echomate_bootstrap_` without
touching your `DATABASE_URL` database:

```powershell
$env:POSTGRES_ADMIN_URL="postgresql+asyncpg://<user>:<password>@127.0.0.1:5432/postgres"
uv run pytest tests/contracts/test_postgresql_development_bootstrap.py --require-postgres -q
Remove-Item Env:POSTGRES_ADMIN_URL
```

## Running the Worker

In a separate terminal:

```powershell
cd backend_cloud
uv run python -m app.message.worker.runner
```

Without `MessageWindowWorker`, the API accepts and queues messages (`202 queued`)
but does not generate assistant replies.

## API Overview

System:

```text
GET /api/system/ready
```

Authentication & Account:

```text
POST  /api/auth/register
POST  /api/auth/login
POST  /api/auth/refresh
POST  /api/auth/logout
POST  /api/auth/change-password
POST  /api/auth/password-reset/question
POST  /api/auth/password-reset/confirm
PATCH /api/auth/password-reset/security
GET   /api/me
PATCH /api/me
POST  /api/me/avatar
DELETE /api/me/avatar
```

Characters & Lorebook:

```text
GET    /api/characters
POST   /api/characters
GET    /api/characters/chat-list
GET    /api/characters/{character_id}
PATCH  /api/characters/{character_id}
DELETE /api/characters/{character_id}
POST   /api/characters/{character_id}/avatar
DELETE /api/characters/{character_id}/avatar
GET    /api/characters/{character_id}/lorebook
POST   /api/characters/{character_id}/lorebook
POST   /api/characters/{character_id}/lorebook/preview
PATCH  /api/lorebook/{entry_id}
DELETE /api/lorebook/{entry_id}
```

Chat, Proactive Live2D & Screen Observations:

```text
GET    /api/aichat/conversations/by-character/{character_id}/messages
POST   /api/aichat/conversations/by-character/{character_id}/messages
DELETE /api/aichat/conversations/by-character/{character_id}/messages
GET    /api/aichat/events/stream
POST   /api/aichat/conversations/by-character/{character_id}/live2d/proactive
POST   /api/aichat/conversations/by-character/{character_id}/live2d/proactive-observe
POST   /api/aichat/conversations/by-character/{character_id}/live2d/proactive-feedback
POST   /api/aichat/conversations/by-character/{character_id}/live2d/proactive-signals
```

Long-Term Memory:

```text
GET    /api/memory/characters/{character_id}
POST   /api/memory/characters/{character_id}
PATCH  /api/memory/{memory_id}
DELETE /api/memory/{memory_id}
```

LLM Settings & Usage Summary:

```text
GET    /api/settings/llm
PUT    /api/settings/llm/slots/{slot}
POST   /api/settings/llm/slots/{slot}/test
DELETE /api/settings/llm/slots/{slot}
GET    /api/usage/summary
```

## Chat Data Flow

1. **User message enqueue**: `POST /api/aichat/conversations/by-character/{character_id}/messages`
   -> `ChatFlowService.enqueue_user_message` -> `InboundMessageFactory` ->
   PostgreSQL user message -> `RedisMessageWindowCache.enqueue` -> HTTP `202 queued`.
2. **Worker processing**: `MessageWindowWorker.poll_once` ->
   `RedisMessageWindowCache.pop_due_batches` -> `MessageProcessor` ->
   `CharacterRuntimeService` -> `PromptAssembler` -> `ResilientLLMClient` ->
   `ReplySanitizer` -> `ReplyChunker` -> `MessageSender`.
3. **Persistence & SSE dispatch**: `MessageSender` publishes `processing`,
   writes `merge_history` and assistant `messages` rows, publishes delayed
   `reply_chunk` events, and publishes `reply_done` to `sse:stream:user:{user_id}`.
4. **Client SSE consumption**: `GET /api/aichat/events/stream` reads from Redis
   Streams (`XREAD`) and emits `connected`, `heartbeat`, `processing`,
   `reply_chunk`, `reply_done`, and `error` events.

## Testing

```powershell
cd backend_cloud
# Local unit & contract tests (skips Redis/PostgreSQL bootstrap if unavailable)
uv run pytest -q

# Full CI-parity suite (requires Redis + POSTGRES_ADMIN_URL)
$env:POSTGRES_ADMIN_URL="postgresql+asyncpg://<user>:<password>@127.0.0.1:5432/postgres"
uv run pytest -q --require-redis --require-postgres
Remove-Item Env:POSTGRES_ADMIN_URL
```

Targeted module runs:

```powershell
uv run pytest tests/message/window -q
uv run pytest tests/message/sender -q
uv run pytest tests/message/worker -q
uv run pytest tests/contracts -q
```

## Engineering Notes

- Store and compare timestamps in UTC internally; convert timezones only at display boundaries.
- Message merge-window runtime state lives in Redis; durable conversation and proactive state lives in PostgreSQL.
- `MessageSender` only handles persistence and event publication; it never generates reply content.
- `SSEEventPublisher` only bridges events to Redis Streams without business validation.
- See [app/message/README.md](app/message/README.md), [app/models/README.md](app/models/README.md), and [tests/README.md](tests/README.md) for module-level details.
