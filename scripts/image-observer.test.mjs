import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
const source = fs.readFileSync(new URL('../frontend/public/image-observer.js', import.meta.url), 'utf8');
const scope = 'https://example.test/try-playwright-testing/';
const original = scope + 'unkernel/chromium.erofs';
const route = (owner = 'window-a', session = 'session-a') =>
  scope + `__image/${owner}/${session}/chromium.erofs`;

function harness(options = {}) {
  const messages = [], requests = [], listeners = {};
  const owner = { id: 'window-a', type: 'window', url: scope, postMessage: message => {
    if (options.postThrows) throw Error('Observer unavailable');
    messages.push(message);
  } };
  const other = { id: 'window-b', type: 'window', url: scope, postMessage: message =>
    messages.push({ wrongOwner: true, message }) };
  const clients = options.clients ?? [owner, other];
  let now = 1797000000000;
  const self = { registration: { scope }, addEventListener: (name, listener) => { listeners[name] = listener; },
    clients: {
      get: async id => {
        if (options.lookupThrows) throw Error('Client API unavailable');
        return clients.find(x => x.id === id);
      },
      matchAll: async () => options.controlled ?? clients,
    },
  };
  const fetch = async request => {
    requests.push(request);
    if (options.fetchError) throw options.fetchError;
    return options.response?.(() => { now += options.tickMs ?? 100; })
      ?? new Response(new Uint8Array([16, 17, 18, 19]), { status: 206, headers: {
        'content-range': 'bytes 16-19/100', 'content-length': '4',
        'content-type': 'application/octet-stream', etag: '"exact-image"',
      } });
  };
  const context = vm.createContext({
    self, URL, Request, Response,
    ReadableStream: options.noReadableStream ? class { constructor() { throw Error('No observer stream'); } } : ReadableStream,
    fetch, Date: { now: () => now },
  });
  vm.runInContext(source, context);
  return { self, owner, other, messages, requests, listeners,
    fetch: request => self.tryPlaywrightImageObserver(request) };
}

test('scoped window handshake returns only its own identity and fixed image', () => {
  const h = harness(), replies = [];
  h.listeners.message({ data: { type: 'try-playwright:image-observer', version: 1 },
    source: h.owner, ports: [{ postMessage: value => replies.push(value) }] });
  assert.equal(replies[0].ownerId, 'window-a');
  assert.equal(replies[0].imageURL, original);
  assert.equal(replies[0].scope, scope);
  h.listeners.message({ data: { type: 'try-playwright:image-observer', version: 1 },
    source: { ...h.owner, type: 'worker' }, ports: [{ postMessage: value => replies.push(value) }] });
  assert.equal(replies[1].type, 'try-playwright:image-observer-unavailable');
});

test('one original CDN fetch preserves Range, cache, method and exact response', async () => {
  const h = harness();
  const response = await h.fetch(new Request(route(), { headers: { range: 'bytes=16-19', 'if-range': '"exact-image"' },
    cache: 'force-cache', credentials: 'same-origin', redirect: 'manual', referrerPolicy: 'no-referrer' }));
  assert.equal(h.requests.length, 1);
  const request = h.requests[0];
  assert.equal(request.url, original);
  assert.equal(request.method, 'GET');
  assert.equal(request.cache, 'force-cache');
  assert.equal(request.credentials, 'same-origin');
  assert.equal(request.redirect, 'manual');
  assert.equal(request.referrerPolicy, 'no-referrer');
  assert.equal(request.headers.get('range'), 'bytes=16-19');
  assert.equal(request.headers.get('if-range'), '"exact-image"');
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 16-19/100');
  assert.equal(response.headers.get('content-length'), '4');
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [16, 17, 18, 19]);
  const end = h.messages.find(x => x.phase === 'end');
  assert.equal(end.receivedBytes, 4);
  assert.equal(end.totalBytes, 4);
  assert.equal(end.imageBytes, 100);
  assert.equal(end.rangeStart, 16);
  assert.equal(end.rangeEnd, 19);
  assert.equal(end.sessionId, 'session-a');
  assert(!h.messages.some(x => x.wrongOwner));
});

test('two routes target their own window and session without broadcasts', async () => {
  const h = harness();
  await (await h.fetch(new Request(route('window-b', 'session-b')))).arrayBuffer();
  assert(h.messages.every(x => x.wrongOwner && x.message.sessionId === 'session-b'));
});

test('SDK block keys retain distinct fixed-asset cache URLs and request semantics', async () => {
  const h = harness();
  const controller = new AbortController();
  const keys = ['0', '1', '9007199254740991'];
  for (const key of keys) {
    const response = await h.fetch(new Request(route('window-a', 'keyed-session') + '?kwb=' + key, {
      headers: { range: 'bytes=16-19', 'if-range': '"exact-image"' },
      cache: 'force-cache', credentials: 'same-origin', redirect: 'manual',
      referrerPolicy: 'no-referrer', signal: controller.signal,
    }));
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), 'bytes 16-19/100');
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [16, 17, 18, 19]);
  }
  assert.deepEqual(h.requests.map(request => request.url), keys.map(key => original + '?kwb=' + key));
  for (const request of h.requests) {
    assert.equal(request.method, 'GET');
    assert.equal(request.headers.get('range'), 'bytes=16-19');
    assert.equal(request.headers.get('if-range'), '"exact-image"');
    assert.equal(request.cache, 'force-cache');
    assert.equal(request.credentials, 'same-origin');
    assert.equal(request.redirect, 'manual');
    assert.equal(request.referrerPolicy, 'no-referrer');
    assert.equal(request.signal.aborted, false);
  }
  controller.abort();
  assert(h.requests.every(request => request.signal.aborted));
  assert.equal(h.messages.filter(message => message.phase === 'end').length, keys.length);
  assert(h.messages.every(message => message.sessionId === 'keyed-session' && !message.wrongOwner));
});

test('block keys reject malformed, duplicate, unknown and unsafe query parameters before fetching', async () => {
  const h = harness();
  for (const query of [
    '?', '?kwb', '?kwb=', '?kwb=-1', '?kwb=+1', '?kwb=01', '?kwb=00',
    '?kwb=1.0', '?kwb=1e2', '?kwb=NaN', '?kwb=Infinity',
    '?kwb=9007199254740992', '?kwb=999999999999999999999999999999999999999999',
    '?kwb=%31', '?%6bwb=1', '?KWB=1', '?kwb=1&', '?kwb=1&kwb=1',
    '?kwb=1&other=2', '?other=2&kwb=1', '?kwb=1#fragment',
  ]) {
    assert.equal((await h.fetch(new Request(route() + query))).status, 400, query);
  }
  assert.equal(h.requests.length, 0);
});

test('invalid, out-of-scope and uncontrolled owners never fetch', async () => {
  for (const options of [
    { clients: [] },
    { clients: [{ id: 'window-a', type: 'worker', url: scope }] },
    { clients: [{ id: 'window-a', type: 'window', url: 'https://other.test/' }] },
    { controlled: [] },
  ]) {
    const h = harness(options);
    for (const query of ['', '?kwb=0'])
      assert([403, 404].includes((await h.fetch(new Request(route() + query))).status));
    assert.equal(h.requests.length, 0);
  }
});

test('only the fixed image route is observed; malformed routes are rejected', async () => {
  const h = harness();
  assert.equal(h.fetch(new Request(original)), null);
  assert.equal(h.fetch(new Request(route().replace('example.test', 'other.test') + '?kwb=0')), null);
  assert.equal((await h.fetch(new Request(route() + '?cache-bust=1'))).status, 400);
  assert.equal((await h.fetch(new Request(route().replace('chromium.erofs', 'other.erofs')))).status, 400);
  assert.equal((await h.fetch(new Request(route(), { method: 'POST' }))).status, 405);
  assert.equal((await h.fetch(new Request(route() + '?kwb=0', { method: 'POST' }))).status, 405);
  assert.equal(h.requests.length, 0);
});

test('HEAD has no body read and keeps the image metadata', async () => {
  const h = harness({ response: () => new Response(null, { headers: { 'content-length': '100' } }) });
  const response = await h.fetch(new Request(route() + '?kwb=2', { method: 'HEAD' }));
  assert.equal(response.body, null);
  assert.equal(h.requests[0].method, 'HEAD');
  assert.equal(h.requests[0].url, original + '?kwb=2');
  assert.equal(h.messages.at(-1).phase, 'end');
  assert.equal(h.messages.at(-1).receivedBytes, 0);
  assert.equal(h.messages.at(-1).totalBytes, 0);
  assert.equal(h.messages.at(-1).imageBytes, 100);
});

test('416 remains 416 with exact headers and no invented bytes', async () => {
  const h = harness({ response: () => new Response(null, { status: 416,
    headers: { 'content-range': 'bytes */100', 'content-length': '0' } }) });
  const response = await h.fetch(new Request(route(), { headers: { range: 'bytes=100-' } }));
  assert.equal(response.status, 416);
  assert.equal(response.headers.get('content-range'), 'bytes */100');
  assert.equal(h.messages.at(-1).phase, 'error');
  assert.equal(h.messages.at(-1).receivedBytes, 0);
});

test('progress is throttled, cumulative and ends with exact received bytes', async () => {
  const h = harness({ tickMs: 80, response: tick => {
    let n = 0;
    return new Response(new ReadableStream({ pull(controller) {
      tick();
      if (n++ === 12) controller.close();
      else controller.enqueue(new Uint8Array([n]));
    } }), { status: 206, headers: { 'content-range': 'bytes 0-11/100', 'content-length': '12' } });
  } });
  assert.equal((await (await h.fetch(new Request(route()))).arrayBuffer()).byteLength, 12);
  const progress = h.messages.filter(x => x.phase === 'progress');
  assert(progress.length <= 4);
  for (let i = 1; i < progress.length; i++) assert(progress[i].timestamp - progress[i - 1].timestamp >= 250);
  assert.equal(h.messages.at(-1).phase, 'end');
  assert.equal(h.messages.at(-1).receivedBytes, 12);
});

test('consumer cancellation reaches original reader and is reported once', async () => {
  let cancellation;
  const h = harness({ response: () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array([1, 2])); },
    cancel(reason) { cancellation = reason; },
  }), { status: 206, headers: { 'content-range': 'bytes 0-99/100', 'content-length': '100' } }) });
  const response = await h.fetch(new Request(route()));
  const reader = response.body.getReader();
  await reader.read();
  await reader.cancel('cancel-owner');
  assert.equal(cancellation, 'cancel-owner');
  assert.equal(h.messages.filter(x => x.cancelled).length, 1);
  assert(!h.messages.some(x => x.phase === 'end'));
});

test('network and stream errors propagate without replacement', async () => {
  const network = Error('Network failure');
  const h = harness({ fetchError: network });
  await assert.rejects(h.fetch(new Request(route())), error => error === network);
  assert.equal(h.messages.at(-1).phase, 'error');
  const stream = Error('Original stream failure');
  const s = harness({ response: () => new Response(new ReadableStream({
    pull(controller) { controller.error(stream); },
  }), { status: 206 }) });
  const response = await s.fetch(new Request(route()));
  await assert.rejects(response.arrayBuffer(), error => error === stream);
  assert.equal(s.messages.at(-1).phase, 'error');
});

test('observation failures leave the exact underlying response available', async () => {
  for (const options of [{ postThrows: true }, { lookupThrows: true }, { noReadableStream: true }]) {
    const h = harness(options);
    const response = await h.fetch(new Request(route()));
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [16, 17, 18, 19]);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].url, original);
  }
});

const bridge = stripTypeScriptTypes(fs.readFileSync(
  new URL('../frontend/src/execution/browser/imageTelemetry.ts', import.meta.url), 'utf8'))
  .replace('export async function imageTelemetrySource', 'async function imageTelemetrySource')
  + '\nmodule.exports = { imageTelemetrySource };';
function bridgeHarness(options = {}) {
  const module = { exports: {} }, waits = [];
  const controller = { postMessage(_request, ports) {
    if (options.postThrows) throw Error('Cannot transfer port');
    if (options.noReply) return;
    ports[0].postMessage(options.reply ?? {
      type: 'try-playwright:image-observer-ready', version: 1, ownerId: 'window-a',
      scope, imageURL: original,
    });
  } };
  vm.runInNewContext(bridge, {
    module, exports: module.exports, URL,
    navigator: { serviceWorker: { controller: options.noController ? null : controller } },
    location: { href: scope, origin: new URL(scope).origin, pathname: new URL(scope).pathname },
    MessageChannel: options.noChannel ? class { constructor() { throw Error('No channel'); } } : MessageChannel,
    setTimeout(callback, ms) { waits.push(ms); return setTimeout(callback, options.noReply ? 0 : ms); },
    clearTimeout,
  });
  return { load: module.exports.imageTelemetrySource, waits };
}

test('bridge handshake constructs only its window/session virtual path', async () => {
  const h = bridgeHarness();
  const result = await h.load(original, 'session-a');
  assert.equal(result.available, true);
  assert.equal(result.url, route());
  assert.deepEqual(h.waits, [650]);
});

test('bridge rejects unavailable/malformed/untrusted replies without changing asset', async () => {
  for (const reply of [
    { type: 'try-playwright:image-observer-unavailable', version: 1 },
    { type: 'try-playwright:image-observer-ready', version: 1, ownerId: '../bad', scope, imageURL: original },
    { type: 'try-playwright:image-observer-ready', version: 1, ownerId: 'window-a',
      scope: 'https://other.test/', imageURL: original },
    { type: 'try-playwright:image-observer-ready', version: 1, ownerId: 'window-a',
      scope, imageURL: 'https://other.test/image.erofs' },
  ]) {
    const result = await bridgeHarness({ reply }).load(original, 'session-a');
    assert.equal(result.url, original);
    assert.equal(result.available, false);
  }
});

test('bridge quietly falls back on missing APIs, transfer failure or bounded timeout', async () => {
  for (const options of [
    { noController: true }, { noChannel: true }, { postThrows: true }, { noReply: true },
  ]) {
    const h = bridgeHarness(options);
    const result = await h.load(original, 'session-a');
    assert.equal(result.url, original);
    assert.equal(result.available, false);
    if (options.noReply) assert.deepEqual(h.waits, [650]);
  }
  assert.equal((await bridgeHarness().load(original, '../invalid-session')).available, false);
  assert.equal((await bridgeHarness().load('https://other.test/chromium.erofs', 'session-a')).available, false);
});

const coiSource = fs.readFileSync(new URL('../frontend/public/coi-serviceworker.js', import.meta.url), 'utf8');
function pageBootstrap(options = {}) {
  const registrations = [], reloads = [], listeners = {}, registrationListeners = {};
  const storage = options.storage ?? new Map();
  const desired = scope + 'coi-serviceworker.js?v=new';
  const controller = options.controller === null ? null : {
    scriptURL: options.controller ?? scope + 'coi-serviceworker.js?v=old',
    postMessage() {},
  };
  const serviceWorker = {
    controller,
    addEventListener(name, listener) { listeners[name] = listener; },
    register(url, settings) {
      registrations.push({ url, ...settings });
      return Promise.resolve({
        scope,
        active: options.active ? { scriptURL: options.active } : null,
        addEventListener(name, listener) { registrationListeners[name] = listener; },
      });
    },
  };
  const window = {
    crossOriginIsolated: options.isolated ?? true, isSecureContext: true,
    location: { href: scope, reload: () => reloads.push('default') },
    document: { currentScript: { src: desired } },
    sessionStorage: {
      getItem: key => storage.get(key) ?? null,
      removeItem: key => storage.delete(key),
      setItem: (key, value) => storage.set(key, value),
    },
    coi: { coepCredentialless: () => false, coepDegrade: () => false,
      quiet: true, doReload: reason => reloads.push(reason) },
  };
  vm.runInNewContext(coiSource, { window, navigator: { serviceWorker }, URL, console });
  return { registrations, reloads, listeners, registrationListeners, serviceWorker, storage, desired };
}

test('already-isolated existing profiles register the versioned update without HTTP cache', async () => {
  const h = pageBootstrap();
  await Promise.resolve();
  assert.equal(h.registrations.length, 1);
  assert.equal(h.registrations[0].url, h.desired);
  assert.equal(h.registrations[0].scope, scope);
  assert.equal(h.registrations[0].updateViaCache, 'none');
  h.registrationListeners.updatefound();
  assert.equal(h.reloads.length, 0, 'Installing alone must not reload into the old worker');
  h.serviceWorker.controller = { scriptURL: h.desired };
  h.listeners.controllerchange();
  h.listeners.controllerchange();
  assert.deepEqual(h.reloads, ['controllerchange']);
});

test('fresh first visits reload only once on the desired controller and do not loop', async () => {
  const h = pageBootstrap({ controller: null, isolated: false });
  await Promise.resolve();
  assert.equal(h.registrations.length, 1);
  assert.equal(h.reloads.length, 0);
  h.serviceWorker.controller = { scriptURL: h.desired };
  h.listeners.controllerchange();
  h.listeners.controllerchange();
  assert.equal(h.reloads.length, 1);
  const after = pageBootstrap({ controller: h.desired, isolated: true, storage: h.storage });
  assert.equal(after.registrations.length, 0);
  assert.equal(after.reloads.length, 0);
});

test('older reload markers cannot prevent a newer worker upgrade', async () => {
  const h = pageBootstrap({ storage: new Map([['coiReloadedBySelf', 'updatefound']]) });
  await Promise.resolve();
  assert.equal(h.registrations.length, 1);
  h.serviceWorker.controller = { scriptURL: h.desired };
  h.listeners.controllerchange();
  assert.equal(h.reloads.length, 1);
});

test('an active matching registration can recover a bypassed uncontrolled page once', async () => {
  const desired = scope + 'coi-serviceworker.js?v=new';
  const h = pageBootstrap({ controller: null, isolated: false, active: desired });
  await Promise.resolve();
  assert.deepEqual(h.reloads, ['notcontrolling']);
  h.serviceWorker.controller = { scriptURL: desired };
  h.listeners.controllerchange();
  assert.equal(h.reloads.length, 1);
});
