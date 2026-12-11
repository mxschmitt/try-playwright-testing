/** Opt-in Pages-only observation. The actual CDN asset URL/cache key is unchanged. */
export async function imageTelemetrySource(originalURL: string, sessionId: string): Promise<{
  url: string
  available: boolean
}> {
  const fallback = { url: originalURL, available: false }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) return fallback
  let controller: ServiceWorker | null
  try { controller = navigator.serviceWorker?.controller ?? null } catch { return fallback }
  if (!controller || typeof MessageChannel !== 'function') return fallback
  return new Promise(resolve => {
    let channel: MessageChannel
    try { channel = new MessageChannel() } catch { return resolve(fallback) }
    let done = false
    const finish = (result: typeof fallback) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try { channel.port1.close() } catch { /* Best-effort diagnostic channel cleanup. */ }
      try { channel.port2.close() } catch { /* A transferred port may already be closed. */ }
      resolve(result)
    }
    const timer = setTimeout(() => finish(fallback), 650)
    channel.port1.onmessage = event => {
      try {
        const data = event.data
        if (data?.type !== 'try-playwright:image-observer-ready' || data.version !== 1
          || typeof data.ownerId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(data.ownerId))
          return finish(fallback)
        const scope = new URL(data.scope)
        const image = new URL('unkernel/chromium.erofs', scope)
        const original = new URL(originalURL, location.href)
        if (scope.origin !== location.origin || !scope.pathname.endsWith('/')
          || scope.search || scope.hash || data.imageURL !== image.href
          || original.href !== image.href || !location.pathname.startsWith(scope.pathname))
          return finish(fallback)
        finish({
          url: new URL(`__image/${data.ownerId}/${sessionId}/chromium.erofs`, scope).href,
          available: true,
        })
      } catch { finish(fallback) }
    }
    try {
      controller!.postMessage({ type: 'try-playwright:image-observer', version: 1 }, [channel.port2])
    } catch { finish(fallback) }
  })
}
