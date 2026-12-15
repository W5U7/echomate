const AUTH_ENTRY_PATHS = new Set(['/login', '/register', '/forgot-password'])
const DEFAULT_POST_AUTH_PATH = '/dashboard'

export function isSafeAppPath(path: string): boolean {
  return path.startsWith('/') && !AUTH_ENTRY_PATHS.has(path)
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
