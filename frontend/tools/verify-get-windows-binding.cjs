const { existsSync } = require('node:fs')
const { dirname, join } = require('node:path')

const WINDOWS_BINDING_FILE_NAME = 'node-get-windows.node'
const WINDOWS_BINDING_NAPI_VERSION = 9

function resolveWindowsBindingPath(packageEntryPath, arch) {
  return join(
    dirname(packageEntryPath),
    'lib',
    'binding',
    `napi-${WINDOWS_BINDING_NAPI_VERSION}-win32-unknown-${arch}`,
    WINDOWS_BINDING_FILE_NAME
  )
}

function resolveBindingWithPreGyp(packageEntryPath, arch) {
  const packageDir = dirname(packageEntryPath)
  let preGyp
  try {
    const preGypPath = require.resolve('@mapbox/node-pre-gyp', {
      paths: [packageDir, __dirname]
    })
    preGyp = require(preGypPath)
  } catch (error) {
    throw verifierError(
      'ECHOMATE_GET_WINDOWS_PREGYP_MISSING',
      `@mapbox/node-pre-gyp is unavailable for get-windows runtime lookup (${error instanceof Error ? error.message : String(error)}); reinstall without --no-optional`
    )
  }

  if (!preGyp || typeof preGyp.find !== 'function') {
    throw verifierError(
      'ECHOMATE_GET_WINDOWS_PREGYP_INVALID',
      '@mapbox/node-pre-gyp does not expose find()'
    )
  }

  const packageJsonPath = join(packageDir, 'package.json')
  const discoveredPath = preGyp.find(packageJsonPath)
  return discoveredPath || resolveWindowsBindingPath(packageEntryPath, arch)
}

function verifyGetWindowsBinding(options = {}) {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  if (platform !== 'win32') return { status: 'skipped', platform, arch }

  if (arch !== 'x64') {
    throw verifierError(
      'ECHOMATE_GET_WINDOWS_UNSUPPORTED_ARCH',
      `get-windows currently provides only a Windows x64 binding; received ${arch}`
    )
  }

  const resolvePackage = options.resolvePackage ?? (() => require.resolve('get-windows'))
  const fileExists = options.fileExists ?? existsSync
  const loadBinding = options.loadBinding ?? require
  const packageEntryPath = resolvePackage()
  const bindingPath = options.resolveBindingPath
    ? options.resolveBindingPath(packageEntryPath, arch)
    : options.resolvePackage
      ? resolveWindowsBindingPath(packageEntryPath, arch)
      : resolveBindingWithPreGyp(packageEntryPath, arch)

  if (!fileExists(bindingPath)) {
    throw verifierError(
      'ECHOMATE_GET_WINDOWS_BINDING_MISSING',
      'get-windows prebuilt binding is missing; rerun pnpm rebuild get-windows'
    )
  }

  const binding = loadBinding(bindingPath)
  if (!binding || typeof binding.getActiveWindow !== 'function') {
    throw verifierError(
      'ECHOMATE_GET_WINDOWS_BINDING_INVALID',
      'get-windows prebuilt binding does not expose getActiveWindow'
    )
  }

  return { status: 'ready', platform, arch, bindingPath }
}

async function verifyGetWindowsEsmImport(options = {}) {
  const platform = options.platform ?? process.platform
  if (platform !== 'win32') return { status: 'skipped', platform }

  const importModule = options.importModule ?? (() => import('get-windows'))
  let mod
  try {
    mod = await importModule()
  } catch (error) {
    throw verifierError(
      'ECHOMATE_GET_WINDOWS_ESM_IMPORT_FAILED',
      `Failed to ESM-import get-windows (${error instanceof Error ? error.message : String(error)})`
    )
  }

  if (!mod || typeof mod.activeWindow !== 'function') {
    throw verifierError(
      'ECHOMATE_GET_WINDOWS_ESM_INVALID',
      'get-windows ESM entry does not expose activeWindow()'
    )
  }

  return { status: 'ready', platform }
}

function verifierError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

if (require.main === module) {
  ;(async () => {
    try {
      const result = verifyGetWindowsBinding()
      await verifyGetWindowsEsmImport()
      console.log(
        `[postinstall] get-windows binding ${result.status} (${result.platform}/${result.arch})`
      )
    } catch (error) {
      console.error(
        `[postinstall] ${error.code ?? 'ECHOMATE_GET_WINDOWS_VERIFY_FAILED'}: ${error.message}`
      )
      process.exitCode = 1
    }
  })()
}

module.exports = {
  resolveWindowsBindingPath,
  verifyGetWindowsBinding,
  verifyGetWindowsEsmImport
}
