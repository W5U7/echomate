export interface ApiMeta {
  trace_id: string | null
}

export interface ApiRequestErrorOptions {
  code: string
  details: unknown | null
  traceId: string | null
  status: number | null
}

export class ApiRequestError extends Error {
  readonly code: string
  readonly details: unknown | null
  readonly traceId: string | null
  readonly status: number | null

  constructor(message: string, options: ApiRequestErrorOptions) {
    super(message)
    this.name = 'ApiRequestError'
    this.code = options.code
    this.details = options.details
    this.traceId = options.traceId
    this.status = options.status
  }
}

export class ApiServerError extends ApiRequestError {
  constructor(message: string, options: ApiRequestErrorOptions) {
    super(message, options)
    this.name = 'ApiServerError'
  }
}

export class ApiAuthenticationExpiredError extends ApiRequestError {
  constructor(message: string, options: ApiRequestErrorOptions) {
    super(message, options)
    this.name = 'ApiAuthenticationExpiredError'
  }
}

export class ApiNetworkError extends ApiRequestError {
  constructor(message: string, options: Omit<ApiRequestErrorOptions, 'code' | 'status'>) {
    super(message, {
      ...options,
      code: 'NETWORK_ERROR',
      status: null
    })
    this.name = 'ApiNetworkError'
  }
}

export class ApiMalformedResponseError extends ApiRequestError {
  constructor(message: string, options: Omit<ApiRequestErrorOptions, 'code'>) {
    super(message, {
      ...options,
      code: 'MALFORMED_API_RESPONSE'
    })
    this.name = 'ApiMalformedResponseError'
  }
}
