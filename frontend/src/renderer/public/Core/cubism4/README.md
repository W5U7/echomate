# Cubism 4 Core

Place `live2dcubismcore.min.js` from the official **Cubism SDK for Web** here.

Cubism Core is proprietary Live2D software and is not committed in this
repository. Official documentation: Cubism Core is not published on GitHub
https://docs.live2d.com/en/cubism-sdk-manual/cubism-core/

`pixi-live2d-display@0.4.0` requires Cubism **4.x** Core. Cubism 5/6 will
crash in `CubismRenderer_WebGL.doDrawModel()`.

The renderer loads only `/Core/cubism4/live2dcubismcore.min.js`. Do not keep
another copy under `/Core`. Full steps: [docs/live2d-setup.md](../../../../../../docs/live2d-setup.md).
