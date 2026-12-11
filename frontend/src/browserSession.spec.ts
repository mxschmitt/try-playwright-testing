import { test, expect, type Page } from '@playwright/test'
type Diagnostic = { phase: string; data: Record<string, unknown> }

// These use the exported runtime and its ordinary same-origin SDK config,
// with a fabricated SDK. They create no Linux worker or browser guest.
async function fixture(page: Page, scenario: string, profile?: 'task-preload' | 'task-preload-cache') {
  await page.route('**/unkernel/config.json', route => route.fulfill({
    json: { sdk: '/unkernel/fixture-sdk.mjs', ...(profile ? { performance: {
      profile, imageSha256: 'cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651',
      sdkVersion: '0.3.0-261211-8c60aa6',
    } } : {}) },
  }))
  await page.route('**/unkernel/fixture-sdk.mjs', route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      const scenario = ${JSON.stringify(scenario)};
      window.fixtureTrace = { kernels: 0, stops: 0, spawns: 0 };
      export class FsError extends Error {}
      export class MemoryFs {
        open() { return { getattr: () => ({ size: 0 }) }; }
        create() { return this.open(); }
        mkdir() {}
        setattr() {}
        readdir() { return []; }
      }
      export const checkSupport = async () => ({ ok: true, problems: [] });
      export async function createKernel(options) {
        window.fixtureTrace.kernels++;
        if (scenario.startsWith('profile-')) {
          window.fixtureTrace.cacheTurns = options.distro.cacheTurns ?? null;
          for (let i = 0; i < 65; i++) options.log('ordinary runtime message');
          const emit = value => options.log('[performance-preload] ' + JSON.stringify({
            version: 1, planPhase: 'task', mode: 'background', ...value,
          }));
          emit({ phase: 'start', ranges: 195, coveredBytes: 51118080, parallel: 4,
            imageSha256: 'cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651' });
          emit({ phase: 'end', success: true, completed: 195, errors: 0,
            elapsedMs: 1234, bytesDelta: 51118080, requestsDelta: 20 });
          options.log('[performance-preload] not json');
          emit({ phase: 'end', success: true, completed: -1, errors: 0,
            elapsedMs: 1, bytesDelta: 1, requestsDelta: 1 });
        }
        if (scenario === 'delayed-boot')
          await new Promise(resolve => { window.releaseFixtureKernel = resolve; });
        return {
          transport: 'fabricated',
          async exec() {
            if (scenario === 'boot') throw new Error('fixture readiness failed');
            return { exitCode: 0 };
          },
          async mount() { return { async unmount() {
            if (scenario === 'unmount') throw new Error('fixture unmount failed');
          } }; },
          async spawn() {
            window.fixtureTrace.spawns++;
            const stream = () => new ReadableStream({
              start(controller) {
                if (scenario.startsWith('profile-')) controller.enqueue(new TextEncoder().encode(JSON.stringify({
                  kind: 'pw-cached-data-stats', available: true,
                  loads: ['coreBundle', 'utilsBundle'].map(name => ({
                    file: '/opt/node_modules/playwright-core/lib/' + name + '.js',
                    status: scenario === 'profile-fallback' ? 'fallback' : 'accepted',
                    error: 'untrusted diagnostic text',
                  })),
                }) + '\\n'));
                if (scenario !== 'cancel') controller.close();
              }
            });
            return {
              pid: 7, stdin: { async close() {} }, stdout: stream(), stderr: stream(),
              ended: Promise.resolve({ type: 'exit', code: scenario === 'run' ? 1 : 0 }),
            };
          },
          async stop() {
            window.fixtureTrace.stops++;
            if (scenario.startsWith('profile-')) return { code: 0 };
            throw new Error('fixture stop failed');
          },
        };
      }`,
  }))
  await page.goto('/playwright/gallery/index.html')
  await page.evaluate(async () => {
    (window as any).fixtureDiagnostics = []
    window.addEventListener('try-playwright:diagnostic', (event: Event) =>
      (window as any).fixtureDiagnostics.push((event as CustomEvent).detail));
    (window as any).fixtureApi = await import(new URL('/src/unkernelExecution.ts', location.href).href)
  })
}

for (const [profile, scenario, accepted, fallback] of [
  ['task-preload', 'profile-accepted', 0, 0],
  ['task-preload-cache', 'profile-accepted', 2, 0],
  ['task-preload-cache', 'profile-fallback', 0, 2],
] as const) {
  test(`${profile} emits bounded source diagnostics and ${scenario} preserves session reuse`, async ({ page }) => {
    await fixture(page, scenario, profile)
    const result = await page.evaluate(async () => {
      const api = (window as any).fixtureApi
      const runs = [await api.runLocalCode(''), await api.runLocalCode('')]
      await api.resetLocalKernel()
      return { runs, trace: (window as any).fixtureTrace, diagnostics: (window as any).fixtureDiagnostics as Diagnostic[] }
    })
    expect(result.runs.map(run => run.success)).toEqual([true, true])
    expect(result.trace).toEqual({ kernels: 1, spawns: 2, stops: 1, cacheTurns: true })
    expect(result.diagnostics.find(event => event.phase === 'performance-profile')?.data.profile).toBe(profile)
    expect(result.diagnostics.filter(event => event.phase === 'runtime-log')).toHaveLength(60)
    expect(result.diagnostics.filter(event => event.phase === 'performance-preload').map(event => event.data.phase)).toEqual(['start', 'end'])
    const cache = result.diagnostics.filter(event => event.phase === 'performance-cache')
    expect(cache).toHaveLength(profile === 'task-preload-cache' ? 2 : 0)
    for (const event of cache) expect(event.data).toEqual({
      available: true, accepted, fallback, disabled: 0, expected: 2, source: 'guest cache loader',
    })
  })
}

test('omitting the profile leaves SDK cache policy unchanged', async ({ page }) => {
  await fixture(page, 'profile-accepted')
  const result = await page.evaluate(async () => {
    const api = (window as any).fixtureApi
    const run = await api.runLocalCode('')
    await api.resetLocalKernel()
    return { run, trace: (window as any).fixtureTrace, diagnostics: (window as any).fixtureDiagnostics as Diagnostic[] }
  })
  expect(result.run.success).toBe(true)
  expect(result.trace.cacheTurns).toBeNull()
  expect(result.diagnostics.filter(event => event.phase.startsWith('performance-')).map(event => event.data)).toEqual([{ profile: 'standard' }])
})

async function nextBootIsBlocked(page: Page) {
  return page.evaluate(async () => {
    const api = (window as any).fixtureApi
    const nextRun = await api.runLocalCode('console.log("must not run")')
    let preparationError = ''
    try { await api.prepareLocalKernel('chromium') } catch (error) { preparationError = String(error) }
    return { nextRun, preparationError, trace: (window as any).fixtureTrace }
  })
}

for (const scenario of ['run', 'unmount']) {
  test(`unconfirmed stop after ${scenario} failure blocks every later boot`, async ({ page }) => {
    await fixture(page, scenario)
    const failed = await page.evaluate(() => (window as any).fixtureApi.runLocalCode(''))
    expect(failed.success).toBe(false)
    expect(failed.error).toContain('fixture stop failed')
    const result = await nextBootIsBlocked(page)
    expect(result.nextRun.success).toBe(false)
    expect(result.preparationError).toContain('fixture stop failed')
    expect(result.trace).toEqual({ kernels: 1, stops: 1, spawns: 1 })
  })
}

test('unconfirmed boot cleanup blocks a new worker', async ({ page }) => {
  await fixture(page, 'boot')
  const error = await page.evaluate(async () => {
    try { await (window as any).fixtureApi.prepareLocalKernel('chromium') }
    catch (error) { return String(error) }
  })
  expect(error).toContain('fixture stop failed')
  const result = await nextBootIsBlocked(page)
  expect(result.nextRun.success).toBe(false)
  expect(result.preparationError).toContain('fixture stop failed')
  expect(result.trace).toEqual({ kernels: 1, stops: 1, spawns: 0 })
})

test('unconfirmed Cancel cleanup blocks a new worker', async ({ page }) => {
  await fixture(page, 'cancel')
  await page.evaluate(() => {
    (window as any).fixtureRun = (window as any).fixtureApi.runLocalCode('')
  })
  await page.waitForFunction(() => (window as any).fixtureTrace?.spawns === 1)
  const failed = await page.evaluate(async () => {
    (window as any).fixtureApi.cancelLocalExecution()
    return (window as any).fixtureRun
  })
  expect(failed.success).toBe(false)
  const result = await nextBootIsBlocked(page)
  expect(result.nextRun.success).toBe(false)
  expect(result.preparationError).toContain('fixture stop failed')
  expect(result.trace).toEqual({ kernels: 1, stops: 1, spawns: 1 })
})

test('Reset during delayed boot retains stop failure without waiting for its own barrier', async ({ page }) => {
  await fixture(page, 'delayed-boot')
  await page.evaluate(() => {
    (window as any).fixturePreparation = (window as any).fixtureApi.prepareLocalKernel('chromium')
      .then(() => '', (error: unknown) => String(error))
  })
  await page.waitForFunction(() => typeof (window as any).releaseFixtureKernel === 'function')
  const resetError = await page.evaluate(async () => {
    const reset = (window as any).fixtureApi.resetLocalKernel()
      .then(() => '', (error: unknown) => String(error))
    ;(window as any).releaseFixtureKernel()
    return reset
  })
  expect(resetError).toContain('fixture stop failed')
  const result = await nextBootIsBlocked(page)
  expect(result.nextRun.success).toBe(false)
  expect(result.preparationError).toContain('fixture stop failed')
  expect(result.trace).toEqual({ kernels: 1, stops: 1, spawns: 0 })
})
