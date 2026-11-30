export type FieldErrors = Record<string, string>

export class HttpError extends Error {
  readonly status: number
  readonly code: string
  readonly fields: FieldErrors | undefined

  constructor(status: number, code: string, message: string, fields?: FieldErrors) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
    this.fields = fields
  }
}

export function httpError(status: number, code: string, message: string): HttpError {
  return new HttpError(status, code, message)
}

export class InternalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InternalError'
  }
}

export function isClientError(error: unknown): error is HttpError {
  return error instanceof HttpError && Number.isInteger(error.status) && error.status >= 400 && error.status <= 499
}
