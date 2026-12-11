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
