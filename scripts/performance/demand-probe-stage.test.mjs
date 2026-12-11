import test from 'node:test';
import assert from 'node:assert/strict';
import {recordDemand, installDemandProbe} from './demand-probe-stage.mjs';

function state() { return {imageBytes: 21, granularity: 8, bits: new Uint8Array(1),
  reads: 0, requestedBytes: 0, uniqueChunks: 0, coveredBytes: 0,
  invalidReads: 0, counterOverflow: false, dirty: false}; }

test('demand union deduplicates calls, spans boundaries and charges final short chunk exactly', () => {
  const s = state();
  recordDemand(s, 7, 3); recordDemand(s, 8, 1); recordDemand(s, 20, 1);
  assert.equal(s.reads, 3); assert.equal(s.requestedBytes, 5);
  assert.equal(s.uniqueChunks, 3); assert.equal(s.coveredBytes, 21);
  assert.equal(s.bits[0], 7); assert.equal(s.dirty, true);
});

test('invalid reads cannot corrupt bitmap or accounting; zero-length read has no coverage', () => {
  const s = state();
  for (const [off, len] of [[-1, 3], [21, 1], [1, -1], [NaN, 1], [0, Infinity]]) recordDemand(s, off, len);
  recordDemand(s, 21, 0);
  assert.equal(s.invalidReads, 5); assert.equal(s.uniqueChunks, 0);
  assert.equal(s.reads, 1); assert.equal(s.requestedBytes, 0);
});

test('overflow is explicit and does not replace unknown call bytes with a wrapped integer', () => {
  const s = state(); s.requestedBytes = Number.MAX_SAFE_INTEGER;
  recordDemand(s, 0, 1);
  assert.equal(s.counterOverflow, true); assert.equal(s.requestedBytes, Number.MAX_SAFE_INTEGER);
});

test('installed diagnostic preserves base return values and emits a bounded cumulative dirty snapshot', () => {
  const messages = [], callbacks = [];
  const originalInterval = globalThis.setInterval, originalClear = globalThis.clearInterval;
  globalThis.setInterval = callback => { callbacks.push(callback); return 1; };
  globalThis.clearInterval = () => {};
  try {
    const base = {size: 21, chunkSize: 8, read: (off, len) => ({off, len}), log: message => messages.push(message)};
    installDemandProbe(base, recordDemand, {imageBytes: 21, granularity: 8,
      imageSha256: 'a'.repeat(64), intervalMs: 200, maxSnapshots: 2});
    assert.deepEqual(base.read(7, 3), {off: 7, len: 3});
    callbacks[0](); callbacks[0](); // No second message without further reads.
    assert.equal(messages.length, 2);
    const snapshot = JSON.parse(messages[1].slice('[performance-demand] '.length));
    assert.equal(snapshot.sequence, 1); assert.equal(snapshot.uniqueChunks, 2);
    assert.equal(Buffer.from(snapshot.bitmapBase64, 'base64')[0], 3);
    assert(messages.every(message => message.length < 600));
    base.read(20, 1); callbacks[0](); base.read(1, 1); callbacks[0]();
    assert.equal(JSON.parse(messages.at(-1).slice('[performance-demand] '.length)).phase, 'overflow');
  } finally { globalThis.setInterval = originalInterval; globalThis.clearInterval = originalClear; }
});
