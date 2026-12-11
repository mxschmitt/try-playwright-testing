import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {validateHotPlan, warmHttpBase, stageSelectivePreload} from './preload.mjs';

const chunkSize = 262144, imageBytes = 8 * chunkSize;
const plan = () => ({
  kind: 'source-bound-selective-worker-read-plan-v1', phase: 'task', chunkSize,
  imageSha256: 'a'.repeat(64), receiptSha256: 'b'.repeat(64), imageBytes,
  ranges: [{start: 0, end: 2 * chunkSize - 1}, {start: 4 * chunkSize, end: 5 * chunkSize - 1}],
  chunks: 3, coveredBytes: 3 * chunkSize,
});

test('plans retain bounded source/image identity and exact chunk accounting', () => {
  const valid = plan();
  assert.equal(validateHotPlan(valid), valid);
  for (const change of [
    {phase: 'unknown'}, {imageSha256: 'not a hash'}, {receiptSha256: ''},
    {imageBytes: Number.MAX_SAFE_INTEGER}, {chunkSize: 1024}, {ranges: []},
    {chunks: 2}, {coveredBytes: 1},
  ]) assert.throws(() => validateHotPlan({...valid, ...change}));
});

test('plans reject overlapping, misaligned, oversized and out-of-image reads', () => {
  const valid = plan();
  for (const ranges of [
    [...valid.ranges, valid.ranges[0]], [{start: 1, end: chunkSize - 1}],
    [{start: 0, end: chunkSize}], [{start: imageBytes, end: imageBytes + chunkSize - 1}],
    [{start: -chunkSize, end: chunkSize - 1}], [{start: 0, end: 4194304}],
  ]) assert.throws(() => validateHotPlan({...valid, ranges}));
});

test('the last image chunk can be partial without losing byte/chunk accounting', () => {
  const partial = {...plan(), imageBytes: chunkSize + 7,
    ranges: [{start: chunkSize, end: chunkSize + 6}], chunks: 1, coveredBytes: 7};
  assert.equal(validateHotPlan(partial), partial);
});

test('warming uses the supplied worker cache with bounded concurrency and exact completion', async () => {
  const logs = [], calls = [], p = plan();
  let active = 0, maximum = 0;
  const base = {size: imageBytes, chunkSize, stats: {bytes: 0, requests: 0}, log: value => logs.push(value),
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

test('failed and short reads remain observable failures and wrong worker sizes are refused', async () => {
  for (const read of [async () => { throw Error('fabricated I/O failure'); }, async () => new Uint8Array(1)]) {
    const logs = [], p = plan();
    const base = {size: imageBytes, chunkSize, stats: {bytes: 0, requests: 0},
      log: value => logs.push(value), read};
    await assert.rejects(warmHttpBase(base, p, {mode: 'wait', parallel: 2}), /failed reads/);
    const end = JSON.parse(logs.at(-1).slice('[performance-preload] '.length));
    assert.equal(end.success, false); assert.equal(end.errors, p.ranges.length);
    base.chunkSize = 1048576;
    await assert.rejects(warmHttpBase(base, p, {mode: 'wait', parallel: 2}), /differs/);
  }
});

test('staging refuses unbounded concurrency before reading a source SDK', async () => {
  for (const options of [{parallel: 0}, {parallel: 5}, {parallel: 1.5}, {mode: 'unbounded'}])
    await assert.rejects(stageSelectivePreload({sdkRoot: 'unused', out: 'unused', plan: plan(), ...options}), /bounded/);
});

test('a mismatched source SDK cannot produce a derived asset tree', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'preload-profile-test-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const sdkRoot = path.join(root, 'source'), out = path.join(root, 'output');
  await fs.mkdir(sdkRoot); await fs.writeFile(path.join(sdkRoot, 'web.mjs'), 'unqualified source');
  await assert.rejects(stageSelectivePreload({sdkRoot, out, plan: plan()}), /exact pinned/);
  await assert.rejects(fs.stat(out), {code: 'ENOENT'});
  assert.equal(await fs.readFile(path.join(sdkRoot, 'web.mjs'), 'utf8'), 'unqualified source');
});
