/* eslint-disable @typescript-eslint/explicit-function-return-type, @typescript-eslint/no-require-imports */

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
  const bindingPath = resolveWindowsBindingPath(resolvePackage(), arch)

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

function verifierError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

if (require.main === module) {
  try {
    const result = verifyGetWindowsBinding()
    console.log(
      `[postinstall] get-windows binding ${result.status} (${result.platform}/${result.arch})`
    )
  } catch (error) {
    console.error(
      `[postinstall] ${error.code ?? 'ECHOMATE_GET_WINDOWS_VERIFY_FAILED'}: ${error.message}`
    )
    process.exitCode = 1
  }
}

module.exports = {
  resolveWindowsBindingPath,
  verifyGetWindowsBinding
}
