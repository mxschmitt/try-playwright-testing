import { test, expect } from '@playwright/test'

test.use({ deviceScaleFactor: 2 })

test('the editor remains visible and stops resizing beside runtime progress', async ({ page }, testInfo) => {
  test.setTimeout(40_000)
  // Exercise the shipped entry point, including theme.css and #app selectors.
  // Only the Linux transport is fabricated; the editor and layout are real.
  await page.route('**/unkernel/config.json', route => route.fulfill({
    json: { sdk: '/unkernel/layout-fixture.mjs' },
  }))
  await page.route('**/unkernel/layout-fixture.mjs', route => route.fulfill({
    contentType: 'text/javascript',
    body: `export const checkSupport=async()=>({ok:true,problems:[]});
      export const createKernel=async()=>({transport:'fixture',exec:async()=>({exitCode:0}),stop:async()=>({code:0})});`,
  }))
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/?execution=unkernel&no-analytics')
  await expect(page.getByRole('status')).toHaveText('Linux is ready')
  await expect(page.locator('.monaco-editor .view-line').first()).toBeVisible()

  const observations = []
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1870, height: 1090 },
    { width: 1024, height: 640 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport)
    for (const expanded of [false, true]) {
      await page.locator('details').first().evaluate((node, open) => {
        ;(node as HTMLDetailsElement).open = open
      }, expanded)
      // Allow the deliberate viewport/disclosure resize to settle.
      await page.waitForTimeout(250)
      const samples = await page.evaluate(async () => {
        const editor = document.querySelector('.monaco-editor') as HTMLElement
        const body = editor.closest('.rs-panel-body') as HTMLElement
        const card = document.querySelector('[data-testid="execution-progress"]')!
        const samples = []
        const frames = innerWidth === 1280 ? 300 : 45
        for (let frame = 0; frame < frames; frame++) {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
          const e = editor.getBoundingClientRect(), b = body.getBoundingClientRect()
          const c = card.getBoundingClientRect()
          samples.push({
            width: e.width, height: e.height, top: e.top, cardHeight: c.height,
            visibleHeight: Math.min(e.bottom, b.bottom) - Math.max(e.top, b.top),
            bodyWidth: body.clientWidth, scrollWidth: body.scrollWidth,
          })
        }
        return samples
      })
      observations.push({ viewport, expanded, samples })
    }
  }
  const { writeFile } = await import('node:fs/promises')
  const samplesPath = testInfo.outputPath('layout-samples.json')
  await writeFile(samplesPath, JSON.stringify(observations, null, 2))
  await testInfo.attach('layout-samples', {
    path: samplesPath, contentType: 'application/json',
  })
  for (const { viewport, expanded, samples } of observations) {
    const description = `${viewport.width}×${viewport.height}, timeline ${expanded ? 'open' : 'closed'}`
    for (const key of ['width', 'height', 'top', 'cardHeight'] as const) {
      const values = samples.map(sample => sample[key])
      expect(Math.max(...values) - Math.min(...values), `${description}: ${key} oscillates`).toBeLessThanOrEqual(1)
    }
    expect(Math.min(...samples.map(sample => sample.visibleHeight)), `${description}: visible editor`).toBeGreaterThanOrEqual(219)
    expect(Math.max(...samples.map(sample => sample.scrollWidth - sample.bodyWidth)), `${description}: horizontal overflow`).toBeLessThanOrEqual(1)
  }
})
