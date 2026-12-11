import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import {gunzipSync} from 'node:zlib';
import {startPerformanceServer, parseRange} from './server.mjs';

async function fixture(run, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pw-transport-control-'));
  let server;
  try {
    await fs.mkdir(root + '/dist');
    await fs.mkdir(root + '/sdk');
    await fs.writeFile(root + '/dist/index.html', '<!doctype html><p>finite control</p>');
    await fs.writeFile(root + '/sdk/web.mjs', 'export const source = "fixed-control";');
    await fs.writeFile(root + '/sdk/unkernel.wasm', Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
    await fs.writeFile(root + '/image.erofs', Buffer.from(Array.from({length: 1024}, (_, index) => index % 251)));
    await fs.writeFile(root + '/secret.txt', 'must not be served');
    await fs.symlink(root + '/secret.txt', root + '/dist/escape.txt');
    server = await startPerformanceServer({
      distRoot: root + '/dist', sdks: {stock: root + '/sdk'}, images: {stock: root + '/image.erofs'},
      nativeIsolation: true,
      ...options,
    });
    assert.equal(server.address.address, '127.0.0.1');
    server.setVariant({id: 'control', sdk: 'stock', image: 'stock'}, {browserClosed: true});
    await run(server, root);
  } finally {
    if (server) {
      const port = server.address.port;
      await server.stop();
      const refused = await new Promise(resolve => {
        const socket = net.connect({host: '127.0.0.1', port});
        socket.on('connect', () => { socket.destroy(); resolve(false); });
        socket.on('error', error => resolve(error.code === 'ECONNREFUSED'));
      });
      assert.equal(refused, true, 'Owned loopback listener must be closed.');
    }
    await fs.rm(root, {recursive: true, force: true});
  }
}

async function settled(server) {
  for (let attempt = 0; attempt < 40 && server.snapshot().inflight; attempt++)
    await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(server.snapshot().inflight, 0);
}

async function rawGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, {headers}, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve({status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks)}));
    });
    request.on('error', reject);
  });
}

test('bounded byte-range parser handles exact, open, suffix and invalid ranges', () => {
  assert.equal(parseRange(undefined, 10), null);
  assert.deepEqual(parseRange('bytes=2-6', 10), {start: 2, end: 6});
  assert.deepEqual(parseRange('bytes=2-', 10), {start: 2, end: 9});
  assert.deepEqual(parseRange('bytes=-3', 10), {start: 7, end: 9});
  assert.deepEqual(parseRange('bytes=8-99', 10), {start: 8, end: 9});
  for (const value of ['bytes=10-', 'bytes=-0', 'bytes=6-2', 'bytes=0-1,3-4', 'bytes=-', 'units=0-2'])
    assert.equal(parseRange(value, 10), false);
  assert.equal(parseRange('bytes=0-', 0), false);
});

test('mapped HTML/SDK MIME, wrapper/config and explicit loopback isolation', async () => {
  await fixture(async server => {
    const document = await fetch(server.url);
    assert.match(await document.text(), /finite control/);
    assert.match(document.headers.get('content-type'), /text\/html/);
    assert.equal(document.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(document.headers.get('cross-origin-embedder-policy'), 'require-corp');
    const sdk = await fetch(server.url + 'unkernel/sdk/stock/web.mjs');
    assert.match(sdk.headers.get('content-type'), /javascript/);
    assert.match(await sdk.text(), /fixed-control/);
    const wasm = await fetch(server.url + 'unkernel/sdk/stock/unkernel.wasm');
    assert.equal(wasm.headers.get('content-type'), 'application/wasm');
    assert.equal((await wasm.arrayBuffer()).byteLength, 8);
    const config = await (await fetch(server.url + 'unkernel/config.json')).json();
    assert.equal(config.sdk, 'variants/control/wrapper.mjs');
    const wrapper = await (await fetch(new URL('unkernel/' + config.sdk, server.url))).text();
    assert.match(wrapper, /"cacheTurns":false/);
    assert.match(wrapper, /try-playwright:performance-variant/);
    assert.match(wrapper, /export \* from "\/try-playwright-testing\/unkernel\/sdk\/stock\/web.mjs"/);
    await settled(server);
    const report = server.snapshot();
    assert.equal(report.overflow, false);
    assert.equal(report.rows.length, 5);
    assert.ok(report.rows.every(row => row.complete && row.bodyBytes === row.expectedBodyBytes && !row.error));
  });
});

test('Range 206/416, suffix/open/clamped bytes, HEAD and validator parity', async () => {
  await fixture(async server => {
    const url = server.url + 'unkernel/chromium.erofs';
    for (const [range, start, length] of [['bytes=17-39', 17, 23], ['bytes=-9', 1015, 9],
      ['bytes=1020-', 1020, 4], ['bytes=1020-9999', 1020, 4]]) {
      const response = await fetch(url, {headers: {Range: range}});
      assert.equal(response.status, 206);
      assert.equal(response.headers.get('content-range'), `bytes ${start}-${start + length - 1}/1024`);
      assert.equal(response.headers.get('content-length'), String(length));
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(Array.from({length}, (_, index) => (index + start) % 251)));
    }
    const head = await fetch(url, {method: 'HEAD', headers: {Range: 'bytes=17-39'}});
    assert.equal(head.status, 206);
    assert.equal(head.headers.get('content-length'), '23');
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    for (const range of ['bytes=1024-', 'bytes=0-1,3-4', 'bytes=8-2']) {
      const response = await fetch(url, {headers: {Range: range}});
      assert.equal(response.status, 416);
      assert.equal(response.headers.get('content-range'), 'bytes */1024');
      await response.arrayBuffer();
    }
    const response = await fetch(url);
    const etag = response.headers.get('etag');
    assert.equal((await response.arrayBuffer()).byteLength, 1024);
    const unchanged = await fetch(url, {headers: {'If-None-Match': etag}});
    assert.equal(unchanged.status, 304);
    const changed = await fetch(url, {headers: {Range: 'bytes=0-3', 'If-Range': '"different"'}});
    assert.equal(changed.status, 200);
    assert.equal((await changed.arrayBuffer()).byteLength, 1024);
    await settled(server);
    assert.ok(server.snapshot().rows.every(row => row.complete && !row.error));
  });
});

test('read-only routes, traversal and escaped symlinks never expose other files', async () => {
  await fixture(async server => {
    for (const suffix of ['escape.txt', 'unkernel/sdk/unknown/web.mjs', 'unkernel/sdk/stock/%2e%2e/secret.txt', '%2e%2e/secret.txt']) {
      const response = await fetch(server.url + suffix);
      assert.ok([400, 404].includes(response.status));
      assert.doesNotMatch(await response.text(), /must not be served/);
    }
    const post = await fetch(server.url, {method: 'POST', body: 'no writes'});
    assert.equal(post.status, 405);
    await post.text();
  });
});

test('arm changes require browser closure and reject unsupported buffer disks', async () => {
  await fixture(async server => {
    assert.throws(() => server.setVariant({id: 'other', sdk: 'stock', image: 'stock'}), /prior browser/);
    assert.throws(() => server.setVariant({id: 'other', sdk: 'stock', image: 'stock', disk: {mode: 'buffer'}},
      {browserClosed: true}), /no supported bytes\/buffer/);
    server.setVariant({id: 'prefetch', sdk: 'stock', image: 'stock', disk: {chunkSize: 4096, prefetch: 1024}},
      {browserClosed: true});
    const wrapper = await (await fetch(server.url + 'unkernel/variants/prefetch/wrapper.mjs')).text();
    assert.match(wrapper, /"prefetch":1024/);
    assert.match(wrapper, /"chunkSize":4096/);
    assert.equal(server.snapshot().metadata.id, 'prefetch');
  });
});

test('one aggregate body budget covers concurrent connections and records latency', async () => {
  await fixture(async server => {
    server.setVariant({id: 'shaped', sdk: 'stock', image: 'stock',
      shaping: {latencyMs: 40, bytesPerSecond: 2048, burstBytes: 128}}, {browserClosed: true});
    const requests = [fetch(server.url + 'unkernel/chromium.erofs', {headers: {Range: 'bytes=0-511'}}),
      fetch(server.url + 'unkernel/chromium.erofs', {headers: {Range: 'bytes=512-1023'}})];
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.throws(() => server.setVariant({id: 'racing', sdk: 'stock', image: 'stock'}, {browserClosed: true}), /still active/);
    const responses = await Promise.all(requests);
    assert.deepEqual(await Promise.all(responses.map(async response => (await response.arrayBuffer()).byteLength)), [512, 512]);
    await settled(server);
    const report = server.snapshot();
    assert.equal(report.totals.bodyBytes, 1024);
    assert.equal(report.totals.ambiguousBodyBytes, 0);
    assert.ok(report.rows.every(row => row.headersMs >= 35 && row.complete));
    assert.ok(Math.max(...report.rows.map(row => row.endMs)) >= 420,
      'Two connections must share the one body rate instead of doubling it.');
  });
});

test('cancelled responses are retained and shutdown does not leave a listener', async () => {
  await fixture(async server => {
    server.setVariant({id: 'cancel', sdk: 'stock', image: 'stock',
      shaping: {bytesPerSecond: 1024, burstBytes: 64}}, {browserClosed: true});
    const response = await fetch(server.url + 'unkernel/chromium.erofs');
    await response.body.cancel();
    await settled(server);
    const row = server.snapshot().rows[0];
    assert.equal(row.complete, false);
    assert.match(row.error, /closed|abort/i);
    assert.ok(row.bodyBytes < row.expectedBodyBytes);
  });
});

test('a changed image fails rather than serving mutable bytes under its old identity', async () => {
  await fixture(async (server, root) => {
    await fs.writeFile(root + '/image.erofs', Buffer.from('changed'));
    const response = await fetch(server.url + 'unkernel/chromium.erofs');
    assert.equal(response.status, 500);
    await response.text();
    await settled(server);
    assert.match(server.snapshot().rows[0].error, /immutable image changed/);
  });
});

test('real-service-worker mode leaves isolation headers to the worker', async () => {
  await fixture(async server => {
    const response = await fetch(server.url);
    assert.equal(response.headers.get('cross-origin-opener-policy'), null);
    assert.equal(response.headers.get('cross-origin-embedder-policy'), null);
    assert.equal(server.snapshot().metadata.nativeIsolation, false);
    await response.text();
  }, {nativeIsolation: false});
});

test('request ledger overflow stays explicit and aggregate counters remain complete', async () => {
  await fixture(async server => {
    for (let request = 0; request < 20; request++) await (await fetch(server.url)).text();
    await settled(server);
    const report = server.snapshot();
    assert.equal(report.rows.length, 16);
    assert.equal(report.overflow, true);
    assert.equal(report.totals.requests, 20);
    assert.equal(report.totals.bodyBytes, 20 * Buffer.byteLength('<!doctype html><p>finite control</p>'));
  }, {ledgerLimit: 16});
});

test('gzip is prepared before navigation, negotiated, and records encoded writes versus decoded size', async () => {
  await fixture(async (server, root) => {
    const original = Buffer.from('const repeated = "bounded static compression control";\n'.repeat(200));
    await fs.writeFile(root + '/dist/app.js', original);
    assert.throws(() => server.setVariant({id: 'gzip', sdk: 'stock', image: 'stock', contentEncoding: 'gzip'},
      {browserClosed: true}), /prepareCompression/);
    const prepared = await server.prepareCompression();
    assert.equal(prepared.ready, true);
    assert.ok(prepared.fileCount >= 3);
    assert.deepEqual(await fs.readFile(root + '/dist/app.js'), original);
    // The default identity path stays unchanged even after cache preparation.
    const unchanged = await rawGet(server.url + 'app.js', {'Accept-Encoding': 'gzip'});
    assert.equal(unchanged.headers['content-encoding'], undefined);
    assert.equal(unchanged.headers.vary, undefined);
    assert.deepEqual(unchanged.bytes, original);
    await settled(server);
    server.setVariant({id: 'gzip', sdk: 'stock', image: 'stock', contentEncoding: 'gzip'}, {browserClosed: true});
    const encoded = await rawGet(server.url + 'app.js', {'Accept-Encoding': 'gzip, deflate, br'});
    assert.equal(encoded.status, 200);
    assert.equal(encoded.headers['content-encoding'], 'gzip');
    assert.equal(encoded.headers.vary, 'Accept-Encoding');
    assert.equal(Number(encoded.headers['content-length']), encoded.bytes.length);
    assert.deepEqual(gunzipSync(encoded.bytes), original);
    assert.ok(encoded.bytes.length < original.length);
    const identity = await rawGet(server.url + 'app.js', {'Accept-Encoding': 'gzip;q=0, identity;q=1'});
    assert.equal(identity.headers['content-encoding'], undefined);
    assert.deepEqual(identity.bytes, original);
    const refused = await rawGet(server.url + 'app.js', {'Accept-Encoding': 'gzip;q=0, identity;q=0'});
    assert.equal(refused.status, 406);
    const range = await rawGet(server.url + 'app.js', {'Accept-Encoding': 'gzip', Range: 'bytes=4-14'});
    assert.equal(range.status, 206);
    assert.equal(range.headers['content-encoding'], undefined);
    assert.deepEqual(range.bytes, original.subarray(4, 15));
    const image = await rawGet(server.url + 'unkernel/chromium.erofs', {'Accept-Encoding': 'gzip', Range: 'bytes=4-14'});
    assert.equal(image.status, 206);
    assert.equal(image.headers['content-encoding'], undefined);
    assert.equal(image.headers.vary, undefined);
    assert.equal(image.bytes.length, 11);
    await settled(server);
    const report = server.snapshot(), row = report.rows[0];
    assert.equal(row.contentEncoding, 'gzip');
    assert.equal(row.decodedSize, original.length);
    assert.equal(row.encodedSize, encoded.bytes.length);
    assert.equal(row.bodyBytes, encoded.bytes.length);
    assert.equal(row.vary, 'Accept-Encoding');
    assert.equal(report.totals.bodyBytes, encoded.bytes.length + identity.bytes.length
      + refused.bytes.length + range.bytes.length + image.bytes.length);
    assert.ok(report.rows.every(row => row.complete && row.bodyBytes === row.expectedBodyBytes));
  });
});

test('a gzip arm refuses a changed static file instead of compressing during navigation', async () => {
  await fixture(async (server, root) => {
    await server.prepareCompression();
    server.setVariant({id: 'gzip', sdk: 'stock', image: 'stock', contentEncoding: 'gzip'}, {browserClosed: true});
    await fs.writeFile(root + '/sdk/web.mjs', 'changed after preparation');
    const response = await rawGet(server.url + 'unkernel/sdk/stock/web.mjs', {'Accept-Encoding': 'gzip'});
    assert.equal(response.status, 500);
    await settled(server);
    assert.match(server.snapshot().rows[0].error, /not prepared before navigation/);
  });
});


test('explicit cache-turn policy is passed unchanged and rejects non-booleans', async () => {
  await fixture(async server => {
    assert.throws(() => server.setVariant({id: 'bad-policy', sdk: 'stock', image: 'stock',
      disk: {cacheTurns: 1}}, {browserClosed: true}), /explicit boolean/);
    server.setVariant({id: 'turn-policy', sdk: 'stock', image: 'stock',
      disk: {cacheTurns: true}}, {browserClosed: true});
    const wrapper = await (await fetch(server.url + 'unkernel/variants/turn-policy/wrapper.mjs')).text();
    assert.match(wrapper, /"cacheTurns":true/);
    const ordinary = await rawGet(server.url + 'unkernel/chromium.erofs', {Range: 'bytes=10-19'});
    const keyed = await rawGet(server.url + 'unkernel/chromium.erofs?kwb=0', {Range: 'bytes=10-19'});
    assert.deepEqual(keyed.bytes, ordinary.bytes);
    assert.equal(keyed.headers.etag, ordinary.headers.etag);
    await settled(server);
    assert.equal(server.snapshot().metadata.disk.cacheTurns, true);
  });
});
