import { test, expect, type Page } from '@playwright/test'

const fixtureOutput = 'readiness-fixture-program-output'
const editedCode = 'console.log("the code selected by the user");'

async function openActualApp(page: Page, delayBoot = false) {
  // This is the real entry point, including #app, global theme CSS, controller
  // and runtime. Only the SDK transport is fabricated; no guest is executed.
  await page.addInitScript(() => {
    localStorage.clear()
    ;(window as any).readinessTrace = {
      kernels: 0, readiness: 0, mounts: 0, unmounts: 0, spawns: 0,
      source: '', file: '', args: [] as string[],
    }
  })
  await page.route('**/unkernel/config.json', route => route.fulfill({
    json: { sdk: '/unkernel/readiness-fixture.mjs' },
  }))
  await page.route('**/unkernel/readiness-fixture.mjs', route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      const trace = window.readinessTrace;
      export class FsError extends Error {}
      export class MemoryFs {
        constructor(files) { trace.source = files['run.cjs']; }
        open() { return { getattr: () => ({ size: 0 }) }; }
        create() { return this.open(); }
        mkdir() {}
        setattr() {}
        readdir() { return []; }
      }
      export const checkSupport = async () => ({ ok: true, problems: [] });
      export async function createKernel(options) {
        trace.kernels++;
        if (${delayBoot}) {
          options.onProgress({ stage: 'download', what: 'kernel',
            loaded: 1048576, total: 4194304 });
          await new Promise(resolve => { window.releaseReadinessBoot = resolve; });
        }
        return {
          transport: 'fabricated',
          async exec() { trace.readiness++; return { exitCode: 0 }; },
          async mount() {
            trace.mounts++;
            return { async unmount() { trace.unmounts++; } };
          },
          async spawn(file, args) {
            trace.spawns++; trace.file = file; trace.args = args;
            const stream = text => new ReadableStream({
              start(controller) {
                if (text) controller.enqueue(new TextEncoder().encode(text));
                controller.close();
              },
            });
            return {
              pid: 42, stdin: { async close() {} },
              stdout: stream(${JSON.stringify(fixtureOutput + '\n')}),
              stderr: stream(''),
              ended: Promise.resolve({ type: 'exit', code: 0 }),
            };
          },
          async stop() { return { type: 'exit', code: 0 }; },
        };
      }`,
  }))
  await page.goto('/?execution=unkernel')
  await page.waitForFunction(() => (window as any).monacoEditorModel)
}

test('ready is an actionable idle state, not a partial image download', async ({ page }) => {
  await openActualApp(page)
  const progress = page.getByTestId('execution-progress')
  await expect(progress.getByRole('status')).toHaveText('Ready to run')
  await expect(progress.getByText('Startup is complete. Click Run to execute the code in the editor.', { exact: true })).toBeVisible()
  const run = progress.getByRole('button', { name: 'Run code', exact: true })
  await expect(run).toBeEnabled()

  await page.evaluate(async () => {
    const api = await import(new URL('/src/execution/browser/diagnostics.ts', location.href).href)
    api.recordImageProgress({
      type: 'try-playwright:image-progress', version: 1,
      sessionId: api.diagnosticReport().sessionId, requestId: 'partial-filesystem',
      phase: 'end', receivedBytes: 9227469, rangeStart: 0, rangeEnd: 9227468,
      imageBytes: 213225472,
    })
  })
  await expect.poll(() => page.evaluate(async () => {
    const api = await import(new URL('/src/execution/browser/diagnostics.ts', location.href).href)
    return api.diagnosticReport().image.covered
  })).toBe(9227469)
  await expect(progress.getByRole('progressbar')).toHaveCount(0)
  await expect(progress.getByText(/4\.3%/)).not.toBeVisible()
  await expect(progress.getByText(/Booted in /)).toBeVisible()
  expect(await page.evaluate(() => (window as any).readinessTrace))
    .toMatchObject({ kernels: 1, readiness: 1, spawns: 0, mounts: 0 })

  await progress.getByText('Show timing timeline', { exact: true }).click()
  await expect(progress.getByText('Image data accessed', { exact: true })).toBeVisible()
  await expect(progress.getByText(/4\.3%/)).toBeVisible()
  await expect(progress).toContainText(/not startup progress or download completion/i)

  // The inline action must use the controller's current editor value and its
  // ordinary workspace/spawn/output path, without auto-running at readiness.
  await page.evaluate(code => (window as any).monacoEditorModel.setValue(code), editedCode)
  await run.click()
  const output = page.getByTestId('right-panel')
  await expect(output).toContainText(fixtureOutput)
  await expect(output).toContainText('Playwright version local image')
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeEnabled()
  expect(await page.evaluate(() => (window as any).readinessTrace)).toMatchObject({
    kernels: 1, readiness: 1, mounts: 1, unmounts: 1, spawns: 1,
    source: editedCode, file: 'node', args: ['/work/run.cjs'],
  })
  expect((await output.innerText()).split(fixtureOutput)).toHaveLength(2)
})

test('SDK-reported download progress ends at command readiness and reveals Run code', async ({ page }) => {
  await openActualApp(page, true)
  const progress = page.getByTestId('execution-progress')
  const download = progress.getByRole('progressbar', { name: 'Linux runtime download', exact: true })
  await expect(download).toBeVisible()
  await expect(download).toHaveAttribute('max', '4194304')
  await expect(download).toHaveAttribute('value', '1048576')
  await expect(progress.getByRole('button', { name: 'Run code', exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).readinessTrace))
    .toMatchObject({ kernels: 1, readiness: 0, mounts: 0, spawns: 0 })

  await page.evaluate(() => (window as any).releaseReadinessBoot())
  await expect(progress.getByRole('status')).toHaveText('Ready to run')
  await expect(download).toHaveCount(0)
  await expect(progress.getByRole('button', { name: 'Run code', exact: true })).toBeEnabled()
  expect(await page.evaluate(() => (window as any).readinessTrace))
    .toMatchObject({ kernels: 1, readiness: 1, mounts: 0, spawns: 0 })
})
