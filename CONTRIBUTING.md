# Contributing

Thank you for helping with EchoMate (`W5U7/echomate`). Please read this guide
and our [Code of Conduct](CODE_OF_CONDUCT.md) before opening a pull request
against [W5U7/echomate](https://github.com/W5U7/echomate).

## What belongs in this repository

Original application code, tests, and documentation under Apache License 2.0
(Copyright 2026 W5U7).

Do **not** commit:

- `.env` files, API keys, tokens, private keys, or certificates
- Live2D Cubism Core (`live2dcubismcore*.js`) or Cubism SDK redistributable/license files
- Live2D official sample models (`Haru`, `Hiyori`, `Mark`, `Natori`, `Rice`, `Wanko`, …)
- Partner decks, internal product strategy docs, or unpublished character art
- `node_modules/`, build output (`dist/`, `out/`), `.eslintcache`, or local IDE settings

Install Cubism Core and your own `.model3.json` models locally. See
[docs/live2d-setup.md](docs/live2d-setup.md).

## Prerequisites

- **Backend**: Python 3.12, [uv](https://docs.astral.sh/uv/), PostgreSQL, Redis
- **Frontend**: Node.js 24 (`>=24.0.0`), `pnpm` `10.18.3` (`>=10.0.0`)
- **Windows desktop**: `get-windows` provides a prebuilt native binding for
  Windows x64 (`win32/x64`), verified during `pnpm install`

## Development

### Backend

```powershell
cd backend_cloud
Copy-Item .env.example .env
# Set SECRET_KEY, DATABASE_URL, REDIS_URL, and DEEPSEEK_API_KEY as needed
uv sync --locked
uv run pytest -q
```

To run the full CI-parity suite (requires Redis and `POSTGRES_ADMIN_URL`):

```powershell
cd backend_cloud
$env:POSTGRES_ADMIN_URL="postgresql+asyncpg://<user>:<password>@127.0.0.1:5432/postgres"
uv run pytest -q --require-redis --require-postgres
Remove-Item Env:POSTGRES_ADMIN_URL
```

### Frontend

```powershell
cd frontend
pnpm install --frozen-lockfile
pnpm test
pnpm lint --max-warnings=0
pnpm typecheck
pnpm build
pnpm test:sandbox
```

`pnpm build` and `pnpm test:sandbox` do not require Cubism Core or sample
models; without local Live2D assets, `pnpm test:sandbox` verifies the degraded
empty-state UI and reports Live2D rendering checks as skipped.

## Pull requests

- Target `main` on `W5U7/echomate`.
- Keep changes reviewable: one focused concern per PR.
- Include tests when changing behavior. Backend tests live under
  `backend_cloud/tests/`. Frontend tests are Vitest files named `*.test.ts`.
- Do not add a default Live2D sample character or proprietary SDK files to the tree.
- By opening a PR, you agree that your contribution is licensed under
  Apache-2.0 (see [LICENSE](LICENSE)). A `Signed-off-by` trailer (Developer
  Certificate of Origin) is welcome but not required.
