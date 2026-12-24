// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const FRONTEND_ROOT = resolve(__dirname, '../../..')

const FORBIDDEN_KEYBOARD_HOOK_PACKAGES = [
  'uiohook-napi',
  'iohook',
  'node-global-key-listener',
  'global-key-listener',
  'robotjs',
  'node-key-sender',
  'keyboard-hook'
]

const FORBIDDEN_KEYBOARD_HOOK_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'uiohook/iohook import', regex: /\b(?:uiohook|iohook)\b/i },
  { label: 'node-global-key-listener', regex: /global-key-listener/i },
  { label: 'Win32 SetWindowsHookEx', regex: /\bSetWindowsHookEx[AW]?\b/ },
  { label: 'Win32 WH_KEYBOARD_LL', regex: /\bWH_KEYBOARD(?:_LL)?\b/ },
  { label: 'Win32 RegisterRawInputDevices', regex: /\bRegisterRawInputDevices\b/ },
  { label: 'Win32 GetAsyncKeyState', regex: /\bGetAsyncKeyState\b/ },
  { label: 'macOS CGEventTapCreate', regex: /\bCGEventTapCreate\b/ },
  { label: 'macOS IOHIDManager', regex: /\bIOHIDManager\w*\b/ },
  { label: 'macOS NSEvent global monitor', regex: /\baddGlobalMonitorForEvents\b/ }
]

function collectProductionSourceFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      results.push(...collectProductionSourceFiles(full))
    } else if (
      /\.(?:ts|js|mjs|cjs)$/.test(entry) &&
      !/\.test\./.test(entry) &&
      !/\.spec\./.test(entry)
    ) {
      results.push(full)
    }
  }
  return results
}

describe('Phase 3 METRIC-E8 strict privacy audit (zero keyboard hooks across Windows & macOS)', () => {
  it('declares zero keyboard-hook packages in frontend/package.json', () => {
    const pkg = JSON.parse(readFileSync(join(FRONTEND_ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
      optionalDependencies?: Record<string, string>
    }
    const allDeps = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
      ...Object.keys(pkg.optionalDependencies ?? {})
    ])
    for (const forbidden of FORBIDDEN_KEYBOARD_HOOK_PACKAGES) {
      expect(allDeps.has(forbidden)).toBe(false)
    }
  })

  it('contains zero native keyboard-hook APIs in main, preload, and shared production code', () => {
    const sourceDirs = [
      join(FRONTEND_ROOT, 'src/main'),
      join(FRONTEND_ROOT, 'src/preload'),
      join(FRONTEND_ROOT, 'src/shared')
    ]
    const files = sourceDirs.flatMap((dir) => collectProductionSourceFiles(dir))
    expect(files.length).toBeGreaterThan(10)

    const violations: string[] = []
    for (const file of files) {
      const content = readFileSync(file, 'utf8')
      for (const { label, regex } of FORBIDDEN_KEYBOARD_HOOK_PATTERNS) {
        if (regex.test(content)) {
          violations.push(`${file}: matched ${label}`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('ensures desktopEnvironmentService never enables macOS screenRecordingPermission prompts and work rhythm never inspects titles/URLs', () => {
    const serviceSource = readFileSync(
      join(FRONTEND_ROOT, 'src/main/screen/desktopEnvironmentService.ts'),
      'utf8'
    )
    expect(serviceSource).toContain('allowScreenRecordingMetadata: false')
    expect(serviceSource).not.toContain('allowScreenRecordingMetadata: true')

    const rhythmSource = readFileSync(
      join(FRONTEND_ROOT, 'src/main/screen/desktopWorkRhythmMonitor.ts'),
      'utf8'
    )
    expect(rhythmSource).not.toMatch(
      /\b(?:windowTitle|foreground\.title|foreground\.url|appName)\b/
    )
  })
})
