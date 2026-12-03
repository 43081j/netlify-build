// The location of a property within the object being validated, as the keys
// and array indexes that lead to it (e.g. `['scale', 'min']`).
export type PropertyPath = (string | number)[]

export interface ValidationIssue {
  message: string
  path: PropertyPath

  // Set when the issue is about keys that the object does not support.
  unrecognizedKeys?: string[]
}

export type ValidationResult<T> = { success: true; data: T } | { success: false; issue: ValidationIssue }

class ValidationError extends Error {
  issue: ValidationIssue

  constructor(issue: ValidationIssue) {
    super(issue.message)

    this.issue = issue
  }
}

/**
 * Reports a validation issue. Validation stops at the first one.
 */
export const fail = (path: PropertyPath, message: string, unrecognizedKeys?: string[]): never => {
  throw new ValidationError({ message, path, ...(unrecognizedKeys ? { unrecognizedKeys } : {}) })
}

/**
 * Runs a validator that reports issues with `fail`, returning its data or the
 * first issue it has found.
 */
export const validate = <T>(validator: () => T): ValidationResult<T> => {
  try {
    return { success: true, data: validator() }
  } catch (error) {
    if (error instanceof ValidationError) {
      return { success: false, issue: error.issue }
    }

    throw error
  }
}

export const isBoolean = (input: unknown): input is boolean => typeof input === 'boolean'

export const isString = (input: unknown): input is string => typeof input === 'string'

export const isFiniteNumber = (input: unknown): input is number => typeof input === 'number' && Number.isFinite(input)

export const isStringArray = (input: unknown): input is string[] => Array.isArray(input) && input.every(isString)

export const isObject = (input: unknown): input is Record<string, unknown> =>
  typeof input === 'object' && input !== null && !Array.isArray(input)

const getTypeName = (input: unknown): string => {
  if (typeof input === 'number') {
    return Number.isNaN(input) ? 'NaN' : 'number'
  }

  if (input === null) {
    return 'null'
  }

  if (Array.isArray(input)) {
    return 'array'
  }

  return typeof input
}

// The messages below are user-facing, as they end up in build logs.

export const invalidTypeMessage = (expected: string, input: unknown) =>
  `Invalid input: expected ${expected}, received ${getTypeName(input)}`

export const invalidOptionMessage = (options: readonly string[]) =>
  `Invalid option: expected one of ${options.map((option) => JSON.stringify(option)).join('|')}`

/**
 * Reports any keys of `input` that are not part of `knownKeys`.
 */
export const rejectUnrecognizedKeys = (
  input: Record<string, unknown>,
  knownKeys: readonly string[],
  path: PropertyPath,
) => {
  const keys = Object.keys(input).filter((key) => !knownKeys.includes(key))

  if (keys.length !== 0) {
    fail(
      path,
      `Unrecognized key${keys.length > 1 ? 's' : ''}: ${keys.map((key) => JSON.stringify(key)).join(', ')}`,
      keys,
    )
  }
}
