import { describe, expect, it } from 'vitest'

import { evaluateTier1CaptureGate, resolveCaptureDecision } from './resolveCaptureDecision'

describe('resolveCaptureDecision', () => {
  it('skips pinned mode when no pinned source is selected', () => {
    const decision = resolveCaptureDecision({
      mode: 'pinned_window',
      foregroundScope: 'all',
      pinnedSourceId: null,
      allowlist: [],
      windows: [{ id: 'window:100:0', hasUsableThumbnail: true, isActive: true, title: 'VS Code' }],
      selfSourceIds: []
    })

    expect(decision).toEqual({ kind: 'skip', reason: 'pinned_window_not_selected' })
  })

  it('blocks self windows in both pinned and follow_foreground modes', () => {
    expect(
      resolveCaptureDecision({
        mode: 'pinned_window',
        foregroundScope: 'all',
        pinnedSourceId: 'window:100:0',
        allowlist: [],
        windows: [
          { id: 'window:100:0', hasUsableThumbnail: true, isActive: true, title: 'EchoMate' }
        ],
        selfSourceIds: ['window:100:0']
      })
    ).toEqual({ kind: 'skip', reason: 'self_window' })

    expect(
      resolveCaptureDecision({
        mode: 'follow_foreground',
        foregroundScope: 'all',
        pinnedSourceId: null,
        allowlist: [],
        windows: [
          { id: 'window:200:0', hasUsableThumbnail: true, isActive: true, title: 'EchoMate' }
        ],
        selfSourceIds: ['window:200:0']
      })
    ).toEqual({ kind: 'skip', reason: 'self_window' })
  })

  it('returns target_window_unavailable when pinned or active window thumbnail is empty or missing', () => {
    expect(
      resolveCaptureDecision({
        mode: 'pinned_window',
        foregroundScope: 'all',
        pinnedSourceId: 'window:999:0',
        allowlist: [],
        windows: [
          { id: 'window:100:0', hasUsableThumbnail: true, isActive: true, title: 'VS Code' }
        ],
        selfSourceIds: []
      })
    ).toEqual({ kind: 'skip', reason: 'target_window_unavailable' })

    expect(
      resolveCaptureDecision({
        mode: 'pinned_window',
        foregroundScope: 'all',
        pinnedSourceId: 'window:100:0',
        allowlist: [],
        windows: [
          { id: 'window:100:0', hasUsableThumbnail: false, isActive: false, title: 'Minimized' }
        ],
        selfSourceIds: []
      })
    ).toEqual({ kind: 'skip', reason: 'target_window_unavailable' })

    expect(
      resolveCaptureDecision({
        mode: 'follow_foreground',
        foregroundScope: 'all',
        pinnedSourceId: null,
        allowlist: [],
        windows: [
          { id: 'window:100:0', hasUsableThumbnail: false, isActive: true, title: 'DRM Video' }
        ],
        selfSourceIds: []
      })
    ).toEqual({ kind: 'skip', reason: 'target_window_unavailable' })
  })

  it('blocks privacy denylist windows across password managers, incognito, and banking titles', () => {
    for (const candidate of [
      { title: '1Password — Vault', appName: '1Password' },
      { title: 'Bank Login - InPrivate - Microsoft Edge', appName: 'msedge' },
      { title: '招商银行网上银行', appName: 'chrome' },
      { title: 'Bitwarden', appName: 'Bitwarden.exe' }
    ]) {
      expect(
        resolveCaptureDecision({
          mode: 'follow_foreground',
          foregroundScope: 'all',
          pinnedSourceId: null,
          allowlist: [],
          windows: [
            {
              id: 'window:300:0',
              hasUsableThumbnail: true,
              isActive: true,
              title: candidate.title,
              appName: candidate.appName
            }
          ],
          selfSourceIds: []
        })
      ).toEqual({ kind: 'skip', reason: 'privacy_blocked' })
    }
  })

  it('enforces allowlist via session sourceIds', () => {
    const blocked = resolveCaptureDecision({
      mode: 'follow_foreground',
      foregroundScope: 'allowlist',
      pinnedSourceId: null,
      allowlist: ['window:100:0'],
      windows: [
        {
          id: 'window:100:0',
          hasUsableThumbnail: true,
          isActive: false,
          title: 'VS Code',
          appName: 'Code'
        },
        {
          id: 'window:200:0',
          hasUsableThumbnail: true,
          isActive: true,
          title: 'Slack',
          appName: 'slack'
        }
      ],
      selfSourceIds: []
    })
    expect(blocked).toEqual({ kind: 'skip', reason: 'active_window_not_allowed' })

    const allowed = resolveCaptureDecision({
      mode: 'follow_foreground',
      foregroundScope: 'allowlist',
      pinnedSourceId: null,
      allowlist: ['window:400:0'],
      windows: [
        {
          id: 'window:400:0',
          hasUsableThumbnail: true,
          isActive: true,
          title: 'index.ts - EchoMeta - Visual Studio Code',
          appName: 'Code.exe'
        }
      ],
      selfSourceIds: []
    })
    expect(allowed).toEqual({ kind: 'capture', sourceId: 'window:400:0' })
  })

  it('evaluates Tier-1 gate correctly for allowlist, privacy, self window, and dwell', () => {
    const allowed = evaluateTier1CaptureGate({
      mode: 'follow_foreground',
      foregroundScope: 'allowlist',
      pinnedSourceId: null,
      allowlist: ['window:1234:0'],
      selfSourceIds: ['window:999:0'],
      foregroundWindow: {
        handle: '1234',
        title: 'app.ts - Visual Studio Code',
        appName: 'Code.exe',
        processId: 42,
        processPath: 'C:\\Program Files\\Microsoft VS Code\\Code.exe',
        bounds: { x: 0, y: 0, width: 1280, height: 720 },
        platform: 'windows'
      },
      dwellMs: 8000,
      dwellThresholdMs: 8000,
      platform: 'win32'
    })
    expect(allowed).toEqual({ kind: 'proceed' })

    const notAllowed = evaluateTier1CaptureGate({
      mode: 'follow_foreground',
      foregroundScope: 'allowlist',
      pinnedSourceId: null,
      allowlist: ['window:5678:0'],
      selfSourceIds: ['window:999:0'],
      foregroundWindow: {
        handle: '1234',
        title: 'app.ts - Visual Studio Code',
        appName: 'Code.exe',
        processId: 42,
        processPath: 'C:\\Program Files\\Microsoft VS Code\\Code.exe',
        bounds: { x: 0, y: 0, width: 1280, height: 720 },
        platform: 'windows'
      },
      dwellMs: 8000,
      dwellThresholdMs: 8000,
      platform: 'win32'
    })
    expect(notAllowed).toEqual({
      kind: 'skip',
      reason: 'active_window_not_allowed',
      fallbackToTextNudge: true
    })
  })
})
