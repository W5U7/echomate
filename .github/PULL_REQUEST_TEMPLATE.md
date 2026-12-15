## Summary

<!-- Describe what this pull request changes and why. -->

## Related issue

<!-- Link any related issue, e.g. Fixes #123 -->

## Checklist

Please confirm all items before requesting review:

- [ ] No `.env` files, API keys, tokens, private keys, or real user/desktop data are included
- [ ] No Live2D Cubism Core binaries (`live2dcubismcore*.js`) or SDK license/redistributable files are included
- [ ] No official Live2D sample models (`Haru`, `Hiyori`, `Mark`, `Natori`, `Rice`, `Wanko`, etc.) or unpublished artwork are included
- [ ] Local tests and checks pass (`backend_cloud`: `uv run pytest -q`; `frontend`: `pnpm test`, `pnpm lint --max-warnings=0`, `pnpm typecheck`, `pnpm build`)
- [ ] Relevant documentation (`README.md`, subproject READMEs, or design docs) was updated if behavior or configuration changed
- [ ] I agree that this contribution is licensed under the project's Apache-2.0 license (see `LICENSE`)
