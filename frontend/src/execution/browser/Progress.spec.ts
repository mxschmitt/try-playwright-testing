import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/unkernel/config.json', route => route.fulfill({ json: { sdk: '/unkernel/progress-fixture.mjs' } }))
  await page.route('**/unkernel/progress-fixture.mjs', route => route.fulfill({
    contentType: 'text/javascript',
    body: `export const checkSupport=async()=>({ok:true,problems:[]});
      export const createKernel=async()=>({transport:'fixture',exec:async()=>({exitCode:0}),stop:async()=>({code:0})});`,
  }))
  await page.goto('/playwright/gallery/index.html?execution=unkernel')
  await page.evaluate(() => window.mount({ story: 'try-playwright-frontend/components/App/index/Desktop' }))
  await expect(page.getByRole('status')).toHaveText('Ready to run')
})

test('image progress counts streamed bytes and unique ranges independently, including pre-header start', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const api = await import(new URL('/src/execution/browser/diagnostics.ts', location.href).href)
    const sessionId = api.diagnosticReport().sessionId
    const message = (requestId: string, phase: string, receivedBytes: number, rangeStart: number | null, rangeEnd: number | null) =>
      api.recordImageProgress({ type: 'try-playwright:image-progress', version: 1, sessionId, requestId,
        phase, receivedBytes, rangeStart, rangeEnd, imageBytes: 1024 })
    message('first', 'start', 0, null, null)
    message('first', 'progress', 32, 0, 63)
    message('first', 'end', 64, 0, 63)
    message('second', 'start', 0, null, null)
    message('second', 'end', 64, 32, 95)
    message('cancelled', 'start', 0, null, null)
    message('cancelled', 'error', 20, 128, 191)
    api.recordImageProgress({ type: 'try-playwright:image-progress', version: 1,
      sessionId: 'another-tab', requestId: 'unrelated', phase: 'end', receivedBytes: 900, imageBytes: 1024 })
    await new Promise(resolve => setTimeout(resolve, 250))
    return api.diagnosticReport().image
  })
  expect(result).toMatchObject({ received: 148, covered: 96, total: 1024, requests: 3, active: 0, errors: 1 })
  await expect(page.getByRole('progressbar', { name: 'Image blocks loaded' })).toHaveCount(0)
  await expect(page.getByTestId('image-progress-bytes')).not.toBeVisible()
  await page.getByText('Show timing timeline', { exact: true }).click()
  await expect(page.getByTestId('image-progress-bytes')).toContainText('9.4% of the image')
})

test('boot and Run events retain separate clocks and export structured guest timings without stdout', async ({ page }, testInfo) => {
  await page.evaluate(async () => {
    const api = await import(new URL('/src/execution/browser/diagnostics.ts', location.href).href)
    const sessionId = api.diagnosticReport().sessionId
    const emit = (phase: string, elapsedMs: number, data: object = {}) => window.dispatchEvent(
      new CustomEvent('try-playwright:diagnostic', { detail: { sessionId, runId: 'run-observation', phase, elapsedMs, data } }))
    emit('warm_run_start', 0, { runElapsedMs: 0 })
    emit('program-stage', 100, { label: 'Loading Playwright', stdout: 'private-output-not-exported' })
    emit('program-timing', 350, { label: 'Load Playwright', durationMs: 250 })
    emit('warm_run_end', 500, { success: true, runElapsedMs: 500 })
  })
  await expect(page.getByRole('status')).toHaveText('Run finished')
  await page.getByText('Show timing timeline', { exact: true }).click()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download timings', exact: true }).click()
  const download = await downloadPromise
  const file = testInfo.outputPath('debug-report.json')
  await download.saveAs(file)
  const { readFileSync } = await import('node:fs')
  const text = readFileSync(file, 'utf8'), report = JSON.parse(text)
  expect(report.version).toBe(2)
  expect(report.runId).toBe('run-observation')
  expect(report.rows.some((r: any) => r.scope === 'boot')).toBe(true)
  expect(report.rows.some((r: any) => r.scope === 'run')).toBe(true)
  expect(report.programTimings).toEqual([{ label: 'Load Playwright', durationMs: 250 }])
  expect(report.runMs).toBe(500)
  expect(text).not.toContain('private-output-not-exported')
  const retired = await page.evaluate(async () => {
    const api = await import(new URL('/src/execution/browser/diagnostics.ts', location.href).href)
    const sessionId = api.diagnosticReport().sessionId
    window.dispatchEvent(new CustomEvent('try-playwright:diagnostic', {
      detail: { sessionId, runId: sessionId, phase: 'session-retired', elapsedMs: 8000 },
    }))
    return api.diagnosticReport().rows.at(-1)
  })
  expect(retired.scope).toBe('boot')
  expect(retired.elapsedMs).toBe(8000)
})

test('Reset ignores retired-session image messages and bounds debug history', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const api = await import(new URL('/src/execution/browser/diagnostics.ts', location.href).href)
    const previous = api.diagnosticReport().sessionId
    window.dispatchEvent(new CustomEvent('try-playwright:warm-kernel',
      { detail: { state: 'booting', sessionId: 'new-session' } }))
    api.recordImageProgress({ type: 'try-playwright:image-progress', version: 1,
      sessionId: previous, requestId: 'late', phase: 'end', receivedBytes: 900, imageBytes: 1024 })
    for (let i = 0; i < 160; i++) {
      window.dispatchEvent(new CustomEvent('try-playwright:diagnostic',
        { detail: { sessionId: 'new-session', phase: 'session-sdk-loading', elapsedMs: i } }))
      window.dispatchEvent(new CustomEvent('try-playwright:diagnostic',
        { detail: { sessionId: 'new-session', phase: 'runtime-log', elapsedMs: i, data: { message: `runtime-${i}` } } }))
    }
    await new Promise(resolve => setTimeout(resolve, 250))
    const report = api.diagnosticReport()
    return { image: report.image, rows: report.rows.length, logs: report.logs.length, dropped: report.droppedRows }
  })
  expect(result.image.received).toBe(0)
  expect(result.rows).toBe(120)
  expect(result.logs).toBe(60)
  expect(result.dropped).toBe(40)
})
