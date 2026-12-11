import { useSyncExternalStore } from 'react'

export type DiagnosticRow = {
  id: number; phase: string; label: string; at: number; elapsedMs: number
  scope: 'boot' | 'run'; runId?: string; data?: Record<string, unknown>
}
type ImageRequest = { received: number; start: number | null; end: number | null }
export type BrowserDiagnostics = {
  sessionId?: string; runId?: string; mode: 'preparing' | 'ready' | 'running' | 'success' | 'failed' | 'stopped'
  label: string; startedAt: number; phaseAt: number; runStartedAt?: number; bootMs?: number; runMs?: number
  runs: number; cpus?: number; memoryMiB?: number; transport?: string; error?: string
  kernel: { stage?: string; loaded: number; total?: number }
  image: { available?: boolean; limited?: boolean; received: number; covered: number; total?: number; requests: number; active: number; errors: number }
  rows: DiagnosticRow[]; logs: { at: number; text: string }[]
  programTimings: { label: string; durationMs: number }[]; droppedRows: number
}
const phaseLabels: Record<string, string> = {
  'session-config-loading': 'Loading execution settings',
  'session-sdk-loading': 'Loading browser runtime SDK',
  'session-sdk-loaded': 'Checking browser capabilities',
  'session-boot-start': 'Preparing the browser runtime',
  'session_kernel_created': 'Waiting for Linux command readiness',
  'session-ready': 'Ready to run',
  warm_run_start: 'Preparing this Run',
  'session-reuse': 'Reusing the Linux session',
  work_mount_start: 'Preparing a fresh working folder',
  spawn_request: 'Starting Node',
  spawn_ready: 'Running your program',
  fixture_exit: 'Collecting screenshots and output',
  work_unmount_start: 'Releasing the working folder',
  work_unmount_end: 'Working folder released',
  warm_run_end: 'Run finished',
  'session-stop-start': 'Stopping Linux',
  'session-stopped': 'Linux stopped',
  'session-retired': 'Linux discarded',
}
const kernelLabels: Record<string, string> = {
  download: 'Downloading the Linux runtime', worker: 'Starting the Linux worker',
  compile: 'Compiling the Linux kernel', compiled: 'Linux kernel compiled',
  memory: 'Preparing guest memory', instantiate: 'Creating the Linux instance', start: 'Booting Linux',
}
const fresh = (): BrowserDiagnostics => ({
  mode: 'preparing', label: 'Preparing Linux', startedAt: Date.now(), phaseAt: Date.now(), runs: 0,
  kernel: { loaded: 0 }, image: { received: 0, covered: 0, requests: 0, active: 0, errors: 0 },
  rows: [], logs: [], programTimings: [], droppedRows: 0,
})
let state = fresh(), snapshot = state, sequence = 0
let requests = new Map<string, ImageRequest>()
let intervals: [number, number][] = []
let completedBytes = 0, publishTimer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
function publish(immediate = false) {
  if (!immediate) {
    publishTimer ??= setTimeout(() => { publishTimer = undefined; publish(true) }, 180)
    return
  }
  if (publishTimer) clearTimeout(publishTimer)
  publishTimer = undefined
  snapshot = { ...state, kernel: { ...state.kernel }, image: { ...state.image },
    rows: [...state.rows], logs: [...state.logs], programTimings: [...state.programTimings] }
  listeners.forEach(listener => listener())
}
function row(phase: string, label: string, elapsedMs: number, data?: Record<string, unknown>, scope?: 'boot' | 'run') {
  const clock = scope ?? (state.runId ? 'run' : 'boot')
  state.rows.push({ id: ++sequence, phase, label, elapsedMs, at: Date.now(), scope: clock, runId: clock === 'run' ? state.runId : undefined, data })
  if (state.rows.length > 120) { state.rows.shift(); state.droppedRows++ }
}
function headline(label: string) {
  if (state.label !== label) state.phaseAt = Date.now()
  state.label = label
}
function coverage(start: number, end: number) {
  if (state.image.limited) return
  intervals.push([start, end])
  intervals.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const range of intervals) {
    const previous = merged.at(-1)
    if (previous && range[0] <= previous[1] + 1) previous[1] = Math.max(previous[1], range[1])
    else merged.push([...range])
  }
  // File offsets are bounded by the image length; keep the observer bounded too.
  if (merged.length > 2048) { state.image.limited = true; intervals = []; return }
  intervals = merged
  state.image.covered = merged.reduce((sum, [lo, hi]) => sum + hi - lo + 1, 0)
}
function observe(event: Event) {
  const detail = (event as CustomEvent).detail
  if (!detail || typeof detail !== 'object') return
  if (event.type === 'try-playwright:warm-kernel') {
    if (detail.state === 'booting') {
      state = { ...fresh(), sessionId: detail.sessionId }
      requests = new Map(); intervals = []; completedBytes = 0
      publish(true); return
    }
    if (detail.sessionId && detail.sessionId !== state.sessionId) return
    if (detail.state === 'error') {
      state.mode = 'failed'; state.error = String(detail.data?.error ?? 'Linux preparation failed')
      headline('Linux preparation failed')
    } else if (detail.state === 'stopping') {
      headline('Stopping Linux')
    } else if (detail.state === 'retired' || detail.state === 'stopped') {
      state.mode = 'stopped'; headline(detail.state === 'retired' ? 'Linux discarded' : 'Linux stopped')
    } else if (detail.state === 'ready' && state.mode !== 'running') {
      state.mode = 'ready'; headline('Ready to run')
    }
    publish(true); return
  }
  if (detail.sessionId !== state.sessionId || !Number.isFinite(detail.elapsedMs)) return
  const { phase, data = {} } = detail
  const scope = detail.runId && detail.runId !== detail.sessionId ? 'run' : 'boot'
  if (phase === 'warm_run_start') {
    state.mode = 'running'; state.runId = detail.runId; state.runMs = undefined
    state.runStartedAt = Date.now() - (data.runElapsedMs ?? 0)
    state.error = undefined; state.programTimings = []
  }
  if (phase === 'session_kernel_progress') {
    const stage = data.stage
    state.kernel.stage = stage
    if (stage === 'download') {
      state.kernel.loaded = Number.isFinite(data.loaded) ? data.loaded : 0
      state.kernel.total = data.total > 0 ? data.total : undefined
    }
    const label = kernelLabels[stage] ?? 'Preparing Linux'
    headline(label)
    // Downloads can emit hundreds of chunks. Retain stage transitions only.
    if (state.rows.at(-1)?.phase !== `kernel:${stage}`)
      row(`kernel:${stage}`, label, detail.elapsedMs, { what: data.what, total: data.total }, scope)
    publish(); return
  }
  if (phase === 'session-boot-start') {
    state.cpus = data.cpus; state.memoryMiB = data.memoryMiB
  } else if (phase === 'session_kernel_created') {
    state.transport = data.transport
  } else if (phase === 'image-observer') {
    state.image.available = data.available
    row(phase, data.available ? 'Image stream observer connected' : 'Image stream observer unavailable', detail.elapsedMs, undefined, scope)
    publish(true); return
  } else if (phase === 'session-ready') {
    state.mode = 'ready'; state.bootMs = data.preparationMs
  } else if (phase === 'session_retained') {
    state.runs = data.completedRuns
  } else if (phase === 'program-stage') {
    const label = String(data.label).slice(0, 80)
    headline(label); row(phase, label, detail.elapsedMs, { source: 'guest program' }, scope)
    publish(true); return
  } else if (phase === 'program-timing') {
    if (Number.isFinite(data.durationMs) && state.programTimings.length < 16)
      state.programTimings.push({ label: String(data.label).slice(0, 80), durationMs: data.durationMs })
    publish(true); return
  } else if (phase === 'runtime-log') {
    state.logs.push({ at: Date.now(), text: String(data.message).slice(0, 600) })
    state.logs = state.logs.slice(-60); publish(); return
  } else if (phase === 'performance-profile') {
    row(phase, `Performance profile: ${data.profile}`, detail.elapsedMs, data, scope)
    publish(true); return
  } else if (phase === 'performance-preload') {
    const label = data.phase === 'start' ? 'Warming image blocks in the background'
      : data.phase === 'end' ? (data.success ? 'Background image warming completed' : 'Background image warming had errors')
      : 'Background image warming interrupted'
    row(phase, label, detail.elapsedMs, data, scope)
    publish(true); return
  } else if (phase === 'performance-cache') {
    row(phase, `Playwright compilation cache: ${data.accepted} accepted, ${data.fallback} fallback, ${data.disabled} disabled`,
      detail.elapsedMs, data, scope)
    publish(true); return
  } else if (phase === 'warm_run_end') {
    state.mode = data.success ? 'success' : 'failed'
    state.runMs = data.runElapsedMs ?? detail.elapsedMs
  }
  const label = phaseLabels[phase]
  if (label) {
    headline(phase === 'warm_run_end' && !data.success ? 'Run failed or cancelled' : label)
    row(phase, label, detail.elapsedMs, undefined, scope)
    publish(true)
  }
}
export function recordImageProgress(data: any) {
  if (data?.type !== 'try-playwright:image-progress' || data.version !== 1
    || data.sessionId !== state.sessionId || typeof data.requestId !== 'string'
    || !['start', 'progress', 'end', 'error'].includes(data.phase)
    || !Number.isSafeInteger(data.receivedBytes) || data.receivedBytes < 0) return
  if (!requests.has(data.requestId)) {
    if (requests.size >= 128) { state.image.limited = true; publish(); return }
    state.image.requests++
    requests.set(data.requestId, { received: 0, start: data.rangeStart, end: data.rangeEnd })
  }
  const request = requests.get(data.requestId)!
  request.received = Math.max(request.received, data.receivedBytes)
  if (Number.isSafeInteger(data.rangeStart) && data.rangeStart >= 0) request.start = data.rangeStart
  if (Number.isSafeInteger(data.rangeEnd) && data.rangeEnd >= 0) request.end = data.rangeEnd
  if (Number.isSafeInteger(data.imageBytes) && data.imageBytes > 0) state.image.total = data.imageBytes
  if (data.phase === 'end' || data.phase === 'error') {
    completedBytes += request.received
    if (data.phase === 'end' && request.start !== null && Number.isSafeInteger(request.start) && request.received > 0
      && state.image.total && request.start + request.received <= state.image.total)
      coverage(request.start, request.start + request.received - 1)
    requests.delete(data.requestId)
    if (data.phase === 'error') {
      state.image.errors++
      row('image-read-error', 'Image read interrupted', Date.now() - state.startedAt,
        { cancelled: Boolean(data.cancelled) }, 'boot')
    }
  }
  state.image.received = completedBytes + [...requests.values()].reduce((sum, r) => sum + r.received, 0)
  state.image.active = requests.size
  publish()
}
function imageProgress(event: MessageEvent) {
  if (!navigator.serviceWorker?.controller || event.source !== navigator.serviceWorker.controller) return
  recordImageProgress(event.data)
}
window.addEventListener('try-playwright:warm-kernel', observe)
window.addEventListener('try-playwright:diagnostic', observe)
navigator.serviceWorker?.addEventListener('message', imageProgress)
if (import.meta.hot) import.meta.hot.dispose(() => {
  window.removeEventListener('try-playwright:warm-kernel', observe)
  window.removeEventListener('try-playwright:diagnostic', observe)
  navigator.serviceWorker?.removeEventListener('message', imageProgress)
  if (publishTimer) clearTimeout(publishTimer)
})
export function useBrowserDiagnostics() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => snapshot)
}
export function diagnosticReport() {
  return { version: 2, exportedAt: new Date().toISOString(), ...snapshot,
    environment: { crossOriginIsolated, serviceWorker: Boolean(navigator.serviceWorker?.controller),
      hardwareConcurrency: navigator.hardwareConcurrency, userAgent: navigator.userAgent },
    clock: 'Outer-page observation clock, milliseconds since preparation or Run start.',
    programStage: 'Program stage and console.time durations are reported by the guest program, independently of the outer-page clock.',
    imageAccounting: 'Per-session response bytes include repeated/cache-served reads; covered bytes count unique completed file ranges, not network traffic. Linux does not require the entire image before boot.',
    privacy: 'Does not include source code, stdout, screenshots or credentials.' }
}
