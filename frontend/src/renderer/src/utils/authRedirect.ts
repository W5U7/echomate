const AUTH_ENTRY_PATHS = new Set(['/login', '/register', '/forgot-password'])
const DEFAULT_POST_AUTH_PATH = '/dashboard'

export function isSafeAppPath(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) {
    return false
  }
  const pathname = path.split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/'
  return !AUTH_ENTRY_PATHS.has(pathname)
}

export function resolvePostAuthRedirect(redirect: unknown): string {
  if (typeof redirect !== 'string' || !isSafeAppPath(redirect)) {
    return DEFAULT_POST_AUTH_PATH
  }
  return redirect
}

export function resolveLoginRedirect(fullPath: string): string | null {
  return isSafeAppPath(fullPath) ? fullPath : null
}

export function loginRouteForRedirect(fullPath: string): {
  name: 'login'
  query?: { redirect: string }
} {
  const redirect = resolveLoginRedirect(fullPath)
  return redirect ? { name: 'login', query: { redirect } } : { name: 'login' }
}
