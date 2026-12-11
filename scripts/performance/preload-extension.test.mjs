import test from 'node:test';
import assert from 'node:assert/strict';
import {createHotPlan, validateHotPlan, warmHttpBase} from './preload-extension.mjs';

const size = 8 * 262144;
function receipt() {
  return {success: true, browserClosed: true, serverClosed: true, arm: {id: 'control'},
    events: [{type: 'try-playwright:warm-kernel', detail: {state: 'ready', completedRuns: 0,
      at: '2026-12-11T12:00:01.000Z'}}],
    runs: [{events: [{detail: {phase: 'warm_run_end', data: {success: true},
      at: '2026-12-11T12:00:02.000Z'}}]}],
    http: {overflow: false, active: 0, inflight: 0,
      metadata: {imageMetadata: {bytes: size, sha256: 'a'.repeat(64)}},
      rows: [row(0, 262143, 0), row(262144, 524287, 200), row(262144, 524287, 300),
        row(1048576, 1310719, 1200), row(1572864, 1835007, 2200)]}};
}
function row(start, end, elapsed) {
  return {urlClass: 'image', method: 'GET', status: 206, complete: true,
    startedAt: '2026-12-11T12:00:00.000Z', endMs: elapsed + 10,
    range: `bytes=${start}-${end}`, bodyBytes: end - start + 1, ambiguousBodyBytes: 0};
}
const plan = phase => createHotPlan(receipt(), Buffer.from('fabricated-control'), {phase});

test('boot plan excludes later ranges, deduplicates and accounts requested bodies separately', () => {
  const result = plan('boot');
  assert.deepEqual(result.ranges, [{start: 0, end: 524287}]);
  assert.equal(result.coveredBytes, 524288);
  assert.equal(result.responseBytes, 3 * 262144);
  assert.equal(result.completedResponses, 3);
});

test('task plan stops at first successful Run and preserves image-bound chunk alignment', () => {
  const result = plan('task');
  assert.deepEqual(result.ranges, [{start: 0, end: 524287}, {start: 1048576, end: 1310719}]);
  assert.equal(result.chunks, 3);
  assert.equal(result.coveredBytes, 786432);
});

test('incomplete ledgers and inconsistent completed responses cannot become hot plans', () => {
  const bad = receipt(); bad.http.overflow = true;
  assert.throws(() => createHotPlan(bad, Buffer.from('bad')), /complete and closed/);
  bad.http.overflow = false; bad.http.rows[0].bodyBytes--;
  assert.throws(() => createHotPlan(bad, Buffer.from('bad')), /Inconsistent/);
});

test('plan rejects overlap, out of bounds and understated accounting', () => {
  const valid = plan('task');
  assert.throws(() => validateHotPlan({...valid, ranges: [...valid.ranges, valid.ranges[0]]}), /overlapping/);
  assert.throws(() => validateHotPlan({...valid, ranges: [{start: size, end: size + 262143}]}), /inside/);
  assert.throws(() => validateHotPlan({...valid, coveredBytes: 1}), /accounting/);
});

test('warming reads the real supplied base with bounded concurrency and observable completion', async () => {
  const logs = [], calls = [];
  let active = 0, maximum = 0;
  const p = plan('task');
  const base = {size, chunkSize: p.chunkSize, stats: {bytes: 0, requests: 0}, log: value => logs.push(value),
    async read(off, len) {
      calls.push([off, len]); active++; maximum = Math.max(maximum, active);
      await new Promise(resolve => setImmediate(resolve));
      active--; this.stats.bytes += len; this.stats.requests++;
      return new Uint8Array(len);
    }};
  await warmHttpBase(base, p, {mode: 'background', parallel: 2});
  assert.equal(maximum, 2);
  assert.deepEqual(calls, p.ranges.map(range => [range.start, range.end - range.start + 1]));
  const end = JSON.parse(logs.at(-1).slice('[performance-preload] '.length));
  assert.equal(end.success, true); assert.equal(end.completed, p.ranges.length);
  assert.equal(end.bytesDelta, p.coveredBytes); assert.equal(end.requestsDelta, p.ranges.length);
});

test('warming exposes failed reads and refuses a wrong worker chunk size', async () => {
  const logs = [], p = plan('task');
  const base = {size, chunkSize: p.chunkSize, stats: {bytes: 0, requests: 0},
    log: value => logs.push(value), read: async () => { throw Error('fabricated I/O failure'); }};
  await assert.rejects(warmHttpBase(base, p, {mode: 'wait', parallel: 2}), /failed reads/);
  assert(logs.some(value => value.includes('"success":false')));
  base.chunkSize = 1048576;
  await assert.rejects(warmHttpBase(base, p, {mode: 'wait', parallel: 2}), /differs/);
});
