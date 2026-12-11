import test from 'node:test';
import assert from 'node:assert/strict';
import {stockCacheDescriptor} from './cache-extension.mjs';
import {qualifyStockCacheReceipt} from './cache-receipt.mjs';

const fixture = () => ({
  kind: 'pw-cached-data-stats', available: true,
  identity: {...stockCacheDescriptor.runtime, nodeOptions: '--unhandled-rejections=strict',
    execArgv: ['--require', '/work/cache/preload.cjs']},
  loads: stockCacheDescriptor.sources.map(source => ({
    file: source.path, status: 'accepted', dataBytes: source.dataBytes,
    readAndGuardMs: 1, compileMs: 2, evaluateMs: 3,
  })),
});
const output = value => `ordinary program output\n${JSON.stringify(value)}\n`;

test('accepts both exact caches in one fresh-process receipt', () => {
  assert.equal(qualifyStockCacheReceipt(output(fixture())).accepted, true);
});

for (const [name, change] of [
  ['fallback', value => { value.loads[0].status = 'fallback'; }],
  ['missing bundle', value => { value.loads.pop(); }],
  ['duplicate bundle', value => { value.loads[1] = {...value.loads[0]}; }],
  ['wrong source path', value => { value.loads[0].file = '/tmp/other.js'; }],
  ['wrong cache length', value => { value.loads[0].dataBytes++; }],
  ['disabled preloader', value => { value.available = false; }],
  ['different V8 cache tag', value => { value.identity.cachedDataVersionTag++; }],
  ['changed Node flags', value => { value.identity.nodeOptions += ' --jitless'; }],
  ['changed invocation', value => { value.identity.execArgv = []; }],
  ['unobserved evaluation', value => { delete value.loads[0].evaluateMs; }],
  ['invalid duration', value => { value.loads[0].compileMs = -1; }],
]) {
  test(`rejects ${name}`, () => {
    const value = fixture();
    change(value);
    assert.throws(() => qualifyStockCacheReceipt(output(value)));
  });
}

test('rejects missing and duplicate process receipts', () => {
  assert.throws(() => qualifyStockCacheReceipt('ordinary output'));
  assert.throws(() => qualifyStockCacheReceipt(output(fixture()) + output(fixture())));
});

test('a different runtime tag requires a separately supplied exact descriptor', () => {
  const value = fixture();
  value.identity.cachedDataVersionTag = 2960025426;
  assert.throws(() => qualifyStockCacheReceipt(output(value)));
  const descriptor = structuredClone(stockCacheDescriptor);
  descriptor.runtime.cachedDataVersionTag = 2960025426;
  assert.equal(qualifyStockCacheReceipt(output(value), descriptor).accepted, true);
  delete descriptor.runtime.cachedDataVersionTag;
  assert.throws(() => qualifyStockCacheReceipt(output(value), descriptor));
});

test('an explicit descriptor cannot change fixed helpers or stock source pins', () => {
  const descriptor = structuredClone(stockCacheDescriptor);
  descriptor.files.find(file => file.name === 'preload.cjs').sha256 = '0'.repeat(64);
  assert.throws(() => qualifyStockCacheReceipt(output(fixture()), descriptor));
  const sources = structuredClone(stockCacheDescriptor);
  sources.sources[0].sha256 = '0'.repeat(64);
  assert.throws(() => qualifyStockCacheReceipt(output(fixture()), sources));
});
