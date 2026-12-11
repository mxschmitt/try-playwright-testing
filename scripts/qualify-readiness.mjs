import fs from 'node:fs';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {parseArgs} from 'node:util';

const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const {chromium} = require('playwright-core');
const {values} = parseArgs({
  strict: true,
  options: {url: {type: 'string'}, out: {type: 'string'}, 'expected-commit': {type: 'string'}},
});
if (!values.url || !values.out || !/^[0-9a-f]{40}$/.test(values['expected-commit'] ?? ''))
  throw Error('Supply --url HTTPS_PAGES_URL --out NEW_RECEIPT_DIRECTORY --expected-commit FULL_LOWERCASE_SHA');
const target = new URL(values.url);
if (target.protocol !== 'https:' || target.username || target.password)
  throw Error('Use the actual HTTPS deployment without URL credentials.');
const expectedCommit = values['expected-commit'];
const out = values.out;
fs.mkdirSync(out); // An attempt must never overwrite a previous receipt.

const expectedPngSha256 = '0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5';
const expectedProgramTimings = ['Load Playwright', 'Launch Chromium', 'Create page',
  'Page content and click', 'Take screenshot', 'Close Chromium'];
const imageBytes = 213225472;
const deadlineMs = 163000; // Leaves time for failure capture and bounded cleanup.
const result = {
  kind: 'github-pages-ready-to-run-qualification',
  url: target.href,
  expectedCommit,
  startedAt: new Date().toISOString(),
  success: false,
  browserClosed: false,
  requests: [],
  pageErrors: [],
  layoutChecks: [],
};
const save = () => fs.writeFileSync(out + '/result.json', JSON.stringify(result, null, 2) + '\n');
const must = (condition, message) => { if (!condition) throw Error(message); };
let browser, page, deadlineTimer;

try {
  await Promise.race([(async () => {
    browser = await chromium.launch({
      executablePath: process.env.CHROME_EXECUTABLE || undefined,
      headless: true,
      chromiumSandbox: true,
      args: ['--disable-dev-shm-usage'],
      timeout: 30000,
    });
    result.outerBrowser = browser.version();
    const cdp = await browser.newBrowserCDPSession();
    result.outerProcess = (await cdp.send('SystemInfo.getProcessInfo')).processInfo.find(process => process.type === 'browser');
    await cdp.detach();
    must(result.outerProcess?.id > 0, 'Owned outer browser PID was not identified.');
    const context = await browser.newContext({
      viewport: {width: 1280, height: 720},
      deviceScaleFactor: 2,
      colorScheme: 'dark',
      serviceWorkers: 'allow',
      acceptDownloads: true,
    });
    page = await context.newPage();
    page.on('pageerror', error => {
      if (result.pageErrors.length < 64) result.pageErrors.push(String(error));
      else result.pageErrorOverflow = true;
    });
    page.on('request', request => {
      if (result.requests.length >= 4096) { result.requestOverflow = true; return; }
      const url = new URL(request.url());
      const http = url.protocol === 'https:' || url.protocol === 'http:';
      result.requests.push({url: http ? url.origin + url.pathname : url.protocol + '[local-resource]',
        pathname: http ? url.pathname : null, method: request.method(), range: request.headers().range});
    });
    result.mainNavigations = [];
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame() && result.mainNavigations.length < 16)
        result.mainNavigations.push({url: frame.url(), at: new Date().toISOString()});
    });
    await page.addInitScript(() => {
      window.__readinessQualification = {events: [], images: [], eventOverflow: false, imageOverflow: false};
      for (const name of ['try-playwright:diagnostic', 'try-playwright:warm-kernel']) {
        window.addEventListener(name, event => {
          const observation = window.__readinessQualification;
          if (observation.events.length >= 2048) { observation.eventOverflow = true; return; }
          observation.events.push({type: name, atPageMs: performance.now(), detail: event.detail});
        });
      }
      navigator.serviceWorker?.addEventListener('message', event => {
        if (event.data?.type !== 'try-playwright:image-progress') return;
        const observation = window.__readinessQualification;
        if (observation.images.length >= 4096) { observation.imageOverflow = true; return; }
        observation.images.push(event.data);
      });
    });

    result.navigationStartedAt = new Date().toISOString();
    await page.goto(target.href, {waitUntil: 'domcontentloaded', timeout: 45000});
    await page.waitForFunction(expected => crossOriginIsolated
      && window.monacoEditorModel
      && document.querySelector('[data-testid="execution-progress"]')?.dataset.state === 'ready'
      && window.__readinessQualification.events.some(event => event.detail.phase === 'session-ready')
      && new URL(navigator.serviceWorker.controller.scriptURL).searchParams.get('v') === expected
      && document.querySelector('footer a[title]')?.getAttribute('title') === expected,
    expectedCommit, {timeout: 90000});
    result.deployment = await page.evaluate(() => ({
      controllerURL: navigator.serviceWorker.controller.scriptURL,
      footerCommit: document.querySelector('footer a[title]').getAttribute('title'),
      crossOriginIsolated,
      devicePixelRatio,
      theme: document.documentElement.dataset.theme,
    }));
    const controller = new URL(result.deployment.controllerURL);
    const expectedController = new URL('coi-serviceworker.js', target);
    must(controller.origin === expectedController.origin && controller.pathname === expectedController.pathname
      && controller.searchParams.get('v') === expectedCommit, 'Wrong deployed service worker source.');
    must(result.deployment.footerCommit === expectedCommit, 'Wrong deployed frontend source.');
    must(result.deployment.theme === 'dark' && result.deployment.devicePixelRatio === 2, 'Fresh dark DPR2 environment not applied.');

    const card = page.getByTestId('execution-progress');
    const details = card.locator(':scope > details');
    const inlineRun = card.getByRole('button', {name: 'Run code', exact: true});
    const events = () => page.evaluate(() => window.__readinessQualification.events);
    async function readySnapshot() {
      return {
        at: new Date().toISOString(),
        mode: await card.getAttribute('data-state'),
        headline: await card.getByRole('status').innerText(),
        visibleText: await card.innerText(),
        detailsOpen: await details.evaluate(node => node.open),
        visibleProgressbars: await card.getByRole('progressbar').count(),
        imageCoverageVisible: await card.getByTestId('image-progress-bytes').isVisible(),
        runCodeEnabled: await inlineRun.isEnabled(),
        promptVisible: await card.getByText('Startup is complete. Click Run to execute the code in the editor.', {exact: true}).isVisible(),
      };
    }
    function assertReady(snapshot) {
      must(snapshot.mode === 'ready' && snapshot.headline === 'Ready to run', 'Readiness headline is missing.');
      must(snapshot.promptVisible && snapshot.runCodeEnabled, 'Ready prompt or enabled inline Run code is missing.');
      must(!snapshot.detailsOpen && snapshot.visibleProgressbars === 0 && !snapshot.imageCoverageVisible,
        'Closed ready view exposes an image progressbar or image coverage.');
      must(!/\b\d+(?:\.\d+)?\s*%/.test(snapshot.visibleText), 'Closed ready view contains an image percentage.');
      must(snapshot.visibleText.includes('No programs run yet'), 'Ready view does not distinguish waiting for the first program.');
    }
    result.ready = await readySnapshot();
    assertReady(result.ready);
    const idleEventStart = (await events()).length;
    result.idle = {startedAt: new Date().toISOString(), durationMs: 2500, samples: []};
    for (let sample = 0; sample < 5; sample++) {
      await page.waitForTimeout(500);
      const snapshot = await readySnapshot();
      result.idle.samples.push(snapshot);
      assertReady(snapshot);
    }
    result.idle.events = (await events()).slice(idleEventStart);
    result.idle.programSpawnEvents = result.idle.events.filter(event => ['spawn_request', 'spawn_ready'].includes(event.detail.phase));
    result.idle.runStartEvents = result.idle.events.filter(event => event.detail.phase === 'warm_run_start');
    must(result.idle.programSpawnEvents.length === 0 && result.idle.runStartEvents.length === 0,
      'A program started while the ready page was idle.');
    result.idle.finishedAt = new Date().toISOString();
    result.bootImageObservations = await page.evaluate(() => window.__readinessQualification.images);
    must(result.bootImageObservations.some(message => message.receivedBytes > 0), 'No live boot image reads observed.');
    await page.screenshot({path: out + '/ready-desktop.png'});

    async function exportReport(label) {
      await details.evaluate(node => { node.open = true; });
      const note = 'Image coverage is not startup progress or download completion.';
      must((await details.innerText()).includes(note), 'Expanded details do not explain image coverage.');
      const pending = page.waitForEvent('download', {timeout: 7000});
      // Export without scrolling the surrounding status panel away from its headline.
      await card.getByRole('button', {name: 'Download timings', exact: true}).evaluate(button => button.click());
      const download = await pending;
      await download.saveAs(out + '/' + label + '.json');
      const report = JSON.parse(fs.readFileSync(out + '/' + label + '.json', 'utf8'));
      await details.evaluate(node => { node.open = false; });
      must(report.version === 2 && report.image.available === true && report.image.total === imageBytes,
        label + ': real per-session image observer/export is unavailable.');
      must(report.image.covered > 0 && report.image.errors === 0 && !report.image.limited,
        label + ': image observation is empty, errored or limited.');
      return report;
    }
    result.bootReport = await exportReport('boot-report');
    must(result.bootReport.mode === 'ready' && result.bootReport.runs === 0 && !result.bootReport.runId,
      'Boot report incorrectly claims that a program has run.');
    must(result.bootReport.image.covered < result.bootReport.image.total, 'Expected lazy boot reads instead accessed the entire image.');
    save();

    async function layoutCheck(label, viewport, expanded) {
      await page.setViewportSize(viewport);
      await details.evaluate((node, open) => { node.open = open; }, expanded);
      await page.waitForTimeout(250);
      const samples = await page.evaluate(async () => {
        const samples = [], started = performance.now();
        do {
          await new Promise(resolve => requestAnimationFrame(resolve));
          const editor = document.querySelector('.monaco-editor');
          const rect = editor.getBoundingClientRect();
          let top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
          for (let ancestor = editor.parentElement; ancestor; ancestor = ancestor.parentElement) {
            if (/^(auto|scroll|hidden|clip)$/.test(getComputedStyle(ancestor).overflowY)) {
              const clipTop = ancestor.getBoundingClientRect().top + ancestor.clientTop;
              top = Math.max(top, clipTop);
              bottom = Math.min(bottom, clipTop + ancestor.clientHeight);
            }
          }
          const line = editor.querySelector('.view-line');
          samples.push({atPageMs: performance.now(), width: rect.width, height: rect.height, top: rect.top,
            visibleHeight: Math.max(0, bottom - top), fontSize: line ? getComputedStyle(line).fontSize : null,
            visibleLines: editor.querySelector('.view-lines')?.children.length ?? 0,
            pageWidth: innerWidth, pageScrollWidth: document.documentElement.scrollWidth});
        } while (performance.now() - started < 650);
        return samples;
      });
      result.layoutChecks.push({label, viewport, expanded, samples});
      must(samples.every(sample => sample.visibleHeight >= 219 && sample.fontSize && sample.visibleLines > 0),
        label + ': editor is clipped or text is absent.');
      for (const key of ['width', 'height', 'top']) {
        const values = samples.map(sample => sample[key]);
        must(Math.max(...values) - Math.min(...values) <= 1, label + ': editor ' + key + ' oscillates.');
      }
      must(new Set(samples.map(sample => sample.fontSize)).size === 1, label + ': editor font changes.');
      must(samples.every(sample => sample.pageScrollWidth <= sample.pageWidth), label + ': page overflows horizontally.');
      await page.screenshot({path: out + '/layout-' + label + '.png', fullPage: viewport.width < 600});
      save();
    }
    await layoutCheck('desktop-closed', {width: 1280, height: 720}, false);
    await layoutCheck('desktop-open', {width: 1280, height: 720}, true);
    await layoutCheck('mobile-closed', {width: 390, height: 844}, false);
    await layoutCheck('mobile-open', {width: 390, height: 844}, true);
    await page.setViewportSize({width: 1280, height: 720});
    await details.evaluate(node => { node.open = false; });
    await page.waitForTimeout(250);
    assertReady(await readySnapshot());

    const beforeRun = (await events()).length;
    result.run = {trigger: 'inline Run code button', startedAt: new Date().toISOString()};
    result.defaultSourceSha256 = crypto.createHash('sha256').update(await page.evaluate(() => window.monacoEditorModel.getValue())).digest('hex');
    await inlineRun.click();
    await page.waitForFunction(index => window.__readinessQualification.events.slice(index)
      .some(event => event.detail.phase === 'warm_run_end'), beforeRun, {timeout: 75000});
    result.run.events = (await events()).slice(beforeRun);
    const end = result.run.events.find(event => event.detail.phase === 'warm_run_end')?.detail;
    const spawn = result.run.events.find(event => event.detail.phase === 'spawn_ready')?.detail;
    const exit = result.run.events.find(event => event.detail.phase === 'fixture_exit')?.detail;
    must(end?.data.success === true, 'Default program did not finish successfully.');
    must(Number.isSafeInteger(spawn?.data.pid) && spawn.data.pid > 0, 'Actual guest program PID is missing.');
    must(exit?.data.ended.type === 'exit' && exit.data.ended.code === 0, 'Actual guest program did not exit zero.');
    must(result.run.events.filter(event => event.detail.phase === 'warm_run_start').length === 1
      && result.run.events.filter(event => event.detail.phase === 'spawn_ready').length === 1,
    'The inline action did not execute exactly one program.');
    must(result.run.events.some(event => event.detail.phase === 'program-stage' && event.detail.data.label === 'Loading Playwright')
      && result.run.events.some(event => event.detail.phase === 'work_unmount_end'), 'Live program stages or working-folder cleanup are missing.');
    result.run.sessionId = end.sessionId;
    result.run.runId = end.runId;
    result.run.pid = spawn.data.pid;
    result.run.finishedAt = new Date().toISOString();
    const output = page.getByTestId('right-panel');
    result.run.output = await output.innerText();
    for (const marker of ['Program entered; Node uptime:', 'Load Playwright:', 'Launch Chromium:', 'Create page:',
      'Page content and click:', 'Take screenshot:', 'Close Chromium:', 'It works!'])
      must(result.run.output.includes(marker), 'Default output is missing ' + marker);

    const image = output.locator('img');
    await image.waitFor({state: 'visible', timeout: 7000});
    const png = await image.evaluate(async element => ({
      src: element.src, width: element.naturalWidth, height: element.naturalHeight,
      bytes: Array.from(new Uint8Array(await (await fetch(element.src)).arrayBuffer())),
    }));
    const bytes = Buffer.from(png.bytes);
    result.run.png = {width: png.width, height: png.height, bytes: bytes.length,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex')};
    must(png.src.startsWith('blob:') && png.width === 1280 && png.height === 720
      && result.run.png.sha256 === expectedPngSha256, 'Actual guest screenshot differs from the known default PNG.');
    fs.writeFileSync(out + '/guest-default.png', bytes);
    result.runReport = await exportReport('run-report');
    must(result.runReport.mode === 'success' && result.runReport.runs === 1
      && result.runReport.sessionId === result.bootReport.sessionId
      && result.runReport.runId === result.run.runId, 'Exported boot/Run identities or completed-run count differ.');
    must(result.runReport.image.covered > result.bootReport.image.covered, 'Image coverage did not advance during the program.');
    must(result.runReport.programTimings.length === 6
      && result.runReport.programTimings.every((timing, index) => timing.label === expectedProgramTimings[index]
        && Number.isFinite(timing.durationMs) && timing.durationMs >= 0),
    'Six actual guest program timings are missing.');
    must(result.runReport.rows.some(row => row.scope === 'boot') && result.runReport.rows.some(row => row.scope === 'run'),
      'Export did not retain separate boot and Run clocks.');
    await page.screenshot({path: out + '/run-complete.png'});
    result.observations = await page.evaluate(() => window.__readinessQualification);
    const sessions = new Set(result.observations.events.map(event => event.detail.sessionId).filter(Boolean));
    must(result.observations.images.every(message => sessions.has(message.sessionId)), 'Image event belonged to another session.');
    must(!result.observations.eventOverflow && !result.observations.imageOverflow && !result.requestOverflow
      && !result.pageErrorOverflow, 'Bounded observation overflowed.');
    must(result.pageErrors.length === 0, 'Frontend page error occurred.');
    must(!result.requests.some(request => ['/api/', '/service/', '/file-uploads/']
      .some(prefix => request.pathname?.includes(prefix))), 'Local execution made an execution API request.');
    result.success = true;
  })(), new Promise((_, reject) => {
    deadlineTimer = setTimeout(() => reject(Error('Fixed ' + deadlineMs + 'ms observation deadline exceeded.')), deadlineMs);
  })]);
} catch (error) {
  result.error = String(error);
  if (page && !page.isClosed()) {
    let captureTimer;
    try {
      await Promise.race([(async () => {
        result.failureSnapshot = await page.evaluate(() => ({
          url: location.href, controller: navigator.serviceWorker.controller?.scriptURL,
          progress: document.querySelector('[data-testid="execution-progress"]')?.textContent,
          observation: window.__readinessQualification,
        }));
        await page.screenshot({path: out + '/failure.png', timeout: 1500});
      })(), new Promise((_, reject) => {
        captureTimer = setTimeout(() => reject(Error('Failure capture exceeded 2 seconds.')), 2000);
      })]);
    } catch {} finally { clearTimeout(captureTimer); }
  }
} finally {
  clearTimeout(deadlineTimer);
  if (browser) {
    let closeTimer;
    try {
      await Promise.race([browser.close(), new Promise((_, reject) => {
        closeTimer = setTimeout(() => reject(Error('Browser close exceeded 10 seconds.')), 10000);
      })]);
      result.browserClosed = true;
    } catch (error) {
      result.cleanupError = String(error);
      result.success = false;
      if (result.outerProcess) {
        try { process.kill(result.outerProcess.id, 'SIGTERM'); result.forcedBrowserTermination = true; } catch {}
      }
    } finally { clearTimeout(closeTimer); }
  }
  if (result.outerProcess) {
    const absent = () => {
      try { process.kill(result.outerProcess.id, 0); return false; }
      catch (error) { return error.code === 'ESRCH'; }
    };
    for (let attempt = 0; attempt < 10 && !absent(); attempt++)
      await new Promise(resolve => setTimeout(resolve, 50));
    result.outerPidAbsent = absent();
    if (!result.outerPidAbsent) { result.success = false; result.cleanupError = 'Owned outer browser PID is still present.'; }
  }
  result.finishedAt = new Date().toISOString();
  save();
  console.log(JSON.stringify({success: result.success, error: result.error, browserClosed: result.browserClosed,
    outerPidAbsent: result.outerPidAbsent, expectedCommit, idleProgramSpawns: result.idle?.programSpawnEvents?.length,
    bootImage: result.bootReport?.image, runImage: result.runReport?.image, png: result.run?.png, out}, null, 2));
  process.exitCode = result.success && result.browserClosed && result.outerPidAbsent ? 0 : 1;
}
