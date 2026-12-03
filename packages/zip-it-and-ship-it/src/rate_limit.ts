import { removeUndefined } from './utils/remove_undefined.js'
import { isFiniteNumber, isObject, isString } from './utils/validation.js'

export interface TrafficRules {
  action: {
    type: string
    config: {
      rateLimitConfig: {
        algorithm: string
        windowSize: number
        windowLimit: number
      }
      aggregate: {
        keys: {
          type: string
        }[]
      }
      to?: string
    }
  }
}

const RATE_LIMIT_ACTIONS = ['rate_limit', 'rewrite'] as const
const RATE_LIMIT_ALGORITHMS = ['sliding_window'] as const
const RATE_LIMIT_AGGREGATORS = ['domain', 'ip'] as const

type RateLimitAction = (typeof RATE_LIMIT_ACTIONS)[number]
type RateLimitAlgorithm = (typeof RATE_LIMIT_ALGORITHMS)[number]
type RateLimitAggregator = (typeof RATE_LIMIT_AGGREGATORS)[number]

export type RateLimit = {
  action?: RateLimitAction
  aggregateBy?: RateLimitAggregator | RateLimitAggregator[]
  algorithm?: RateLimitAlgorithm
  windowLimit: number
  windowSize: number
  to?: string
}

const isOneOf = <T extends string>(options: readonly T[], input: unknown): input is T => options.includes(input as T)

const isAggregator = (input: unknown): input is RateLimitAggregator => isOneOf(RATE_LIMIT_AGGREGATORS, input)

/**
 * Takes an arbitrary value and returns it as a rate limiting configuration
 * object, without any unknown properties, or `undefined` if it isn't a valid
 * one.
 */
export const parseRateLimit = (input: unknown): RateLimit | undefined => {
  if (!isObject(input)) {
    return
  }

  const { action, aggregateBy, algorithm, windowLimit, windowSize, to } = input

  if (
    (action !== undefined && !isOneOf(RATE_LIMIT_ACTIONS, action)) ||
    (aggregateBy !== undefined &&
      !isAggregator(aggregateBy) &&
      !(Array.isArray(aggregateBy) && aggregateBy.every(isAggregator))) ||
    (algorithm !== undefined && !isOneOf(RATE_LIMIT_ALGORITHMS, algorithm)) ||
    !isFiniteNumber(windowLimit) ||
    !isFiniteNumber(windowSize) ||
    (to !== undefined && !isString(to))
  ) {
    return
  }

  return removeUndefined<RateLimit>({ action, aggregateBy, algorithm, windowLimit, windowSize, to })
}

/**
 * Takes a rate limiting configuration object and returns a traffic rules
 * object that is added to the manifest.
 */
export const getTrafficRulesConfig = (input: RateLimit): TrafficRules | undefined => {
  const { windowSize, windowLimit, algorithm, aggregateBy, action, to } = input
  const rateLimitAgg = Array.isArray(aggregateBy) ? aggregateBy : ['domain']
  const rewriteConfig = to ? { to: input.to } : undefined

  return {
    action: {
      type: action || 'rate_limit',
      config: {
        ...rewriteConfig,
        rateLimitConfig: {
          windowLimit,
          windowSize,
          algorithm: algorithm || 'sliding_window',
        },
        aggregate: {
          keys: rateLimitAgg.map((agg) => ({ type: agg })),
        },
      },
    },
  }
}
