import type { ExecutionResponse } from './execution/types'
import { cancelWarmExecution, prepareLocalKernel, resetLocalKernel, runWarmLocalCode } from './browserSession'
import { releaseWorkFiles } from './localWork'

export { prepareLocalKernel, resetLocalKernel }
export const cancelLocalExecution = cancelWarmExecution
export const releaseLocalFiles = releaseWorkFiles
export type LocalEngine = 'chromium'
export type PerformanceConfig = {
  profile: 'task-preload' | 'task-preload-cache'
  imageSha256: string
  sdkVersion: string
}

export type Config = {
  sdk: string
  images: Record<LocalEngine, string>
  memoryMiB: number
  cpus: number
  timeoutMs: number
  nodePath: string
  browsersPath: string
  wisp?: string
  performance?: PerformanceConfig
}

const assetsBase = new URL(`${import.meta.env.BASE_URL}unkernel/`, location.origin)
const defaults: Config = {
  sdk: new URL('sdk/web.mjs', assetsBase).href,
  images: { chromium: new URL('chromium.erofs', assetsBase).href },
  memoryMiB: 2048,
  cpus: 4,
  timeoutMs: 180000,
  nodePath: '/opt/node_modules:/usr/lib/node_modules:/usr/local/lib/node_modules',
  browsersPath: '/opt/ms-playwright',
}

function asset(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`${label} must be a same-origin asset URL.`)
  const url = new URL(value, assetsBase)
  if (url.origin !== location.origin || url.username || url.password || url.hash || url.search)
    throw new Error(`${label} must be a same-origin asset URL without credentials, query or fragment.`)
  return url.href
}

/** The site owner supplies config; query strings cannot select SDK code or proxies. */
export function validateConfig(value: unknown): Config {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Local execution configuration must be an object.')
  const input = value as Record<string, unknown>
  if (Object.keys(input).some(key => ![...Object.keys(defaults), 'wisp', 'performance'].includes(key)))
    throw new Error('Unknown local execution configuration option.')
  const config = { ...defaults, ...input } as Config
  config.sdk = asset(config.sdk, 'sdk')
  if (!config.images || typeof config.images !== 'object'
    || Object.keys(config.images).some(key => key !== 'chromium'))
    throw new Error('This experiment supports only a Chromium image.')
  config.images = { chromium: asset(config.images.chromium, 'images.chromium') }
  for (const [key, min, max] of [['memoryMiB', 512, 4096], ['cpus', 1, 8], ['timeoutMs', 1000, 180000]] as const) {
    if (!Number.isInteger(config[key]) || config[key] < min || config[key] > max)
      throw new Error(`${key} must be an integer between ${min} and ${max}.`)
  }
  for (const key of ['nodePath', 'browsersPath'] as const) {
    if (typeof config[key] !== 'string' || !config[key].startsWith('/')
      || /[\0\r\n]/.test(config[key]))
      throw new Error(`${key} must contain absolute guest paths.`)
  }
  if (config.performance !== undefined) {
    const profile = config.performance
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)
      || Object.keys(profile).some(key => !['profile', 'imageSha256', 'sdkVersion'].includes(key))
      || !['task-preload', 'task-preload-cache'].includes(profile.profile)
      || profile.imageSha256 !== 'cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651'
      || profile.sdkVersion !== '0.3.0-261211-8c60aa6')
      throw new Error('Performance profiles require the qualified Chromium image and SDK version.')
    config.performance = { profile: profile.profile, imageSha256: profile.imageSha256, sdkVersion: profile.sdkVersion }
  }
  if (config.wisp !== undefined) {
    if (typeof config.wisp !== 'string') throw new Error('wisp must be a WebSocket URL.')
    const url = new URL(config.wisp, location.href)
    if (url.username || url.password || url.search || url.hash
      || !(url.protocol === 'wss:' || (url.protocol === 'ws:'
        && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))))
      throw new Error('wisp requires wss://, or loopback ws://, without credentials or query.')
    config.wisp = url.href
  }
  return config
}

export async function readConfig(signal: AbortSignal): Promise<Config> {
  const response = await fetch(new URL('config.json', assetsBase), { signal })
  if (response.status === 404) return validateConfig({})
  if (!response.ok) throw new Error('Could not load local execution configuration.')
  return validateConfig(await response.json())
}

export function runLocalCode(code: string, onUpdate?: (response: ExecutionResponse) => void): Promise<ExecutionResponse> {
  return runWarmLocalCode(code, 'chromium', 'reuse', onUpdate)
}
