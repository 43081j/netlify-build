import { promises as fs } from 'fs'
import { basename, extname, dirname, join } from 'path'

import type { FunctionRegion } from '@netlify/types'
import isPathInside from 'is-path-inside'
// @ts-expect-error(serhalp) -- Remove once https://github.com/schnittstabil/merge-options/pull/28 is merged, or replace
// this dependency.
import mergeOptions from 'merge-options'

import { FunctionSource } from './function.js'
import type { NodeBundlerName } from './runtimes/node/bundlers/types.js'
import type { ModuleFormat } from './runtimes/node/utils/module_format.js'
import { minimatch } from './utils/matching.js'
import { parseMemoryMB } from './utils/parse_memory.js'
import {
  type PropertyPath,
  fail,
  invalidOptionMessage,
  invalidTypeMessage,
  isObject,
  rejectUnrecognizedKeys,
} from './utils/validation.js'

// We only need the list of valid region codes here (for runtime
// validation). The natural shape would be a literal
// array, but TypeScript has no way to enforce that an array contains every
// member of a union type — it can only check that each element belongs to
// the union, not that none are missing.
//
// A Record keyed by the union, however, IS exhaustiveness-checked: with
// `satisfies Record<FunctionRegion, ...>`, TypeScript refuses to compile
// if any region in `FunctionRegion` is absent here, or if anything here
// isn't a valid `FunctionRegion`.
const FUNCTION_REGION_KEYS = {
  cmh: null,
  dub: null,
  fra: null,
  gru: null,
  iad: null,
  lhr: null,
  nrt: null,
  pdx: null,
  sfo: null,
  sin: null,
  syd: null,
  yul: null,
} as const satisfies Record<FunctionRegion, null>

const FUNCTION_REGION_CODES = Object.keys(FUNCTION_REGION_KEYS) as FunctionRegion[]

const parseOption = <T extends string>(input: unknown, options: readonly T[], path: PropertyPath): T => {
  // Accept any casing in source (`iad`, `IAD`, `Iad`) but normalize to lower
  // case before validating and writing to the manifest.
  const option = typeof input === 'string' ? input.toLowerCase() : input

  if (!options.includes(option as T)) {
    fail(path, invalidOptionMessage(options))
  }

  return option as T
}

export const parseFunctionRegion = (input: unknown, path: PropertyPath) =>
  parseOption(input, FUNCTION_REGION_CODES, path)

const SERVER_REGION_CODES = ['cmh', 'fra'] as const

export type ServerRegion = (typeof SERVER_REGION_CODES)[number]

export const parseServerRegion = (input: unknown, path: PropertyPath) => parseOption(input, SERVER_REGION_CODES, path)

const SERVER_SIZES = ['small', 'medium', 'large'] as const

export type ServerSize = (typeof SERVER_SIZES)[number]

export const parseServerSize = (input: unknown, path: PropertyPath) => parseOption(input, SERVER_SIZES, path)

const parseIntegerAtLeast = (input: unknown, min: number, path: PropertyPath): number | undefined => {
  if (input === undefined) {
    return
  }

  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < min) {
    fail(path, `Must be an integer greater than or equal to ${String(min)}`)
  }

  return input as number
}

export const isValidRange = ({ min, max }: { min?: number; max?: number }) =>
  min === undefined || max === undefined || min <= max

const SERVER_SCALE_KEYS = ['min', 'max']

export const parseServerScale = (input: unknown, path: PropertyPath): { min?: number; max?: number } => {
  if (!isObject(input)) {
    return fail(path, invalidTypeMessage('object', input))
  }

  const scale: { min?: number; max?: number } = {}
  const min = parseIntegerAtLeast(input.min, 0, [...path, 'min'])
  const max = parseIntegerAtLeast(input.max, 1, [...path, 'max'])

  if (min !== undefined) {
    scale.min = min
  }

  if (max !== undefined) {
    scale.max = max
  }

  rejectUnrecognizedKeys(input, SERVER_SCALE_KEYS, path)

  if (!isValidRange(scale)) {
    fail(path, "'min' cannot be greater than 'max'")
  }

  return scale
}

const parseNumber = (input: unknown, path: PropertyPath): number => {
  if (typeof input !== 'number' || !Number.isFinite(input)) {
    fail(path, invalidTypeMessage('number', input))
  }

  return input as number
}

const FUNCTION_MEMORY_MIN_MB = 1024
const FUNCTION_MEMORY_MAX_MB = 4096

export const parseFunctionMemory = (input: unknown, path: PropertyPath): number => {
  const memory = parseNumber(
    typeof input === 'string' || typeof input === 'number' ? parseMemoryMB(input) : input,
    path,
  )

  if (!Number.isInteger(memory)) {
    fail(path, invalidTypeMessage('int', memory))
  }

  if (memory < FUNCTION_MEMORY_MIN_MB) {
    fail(path, `Too small: expected number to be >=${String(FUNCTION_MEMORY_MIN_MB)}`)
  }

  if (memory > FUNCTION_MEMORY_MAX_MB) {
    fail(path, `Too big: expected number to be <=${String(FUNCTION_MEMORY_MAX_MB)}`)
  }

  return memory
}

const FUNCTION_VCPU_MIN = 0.5
const FUNCTION_VCPU_MAX = 2

export const parseFunctionVcpu = (input: unknown, path: PropertyPath): number => {
  const vcpu = parseNumber(input, path)

  if (vcpu < FUNCTION_VCPU_MIN) {
    fail(path, `Too small: expected number to be >=${String(FUNCTION_VCPU_MIN)}`)
  }

  if (vcpu > FUNCTION_VCPU_MAX) {
    fail(path, `Too big: expected number to be <=${String(FUNCTION_VCPU_MAX)}`)
  }

  return vcpu
}

interface FunctionConfig {
  background?: boolean
  externalNodeModules?: string[]
  generator?: string
  includedFiles?: string[]
  includedFilesBasePath?: string
  ignoredNodeModules?: string[]
  name?: string
  nodeBundler?: NodeBundlerName
  nodeSourcemap?: boolean
  nodeVersion?: string
  memory?: number
  region?: FunctionRegion
  rustTargetDirectory?: string
  schedule?: string
  timeout?: number
  vcpu?: number
  zipGo?: boolean

  // Temporary configuration property, only meant to be used by the deploy
  // configuration API. Once we start emitting ESM files for all ESM functions,
  // we can remove this.
  nodeModuleFormat?: ModuleFormat
}

interface FunctionConfigFile {
  config: FunctionConfig
  version: number
}

type GlobPattern = string

type Config = Record<GlobPattern, FunctionConfig>
type FunctionWithoutConfig = Omit<FunctionSource, 'config'>

const getConfigForFunction = async ({
  config,
  configFileDirectories,
  func,
}: {
  config?: Config
  configFileDirectories?: string[]
  func: FunctionWithoutConfig
}): Promise<FunctionConfig> => {
  const fromConfig = getFromMainConfig({ config, func })

  // We try to read from a function config file if the function directory is
  // inside one of `configFileDirectories`.
  const shouldReadConfigFile = configFileDirectories?.some((directory) => isPathInside(func.mainFile, directory))

  if (!shouldReadConfigFile) {
    return fromConfig
  }

  const fromFile = await getFromFile(func)

  return withComputeResources(
    {
      ...fromConfig,
      ...fromFile,
    },
    [fromConfig, fromFile],
  )
}

const getFromMainConfig = ({
  config,
  func,
}: {
  config?: Config
  configFileDirectories?: string[]
  func: FunctionWithoutConfig
}): FunctionConfig => {
  if (!config) {
    return {}
  }

  // It's safe to mutate the array because it's local to this function.
  const matches = Object.keys(config)
    .filter((expression) => minimatch(func.name, expression))
    .map((expression) => {
      const wildcardCount = [...expression].filter((char) => char === '*').length

      // The weight increases with the number of hardcoded (i.e. non-wildcard)
      // characters — e.g. "netlify" has a higher weight than "net*". We do a
      // subtraction of 1 if there is at least one wildcard character, so that
      // "netlify" has a higher weight than "netlify*".
      const weight = expression.length - wildcardCount - (wildcardCount === 0 ? 0 : 1)

      return {
        expression,
        weight,
      }
    })
    .sort(({ weight: weightA }, { weight: weightB }) => weightA - weightB)
    .map(({ expression }) => config[expression])

  const merged = withComputeResources(
    mergeOptions.apply({ concatArrays: true, ignoreUndefined: true }, matches) as FunctionConfig,
    matches,
  )

  const memory = merged.memory as number | string | undefined

  if (typeof memory === 'string') {
    merged.memory = parseMemoryMB(memory)
  }

  return merged
}

// memory and vcpu are two mutually exclusive ways of sizing a function, so
// they can't be merged key by key like other properties
// a wildcard block with memory and a more specific block with vcpu
// would otherwise produce both. Instead, the highest-priority source that
// sets either of them supplies the pair.
export const withComputeResources = <T extends FunctionConfig>(
  merged: T,
  sources: Pick<FunctionConfig, 'memory' | 'vcpu'>[],
): T => {
  const winner = [...sources].reverse().find((source) => source.memory !== undefined || source.vcpu !== undefined)

  if (winner === undefined) {
    return merged
  }

  const { memory, vcpu, ...rest } = merged

  return {
    ...rest,
    ...(winner.memory === undefined ? {} : { memory: winner.memory }),
    ...(winner.vcpu === undefined ? {} : { vcpu: winner.vcpu }),
  } as T
}

const getFromFile = async (func: FunctionWithoutConfig): Promise<FunctionConfig> => {
  const filename = `${basename(func.mainFile, extname(func.mainFile))}.json`
  const configFilePath = join(dirname(func.mainFile), filename)

  try {
    const data = await fs.readFile(configFilePath, 'utf8')
    const configFile = JSON.parse(data) as FunctionConfigFile

    if (configFile.version === 1) {
      return configFile.config
    }
  } catch {
    // no-op
  }

  return {}
}

export { Config, FunctionConfig, FunctionWithoutConfig, getConfigForFunction }
