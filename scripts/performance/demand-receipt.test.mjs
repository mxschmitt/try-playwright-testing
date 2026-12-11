import test from 'node:test';
import assert from 'node:assert/strict';
import {qualifyDemandEvents, qualifyDemandReceipt, createDemandHotPlan} from './demand-receipt.mjs';

const imageSha256 = 'a'.repeat(64), imageBytes = 5 * 262144 - 10, granularity = 262144;
const options = {imageSha256, imageBytes, granularity};
const event = (record, outerMs) => ({outerMs, detail: {phase: 'runtime-log',
  at: new Date(Date.UTC(2026, 11, 11, 12) + outerMs).toISOString(),
  data: {message: '[performance-demand] ' + JSON.stringify({version: 1, ...record})}}});
function journal() {
  return [event({phase: 'start', ...options, intervalMs: 200, maxSnapshots: 512}, 0),
    event({phase: 'snapshot', sequence: 1, imageBytes, granularity, elapsedMs: 200,
      reads: 2, requestedBytes: 400, uniqueChunks: 1, coveredBytes: granularity,
      bitmapBase64: 'BA==', invalidReads: 0, counterOverflow: false}, 200),
    event({phase: 'snapshot', sequence: 2, imageBytes, granularity, elapsedMs: 400,
      reads: 3, requestedBytes: 500, uniqueChunks: 3, coveredBytes: 3 * granularity - 10,
      bitmapBase64: 'FQ==', invalidReads: 0, counterOverflow: false}, 400)];
}
function change(events, index, update) {
  const record = JSON.parse(events[index].detail.data.message.slice('[performance-demand] '.length));
  events[index] = event({...record, ...update}, events[index].outerMs); return events;
}

test('qualifies cumulative union and deterministic first-snapshot chunk priority', () => {
  const result = qualifyDemandEvents(journal(), options);
  assert.deepEqual(result.union.firstObservedChunkOrder, [2, 0, 4]);
  assert.equal(result.union.chunks, 3); assert.equal(result.union.coveredBytes, 3 * granularity - 10);
  assert.equal(result.snapshots, 2);
});

test('missing sequence or regressing clocks/counters cannot qualify', () => {
  assert.throws(() => qualifyDemandEvents(change(journal(), 2, {sequence: 3}), options), /contiguous/);
  assert.throws(() => qualifyDemandEvents(change(journal(), 2, {reads: 1}), options), /regress/);
  assert.throws(() => qualifyDemandEvents(change(journal(), 2, {elapsedMs: 10}), options), /regress/);
});

test('bitmap regression, padding, wrong length and counter disagreement cannot qualify', () => {
  assert.throws(() => qualifyDemandEvents(change(journal(), 2, {bitmapBase64: 'EQ=='}), options), /loses/);
  assert.throws(() => qualifyDemandEvents(change(journal(), 2, {bitmapBase64: 'lQ=='}), options), /padding/);
  assert.throws(() => qualifyDemandEvents(change(journal(), 2, {bitmapBase64: 'FQA='}), options), /length/);
  assert.throws(() => qualifyDemandEvents(change(journal(), 2, {coveredBytes: 1}), options), /disagree/);
});

test('invalid reads, overflow, multiple starts and identity mismatches remain failures', () => {
  assert.throws(() => qualifyDemandEvents(change(journal(), 2, {invalidReads: 1}), options), /flags/);
  assert.throws(() => qualifyDemandEvents(change(journal(), 2, {counterOverflow: true}), options), /flags/);
  assert.throws(() => qualifyDemandEvents([...journal(), event({phase: 'overflow'}, 600)], options), /overflow/);
  assert.throws(() => qualifyDemandEvents([journal()[0], ...journal()], options), /one start/);
  assert.throws(() => qualifyDemandEvents(change(journal(), 0, {imageSha256: 'b'.repeat(64)}), options), /identity/);
});

test('pure event journal cannot establish completed task/closure or produce a frozen task plan', () => {
  const object = {events: journal()};
  assert.throws(() => qualifyDemandReceipt(object, Buffer.from(JSON.stringify(object))), /closure/);
  assert.throws(() => qualifyDemandReceipt(object, Buffer.from('{}')), /exact retained bytes/);
  assert.throws(() => createDemandHotPlan(qualifyDemandEvents(journal(), options)), /fully qualified/);
});

test('normalized fully qualified union produces standard bounded plan without changing source identity', () => {
  const events = qualifyDemandEvents(journal(), options);
  const qualified = {...events, kind: 'qualified-single-task-demand-diagnostic-v1',
    performanceUse: false, receiptSha256: 'c'.repeat(64), sourceArm: 'fabricated'};
  const plan = createDemandHotPlan(qualified);
  assert.equal(plan.receiptSha256, qualified.receiptSha256);
  assert.equal(plan.coveredBytes, events.union.coveredBytes);
  assert.deepEqual(plan.ranges, events.union.ranges);
});
