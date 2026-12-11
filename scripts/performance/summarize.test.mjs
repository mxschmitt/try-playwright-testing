import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeResult, csvRows, formatCsv} from './summarize.mjs';

const event = (phase, atPageMs, data, runId = 's') => ({
  type: 'try-playwright:diagnostic', atPageMs, timeOrigin: 100000,
  detail: {phase, sessionId: 's', runId, elapsedMs: atPageMs, data},
});

test('overlapping download/compile windows and guest timers remain separate', () => {
  const events = [
    event('session-sdk-loading', 10), event('session-sdk-loaded', 20),
    event('session_kernel_progress', 30, {stage: 'compile'}),
    event('session_kernel_progress', 35, {stage: 'download', what: 'kernel', loaded: 0, total: 100}),
    event('session_kernel_progress', 50, {stage: 'download', what: 'kernel', loaded: 100, total: 100, done: true}),
    event('session_kernel_progress', 80, {stage: 'compiled', ms: 50}),
    event('session_kernel_progress', 85, {stage: 'start'}),
    event('session_kernel_created', 90), event('session-ready', 100, {preparationMs: 88}),
  ];
  const result = summarizeResult({
    finishedAt: '2026-12-11T00:00:01Z', success: true, arm: {id: 'fixed'},
    navigationAtMs: 100, linuxReadyAtMs: 200, editorReadyAtMs: 150, interactiveReadyAtMs: 200,
    browserObservation: {events},
    runs: [{index: 0, clickAtMs: 250, visibleEndAtMs: 350, imageVisibleAtMs: 400,
      resultCollectedAtMs: 410, runMs: 88, success: true,
      timings: [{label: 'Load Playwright', durationMs: 30}, {label: 'Launch Chromium', durationMs: 60}]}],
    processSamples: [{atMs: 0, sampledCpuSeconds: 2, rssBytes: 100},
      {atMs: 250, sampledCpuSeconds: 5, rssBytes: 250}, {atMs: 500, sampledCpuSeconds: 7, rssBytes: 200}],
    browserClosed: true, outerPidAbsent: true, serverClosed: true,
    provenance: {controllerSha256: 'controller-as-run', serverSha256: 'server-as-run'},
  }, {inputSha256: 'receipt', helperSha256: 'summary'});
  assert.equal(result.boot.sdkImportObservedMs, 10);
  assert.equal(result.boot.kernelCompileWindowMs, 50);
  assert.equal(result.boot.downloads[0].observedMs, 15);
  assert.equal(result.boot.preparationReportedMs, 88);
  assert.equal(result.outer.navigationToFirstStatusObservedMs, 250);
  assert.equal(result.outer.navigationToFirstDecodedPngObservedMs, 300);
  assert.equal(result.runs[0].clickToDecodedPngObservedMs, 150);
  assert.equal(result.runs[0].pageReportedRunMs, 88);
  assert.deepEqual(result.runs[0].guestTimings.map(row => row.durationMs), [30, 60]);
  assert.equal(result.resources.sampledCpuSeconds, 7);
  assert.equal(result.resources.peakSumRssBytes, 250);
  assert.equal(result.source.controllerSha256, 'controller-as-run');
  assert.equal(result.source.serverSha256, 'server-as-run');
  assert.equal(result.cleanup.allRecordedChecksPassed, true);
});

test('failed pre-Run attempts preserve nulls instead of zero-valued derived defaults', () => {
  const result = summarizeResult({success: false, error: 'compile failed',
    finishedAt: '2026-12-11T00:00:01Z',
    metrics: {navigationToLinuxReadyMs: 0, peakSumRssBytes: 0, sampledCpuSeconds: 0},
    runs: [], processSamples: []});
  assert.equal(result.outcome, 'failed');
  assert.equal(result.error, 'compile failed');
  assert.equal(result.outer.navigationToLinuxReadyMs, null);
  assert.equal(result.resources.peakSumRssBytes, null);
  assert.equal(result.resources.sampledCpuSeconds, null);
  assert.equal(result.boot.sdkImportObservedMs, null);
  assert.equal(result.http, null);
  assert.equal(result.cleanup.allRecordedChecksPassed, null);
  const rows = csvRows([result]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].run_index, undefined);
});

test('partial receipts and HTTP prefixes are retained with incomplete accounting', () => {
  const result = summarizeResult({success: false, arm: {id: 'still-running'}, runs: [{
    index: 0, clickAtMs: 100,
    server: {rows: [{urlClass: 'image', method: 'GET', status: 206, bodyBytes: 12,
      complete: false, contentEncoding: 'identity'}], overflow: false, active: 1, inflight: 1,
    totals: {requests: 1, bodyBytes: 12}},
  }]});
  assert.equal(result.outcome, 'incomplete');
  assert.equal(result.runs[0].success, null);
  assert.equal(result.runs[0].guestTimings, null);
  assert.equal(result.runs[0].clickToDecodedPngObservedMs, null);
  assert.equal(result.http.source, 'latest-retained-intermediate-server-snapshot');
  assert.equal(result.http.byClass.image.bodyBytes, 12);
  assert.equal(result.http.finalizedWithoutLoss, false);
  assert.equal(result.http.byClass.image.incomplete, 1);
  assert.equal(result.http.ambiguousBodyBytes, null);
});

test('server image/static/other bytes stay separate and overflow is never hidden', () => {
  const result = summarizeResult({http: {rows: [
    {urlClass: 'image', status: 206, bodyBytes: 100, complete: true, contentEncoding: 'identity'},
    {urlClass: 'sdk', status: 200, bodyBytes: 20, complete: true, contentEncoding: 'gzip'},
    {urlClass: 'frontend', status: 200, bodyBytes: 10, complete: true, contentEncoding: 'gzip'},
    {urlClass: 'unknown', status: 404, bodyBytes: 3, complete: true},
  ], overflow: false, active: 0, inflight: 0, totals: {requests: 4, bodyBytes: 133}}});
  assert.equal(result.http.byClass.image.bodyBytes, 100);
  assert.equal(result.http.byClass.static.bodyBytes, 30);
  assert.equal(result.http.byClass.other.bodyBytes, 3);
  assert.equal(result.http.byClass.other.errors, 1);
  assert.equal(result.http.totalBodyBytes, 133);
  assert.equal(result.http.byClass.static.contentEncodings.gzip.bodyBytes, 30);
  const overflow = summarizeResult({http: {rows: [], overflow: true, active: 0, inflight: 0,
    totals: {requests: 100, bodyBytes: 999}}});
  assert.equal(overflow.http.byClass.image, null);
  assert.equal(overflow.http.classAccountingComplete, false);
  assert.equal(overflow.http.totalBodyBytes, 999);
});

test('cross-navigation clocks and missing download starts do not manufacture durations', () => {
  const start = event('session-sdk-loading', 100);
  const end = event('session-sdk-loaded', 200);
  end.timeOrigin = 200000;
  const result = summarizeResult({browserObservation: {events: [start, end,
    event('session_kernel_progress', 110, {stage: 'download', what: 'kernel', loaded: 50}),
    event('session_kernel_progress', 150, {stage: 'download', what: 'kernel', loaded: 100, done: true}),
  ]}});
  assert.equal(result.boot.sdkImportObservedMs, null);
  assert.equal(result.boot.downloads[0].complete, true);
  assert.equal(result.boot.downloads[0].startObserved, false);
  assert.equal(result.boot.downloads[0].observedMs, null);
});

test('CSV quotes failures and leaves unknown values empty without dropping failed rows', () => {
  const summary = summarizeResult({finishedAt: '2026-12-11T00:00:01Z', success: false,
    error: 'failed, with "detail"\nnext line', runs: []});
  const csv = formatCsv(csvRows([summary]));
  assert.match(csv, /"failed, with ""detail""\nnext line"/);
  assert.doesNotMatch(csv, /undefined|NaN/);
  assert.match(csv, /failed,true/);
});

test('an incomplete download and retry remain separate, with unknown compressed total preserved', () => {
  const result = summarizeResult({browserObservation: {events: [
    event('session_kernel_progress', 10, {stage: 'download', what: 'kernel', loaded: 0, total: 0}),
    event('session_kernel_progress', 20, {stage: 'download', what: 'kernel', loaded: 50, total: 0}),
    event('session_kernel_progress', 40, {stage: 'download', what: 'kernel', loaded: 0, total: 0}),
    event('session_kernel_progress', 70, {stage: 'download', what: 'kernel', loaded: 100, total: 0, done: true}),
  ]}});
  assert.equal(result.boot.downloads.length, 2);
  assert.equal(result.boot.downloads[0].observedMs, null);
  assert.equal(result.boot.downloads[0].complete, false);
  assert.equal(result.boot.downloads[1].observedMs, 30);
  assert.equal(result.boot.downloads[1].totalBytes, null);
  assert.equal(result.boot.downloads[1].totalBytesReported, 0);
  assert.equal(csvRows([result])[0].kernel_download_ms, null);
});

test('timing eligibility requires final success, no errors and all cleanup witnesses', () => {
  const clean = {kind: 'browser-local-performance-row', finishedAt: '2026-12-11T00:00:01Z',
    success: true, browserClosed: true, outerPidAbsent: true, serverClosed: true, arm: {id: 'fixed'}};
  const eligible = summarizeResult(clean);
  assert.equal(eligible.kind, clean.kind);
  assert.equal(eligible.timingEligible, true);
  assert.deepEqual(eligible.timingExclusionReasons, []);
  for (const patch of [
    {finishedAt: undefined}, {finishedAt: 'invalid'}, {success: false}, {success: null},
    {error: 'failed'}, {error: ''}, {cleanupError: 'stop failed'},
    {browserClosed: false}, {outerPidAbsent: undefined}, {serverClosed: null},
    {arm: {id: 'fixed', generateCache: true}},
  ]) {
    const summary = summarizeResult({...clean, ...patch});
    assert.equal(summary.timingEligible, false, JSON.stringify(patch));
    assert.ok(summary.timingExclusionReasons.length > 0);
  }
  assert.equal(summarizeResult({...clean, error: null, cleanupError: null}).timingEligible, true);
});

test('successful cache preparation remains retained and excluded; payloads never enter summaries', () => {
  const result = summarizeResult({kind: 'guest-cache-preparation-not-timing',
    arm: {id: 'generation', generateCache: true}, success: true, finishedAt: '2026-12-11T00:00:01Z',
    browserClosed: true, outerPidAbsent: true, serverClosed: true, runs: [{index: 0, success: true,
      cacheGeneration: {
        metadata: {identity: {node: '20.19.2', cachedDataVersionTag: 123, base64: 'SECRET-NESTED'}},
        receipt: {kind: 'generation', generatorSha256: 'generator', payloadBase64: 'SECRET-RECEIPT'},
        files: [{name: 'core.bin', bytes: 42, sha256: 'file-pin', base64: 'SECRET-FILE', payload: 'SECRET-PAYLOAD'}],
        totalBytes: 42, base64: 'SECRET-TOP', unexpected: 'SECRET-EXTRA',
      },
    }]});
  assert.equal(result.kind, 'guest-cache-preparation-not-timing');
  assert.equal(result.outcome, 'passed');
  assert.equal(result.timingEligible, false);
  assert.match(result.timingExclusionReasons.join(' '), /preparation/);
  assert.equal(result.runs.length, 1);
  assert.equal(result.runs[0].cacheGeneration.metadata.identity.cachedDataVersionTag, 123);
  assert.deepEqual(result.runs[0].cacheGeneration.files, [{name: 'core.bin', bytes: 42, sha256: 'file-pin'}]);
  assert.equal(result.runs[0].cacheGeneration.receipt.generatorSha256, 'generator');
  assert.equal(result.runs[0].cacheGeneration.totalBytes, 42);
  assert.doesNotMatch(JSON.stringify(result), /SECRET-/);
  const csv = csvRows([result]);
  assert.equal(csv.length, 1);
  assert.equal(csv[0].timing_eligible, false);
  assert.equal(csv[0].run_cache_generation_bytes, 42);
  assert.equal(summarizeResult({kind: 'guest-cache-preparation-not-timing', success: true,
    finishedAt: '2026-12-11T00:00:01Z', browserClosed: true, outerPidAbsent: true, serverClosed: true}).timingEligible, false);
});

test('cache acceptance, exact identity and unsummed phase statistics survive', () => {
  const qualification = {kind: 'qualified-stock-cache-acceptance-v1', accepted: true, stats: {
    identity: {node: '20.19.2', v8: 'v8-pin', arch: 'arm64', wrapperSha256: 'wrapper'},
    available: true, loads: [
      {file: 'core.js', status: 'accepted', readAndGuardMs: 3, compileMs: 4, evaluateMs: 50},
      {file: 'utils.js', status: 'accepted', readAndGuardMs: 2, compileMs: 3, evaluateMs: 20},
    ],
  }};
  const result = summarizeResult({runs: [{index: 0, cache: qualification}]});
  assert.deepEqual(result.runs[0].cache, qualification);
  assert.equal(result.runs[0].cache.stats.loads[0].evaluateMs, 50);
  assert.equal(result.runs[0].cache.stats.loads[1].evaluateMs, 20);
  assert.equal(csvRows([result])[0].run_cache_accepted, true);
  assert.deepEqual(JSON.parse(csvRows([result])[0].run_cache_identity_json), qualification.stats.identity);
  assert.deepEqual(JSON.parse(csvRows([result])[0].run_cache_phase_stats_json), qualification.stats.loads);
  assert.equal(summarizeResult({runs: [{cache: {accepted: false}}]}).runs[0].cache.accepted, false);
});

test('idle endpoint deltas retain reported observations and signed RSS changes', () => {
  const idle = {start: {atMs: 10, sampledCpuSeconds: 7, rssBytes: 200, processes: 5},
    end: {atMs: 510, sampledCpuSeconds: 7.25, rssBytes: 150, processes: 4},
    elapsedMs: 999, sampledCpuSeconds: 0.2};
  const result = summarizeResult({runs: [{idle}]});
  assert.deepEqual(result.runs[0].idle.start, idle.start);
  assert.deepEqual(result.runs[0].idle.end, idle.end);
  assert.equal(result.runs[0].idle.elapsedMs, 999);
  assert.equal(result.runs[0].idle.sampledCpuSeconds, 0.2);
  assert.deepEqual(result.runs[0].idle.observedDeltas,
    {elapsedMs: 500, sampledCpuSeconds: 0.25, sumRssBytes: -50, processes: -1});
  const partial = summarizeResult({runs: [{idle: {start: idle.start}}]}).runs[0].idle;
  assert.deepEqual(partial.observedDeltas, {elapsedMs: null, sampledCpuSeconds: null, sumRssBytes: null, processes: null});
});


test('successful diagnostic tasks retain outcomes but never qualify as timing rows', () => {
  const clean = {success: true, finishedAt: '2026-12-11T22:00:00Z',
    browserClosed: true, serverClosed: true, outerPidAbsent: true,
    runs: [{index: 0, success: true, runMs: 20000}]};
  for (const field of ['transportDiagnostic', 'demandDiagnostic']) {
    const summary = summarizeResult({...clean, arm: {[field]: true}});
    assert.equal(summary.outcome, 'passed');
    assert.equal(summary.runs[0].success, true);
    assert.equal(summary.timingEligible, false);
    assert.deepEqual(summary.timingExclusionReasons, ['instrumented diagnostic is excluded from timing']);
    assert.equal(csvRows([summary])[0].timing_eligible, false);
    assert.equal(summarizeResult({...clean, arm: {[field]: false}}).timingEligible, true);
  }
});
