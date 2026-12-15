# EchoMate Frontend

`frontend` is the EchoMate desktop client built with Electron, Vue 3, and
TypeScript.

It communicates with `backend_cloud` over HTTP APIs and Server-Sent Events
(SSE), without connecting directly to PostgreSQL or Redis.

## Tech Stack

- Electron 39
- electron-vite 5 / electron-builder 26
- Vue 3 + TypeScript + Vue Router + Element Plus
- PixiJS 6.5.10 + `pixi-live2d-display` 0.4.0 (optional local Cubism 4 Core)
- Axios + EventSource / SSE
- `get-windows` (active foreground window matching for screen observation)
- Vitest + ESLint + Prettier + `vue-tsc`
- pnpm `10.18.3`

## Directory Structure

```text
frontend/
  docs/
    screen-observation-window-selection-design.md
  resources/
    icon.ico
    icon.png
  src/
    main/                 Electron main process, IPC, window management, screen capture
    preload/              Electron preload bridge
    renderer/
      public/             Static brand icons, Core/cubism4/ placeholder, live2d/ placeholder
      src/
        components/       Shared UI components
        config/           Renderer runtime configuration
        layouts/          Application shell layouts
        router/           Vue Router definitions
        services/         HTTP API clients, SSE manager, Live2D & session coordinators
        types/            Shared renderer TypeScript types
        utils/            Utility helpers
        views/            Auth, Dashboard, Contacts, Profile, Live2DPet, Live2DPreview
    shared/               Shared IPC & Live2D contracts across main/preload/renderer
  tools/
    electron-sandbox-smoke.cjs       Production sandbox smoke test
    verify-get-windows-binding.cjs   Windows x64 native binding check (postinstall)
  electron.vite.config.ts
  electron-builder.yml
  package.json
  pnpm-lock.yaml
  vitest.config.ts
```

## Backend Integration

By default, the frontend connects to:

```text
http://localhost:8000/api
```

HTTP requests, SSE connections, and the Content Security Policy (CSP) share the
same backend origin read at build time from:

```text
src/renderer/src/services/util/api.ts
src/renderer/src/services/chatEventSource.ts
```

Override it with `VITE_API_ORIGIN` (scheme + host + optional port, without `/api`):

```powershell
$env:VITE_API_ORIGIN='https://api.example.com'
pnpm run build:win
```

The desktop client relies on `backend_cloud` for:

- Authentication (register, login, password reset, refresh token, logout, profile)
- Character management, avatars, lorebook, and long-term memory review
- Conversation history and message queuing (`202 queued`)
- SSE chat & proactive event stream (`/api/aichat/events/stream`)
- Live2D proactive triggers and screen observation upload/analysis

## Authentication & SSE Flow

HTTP requests use Axios (`src/renderer/src/services/util/api.ts`) with
`withCredentials: true` so `HttpOnly` session cookies are included. On HTTP 401,
the client attempts `POST /api/auth/refresh`; if refresh fails, it closes the
SSE stream and redirects to login.

SSE events are managed by `src/renderer/src/services/chatStreamManager.ts` and
currently handle:

```text
connected
heartbeat
processing
reply_chunk
reply_done
error
```

Sending a chat message (`POST /api/aichat/conversations/by-character/{character_id}/messages`)
returns `202 queued`; assistant replies arrive asynchronously via
`GET /api/aichat/events/stream`.

## Prerequisites & Installation

- **Node.js**: `>=24.0.0` (CI runs `24.14.1`)
- **pnpm**: `10.18.3` (`>=10.0.0`, enforced via `packageManager`)
- **Windows x64 native binding**: `get-windows@9.3.0` currently ships prebuilt
  Windows bindings for **Windows x64** (`win32/x64`) only. `pnpm install` runs
  `node tools/verify-get-windows-binding.cjs` via `postinstall`, which verifies
  the x64 `.node` binding on Windows and skips on Linux/macOS.

Install dependencies using the locked lockfile:

```powershell
cd frontend
pnpm install --frozen-lockfile
```

> **Optional Electron download mirror**: `frontend/.npmrc` does not hardcode a
> registry or Electron binary mirror. If you need a regional Electron download
> mirror during installation, set the `ELECTRON_MIRROR` environment variable in
> your shell before running `pnpm install`:
>
> ```powershell
> $env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
> pnpm install --frozen-lockfile
> ```

## Local Development

Start the `backend_cloud` API and worker first (see
[../backend_cloud/README.md](../backend_cloud/README.md)):

```powershell
cd backend_cloud
uv run uvicorn main:app --reload
```

In a second terminal:

```powershell
cd backend_cloud
uv run python -m app.message.worker.runner
```

Then start the Electron desktop client:

```powershell
cd frontend
pnpm dev
```

## Common Commands

```powershell
# Unit tests (Vitest)
pnpm test

# Lint (CI enforces zero warnings)
pnpm lint --max-warnings=0

# Typecheck (node + web)
pnpm typecheck

# Format check/write
pnpm format

# Typecheck + production bundle build
pnpm build

# Verify get-windows native binding (Windows x64)
node tools/verify-get-windows-binding.cjs

# Electron sandbox smoke test (requires desktop session / WebGL)
pnpm test:sandbox

# Strict Live2D sandbox smoke (requires local Cubism Core + model manifest)
pnpm run build
npx electron tools/electron-sandbox-smoke.cjs --require-live2d

# Desktop packaging (unpacked / platform installers)
pnpm build:unpack
pnpm build:win
pnpm build:mac
pnpm build:linux
```

## Live2D Setup

This repository does not include Cubism Core or official Live2D sample models.
Place `live2dcubismcore.min.js` under `src/renderer/public/Core/cubism4/` and
your own model folder containing `manifest.json` under
`src/renderer/public/live2d/<model-id>/`. Full instructions:
[../docs/live2d-setup.md](../docs/live2d-setup.md).

Without Core or models, chat and account workflows continue to work normally;
the Live2D workbench shows an empty state, and `pnpm test:sandbox` verifies
the degraded empty-state window without timing out.

## Development Notes

- The frontend talks only to `backend_cloud` over HTTP/SSE and never connects
  directly to PostgreSQL or Redis.
- Both the `backend_cloud` API process and the `MessageWindowWorker` process
  must be running to receive assistant replies.
- Set `VITE_API_ORIGIN` before `pnpm build*` when targeting a non-local backend.
- Never commit `live2dcubismcore*.js`, Cubism SDK license files, official
  Live2D sample models, or `.env` files.
- See [docs/screen-observation-window-selection-design.md](docs/screen-observation-window-selection-design.md)
  for the screen observation window-selection architecture.
