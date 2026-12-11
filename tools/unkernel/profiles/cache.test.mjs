import test from 'node:test';
import assert from 'node:assert/strict';
import {validateStockCacheDescriptor, wrapStockCachedKernel} from './cache.mjs';

// Payload hashes are explicit fabricated values; these tests exercise descriptor
// boundaries and failed acquisition, never claim a working V8 cache payload.
const descriptor = () => {
  const files = [
    {name: 'compile.cjs', bytes: 1761, sha256: '76357e4b176efbcc27c1c9bd573c59454bf8f2418defd570f23baeb93c900b45'},
    {name: 'preload.cjs', bytes: 3138, sha256: '99aa85df5c09d7f2595890fa054bdde2510a05e0d9589824db7dba68ab940ff2'},
    {name: 'spec.cjs', bytes: 651, sha256: 'e56d4071d69900996f91711718bafeaef6866e0187917ed5e09075be9c2df958'},
    {name: 'coreBundle.bin', bytes: 8, sha256: 'a'.repeat(64)},
    {name: 'utilsBundle.bin', bytes: 16, sha256: 'b'.repeat(64)},
    {name: 'metadata.json', bytes: 32, sha256: 'c'.repeat(64)},
  ];
  return {kind: 'stock-playwright-cached-data-overlay-v1', bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    runtime: {node: '20.19.2', v8: '11.3.244.8-node.38', arch: 'arm64', platform: 'linux',
      cachedDataVersionTag: 2960025426,
      wrapperSha256: 'c7ef4cb391930735912f25b4471d4e183028d51d00c3f8e23ac4f409e46e86b3'},
    files, sources: [
      {path: '/opt/node_modules/playwright-core/lib/coreBundle.js', bytes: 3585406,
        sha256: '829521b67ed7be90c7d6d6098ff39f2241562d47e4ad7ccab13710924a56001d', dataBytes: 8},
      {path: '/opt/node_modules/playwright-core/lib/utilsBundle.js', bytes: 3085095,
        sha256: '75f1431ea7ee00b2b291a0a72d4fa1c07ae04d999f21a00cd03b8f454a5840fc', dataBytes: 16},
    ]};
};

test('a complete explicitly supplied current-runtime descriptor is required', () => {
  const valid = descriptor();
  assert.equal(validateStockCacheDescriptor(valid), valid);
  for (const missing of [undefined, null, {}, {...valid, files: []}, {...valid, sources: []}])
    assert.throws(() => validateStockCacheDescriptor(missing), /explicit complete/);
  assert.throws(() => wrapStockCachedKernel({}, {}, {assetBase: 'https://example.test/cache/'}), /explicit complete/);
});

test('runtime, source and loader helper identities cannot silently change', () => {
  for (const mutate of [
    value => { value.runtime.cachedDataVersionTag = 288914376; },
    value => { value.runtime.node = 'different'; },
    value => { value.runtime.arch = 'x64'; },
    value => { value.runtime.wrapperSha256 = 'd'.repeat(64); },
    value => { value.files[0].sha256 = 'd'.repeat(64); },
    value => { value.sources[0].sha256 = 'd'.repeat(64); },
    value => { value.sources[0].dataBytes++; },
    value => { value.sources[1] = value.sources[0]; },
  ]) {
    const value = descriptor(); mutate(value);
    assert.throws(() => validateStockCacheDescriptor(value));
  }
});

test('payload bounds, exact file membership and aggregate accounting are enforced', () => {
  for (const mutate of [
    value => { value.files[3].bytes = 0; },
    value => { value.files[3].bytes = Number.MAX_SAFE_INTEGER; },
    value => { value.files[3].sha256 = 'not a hash'; },
    value => { value.files[5].bytes = 65537; },
    value => { value.files[5].name = '../other.json'; },
    value => { value.files[5] = value.files[0]; },
    value => { value.bytes++; },
    value => { value.files = {length: 6}; },
  ]) {
    const value = descriptor(); mutate(value);
    assert.throws(() => validateStockCacheDescriptor(value));
  }
});

class MemoryFs {
  exists() { return false; }
  mkdir() {}
}
function hostLocation(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', {value: {origin: 'https://example.test'}, configurable: true});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'location', previous);
    else delete globalThis.location;
  });
}

test('the adapter keeps cache ownership and forwards unrelated mounts and worker stop', async t => {
  hostLocation(t);
  const calls = [];
  const kernel = {async mount(...args) { calls.push(args); return 'mount'; },
    async stop(reason) { assert.equal(this, kernel); calls.push(reason); return 'stopped'; }};
  const wrapped = wrapStockCachedKernel({MemoryFs}, kernel, {
    descriptor: descriptor(), assetBase: 'https://example.test/cache/',
  });
  assert.equal(await wrapped.mount('/data', 'data', {readOnly: true}), 'mount');
  await assert.rejects(wrapped.mount('/work/cache', new MemoryFs()), /owns the cache mount/);
  assert.throws(() => wrapped.spawn('node', ['/work/run.cjs'], {}), /prepared workspace/);
  assert.equal(await wrapped.stop('reset'), 'stopped');
  assert.deepEqual(calls, [['/data', 'data', {readOnly: true}], 'reset']);
  for (const assetBase of ['https://other.test/cache/', 'https://example.test/cache/?x=1', 'https://example.test/cache'])
    assert.throws(() => wrapStockCachedKernel({MemoryFs}, kernel, {descriptor: descriptor(), assetBase}), /fixed same-origin/);
});

test('failed cache acquisition releases the acquired work mount and blocks reuse', async t => {
  hostLocation(t);
  const requests = [], cleanup = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url.href); return new Response(null, {status: 404});
  });
  const kernel = {async mount(guestPath) {
    assert.equal(guestPath, '/work');
    return {async unmount(options) { cleanup.push(options); }};
  }};
  const wrapped = wrapStockCachedKernel({MemoryFs}, kernel, {
    descriptor: descriptor(), assetBase: 'https://example.test/cache/',
  });
  await assert.rejects(wrapped.mount('/work', new MemoryFs(), {timeout: 10000}), /Cache asset request failed/);
  assert.equal(requests.length, 6);
  assert(requests.every(url => url.startsWith('https://example.test/cache/')));
  assert.deepEqual(cleanup, [{timeout: 10000}]);
  await assert.rejects(wrapped.mount('/work', new MemoryFs()), /prior cache\/work mount/);
  assert.throws(() => wrapped.spawn('node', ['/work/run.cjs'], {}), /prepared workspace/);
});

test('failed preparation retains cleanup failure alongside the original asset failure', async t => {
  hostLocation(t);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, {status: 404}));
  const cleanup = Error('work release failed');
  const wrapped = wrapStockCachedKernel({MemoryFs}, {async mount() {
    return {async unmount() { throw cleanup; }};
  }}, {descriptor: descriptor(), assetBase: 'https://example.test/cache/'});
  await assert.rejects(wrapped.mount('/work', new MemoryFs()), error => {
    assert(error instanceof AggregateError);
    assert.match(error.errors[0].message, /Cache asset request failed/);
    assert.equal(error.errors[1], cleanup);
    return true;
  });
});
