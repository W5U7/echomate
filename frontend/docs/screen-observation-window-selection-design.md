# Screen Observation Window Selection Design

> Status: Implemented (Follow Foreground Window / Pinned Window dual-mode)
> Scope: `frontend` (Electron Main / Preload / Vue Renderer); no backend API changes required
> Related guide: [../README.md](../README.md)

## 1. Background & Goals

Previously, screen observation silently captured the entire primary display when
the desktop pet was idle and uploaded the screenshot for cloud vision analysis.
Full-screen silent capture creates privacy and trust concerns.

This design narrows screen observation capture from **full screen** to
**explicitly user-authorized windows**:

- Users have clear, visible, revocable control over what EchoMate can observe.
- Default scope is minimized to avoid unexpected background capture.
- The capture decision model leaves a clean extension point for a future
  custom-region mode (Mode C).

Only the Electron client capture boundary is modified; backend upload, visual
similarity filtering, and storage rules remain unchanged.

## 2. Current Capture Architecture

| Layer | File | Responsibility |
| --- | --- | --- |
| Capture entrypoint | `frontend/src/main/screen/captureAllowedWindow.ts` | Enumerates windows once, evaluates capture decision, converts only the selected window thumbnail |
| IPC contract | `frontend/src/shared/electronIpcContract.ts` | Defines `IPC_CHANNELS.screenObservation` channels and shared payload/settings types |
| IPC registration | `frontend/src/main/ipc/registerScreenObservationIpc.ts` | Registers and forwards `captureAllowedWindow`, `listCaptureWindows`, `getCaptureSettings`, `setCaptureSettings` |
| Preload bridge | `frontend/src/preload/index.ts` | Exposes `window.api.screenObservation.*` to authorized renderer windows |
| Capability policy | `frontend/src/main/ipc/windowIpcCapabilities.ts` | Restricts screen observation IPC capabilities per window role (`mainWindow`, `live2dPet`) |
| Proactive workflow | `frontend/src/renderer/src/views/Live2DPet/application/screenObservationWorkflow.ts` | Orchestrates `preflight -> capture -> upload -> analyze -> trigger` |
| Idle scheduler | `frontend/src/renderer/src/views/Live2DPet/application/proactiveScheduler.ts` | Evaluates idle timers and `proactive_screen_observation.enabled` |

## 3. Design Decisions

Two top-level capture modes are supported, with an optional allowlist filter
inside `follow_foreground`:

| Mode | Name | Semantics | Status |
| --- | --- | --- | --- |
| A | Follow Foreground Window (`follow_foreground`) | Captures only the active OS foreground window; scope can be `all` capturable windows or `allowlist` only | Implemented |
| B | Pinned Window (`pinned_window`) | Captures a single user-selected `pinnedSourceId` at proactive intervals even when in the background | Implemented |
| C | Custom Region | User drags a screen rectangle and only that region is captured | Planned |

### Decision Record

- **D1 — Window-level scope only; no full-screen fallback.** Full-screen capture
  is never used as a fallback in any branch.
- **D2 — Match OS foreground HWND to Electron capture source.** `foregroundWindow.ts`
  resolves the real foreground window (using `get-windows` on Windows x64) rather
  than relying on `desktopCapturer.getSources()` array order. Failures skip safely.
- **D3 — Empty allowlist or unauthorized foreground degrades to text-only.**
  `follow_foreground` with `foregroundScope: 'allowlist'` never reaches behind an
  unauthorized foreground window to capture a background allowlisted window.
- **D4 — Pinned mode captures only the single selected `pinnedSourceId`.** If the
  target window is closed, missing, minimized with an empty thumbnail, or owned by
  EchoMate itself, capture pauses (`pinned_window_unavailable`) rather than
  falling back to another window.
- **D5 — Explicit confirmation before enabling `pinned_window`.** The UI requires
  confirmation explaining that screenshots continue at proactive intervals even
  while using other apps, it is not continuous video recording, and capture pauses
  if the window closes or becomes unavailable when minimized. Canceling leaves
  settings unchanged.
- **D6 — Session-scoped window grants.** `mode` and `foregroundScope` are
  persisted in Main process JSON (`screenObservationSettingsRepository.ts`),
  while concrete window IDs (`allowlist` and `pinnedSourceId`) are kept in memory
  for the current auth/app session only and cleared on logout or restart.
- **D7 — Rotate `captureSessionId` on substantive settings changes.** Changing
  `mode`, `foregroundScope`, `allowlist` membership (order-insensitive), or
  `pinnedSourceId` rotates `captureSessionId` so prior reference screenshots from
  revoked windows are not reused by backend visual comparison.
- **D8 — Always exclude EchoMate windows.** EchoMate's own Main and Live2D Pet
  windows are always excluded from candidate lists and capture decisions.

## 4. Module Layout & Data Flow

### 4.1 Modules

```text
frontend/src/main/screen/
  captureAllowedWindow.ts          # Orchestration entrypoint (settings -> enumerate -> decide -> capture)
  captureActiveWindow.ts           # Converts the already-selected source thumbnail
  foregroundWindow.ts              # Resolves active OS foreground HWND & maps to Electron source ID
  listCaptureWindows.ts            # Enumerates capturable non-self windows for the UI picker
  resolveCaptureDecision.ts        # Pure decision function returning capture(sourceId) or skip(reason)
  resolveThumbnailSize.ts          # Thumbnail sizing helper
  screenCapturePorts.ts            # Port interfaces for capture adapters
  screenObservationPort.ts         # Main-process screen observation service port
  *.test.ts                        # Unit tests for capture, decision, enumeration, and foreground mapping

frontend/src/main/persistence/
  screenObservationSettingsRepository.ts
  screenObservationSettingsRepository.test.ts

frontend/src/main/ipc/
  registerScreenObservationIpc.ts
  registerScreenObservationIpc.test.ts

frontend/src/shared/
  electronIpcContract.ts
  electronIpcContract.test.ts

frontend/src/renderer/src/views/Contacts/components/
  DetailedConfigCard.vue
  ScreenObservationWindowPicker.vue
  ScreenObservationWindowPicker.test.ts
```

### 4.2 Proactive Capture Flow

```text
proactiveScheduler idle trigger
  └─ screenObservationWorkflow.preflightAndTrigger()
       ├─ backend preflight ready?
       │    └─ No -> skip (no capture)
       ├─ window.api.screenObservation.captureAllowedWindow()
       │    ├─ Main: read settings -> enumerate windows -> resolveCaptureDecision()
       │    ├─ skip -> fall back to text-only proactive idle (if ready) or skip
       │    └─ captured -> show capture notice -> upload -> analyze -> trigger
```

### 4.3 Settings Flow

```text
Character configuration UI (DetailedConfigCard.vue / ScreenObservationWindowPicker.vue)
  ├─ window.api.screenObservation.listCaptureWindows()
  ├─ window.api.screenObservation.getCaptureSettings()
  └─ window.api.screenObservation.setCaptureSettings(...)
```

## 5. Shared IPC Contract & Settings Model

Defined in `frontend/src/shared/electronIpcContract.ts`:

```ts
export type ScreenObservationCaptureMode = 'follow_foreground' | 'pinned_window'
export type ScreenObservationForegroundScope = 'all' | 'allowlist'

export type CaptureWindowInfo = {
  id: string // e.g. 'window:12345:0'
  title: string
  thumbnail?: string // small preview dataUrl for picker only; never persisted
}

export type ScreenObservationCaptureSettings = {
  mode: ScreenObservationCaptureMode
  foregroundScope: ScreenObservationForegroundScope
  allowlist: string[]
  pinnedSourceId: string | null
}

export type ScreenObservationCaptureSkipReason =
  | 'no_active_window'
  | 'active_window_not_allowed'
  | 'pinned_window_not_selected'
  | 'pinned_window_unavailable'
  | 'capture_settings_changed'
```

Persisted schema in `screenObservationSettingsRepository.ts`:

- Defaults: `{ mode: 'follow_foreground', foregroundScope: 'all' }` with
  runtime `allowlist: []` and `pinnedSourceId: null`.
- Legacy `active_window` values migrate to `follow_foreground + all`, and legacy
  `allowed_windows` values migrate to `follow_foreground + allowlist` (never
  auto-migrating to background `pinned_window`).
- Corrupted or unrecognized config values fall back to defaults.

## 6. Edge-Case & Degradation Matrix

| Scenario | Behavior |
| --- | --- |
| `follow_foreground` + empty allowlist | Skip capture, text-only proactive path |
| `follow_foreground` + foreground not in allowlist | Skip capture; do not capture background allowlisted windows |
| `follow_foreground` + no mappable foreground window | Skip capture, text-only proactive path |
| `pinned_window` + no window selected | Skip (`pinned_window_not_selected`) |
| `pinned_window` + target in background and capturable | Capture single thumbnail only on proactive schedule tick |
| `pinned_window` + minimized/closed/empty thumbnail | Pause (`pinned_window_unavailable`); never capture another window |
| `pinned_window` confirmation canceled | Keep existing mode and settings |
| Settings changed mid-capture | Abort capture (`capture_settings_changed`) and rotate `captureSessionId` |
| Window enumeration IPC error | Mark preflight failed and stop; never fall back to full screen |
| EchoMate window in foreground | Always excluded (`selfSourceIds`) |

## 7. Verification Commands

```powershell
cd frontend
pnpm test
pnpm typecheck
pnpm lint --max-warnings=0
pnpm test:sandbox

cd ..\backend_cloud
uv run pytest tests/live2d_proactive -q
```

## 8. Roadmap

- **Phase 1 (Completed)**: `follow_foreground` (`all` / `allowlist`) + IPC contract + Main persistence + UI picker.
- **Phase 2 (Completed)**: `pinned_window` single-target capture, explicit confirmation modal, `captureSessionId` rotation, safe config migration.
- **Phase 3 (Future)**: Custom region capture (overlay selection window, coordinate conversion, `region` settings/decision branch, without adding any full-screen fallback).
