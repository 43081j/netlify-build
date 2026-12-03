import { describe, expect, test } from 'vitest'

import { validateInSourceConfig, validateServerConfig } from '../../../../src/runtimes/node/in_source_config/index.js'

const FUNCTION_REGIONS = '"cmh"|"dub"|"fra"|"gru"|"iad"|"lhr"|"nrt"|"pdx"|"sfo"|"sin"|"syd"|"yul"'

describe('In-source configuration validation', () => {
  test.each([
    [{ region: 'xyz' }, ['region'], `Invalid option: expected one of ${FUNCTION_REGIONS}`],
    [{ region: 1 }, ['region'], `Invalid option: expected one of ${FUNCTION_REGIONS}`],
    [{ memory: 512 }, ['memory'], 'Too small: expected number to be >=1024'],
    [{ memory: '5gb' }, ['memory'], 'Too big: expected number to be <=4096'],
    [{ memory: 1024.5 }, ['memory'], 'Invalid input: expected int, received number'],
    [{ memory: 'lots' }, ['memory'], 'Invalid input: expected number, received NaN'],
    [{ memory: true }, ['memory'], 'Invalid input: expected number, received boolean'],
    [{ vcpu: 0.25 }, ['vcpu'], 'Too small: expected number to be >=0.5'],
    [{ vcpu: 4 }, ['vcpu'], 'Too big: expected number to be <=2'],
    [{ vcpu: '1' }, ['vcpu'], 'Invalid input: expected number, received string'],
    [{ memory: 1024, vcpu: 1 }, ['vcpu'], '`memory` and `vcpu` cannot both be set.'],
    [{ method: 'FETCH' }, ['method'], 'Must be a string or array of strings'],
    [{ path: 1 }, ['path'], 'Must be a string or array of strings'],
    [{ path: ['/a', 'b'] }, ['path', 1], "Must start with a '/'"],
    [{ excludedPath: 'a' }, ['excludedPath'], "Must start with a '/'"],
  ])('Reports %j', (input, path, message) => {
    expect(validateInSourceConfig(input)).toEqual({ success: false, issue: { path, message } })
  })

  test('Reports the first issue only', () => {
    expect(validateInSourceConfig({ path: 'a', region: 'xyz', memory: 1 })).toEqual({
      success: false,
      issue: { path: ['memory'], message: 'Too small: expected number to be >=1024' },
    })
  })

  test('Normalizes valid properties', () => {
    expect(
      validateInSourceConfig({ memory: '2gb', method: ['get', 'Post'], path: '/a', region: 'IAD', timeout: 10 }),
    ).toEqual({
      success: true,
      data: { memory: 2048, method: ['GET', 'POST'], path: ['/a'], region: 'iad', timeout: 10 },
    })
  })

  test('Discards unknown properties and invalid values of lenient properties', () => {
    expect(
      validateInSourceConfig({
        background: 'yes',
        externalNodeModules: 'a',
        includedFiles: ['a', 1],
        name: 1,
        nodeBundler: 'webpack',
        rateLimit: { windowLimit: 1 },
        timeout: '10',
        unknown: true,
      }),
    ).toEqual({ success: true, data: { externalNodeModules: [], includedFiles: [] } })
  })

  test('Discards unknown properties of `rateLimit`', () => {
    expect(
      validateInSourceConfig({ rateLimit: { aggregateBy: ['ip', 'domain'], windowLimit: 1, windowSize: 2, foo: 1 } }),
    ).toEqual({
      success: true,
      data: { rateLimit: { aggregateBy: ['ip', 'domain'], windowLimit: 1, windowSize: 2 } },
    })
  })
})

describe('Netlify Server configuration validation', () => {
  test.each([
    [{ region: 'iad' }, ['region'], 'Invalid option: expected one of "cmh"|"fra"'],
    [{ size: 'xl' }, ['size'], 'Invalid option: expected one of "small"|"medium"|"large"'],
    [{ includedFiles: 'a' }, ['includedFiles'], 'Invalid input: expected array, received string'],
    [{ includedFiles: ['a', 1] }, ['includedFiles', 1], 'Invalid input: expected string, received number'],
    [{ scale: null }, ['scale'], 'Invalid input: expected object, received null'],
    [{ scale: [] }, ['scale'], 'Invalid input: expected object, received array'],
    [{ scale: { min: 1e20 } }, ['scale', 'min'], 'Must be an integer greater than or equal to 0'],
    [{ scale: { min: 2, max: 1 } }, ['scale'], "'min' cannot be greater than 'max'"],
    [{ path: [1] }, ['path'], 'Must be a string or array of strings'],
  ])('Reports %j', (input, path, message) => {
    expect(validateServerConfig(input)).toEqual({ success: false, issue: { path, message } })
  })

  test.each([
    [{ excludedPaths: ['/a'] }, [], ['excludedPaths'], 'Unrecognized key: "excludedPaths"'],
    [{ schedule: '@daily', method: 'GET' }, [], ['schedule', 'method'], 'Unrecognized keys: "schedule", "method"'],
    [{ scale: { target: 1 } }, ['scale'], ['target'], 'Unrecognized key: "target"'],
  ])('Reports unrecognized keys in %j', (input, path, unrecognizedKeys, message) => {
    expect(validateServerConfig(input)).toEqual({ success: false, issue: { path, message, unrecognizedKeys } })
  })

  test('Reports invalid properties before unrecognized keys', () => {
    expect(validateServerConfig({ bogus: 1, region: 'iad' })).toEqual({
      success: false,
      issue: { path: ['region'], message: 'Invalid option: expected one of "cmh"|"fra"' },
    })
  })

  test('Normalizes valid properties', () => {
    expect(
      validateServerConfig({ path: '/a', region: 'CMH', scale: { min: 1, max: undefined }, size: 'Small' }),
    ).toEqual({ success: true, data: { path: ['/a'], region: 'cmh', scale: { min: 1 }, size: 'small' } })
  })
})
