import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {startPerformanceServer} from './server.mjs';
import {qualifyStockCacheReceipt} from './cache-receipt.mjs';

const require = createRequire(new URL('../../frontend/package.json', import.meta.url));
const {chromium} = require('playwright-core');
const expectedPng = '0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5';
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const must = (condition, message) => { if (!condition) throw Error(message); };
const read = file => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return null; } };
const absent = pid => { try { process.kill(pid, 0); return false; } catch (error) { return error.code === 'ESRCH'; } };
const ticks = Number(execFileSync('getconf', ['CLK_TCK'], {encoding: 'utf8'}).trim());
const pageBytes = Number(execFileSync('getconf', ['PAGESIZE'], {encoding: 'utf8'}).trim());

function sampleTree(rootPid, observations, history, started) {
  const queue = [rootPid], seen = new Set();
  let rss = 0, processes = 0;
  while (queue.length && seen.size < 256) {
    const pid = queue.shift();
    if (seen.has(pid)) continue;
    seen.add(pid);
    const raw = read(`/proc/${pid}/stat`);
    if (!raw) continue;
    const fields = raw.slice(raw.lastIndexOf(')') + 2).split(/\s+/);
    const birth = fields[19], cpuTicks = Number(fields[11]) + Number(fields[12]);
    const key = `${pid}:${birth}`;
    history.set(key, Math.max(history.get(key) ?? 0, cpuTicks));
    rss += Number(fields[21]) * pageBytes;
    processes++;
    const children = read(`/proc/${pid}/task/${pid}/children`);
    if (children) queue.push(...children.split(/\s+/).map(Number));
  }
  if (observations.length < 6000) observations.push({
    atMs: performance.now() - started, processes, rssBytes: rss,
    sampledCpuSeconds: [...history.values()].reduce((sum, value) => sum + value, 0) / ticks,
  });
}

/** One independent browser/Linux row; optional second Run retains Linux. */
export async function benchmark(config, arm, out) {
  must(Number.isInteger(arm.runs ?? 2) && (arm.runs ?? 2) >= 1 && (arm.runs ?? 2) <= 10,
    'Use one to ten bounded Runs.');
  must(Number.isInteger(arm.idleAfterRunMs ?? 0) && (arm.idleAfterRunMs ?? 0) >= 0
    && (arm.idleAfterRunMs ?? 0) <= 10000, 'Idle observation must be at most ten seconds per Run.');
  await fsp.mkdir(out);
  const started = performance.now();
  const result = {
    kind: arm.generateCache ? 'guest-cache-preparation-not-timing' : 'browser-local-performance-row',
    arm, startedAt: new Date().toISOString(),
    success: false, browserClosed: false, serverClosed: false, pageErrors: [],
    events: [], navigations: [], runs: [], processSamples: [],
    provenance: {
      controllerSha256: sha256(await fsp.readFile(new URL('./benchmark.mjs', import.meta.url))),
      serverSha256: sha256(await fsp.readFile(new URL('./server.mjs', import.meta.url))),
    },
    host: {
      platform: os.platform(), architecture: os.arch(), cpus: os.cpus().length,
      loadBefore: os.loadavg(), node: process.version,
      allowedCpus: read('/proc/self/status')?.match(/^Cpus_allowed_list:\s*(.*)$/m)?.[1],
      cpuQuotaV2: read('/sys/fs/cgroup/cpu.max'),
      cpuQuotaV1: read('/sys/fs/cgroup/cpu/cpu.cfs_quota_us'),
      accounting: 'Sampled Chrome tree CPU lower bound and incomplete sampled-tree sum RSS. Main-thread children traversal can miss children forked by other threads; RSS includes shared pages. Not USS or a leak test.',
    },
  };
  const save = () => fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  const observe = () => performance.now() - started;
  let server, browser, page, deadline, sampler, cdp, timedOut = false;
  const history = new Map();
  try {
    await Promise.race([(async () => {
      server = await startPerformanceServer({
        distRoot: arm.distRoot ?? config.distRoot,
        sdks: config.sdks, images: config.images, nativeIsolation: arm.nativeIsolation ?? true,
      });
      if (arm.contentEncoding === 'gzip') result.compressionPreparation = await server.prepareCompression();
      result.server = server.setVariant(arm, {browserClosed: true});
      result.serverURL = server.url;
      result.host.loadBeforeLaunch = os.loadavg();
      browser = await chromium.launch({
        executablePath: config.chromeExecutable ?? '/opt/google/chrome/chrome',
        headless: true, chromiumSandbox: true,
        args: ['--disable-dev-shm-usage'], timeout: 30000,
      });
      result.outerBrowser = browser.version();
      cdp = await browser.newBrowserCDPSession();
      result.outerProcess = (await cdp.send('SystemInfo.getProcessInfo')).processInfo.find(p => p.type === 'browser');
      must(result.outerProcess?.id > 0, 'Missing owned browser PID.');
      result.outerAffinity = read(`/proc/${result.outerProcess.id}/status`)?.match(/^Cpus_allowed_list:\s*(.*)$/m)?.[1];
      sampleTree(result.outerProcess.id, result.processSamples, history, started);
      sampler = setInterval(() => sampleTree(result.outerProcess.id, result.processSamples, history, started), 250);
      const context = await browser.newContext({
        viewport: {width: 1500, height: 1100}, deviceScaleFactor: 1,
        colorScheme: 'dark', serviceWorkers: 'allow', acceptDownloads: true,
      });
      page = await context.newPage();
      await page.exposeBinding('__benchmarkEvent', (_, detail) => {
        if (result.events.length < 4096) result.events.push({outerMs: observe(), ...detail});
        else result.eventOverflow = true;
      });
      await page.addInitScript(() => {
        window.__performanceObservation = {events: [], longTasks: [], overflow: false};
        for (const type of ['try-playwright:diagnostic', 'try-playwright:warm-kernel',
          'try-playwright:performance-variant', 'try-playwright:performance-cache']) {
          window.addEventListener(type, event => {
            const value = {type, atPageMs: performance.now(), timeOrigin: performance.timeOrigin, detail: event.detail};
            const state = window.__performanceObservation;
            if (state.events.length < 2048) state.events.push(value); else state.overflow = true;
            // Major lifecycle events only; image streams remain server-side.
            if (event.detail.phase !== 'session_kernel_progress' || event.detail.data?.stage !== 'download')
              void window.__benchmarkEvent(value);
          });
        }
        try {
          new PerformanceObserver(list => {
            for (const entry of list.getEntries())
              if (window.__performanceObservation.longTasks.length < 512)
                window.__performanceObservation.longTasks.push(entry.toJSON());
          }).observe({type: 'longtask', buffered: true});
        } catch {}
      });
      if (arm.transportDiagnostic) {
        result.transportConsole = [];
        page.on('console', message => {
          const value = message.text();
          if (!value.startsWith('[transport]') && !value.startsWith('[preload]')) return;
          if (result.transportConsole.length >= 4096) { result.transportConsoleOverflow = true; return; }
          result.transportConsole.push({outerMs: observe(), type: message.type(), text: value, location: message.location()});
        });
      }
      page.on('pageerror', error => { if (result.pageErrors.length < 64) result.pageErrors.push(String(error)); });
      page.on('framenavigated', frame => {
        if (frame === page.mainFrame() && result.navigations.length < 16)
          result.navigations.push({outerMs: observe(), url: frame.url()});
      });
      result.navigationAtMs = observe();
      await page.goto(server.url, {waitUntil: 'domcontentloaded', timeout: 60000});
      const ready = page.waitForFunction(() =>
        document.querySelector('[data-testid="execution-progress"]')?.dataset.state === 'ready',
      null, {timeout: 120000}).then(() => { result.linuxReadyAtMs = observe(); });
      const editor = page.waitForFunction(() => Boolean(window.monacoEditorModel),
        null, {timeout: 120000}).then(() => { result.editorReadyAtMs = observe(); });
      await Promise.all([ready, editor]);
      result.interactiveReadyAtMs = observe();
      result.environment = await page.evaluate(() => ({
        isolated: crossOriginIsolated, hardwareConcurrency: navigator.hardwareConcurrency,
        controller: navigator.serviceWorker.controller?.scriptURL,
        version: document.querySelector('footer a[title]')?.getAttribute('title'),
      }));
      must(result.environment.isolated, 'Linux lacks isolation.');
      result.sourceSha256 = sha256(Buffer.from(await page.evaluate(() => window.monacoEditorModel.getValue())));
      result.beforeRunsServer = server.snapshot();

      for (let index = 0; index < (arm.runs ?? 2); index++) {
        const before = result.events.length;
        const row = {index, clickAtMs: observe(), samplesBefore: result.processSamples.length};
        result.runs.push(row); save();
        const button = index === 0 ? page.getByRole('button', {name: 'Run code', exact: true})
          : page.getByRole('button', {name: 'Run', exact: true});
        await button.click();
        await page.waitForFunction(() =>
          ['success', 'failed', 'stopped'].includes(document.querySelector('[data-testid="execution-progress"]')?.dataset.state),
        null, {timeout: 180000});
        row.visibleEndAtMs = observe();
        row.events = result.events.slice(before);
        const end = row.events.find(e => e.detail.phase === 'warm_run_end')?.detail;
        const spawn = row.events.find(e => e.detail.phase === 'spawn_ready')?.detail;
        const exit = row.events.find(e => e.detail.phase === 'fixture_exit')?.detail;
        const released = row.events.find(e => e.detail.phase === 'work_unmount_end')?.detail;
        const retained = row.events.find(e => e.detail.phase === 'session_retained')?.detail;
        must(end?.data.success === true && spawn?.data.pid > 0
          && exit?.data.ended.type === 'exit' && exit.data.ended.code === 0
          && released?.data.freshMemoryFsReleased === true && retained,
        'Program exit, workspace release or retained-session witness missing.');
        Object.assign(row, {runId: end.runId, sessionId: end.sessionId, pid: spawn.data.pid,
          runMs: end.data.runElapsedMs, success: true});
        row.timings = row.events.filter(e => e.detail.phase === 'program-timing').map(e => e.detail.data);
        const output = page.getByTestId('right-panel');
        row.output = await output.innerText();
        if (arm.stockCache === true) {
          const descriptor = arm.stockCacheDescriptor === undefined ? undefined
            : config.cacheDescriptors?.[arm.stockCacheDescriptor];
          must(arm.stockCacheDescriptor === undefined || descriptor,
            'The selected cache requires an explicitly staged trusted descriptor.');
          row.cache = qualifyStockCacheReceipt(row.output, descriptor);
        }
        row.nodeUptimeAtEntryMs = Number(row.output.match(/Node uptime:\s*([\d.]+)\s*s/)?.[1]) * 1000;
        must(row.output.includes('It works!') && row.timings.length === 6, 'Default program output/timings missing.');
        const image = output.locator('img');
        await image.waitFor({state: 'visible', timeout: 10000});
        await image.evaluate(img => img.decode());
        row.imageVisibleAtMs = observe();
        const png = await image.evaluate(async img => ({
          width: img.naturalWidth, height: img.naturalHeight,
          bytes: Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer())),
        }));
        const bytes = Buffer.from(png.bytes);
        row.png = {width: png.width, height: png.height, bytes: bytes.length, sha256: sha256(bytes)};
        must(png.width === 1280 && png.height === 720 && row.png.sha256 === expectedPng, 'PNG differs.');
        await fsp.writeFile(path.join(out, `run-${index}.png`), bytes);
        if (arm.generateCache) {
          must(index === 0 && arm.runs === 1, 'Cache preparation requires one bounded Run.');
          const generated = await page.evaluate(() => window.__cacheGeneration);
          const names = ['coreBundle.bin', 'generation-receipt.json', 'metadata.json', 'utilsBundle.bin'];
          must(generated?.kind === 'browser-guest-stock-cache-export-v1'
            && Array.isArray(generated.files) && generated.files.length === 4
            && generated.files.map(file => file.name).sort().join(',') === names.join(','),
          'Expected exactly four fixed generated cache files.');
          const directory = path.join(out, 'generated-cache');
          await fsp.mkdir(directory);
          let total = 0;
          const files = [];
          for (const file of generated.files) {
            must(Number.isInteger(file.bytes) && file.bytes > 0 && file.bytes <= 16 * 1024 * 1024
              && typeof file.base64 === 'string' && file.base64.length <= 24 * 1024 * 1024,
            'Generated cache export exceeds its bound.');
            const payload = Buffer.from(file.base64, 'base64');
            total += payload.length;
            must(total <= 17 * 1024 * 1024 && payload.length === file.bytes
              && sha256(payload) === file.sha256, 'Generated cache export identity differs.');
            await fsp.writeFile(path.join(directory, file.name), payload, {flag: 'wx'});
            files.push({name: file.name, bytes: file.bytes, sha256: file.sha256});
          }
          row.cacheGeneration = {metadata: generated.metadata, receipt: generated.receipt, files, totalBytes: total};
        }
        row.server = server.snapshot();
        row.resultCollectedAtMs = observe(); save();
        if (arm.idleAfterRunMs) {
          sampleTree(result.outerProcess.id, result.processSamples, history, started);
          row.idle = {start: {...result.processSamples.at(-1)}};
          // An intentional, bounded idle measurement; no readiness depends on this delay.
          await page.waitForTimeout(arm.idleAfterRunMs);
          sampleTree(result.outerProcess.id, result.processSamples, history, started);
          row.idle.end = {...result.processSamples.at(-1)};
          row.idle.sampledCpuSeconds = row.idle.end.sampledCpuSeconds - row.idle.start.sampledCpuSeconds;
          row.idle.elapsedMs = row.idle.end.atMs - row.idle.start.atMs;
          save();
        }
      }
      if (result.runs.length > 1)
        must(result.runs[0].sessionId === result.runs[1].sessionId
          && result.runs[0].runId !== result.runs[1].runId
          && result.runs[0].pid !== result.runs[1].pid, 'Linux reuse / fresh Run contract failed.');
      result.browserObservation = await page.evaluate(() => ({
        ...window.__performanceObservation,
        resources: performance.getEntriesByType('resource').map(entry => entry.toJSON()),
        navigation: performance.getEntriesByType('navigation').map(entry => entry.toJSON()),
      }));
      if (arm.selectivePreload) {
        result.preload = result.events.filter(event => event.detail.phase === 'runtime-log')
          .map(event => event.detail.data?.message ?? '')
          .filter(message => message.startsWith('[performance-preload] '))
          .map(message => JSON.parse(message.slice('[performance-preload] '.length)));
        const end = result.preload.find(event => event.phase === 'end');
        const start = result.preload.find(event => event.phase === 'start');
        must(start && end?.success === true && end.errors === 0 && end.completed === start.ranges
          && !result.preload.some(event => ['failure', 'read-error'].includes(event.phase)),
        'Selective preload completion/error witness failed.');
      }
      must(result.pageErrors.length === 0 && !result.eventOverflow
        && !result.browserObservation.overflow && !result.transportConsoleOverflow, 'Observer overflow or page error.');
      must(!server.snapshot().overflow, 'Server observer overflow.');
      await page.screenshot({path: path.join(out, 'complete.png')});
      must(!timedOut, 'Row deadline has already expired.');
      result.success = true;
    })(), new Promise((_, reject) => {
      deadline = setTimeout(() => {
        timedOut = true;
        reject(Error('Fixed 480-second row deadline exceeded.'));
      }, 480000);
    })]);
  } catch (error) {
    result.error = String(error);
    if (page && !page.isClosed()) {
      try {
        result.failureText = (await page.locator('body').innerText({timeout: 2000})).slice(0, 12000);
        await page.screenshot({path: path.join(out, 'failure.png'), timeout: 2000});
      } catch {}
    }
  } finally {
    clearTimeout(deadline); clearInterval(sampler);
    if (result.outerProcess) sampleTree(result.outerProcess.id, result.processSamples, history, started);
    if (browser) {
      let timer;
      try {
        if (cdp) {
          let probeTimer;
          try {
            result.finalProcesses = (await Promise.race([
              cdp.send('SystemInfo.getProcessInfo'),
              new Promise((_, reject) => { probeTimer = setTimeout(() => reject(Error('Final process probe exceeded 2s.')), 2000); }),
            ])).processInfo;
          } catch (error) { result.finalProcessProbeError = String(error); }
          finally { clearTimeout(probeTimer); }
        }
        await Promise.race([browser.close(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('Browser close exceeded 10 seconds.')), 10000);
        })]);
        result.browserClosed = true;
      } catch (error) {
        result.cleanupError = String(error); result.success = false;
        if (result.outerProcess) try { process.kill(result.outerProcess.id, 'SIGTERM'); } catch {}
      } finally { clearTimeout(timer); }
    }
    if (result.outerProcess) {
      result.outerPidAbsent = absent(result.outerProcess.id);
      if (!result.outerPidAbsent) { result.success = false; result.cleanupError = 'Owned browser PID remains.'; }
    }
    if (server) {
      result.http = server.snapshot();
      await server.stop();
      result.serverClosed = true;
    }
    result.host.loadAfter = os.loadavg();
    result.sampledProcessIdentities = [...history.keys()];
    if (timedOut) result.success = false;
    result.metrics = {
      navigationToLinuxReadyMs: result.linuxReadyAtMs - result.navigationAtMs,
      navigationToEditorReadyMs: result.editorReadyAtMs - result.navigationAtMs,
      navigationToInteractiveMs: result.interactiveReadyAtMs - result.navigationAtMs,
      navigationToFirstResultMs: result.runs[0]?.imageVisibleAtMs - result.navigationAtMs,
      peakSumRssBytes: Math.max(0, ...result.processSamples.map(s => s.rssBytes)),
      sampledCpuSeconds: Math.max(0, ...result.processSamples.map(s => s.sampledCpuSeconds)),
    };
    result.finishedAt = new Date().toISOString(); save();
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values} = parseArgs({strict: true, options: {
    config: {type: 'string'}, arm: {type: 'string'}, out: {type: 'string'},
  }});
  must(values.config && values.arm && values.out, 'Supply --config JSON --arm ID --out NEW_DIRECTORY.');
  const config = JSON.parse(await fsp.readFile(values.config, 'utf8'));
  const arm = config.arms.find(entry => entry.id === values.arm);
  must(arm, 'Unknown arm.');
  const result = await benchmark(config, arm, values.out);
  console.log(JSON.stringify({success: result.success, error: result.error, arm: arm.id,
    metrics: result.metrics, runs: result.runs.map(r => ({runMs: r.runMs, timings: r.timings})),
    browserClosed: result.browserClosed, outerPidAbsent: result.outerPidAbsent, serverClosed: result.serverClosed}, null, 2));
  process.exitCode = result.success && result.browserClosed && result.outerPidAbsent && result.serverClosed ? 0 : 1;
}
