import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {fileURLToPath, pathToFileURL} from 'node:url';

const finite = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const flag = value => typeof value === 'boolean' ? value : null;
const difference = (end, start) => finite(end) !== null && finite(start) !== null && end >= start ? end - start : null;
const change = (end, start) => finite(end) !== null && finite(start) !== null ? end - start : null;
const maximum = values => {
  const present = values.map(finite).filter(value => value !== null);
  return present.length ? Math.max(...present) : null;
};
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const eventKey = event => JSON.stringify([event.type, event.timeOrigin, event.atPageMs,
  event.detail?.phase, event.detail?.state, event.detail?.data?.stage, event.detail?.data?.loaded]);

function combinedEvents(result) {
  const exposed = Array.isArray(result.events) ? result.events : [];
  const page = result.browserObservation?.events;
  if (!Array.isArray(page) || !page.length) return {source: 'controller-bound-events', events: exposed};
  const outer = new Map(exposed.map(event => [eventKey(event), event.outerMs]));
  return {source: 'retained-page-events-with-controller-bindings', events: page.map(event => ({
    ...event, outerMs: finite(outer.get(eventKey(event))),
  }))};
}

// A duration stays within one page or diagnostic clock; never join wall/guest clocks.
function span(start, end) {
  if (!start || !end) return null;
  if (finite(start.atPageMs) !== null && finite(end.atPageMs) !== null)
    return finite(start.timeOrigin) !== null && start.timeOrigin === end.timeOrigin
      ? difference(end.atPageMs, start.atPageMs) : null;
  if (start.detail?.sessionId && start.detail.sessionId === end.detail?.sessionId
    && start.detail.runId === end.detail.runId)
    return difference(end.detail.elapsedMs, start.detail.elapsedMs);
  return null;
}

function bootSummary(result) {
  const combined = combinedEvents(result), all = combined.events;
  const first = phase => all.find(event => event.detail?.phase === phase);
  const progress = stage => all.filter(event => event.detail?.phase === 'session_kernel_progress'
    && event.detail?.data?.stage === stage);
  const start = first('session-config-loading'), sdk = first('session-sdk-loading');
  const loaded = first('session-sdk-loaded'), created = first('session_kernel_created');
  const ready = first('session-ready'), compile = progress('compile')[0], compiled = progress('compiled')[0];
  const instantiate = progress('instantiate')[0], boot = progress('start')[0];
  const downloads = [];
  const groups = new Map();
  for (const event of progress('download')) {
    const data = event.detail.data;
    const key = JSON.stringify([event.timeOrigin, event.detail.sessionId, data.what, data.url]);
    let group = groups.get(key);
    if (!group || data.loaded === 0) {
      group = {first: event, end: null, last: event};
      groups.set(key, group); downloads.push(group);
    }
    group.last = event;
    if (data.done === true) group.end = event;
  }
  return {
    eventSource: combined.source,
    eventOverflow: Boolean(result.eventOverflow || result.browserObservation?.overflow),
    sessionId: ready?.detail?.sessionId ?? created?.detail?.sessionId ?? null,
    configObservedMs: span(start, first('session-boot-start')),
    sdkImportObservedMs: span(sdk, loaded),
    kernelCompileWindowMs: span(compile, compiled),
    kernelCompileReportedMs: finite(compiled?.detail?.data?.ms),
    instantiateObservedMs: span(instantiate, boot),
    kernelStartToCreatedMs: span(boot, created),
    kernelCreatedToCommandReadyMs: span(created, ready),
    preparationReportedMs: finite(ready?.detail?.data?.preparationMs),
    downloads: downloads.map(group => ({
      what: group.first.detail.data.what ?? null,
      observedMs: group.first.detail.data.loaded === 0 ? span(group.first, group.end) : null,
      startObserved: group.first.detail.data.loaded === 0,
      complete: Boolean(group.end),
      loadedBytes: finite(group.last.detail.data.loaded),
      totalBytes: finite(group.last.detail.data.total) > 0 ? group.last.detail.data.total : null,
      totalBytesReported: finite(group.last.detail.data.total),
      firstAtPageMs: finite(group.first.atPageMs),
      endAtPageMs: finite(group.end?.atPageMs),
    })),
    phaseEvents: all.filter(event => {
      const phase = event.detail?.phase;
      if (phase === 'session_kernel_progress')
        return event.detail.data?.stage !== 'download' || event.detail.data?.loaded === 0 || event.detail.data?.done === true;
      return ['session-config-loading', 'session-boot-start', 'session-sdk-loading',
        'session-sdk-loaded', 'image-observer', 'session_kernel_created', 'session-ready'].includes(phase);
    }).map(event => ({
      phase: event.detail.phase, stage: event.detail.data?.stage ?? null,
      atPageMs: finite(event.atPageMs), timeOrigin: finite(event.timeOrigin),
      controllerObservedAtMs: finite(event.outerMs), diagnosticElapsedMs: finite(event.detail.elapsedMs),
      what: event.detail.data?.what ?? null, loadedBytes: finite(event.detail.data?.loaded),
      totalBytes: finite(event.detail.data?.total), done: flag(event.detail.data?.done),
      compileReportedMs: event.detail.data?.stage === 'compiled' ? finite(event.detail.data?.ms) : null,
    })),
    accounting: 'Page-observed SDK import/compile/download windows can overlap. Compile window may include streaming download. Do not sum these intervals.',
    downloadByteAccounting: 'SDK progress bytes can be decoded browser bytes; they are separate from encoded server writes. A reported total0 means unknown, not an empty file.',
  };
}

function httpSummary(result) {
  const fallback = [...(result.runs ?? [])].reverse().find(run => run.server)?.server ?? result.beforeRunsServer;
  const snapshot = result.http ?? fallback;
  if (!snapshot || !Array.isArray(snapshot.rows)) return null;
  const classes = {};
  for (const row of snapshot.rows) {
    const bucket = row.urlClass === 'image' ? 'image'
      : ['document', 'frontend', 'sdk', 'config', 'wrapper'].includes(row.urlClass) ? 'static' : 'other';
    const group = classes[bucket] ??= {requests: 0, bodyBytes: 0, missingByteCounts: 0,
      complete: 0, incomplete: 0, errors: 0, contentEncodings: {}};
    group.requests++;
    if (finite(row.bodyBytes) === null) group.missingByteCounts++;
    else group.bodyBytes += row.bodyBytes;
    if (row.complete === true) group.complete++; else group.incomplete++;
    if (row.error || (finite(row.status) !== null && row.status >= 400)) group.errors++;
    const encoding = row.contentEncoding ?? 'unrecorded';
    const encoded = group.contentEncodings[encoding] ??= {requests: 0, bodyBytes: 0, missingByteCounts: 0};
    encoded.requests++;
    if (finite(row.bodyBytes) === null) encoded.missingByteCounts++; else encoded.bodyBytes += row.bodyBytes;
  }
  for (const group of Object.values(classes)) {
    if (group.missingByteCounts) group.bodyBytes = null;
    for (const encoding of Object.values(group.contentEncodings))
      if (encoding.missingByteCounts) encoding.bodyBytes = null;
  }
  for (const name of ['image', 'static', 'other']) {
    if (!(name in classes)) classes[name] = snapshot.overflow ? null
      : {requests: 0, bodyBytes: 0, missingByteCounts: 0, complete: 0, incomplete: 0, errors: 0, contentEncodings: {}};
  }
  const final = Boolean(result.http);
  return {
    source: final ? 'final-controller-server-snapshot' : 'latest-retained-intermediate-server-snapshot',
    final, overflow: flag(snapshot.overflow), active: finite(snapshot.active), inflight: finite(snapshot.inflight),
    finalizedWithoutLoss: final && snapshot.overflow === false && snapshot.active === 0 && snapshot.inflight === 0
      && snapshot.rows.every(row => row.complete === true && !row.error),
    requestCount: finite(snapshot.totals?.requests),
    totalBodyBytes: finite(snapshot.totals?.bodyBytes),
    attemptedBodyBytes: finite(snapshot.totals?.attemptedBodyBytes),
    ambiguousBodyBytes: finite(snapshot.totals?.ambiguousBodyBytes),
    byClass: classes,
    classAccountingComplete: snapshot.overflow === false
      && snapshot.rows.every(row => finite(row.bodyBytes) !== null),
    accounting: 'Confirmed server writable-callback body bytes, encoded where recorded. Static includes document/frontend/SDK/config/wrapper. Not TCP traffic, browser receipt or useful guest bytes. Intermediate/active/overflowed snapshots remain partial.',
  };
}

function resources(samples) {
  const rows = Array.isArray(samples) ? samples : [];
  const gaps = rows.slice(1).map((row, index) => difference(row.atMs, rows[index].atMs));
  return {
    samples: rows.length,
    firstSampleAtMs: finite(rows[0]?.atMs),
    lastSampleAtMs: finite(rows.at(-1)?.atMs),
    sampledWindowMs: rows.length > 1 ? difference(rows.at(-1).atMs, rows[0].atMs) : null,
    maximumSampleGapMs: maximum(gaps),
    peakSumRssBytes: maximum(rows.map(row => row.rssBytes)),
    sampledCpuSeconds: maximum(rows.map(row => row.sampledCpuSeconds)),
    accounting: 'Incomplete sampled Chrome tree: main-thread-child traversal can miss children forked by other threads and short-lived processes. CPU is a lower bound; cumulative CPU is a maximum, not a sum. Sum RSS double-counts shared pages. This is not USS or a leak test.',
  };
}

// Cache reports are metadata. Keep identities and phase stats, never export
// cached-data payloads that might be present in a preparation receipt.
function cacheMetadata(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(cacheMetadata);
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/base64/i.test(key) && !/^payload$/i.test(key))
    .map(([key, entry]) => [key, cacheMetadata(entry)]));
}

function cacheGenerationSummary(value) {
  if (!value || typeof value !== 'object') return null;
  const pinFields = ['name', 'path', 'bytes', 'sha256', 'dataBytes', 'dataSha256', 'sourceSha256'];
  return {
    metadata: value.metadata === undefined ? null : cacheMetadata(value.metadata),
    receipt: value.receipt === undefined ? null : cacheMetadata(value.receipt),
    files: Array.isArray(value.files) ? value.files.map(file => Object.fromEntries(
      pinFields.filter(key => Object.hasOwn(file, key)).map(key => [key, cacheMetadata(file[key])]),
    )) : null,
    totalBytes: finite(value.totalBytes),
  };
}

function idleSummary(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    ...cacheMetadata(value),
    observedDeltas: {
      elapsedMs: difference(value.end?.atMs, value.start?.atMs),
      sampledCpuSeconds: difference(value.end?.sampledCpuSeconds, value.start?.sampledCpuSeconds),
      sumRssBytes: change(value.end?.rssBytes, value.start?.rssBytes),
      processes: change(value.end?.processes, value.start?.processes),
    },
    accounting: 'Deltas use the recorded idle endpoints; reported deltas are retained separately. CPU sampling can miss processes, and sum-RSS changes include shared pages/GC. This is not a leak test.',
  };
}

function runSummary(row) {
  const events = Array.isArray(row.events) ? row.events : [];
  const first = phase => events.find(event => event.detail?.phase === phase);
  const stages = events.filter(event => event.detail?.phase === 'program-stage');
  const exit = first('fixture_exit')?.detail?.data?.ended;
  const end = first('warm_run_end')?.detail;
  return {
    index: row.index ?? null, success: flag(row.success), runId: row.runId ?? end?.runId ?? null,
    sessionId: row.sessionId ?? end?.sessionId ?? null, pid: finite(row.pid),
    clickToStatusObservedMs: difference(row.visibleEndAtMs, row.clickAtMs),
    clickToDecodedPngObservedMs: difference(row.imageVisibleAtMs, row.clickAtMs),
    clickToCollectedObservedMs: difference(row.resultCollectedAtMs, row.clickAtMs),
    pageReportedRunMs: finite(row.runMs) ?? finite(end?.data?.runElapsedMs),
    nodeUptimeAtEntryReportedMs: finite(row.nodeUptimeAtEntryMs),
    guestExit: exit ? {type: exit.type ?? null, code: finite(exit.code)} : null,
    guestTimings: Array.isArray(row.timings) ? row.timings.map(timing => ({
      label: typeof timing.label === 'string' ? timing.label : null, durationMs: finite(timing.durationMs),
    })) : null,
    pageObservedIntervals: {
      workMountMs: span(first('work_mount_start'), first('control_mount_ready')),
      spawnAcknowledgementMs: span(first('spawn_request'), first('spawn_ready')),
      spawnReadyToExitMs: span(first('spawn_ready'), first('fixture_exit')),
      exitToRunEndMs: span(first('fixture_exit'), first('warm_run_end')),
    },
    pageObservedProgramStages: stages.map((event, index) => ({
      label: event.detail.data?.label ?? null, diagnosticElapsedMs: finite(event.detail.elapsedMs),
      untilNextStageOrExitMs: span(event, stages[index + 1] ?? first('fixture_exit')),
    })),
    png: row.png ? {width: finite(row.png.width), height: finite(row.png.height),
      bytes: finite(row.png.bytes), sha256: row.png.sha256 ?? null} : null,
    cache: row.cache === undefined ? null : cacheMetadata(row.cache),
    cacheGeneration: cacheGenerationSummary(row.cacheGeneration),
    idle: idleSummary(row.idle),
    accounting: 'Click/status/decoded-PNG/collection are controller observations. Console.time, Node uptime and cache phase statistics are guest-reported. Page stage intervals include output delivery. Do not sum across clocks or add nested program/cache intervals to totals.',
  };
}

export function summarizeResult(result, {inputPath = null, inputSha256 = null, helperSha256 = null} = {}) {
  const finalized = typeof result.finishedAt === 'string' && Number.isFinite(Date.parse(result.finishedAt));
  const success = flag(result.success);
  const cleanup = {browserClosed: flag(result.browserClosed), outerPidAbsent: flag(result.outerPidAbsent),
    serverClosed: flag(result.serverClosed), error: result.cleanupError ?? null};
  const checks = [cleanup.browserClosed, cleanup.outerPidAbsent, cleanup.serverClosed];
  cleanup.allRecordedChecksPassed = checks.every(value => value === true) ? true : checks.some(value => value === false) ? false : null;
  const timingExclusionReasons = [];
  if (!finalized) timingExclusionReasons.push('not finalized');
  if (success !== true) timingExclusionReasons.push('success is not true');
  if (result.error !== undefined && result.error !== null) timingExclusionReasons.push('error recorded');
  if (result.cleanupError !== undefined && result.cleanupError !== null) timingExclusionReasons.push('cleanup error recorded');
  if (cleanup.allRecordedChecksPassed !== true) timingExclusionReasons.push('cleanup checks are not all true');
  if (result.arm?.generateCache || result.kind === 'guest-cache-preparation-not-timing')
    timingExclusionReasons.push('cache generation is preparation, not timing');
  if (result.arm?.transportDiagnostic === true || result.arm?.demandDiagnostic === true)
    timingExclusionReasons.push('instrumented diagnostic is excluded from timing');
  const first = result.runs?.[0];
  const metadata = result.server ?? result.http?.metadata;
  return {
    inputPath, inputSha256, kind: result.kind ?? null,
    finalized, outcome: !finalized ? 'incomplete' : success === true ? 'passed' : success === false ? 'failed' : 'unknown',
    timingEligible: timingExclusionReasons.length === 0, timingExclusionReasons,
    success, error: result.error ?? null, startedAt: result.startedAt ?? null, finishedAt: result.finishedAt ?? null,
    arm: result.arm ?? null,
    source: {
      controllerSha256: result.provenance?.controllerSha256 ?? null,
      serverSha256: result.provenance?.serverSha256 ?? null,
      summarizerSha256: helperSha256,
      frontendCommit: result.environment?.version ?? null,
      snippetSha256: result.sourceSha256 ?? null,
      imageSha256: metadata?.imageMetadata?.sha256 ?? null,
      sdkVersion: metadata?.sdkMetadata?.version ?? null,
      sdkSourceRevision: metadata?.sdkMetadata?.sourceRevision ?? null,
    },
    outer: {
      navigationToLinuxReadyMs: difference(result.linuxReadyAtMs, result.navigationAtMs),
      navigationToEditorReadyMs: difference(result.editorReadyAtMs, result.navigationAtMs),
      navigationToInteractiveMs: difference(result.interactiveReadyAtMs, result.navigationAtMs),
      navigationToFirstStatusObservedMs: difference(first?.visibleEndAtMs, result.navigationAtMs),
      navigationToFirstDecodedPngObservedMs: difference(first?.imageVisibleAtMs, result.navigationAtMs),
      navigationToFirstCollectedObservedMs: difference(first?.resultCollectedAtMs, result.navigationAtMs),
    },
    boot: bootSummary(result), runs: (result.runs ?? []).map(runSummary),
    http: httpSummary(result), resources: resources(result.processSamples), cleanup,
    observedPageErrors: Array.isArray(result.pageErrors) ? result.pageErrors.length : null,
    outerBrowser: result.outerBrowser ?? null,
    host: {platform: result.host?.platform ?? null, architecture: result.host?.architecture ?? null,
      node: result.host?.node ?? null, allowedCpus: result.outerAffinity ?? result.host?.allowedCpus ?? null,
      loadBeforeLaunch: result.host?.loadBeforeLaunch ?? null, loadAfter: result.host?.loadAfter ?? null},
    compressionPreparation: result.compressionPreparation ?? metadata?.compressionPreparation ?? null,
  };
}

const guestColumns = [
  ['guest_load_playwright_ms', 'Load Playwright'], ['guest_launch_chromium_ms', 'Launch Chromium'],
  ['guest_create_page_ms', 'Create page'], ['guest_content_click_ms', 'Page content and click'],
  ['guest_screenshot_ms', 'Take screenshot'], ['guest_close_chromium_ms', 'Close Chromium'],
];
export function csvRows(attempts) {
  return attempts.flatMap(attempt => (attempt.runs.length ? attempt.runs : [null]).map(run => ({
    input_path: attempt.inputPath, arm: attempt.arm?.id, sdk: attempt.arm?.sdk, image: attempt.arm?.image,
    kind: attempt.kind, outcome: attempt.outcome, finalized: attempt.finalized, error: attempt.error,
    timing_eligible: attempt.timingEligible, timing_exclusion_reasons: attempt.timingExclusionReasons.join('; '),
    nav_linux_ready_ms: attempt.outer.navigationToLinuxReadyMs,
    nav_editor_ready_ms: attempt.outer.navigationToEditorReadyMs,
    nav_interactive_ms: attempt.outer.navigationToInteractiveMs,
    nav_first_status_ms: attempt.outer.navigationToFirstStatusObservedMs,
    nav_first_decoded_png_ms: attempt.outer.navigationToFirstDecodedPngObservedMs,
    sdk_import_ms: attempt.boot.sdkImportObservedMs,
    kernel_download_ms: attempt.boot.downloads.filter(download => download.what === 'kernel').length === 1
      ? attempt.boot.downloads.find(download => download.what === 'kernel').observedMs : null,
    kernel_compile_window_ms: attempt.boot.kernelCompileWindowMs,
    kernel_compile_reported_ms: attempt.boot.kernelCompileReportedMs,
    kernel_start_to_created_ms: attempt.boot.kernelStartToCreatedMs,
    kernel_created_to_ready_ms: attempt.boot.kernelCreatedToCommandReadyMs,
    run_index: run?.index, run_success: run?.success,
    run_click_to_status_ms: run?.clickToStatusObservedMs,
    run_click_to_decoded_png_ms: run?.clickToDecodedPngObservedMs,
    run_page_reported_ms: run?.pageReportedRunMs,
    ...Object.fromEntries(guestColumns.map(([key, label]) => [key, run?.guestTimings?.find(timing => timing.label === label)?.durationMs])),
    run_cache_accepted: flag(run?.cache?.accepted),
    run_cache_identity_json: run?.cache?.stats?.identity ? JSON.stringify(run.cache.stats.identity) : null,
    run_cache_phase_stats_json: run?.cache?.stats?.loads ? JSON.stringify(run.cache.stats.loads) : null,
    run_cache_generation_bytes: run?.cacheGeneration?.totalBytes,
    run_idle_elapsed_ms: run?.idle?.observedDeltas.elapsedMs,
    run_idle_sampled_cpu_seconds: run?.idle?.observedDeltas.sampledCpuSeconds,
    run_idle_sum_rss_delta_bytes: run?.idle?.observedDeltas.sumRssBytes,
    attempt_image_body_bytes: attempt.http?.byClass.image?.bodyBytes,
    attempt_static_body_bytes: attempt.http?.byClass.static?.bodyBytes,
    attempt_other_body_bytes: attempt.http?.byClass.other?.bodyBytes,
    attempt_request_count: attempt.http?.requestCount,
    attempt_http_final_complete: attempt.http?.finalizedWithoutLoss,
    attempt_peak_sum_rss_bytes: attempt.resources.peakSumRssBytes,
    attempt_sampled_cpu_seconds: attempt.resources.sampledCpuSeconds,
    browser_closed: attempt.cleanup.browserClosed, outer_pid_absent: attempt.cleanup.outerPidAbsent,
    server_closed: attempt.cleanup.serverClosed, cleanup_error: attempt.cleanup.error,
    controller_sha256: attempt.source.controllerSha256, server_sha256: attempt.source.serverSha256,
    frontend_commit: attempt.source.frontendCommit, snippet_sha256: attempt.source.snippetSha256,
    image_sha256: attempt.source.imageSha256, receipt_sha256: attempt.inputSha256,
    summarizer_sha256: attempt.source.summarizerSha256,
  })));
}

export function formatCsv(rows) {
  const columns = Object.keys(rows[0] ?? {});
  const cell = value => {
    if (value === null || value === undefined) return '';
    const text = typeof value === 'number' ? String(Number(value.toFixed(3))) : String(value);
    return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  };
  return columns.join(',') + '\n' + rows.map(row => columns.map(key => cell(row[key])).join(',')).join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values, positionals} = parseArgs({strict: true, allowPositionals: true,
    options: {json: {type: 'string'}, csv: {type: 'string'}}});
  if (!values.json || !values.csv || !positionals.length || positionals.length > 256)
    throw Error('Supply --json NEW_SUMMARY.json --csv NEW_SUMMARY.csv RESULT_JSON [...] (at most256 inputs).');
  if (path.resolve(values.json) === path.resolve(values.csv) || fs.existsSync(values.json) || fs.existsSync(values.csv))
    throw Error('Both summary output files must be new and distinct.');
  const helperSha256 = sha256(fs.readFileSync(fileURLToPath(import.meta.url)));
  const attempts = positionals.map(inputPath => {
    const stat = fs.statSync(inputPath);
    if (stat.size > 32 * 1024 * 1024) throw Error('Input exceeds the32MiB receipt bound: ' + inputPath);
    const bytes = fs.readFileSync(inputPath);
    return summarizeResult(JSON.parse(bytes), {inputPath, inputSha256: sha256(bytes), helperSha256});
  });
  const report = {kind: 'browser-local-performance-receipt-summary', version: 1,
    generatedAt: new Date().toISOString(), summarizerSha256: helperSha256, attempts,
    csvAccounting: 'One row per Run; a pre-Run failure/incomplete attempt gets one row. attempt_* fields repeat across its Runs and must not be summed.',
    timingAccounting: 'Outer/controller observations, page SDK windows and guest timers stay separate. No nested-window sum or causal component attribution.',
    timingEligibilityAccounting: 'Only finalized success without error/cleanupError and with all recorded cleanup checks true is eligible. Cache-generation preparations remain retained and excluded.',
  };
  fs.writeFileSync(values.json, JSON.stringify(report, null, 2) + '\n', {flag: 'wx'});
  fs.writeFileSync(values.csv, formatCsv(csvRows(attempts)), {flag: 'wx'});
  console.log(JSON.stringify({json: values.json, csv: values.csv, attempts: attempts.length,
    outcomes: attempts.map(attempt => ({arm: attempt.arm?.id, outcome: attempt.outcome}))}, null, 2));
}
