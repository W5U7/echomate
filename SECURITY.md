# Security policy

## Supported versions

This repository is a self-hosted desktop client plus FastAPI backend. Security
fixes land on the default branch of [W5U7/echomate](https://github.com/W5U7/echomate).

## Reporting a vulnerability

Do not open a public issue for security problems.

Use GitHub Private Vulnerability Reporting:

https://github.com/W5U7/echomate/security/advisories/new

If Private Vulnerability Reporting is temporarily unavailable, check the
repository [Security Advisories](https://github.com/W5U7/echomate/security/advisories)
page or reach out to the repository maintainer via the
[W5U7 GitHub profile](https://github.com/W5U7) so a private channel can be
established before sharing exploit details.

Please include:

- a description of the issue and its impact
- steps to reproduce, or a proof of concept limited to this project
- affected commit or tag if you know it

We will acknowledge the report and say whether we consider it a vulnerability.

## What this project sends off the machine

When you self-host:

- Chat text is sent to the OpenAI-compatible text model endpoint configured by
  the user in **设置 → 模型与密钥**.
- If you enable screen observation, window screenshots are uploaded to this
  backend and then sent to the OpenAI-compatible multimodal vision endpoint
  configured by the user in **设置 → 模型与密钥**. Screen observation is off by
  default.
- User API keys are encrypted at rest with AES-256-GCM derived from `SECRET_KEY`
  and are never returned in plaintext after saving.
- There is no third-party product analytics in this codebase.

Keep API keys and `SECRET_KEY` out of git. Copy `backend_cloud/.env.example`
to `backend_cloud/.env` and generate your own values.

## Deployment notes

- `ENV=production` disables wildcard CORS by default (`CORS_ALLOW_ORIGINS=[]`,
  `CORS_ALLOW_ORIGIN_REGEX=None`) and rejects wildcard `*` or catch-all regex
  patterns (`.*`, `.+`, `^.*$`, `^.+$`). If cross-origin browser access is
  required in production, configure explicit origins via `CORS_ALLOW_ORIGINS`
  or a bounded `CORS_ALLOW_ORIGIN_REGEX`.
- In `ENV=development` and `ENV=test`, if neither `CORS_ALLOW_ORIGINS` nor
  `CORS_ALLOW_ORIGIN_REGEX` is set, CORS falls back to `allow_origin_regex=r".*"`
  with credentials for local Electron and browser development.
- `ENV=production` also rejects the placeholder `SECRET_KEY` from `.env.example`
  and blocks all `/api/debug/*` routes.
