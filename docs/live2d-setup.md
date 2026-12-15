# Live2D runtime setup

EchoMate can render Cubism 4 models, but this repository does **not** ship
Live2D Cubism Core, Cubism SDK license/redistributable files, or official
sample models. You install them locally.

## 1. Cubism Core

`pixi-live2d-display@0.4.0` loads Cubism **4.x** Core. Cubism 5/6 Core is
incompatible and will crash in `CubismRenderer_WebGL.doDrawModel()`.

1. Download **Cubism SDK for Web** from Live2D. Cubism Core is not published
   on GitHub: https://docs.live2d.com/en/cubism-sdk-manual/cubism-core/
2. Agree to the
   [Live2D Proprietary Software License](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_cn.html).
3. Copy only the Core runtime file into this project:

```text
frontend/src/renderer/public/Core/cubism4/live2dcubismcore.min.js
```

The desktop app loads that exact path (which is gitignored in both the root
`.gitignore` and `frontend/.gitignore`). Do not leave a second copy under
`frontend/src/renderer/public/Core/` and do not commit Cubism SDK license,
redistributable, or binary files to git.

Publishing a packaged EchoMate build that includes Cubism is a **derivative
work**. General users and small-scale enterprises (latest-year sales under
10 million yen) may be exempt from a separate Publication License; above
that threshold you must arrange one with Live2D. Read section 2.2 of the
proprietary license before shipping installers.

## 2. Your models

Put one folder per model under:

```text
frontend/src/renderer/public/live2d/<model-id>/
```

`<model-id>` must match `^[a-z][a-z0-9_-]{0,63}$` (same rule as the backend
`model_id` field). Add `manifest.json` next to the `.model3.json`. Copy
[frontend/src/renderer/public/live2d/manifest.example.json](../frontend/src/renderer/public/live2d/manifest.example.json)
and fill it in.

Example:

```text
frontend/src/renderer/public/live2d/my-char/
  manifest.json
  MyChar.model3.json
  MyChar.moc3
  textures/
  motions/
  expressions/
```

The client discovers models with Vite's `import.meta.glob` on
`live2d/*/manifest.json`. Restart `pnpm dev` after adding a folder.

Official Live2D sample models (`Haru`, `Hiyori`, `Mark`, `Natori`, `Rice`,
`Wanko`, …) are **not** included. If you download them yourself for local
testing:

- Follow the [Free Material License](https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html)
  and [sample data terms](https://www.live2d.com/en/learn/sample/model-terms/).
- Do not commit them. Jin Natori is a collaboration character: no commercial
  use, no design changes, no redistribution.

Without Core or models, the rest of EchoMate (chat, accounts, worker) still
runs. The Live2D workbench shows an empty state pointing here, and
`pnpm test:sandbox` passes in degraded empty-state mode. To strictly require
local Live2D assets during smoke verification, run:

```powershell
cd frontend
pnpm run build
npx electron tools/electron-sandbox-smoke.cjs --require-live2d
```
