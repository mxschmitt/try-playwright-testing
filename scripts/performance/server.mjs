import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {gzip} from 'node:zlib';
import {promisify} from 'node:util';

const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const compress = promisify(gzip);
const compressible = new Set(['.js', '.mjs', '.css', '.wasm', '.json']);
const mimeTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
  '.erofs': 'application/octet-stream', '.bin': 'application/octet-stream',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.map': 'application/json',
};
const requireValue = (condition, message) => { if (!condition) throw Error(message); };
const isInside = (root, candidate) => candidate === root
  || (!path.relative(root, candidate).startsWith('..' + path.sep)
    && path.relative(root, candidate) !== '..' && !path.isAbsolute(path.relative(root, candidate)));
const fingerprint = stat => `${stat.dev}-${stat.ino}-${stat.size}-${stat.mtimeMs}`;
function acceptsEncoding(header, wanted) {
  const tokens = new Map((header ?? '').toLowerCase().split(',').map(value => {
    const [name, ...parameters] = value.trim().split(';');
    const quality = parameters.find(parameter => parameter.trim().startsWith('q='));
    const q = quality ? Number(quality.trim().slice(2)) : 1;
    return [name, Number.isFinite(q) && q >= 0 && q <= 1 ? q : 0];
  }));
  if (tokens.has(wanted)) return tokens.get(wanted) > 0;
  if (wanted === 'identity') return tokens.get('*') !== 0;
  return tokens.get('*') > 0;
}

/** One closed/open/suffix byte range. null means absent; false means unsatisfiable. */
export function parseRange(value, size) {
  if (value === undefined) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2]) || !size) return false;
  const lo = match[1] ? Number(match[1]) : null, hi = match[2] ? Number(match[2]) : null;
  if ((lo !== null && !Number.isSafeInteger(lo)) || (hi !== null && !Number.isSafeInteger(hi))) return false;
  if (lo === null) return hi > 0 ? {start: Math.max(0, size - hi), end: size - 1} : false;
  if (lo >= size || (hi !== null && hi < lo)) return false;
  return {start: lo, end: hi === null ? size - 1 : Math.min(hi, size - 1)};
}

function wait(ms, signal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, {once: true});
  });
}

/**
 * A loopback-only, single-arm-at-a-time static benchmark server.
 *
 * Body counters describe successful Node writable callbacks, not TCP traffic
 * or proof of receipt by a browser. A failed write's possible prefix is separate.
 * Shaping uses one aggregate token budget across ALL response bodies. Latency
 * is a fixed delay before each response's headers, not an Internet simulation.
 */
export async function startPerformanceServer({
  distRoot, sdks, images, port = 0, basePath = '/try-playwright-testing/',
  nativeIsolation = true, ledgerLimit = 8192,
}) {
  requireValue(/^\/(?:[A-Za-z0-9_-]+\/)+$/.test(basePath), 'A fixed absolute basePath ending in / is required.');
  requireValue(Number.isInteger(port) && port >= 0 && port <= 65535, 'Invalid loopback port.');
  requireValue(Number.isInteger(ledgerLimit) && ledgerLimit >= 16 && ledgerLimit <= 65536, 'Invalid bounded ledger limit.');
  const root = await fsp.realpath(distRoot);
  const directories = {};
  for (const [id, supplied] of Object.entries(sdks ?? {})) {
    requireValue(identifier.test(id), 'Invalid SDK identifier.');
    const descriptor = typeof supplied === 'string' ? {path: supplied} : supplied;
    const directory = await fsp.realpath(descriptor.path);
    requireValue((await fsp.stat(directory)).isDirectory(), 'SDK root must be a directory.');
    await fsp.access(path.join(directory, 'web.mjs'));
    directories[id] = {...descriptor, path: directory};
  }
  const imageFiles = {};
  for (const [id, supplied] of Object.entries(images ?? {})) {
    requireValue(identifier.test(id), 'Invalid image identifier.');
    const descriptor = typeof supplied === 'string' ? {path: supplied} : supplied;
    const file = await fsp.realpath(descriptor.path), stat = await fsp.stat(file);
    requireValue(stat.isFile() && stat.size > 0, 'Image must be a nonempty regular file.');
    requireValue(descriptor.sha256 === undefined || /^[0-9a-f]{64}$/.test(descriptor.sha256), 'Invalid declared image SHA256.');
    imageFiles[id] = {...descriptor, path: file, bytes: stat.size, fingerprint: fingerprint(stat)};
  }
  requireValue(Object.keys(directories).length && Object.keys(imageFiles).length, 'Supply staged SDKs and images.');
  let arm, ledger = [], overflow = false, active = 0, sequence = 0;
  let totals = {requests: 0, bodyBytes: 0, attemptedBodyBytes: 0, ambiguousBodyBytes: 0};
  let rateTail = Promise.resolve(), rateCredit = 0, rateUpdatedAt = 0, stopped = false, origin;
  const sockets = new Set(), inflight = new Set();
  const compressedFiles = new Map();
  let compressionPreparation = {ready: false, encoding: 'gzip', level: 6}, preparing = false;

  function setVariant(value, {browserClosed = false} = {}) {
    requireValue(browserClosed === true, 'setVariant requires the controller to confirm the prior browser is closed.');
    requireValue(active === 0 && inflight.size === 0, 'Prior HTTP responses are still active.');
    requireValue(!preparing, 'Static compression preparation is still active.');
    requireValue(!stopped, 'Server is stopped.');
    requireValue(identifier.test(value.id) && directories[value.sdk] && imageFiles[value.image], 'Unknown variant, SDK or image.');
    const disk = {mode: 'http', ...value.disk};
    requireValue(disk.mode === 'http', 'Worker SDK has no supported bytes/buffer distro spec; use an explicitly separate SDK extension.');
    if (disk.chunkSize !== undefined)
      requireValue(Number.isInteger(disk.chunkSize) && disk.chunkSize >= 4096 && disk.chunkSize <= 4 * 1024 * 1024
        && (disk.chunkSize & (disk.chunkSize - 1)) === 0, 'chunkSize must be a power of two between 4KiB and 4MiB.');
    if (disk.prefetch !== undefined)
      requireValue(disk.prefetch === false || (Number.isSafeInteger(disk.prefetch) && disk.prefetch >= 0
        && disk.prefetch <= imageFiles[value.image].bytes), 'prefetch must be false or a bounded byte count.');
    requireValue(disk.cacheTurns === undefined || typeof disk.cacheTurns === 'boolean', 'cacheTurns must be an explicit boolean.');
    const shaping = {latencyMs: 0, bytesPerSecond: 0, burstBytes: 65536, ...value.shaping};
    requireValue(Number.isFinite(shaping.latencyMs) && shaping.latencyMs >= 0 && shaping.latencyMs <= 5000, 'Invalid fixed response latency.');
    requireValue(Number.isFinite(shaping.bytesPerSecond) && shaping.bytesPerSecond >= 0
      && shaping.bytesPerSecond <= 1e10, 'Invalid aggregate body byte rate.');
    requireValue(Number.isInteger(shaping.burstBytes) && shaping.burstBytes >= 1
      && shaping.burstBytes <= 1024 * 1024, 'Invalid aggregate burst bound.');
    const cpus = value.cpus ?? 4, memoryMiB = value.memoryMiB ?? 2048;
    requireValue(Number.isInteger(cpus) && cpus >= 1 && cpus <= 8
      && Number.isInteger(memoryMiB) && memoryMiB >= 512 && memoryMiB <= 4096, 'Invalid guest allocation.');
    const contentEncoding = value.contentEncoding ?? 'identity';
    requireValue(['identity', 'gzip'].includes(contentEncoding), 'Supported contentEncoding is identity or gzip.');
    requireValue(contentEncoding === 'identity' || compressionPreparation.ready,
      'Call and await prepareCompression() before selecting a gzip arm or starting timed navigation.');
    arm = {id: value.id, sdk: value.sdk, image: value.image, cpus, memoryMiB, disk, shaping, contentEncoding};
    ledger = []; overflow = false; sequence = 0;
    totals = {requests: 0, bodyBytes: 0, attemptedBodyBytes: 0, ambiguousBodyBytes: 0};
    rateTail = Promise.resolve(); rateCredit = shaping.burstBytes; rateUpdatedAt = performance.now();
    return metadata();
  }

  function metadata() {
    if (!arm) return undefined;
    return {...structuredClone(arm), sdkMetadata: {...directories[arm.sdk]},
      imageMetadata: {...imageFiles[arm.image]}, nativeIsolation, basePath,
      compressionPreparation: {...compressionPreparation},
      accounting: 'Server body bytes accepted by successful writable callbacks; excludes HTTP/TCP framing and is not browser receipt or wire traffic.'};
  }

  function wrapper() {
    const patch = {cacheTurns: arm.disk.cacheTurns ?? false};
    if (arm.disk.chunkSize !== undefined) patch.chunkSize = arm.disk.chunkSize;
    if (arm.disk.prefetch !== undefined) patch.prefetch = arm.disk.prefetch;
    const entry = `${basePath}unkernel/sdk/${arm.sdk}/web.mjs`;
    const info = {variantId: arm.id, sdk: arm.sdk, image: arm.image,
      disk: arm.disk, cacheTurns: patch.cacheTurns, imageBytes: imageFiles[arm.image].bytes};
    return `// Generated benchmark wrapper; original SDK assets are unchanged.\n`
      + `import * as SDK from ${JSON.stringify(entry)};\nexport * from ${JSON.stringify(entry)};\n`
      + `export const performanceVariant = Object.freeze(${JSON.stringify(info)});\n`
      + `export function createKernel(options = {}) {\n`
      + `  if (!options.distro || options.distro.kind !== 'http') throw Error('Expected the fixed HTTP distro spec.');\n`
      + `  try { window.dispatchEvent(new CustomEvent('try-playwright:performance-variant', {detail: {version: 1, ...performanceVariant, atPageMs: performance.now()}})); } catch {}\n`
      + `  return SDK.createKernel({...options, distro: {...options.distro, ...${JSON.stringify(patch)}}});\n}\n`;
  }

  async function safeFile(directory, relative) {
    const candidate = path.resolve(directory, relative);
    if (!isInside(directory, candidate)) return null;
    try {
      const real = await fsp.realpath(candidate);
      if (!isInside(directory, real)) return null;
      const stat = await fsp.stat(real);
      return stat.isFile() ? {file: real, stat} : null;
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
      throw error;
    }
  }

  async function prepareCompression() {
    requireValue(active === 0 && inflight.size === 0 && !preparing && !stopped,
      'Prepare compression outside navigation, with no active HTTP responses.');
    if (compressionPreparation.ready) return {...compressionPreparation};
    preparing = true;
    const started = performance.now(), visited = new Set();
    let fileCount = 0, decodedBytes = 0, encodedBytes = 0;
    async function walk(directory, approvedRoot) {
      const real = await fsp.realpath(directory);
      if (!isInside(approvedRoot, real) || visited.has(real)) return;
      visited.add(real);
      for (const entry of await fsp.readdir(real, {withFileTypes: true})) {
        const candidate = path.join(real, entry.name);
        if (entry.isDirectory()) await walk(candidate, approvedRoot);
        else if (compressible.has(path.extname(entry.name).toLowerCase())) {
          const served = await safeFile(approvedRoot, path.relative(approvedRoot, candidate));
          if (!served) continue;
          const key = served.file + ':' + fingerprint(served.stat);
          if (compressedFiles.has(key)) continue;
          fileCount++;
          decodedBytes += served.stat.size;
          requireValue(fileCount <= 4096 && decodedBytes <= 256 * 1024 * 1024,
            'Static compression preparation exceeds the bounded asset inventory.');
          const bytes = await fsp.readFile(served.file);
          requireValue(fingerprint(await fsp.stat(served.file)) === fingerprint(served.stat),
            'Static asset changed during compression preparation.');
          const encoded = await compress(bytes, {level: 6});
          encodedBytes += encoded.length;
          requireValue(encodedBytes <= 128 * 1024 * 1024, 'Encoded static cache exceeds 128MiB.');
          compressedFiles.set(key, encoded);
        }
      }
    }
    try {
      await walk(root, root);
      for (const sdk of Object.values(directories)) await walk(sdk.path, sdk.path);
      compressionPreparation = {ready: true, encoding: 'gzip', level: 6,
        fileCount, decodedBytes, encodedBytes, elapsedMs: performance.now() - started,
        scope: 'Prepared static JS/MJS/CSS/Wasm/JSON only; image and Range responses remain identity; generated config/wrapper remain identity.'};
      return {...compressionPreparation};
    } catch (error) {
      compressedFiles.clear();
      compressionPreparation = {ready: false, encoding: 'gzip', level: 6, error: String(error)};
      throw error;
    } finally { preparing = false; }
  }

  async function handle(request, response) {
    active++;
    const started = performance.now();
    const row = {id: ++sequence, variantId: arm?.id, method: request.method,
      url: request.url, urlClass: 'unknown', range: request.headers.range ?? null,
      status: null, expectedBodyBytes: 0, attemptedBodyBytes: 0, bodyBytes: 0,
      contentEncoding: 'identity', decodedSize: null, encodedSize: null, vary: null,
      ambiguousBodyBytes: 0, firstByteMs: null, headersMs: null, endMs: null,
      startedAt: new Date().toISOString(), complete: false};
    totals.requests++;
    if (ledger.length < ledgerLimit) ledger.push(row); else overflow = true;
    const controller = new AbortController();
    response.once('close', () => {
      if (!response.writableFinished) controller.abort(Error('Client closed the response.'));
    });
    response.on('error', error => controller.abort(error));
    const signal = controller.signal;
    const headers = {};
    if (nativeIsolation) Object.assign(headers, {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    async function write(chunk) {
      if (signal.aborted) throw signal.reason;
      const {bytesPerSecond, burstBytes} = arm?.shaping ?? {bytesPerSecond: 0, burstBytes: 65536};
      let release;
      if (bytesPerSecond) {
        const previous = rateTail;
        rateTail = new Promise(resolve => { release = resolve; });
        await previous;
      }
      try {
        if (bytesPerSecond) {
          for (;;) {
            const now = performance.now();
            rateCredit = Math.min(burstBytes, rateCredit + Math.max(0, now - rateUpdatedAt) * bytesPerSecond / 1000);
            rateUpdatedAt = now;
            if (rateCredit >= chunk.length) break;
            await wait(Math.max(1, 1000 * (chunk.length - rateCredit) / bytesPerSecond), signal);
          }
          rateCredit -= chunk.length;
        }
        if (signal.aborted) throw signal.reason;
        row.attemptedBodyBytes += chunk.length;
        totals.attemptedBodyBytes += chunk.length;
        await new Promise((resolve, reject) => {
          try {
            response.write(chunk, error => {
              if (error) {
                row.ambiguousBodyBytes += chunk.length;
                totals.ambiguousBodyBytes += chunk.length;
                reject(error);
              } else {
                row.firstByteMs ??= performance.now() - started;
                row.bodyBytes += chunk.length;
                totals.bodyBytes += chunk.length;
                resolve();
              }
            });
          } catch (error) { reject(error); }
        });
      } finally {
        // The lock includes the writable callback. Time blocked on a slow
        // connection earns no new credit; this can be slower, never multiply
        // the requested aggregate rate by the number of connections.
        if (bytesPerSecond) {
          rateUpdatedAt = performance.now();
          release();
        }
      }
    }
    async function send(status, extra, body, file) {
      row.status = status;
      if (arm?.shaping.latencyMs) await wait(arm.shaping.latencyMs, signal);
      if (signal.aborted) throw signal.reason;
      response.writeHead(status, {...headers, ...extra});
      row.headersMs = performance.now() - started;
      row.expectedBodyBytes = request.method === 'HEAD' ? 0 : file ? file.end - file.start + 1 : body?.length ?? 0;
      row.decodedSize ??= file ? Math.max(0, file.end - file.start + 1) : body?.length ?? 0;
      row.encodedSize ??= file ? Math.max(0, file.end - file.start + 1) : body?.length ?? 0;
      row.vary = extra.Vary ?? null;
      const chunkSize = Math.min(65536, arm?.shaping.bytesPerSecond ? arm.shaping.burstBytes : 65536);
      if (request.method !== 'HEAD') {
        if (file && file.end >= file.start) {
          const stream = fs.createReadStream(file.file, {start: file.start, end: file.end, highWaterMark: chunkSize});
          const abort = () => stream.destroy(signal.reason);
          signal.addEventListener('abort', abort, {once: true});
          try { for await (const chunk of stream) await write(chunk); }
          finally { signal.removeEventListener('abort', abort); stream.destroy(); }
        } else if (body) {
          for (let offset = 0; offset < body.length; offset += chunkSize)
            await write(body.subarray(offset, offset + chunkSize));
        }
      }
      await new Promise((resolve, reject) => {
        const finish = () => { row.complete = true; response.removeListener('close', close); resolve(); };
        const close = () => { response.removeListener('finish', finish); reject(signal.reason ?? Error('Response closed before finish.')); };
        response.once('finish', finish);
        response.once('close', close);
        response.end();
      });
    }
    const text = (status, message, extra = {}) => {
      const body = Buffer.from(message);
      row.contentEncoding = 'identity'; row.decodedSize = body.length; row.encodedSize = body.length;
      return send(status, {'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length, ...extra}, body);
    };
    try {
      if (!arm) { row.urlClass = 'unconfigured'; await text(503, 'Select a benchmark variant first.'); return; }
      if (preparing) { await text(503, 'Static compression preparation is still active.'); return; }
      if (!['GET', 'HEAD'].includes(request.method)) { await text(405, 'Read-only benchmark server.', {Allow: 'GET, HEAD'}); return; }
      const url = new URL(request.url, origin);
      if (url.origin !== origin) { await text(400, 'Invalid request origin.'); return; }
      let pathname;
      try { pathname = decodeURIComponent(url.pathname); }
      catch { await text(400, 'Invalid path encoding.'); return; }
      if (pathname.includes('\0') || pathname.includes('\\') || pathname.split('/').some(part => part === '..')) {
        await text(400, 'Invalid path.'); return;
      }
      if (!pathname.startsWith(basePath)) { await text(404, 'Outside benchmark scope.'); return; }
      const relative = pathname.slice(basePath.length);
      if (relative === 'unkernel/config.json') {
        row.urlClass = 'config';
        const body = Buffer.from(JSON.stringify({
          sdk: `variants/${arm.id}/wrapper.mjs`, images: {chromium: 'chromium.erofs'},
          cpus: arm.cpus, memoryMiB: arm.memoryMiB, timeoutMs: 180000,
        }));
        await send(200, {'Content-Type': mimeTypes['.json'], 'Cache-Control': 'no-store', 'Content-Length': body.length}, body);
        return;
      }
      if (relative === `unkernel/variants/${arm.id}/wrapper.mjs`) {
        row.urlClass = 'wrapper';
        const body = Buffer.from(wrapper());
        await send(200, {'Content-Type': mimeTypes['.mjs'], 'Cache-Control': 'no-store', 'Content-Length': body.length}, body);
        return;
      }
      let served, declaredSha256;
      if (relative === 'unkernel/chromium.erofs') {
        row.urlClass = 'image';
        const image = imageFiles[arm.image], stat = await fsp.stat(image.path);
        requireValue(fingerprint(stat) === image.fingerprint, 'Selected immutable image changed after staging.');
        served = {file: image.path, stat};
        declaredSha256 = image.sha256;
      } else if (relative.startsWith('unkernel/sdk/')) {
        row.urlClass = 'sdk';
        const [, , sdk, ...parts] = relative.split('/');
        if (directories[sdk]) served = await safeFile(directories[sdk].path, parts.join('/'));
      } else if (!relative.startsWith('unkernel/variants/')) {
        row.urlClass = relative === '' || relative === 'index.html' ? 'document' : 'frontend';
        served = await safeFile(root, relative || 'index.html');
      }
      if (!served) { await text(404, 'Not found.'); return; }
      const {file, stat} = served;
      const eligible = row.urlClass !== 'image' && compressible.has(path.extname(file).toLowerCase());
      const negotiated = eligible && arm.contentEncoding === 'gzip';
      let encoded;
      if (negotiated && !request.headers.range && acceptsEncoding(request.headers['accept-encoding'], 'gzip')) {
        encoded = compressedFiles.get(file + ':' + fingerprint(stat));
        requireValue(encoded, 'Static gzip asset was not prepared before navigation, or changed afterward.');
        row.contentEncoding = 'gzip';
      } else if (negotiated && !acceptsEncoding(request.headers['accept-encoding'], 'identity')) {
        await text(406, 'No acceptable prepared content encoding.', {Vary: 'Accept-Encoding'}); return;
      }
      row.decodedSize = stat.size;
      row.encodedSize = encoded?.length ?? stat.size;
      const etag = '"' + (declaredSha256 ?? fingerprint(stat)) + (encoded ? '-gzip' : '') + '"';
      const common = {
        'Content-Type': mimeTypes[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'Accept-Ranges': 'bytes', ETag: etag, 'Last-Modified': stat.mtime.toUTCString(),
        'Cache-Control': row.urlClass === 'image' || row.urlClass === 'sdk' ? 'public, max-age=31536000, immutable' : 'no-cache',
        ...(negotiated ? {Vary: 'Accept-Encoding'} : {}),
        ...(encoded ? {'Content-Encoding': 'gzip'} : {}),
      };
      if (request.headers['if-none-match']?.split(',').map(value => value.trim()).includes(etag)) {
        await send(304, common); return;
      }
      if (encoded) {
        await send(200, {...common, 'Content-Length': encoded.length}, encoded);
        return;
      }
      let rangeHeader = request.headers.range;
      const ifRange = request.headers['if-range'];
      if (ifRange && ifRange !== etag && !(Number.isFinite(Date.parse(ifRange))
        && Math.floor(stat.mtimeMs / 1000) * 1000 <= Date.parse(ifRange))) rangeHeader = undefined;
      const range = parseRange(rangeHeader, stat.size);
      if (range === false) { await text(416, 'Unsatisfiable byte range.', {...common, 'Content-Range': `bytes */${stat.size}`}); return; }
      const start = range?.start ?? 0, end = range?.end ?? stat.size - 1;
      row.decodedSize = row.encodedSize = Math.max(0, end - start + 1);
      await send(range ? 206 : 200, {...common, 'Content-Length': Math.max(0, end - start + 1),
        ...(range ? {'Content-Range': `bytes ${start}-${end}/${stat.size}`} : {})}, undefined, {file, start, end});
    } catch (error) {
      row.error = String(error);
      if (!response.headersSent && !response.destroyed) {
        try { await text(500, 'Benchmark server failure.'); } catch {}
      }
      if (!response.writableFinished) response.destroy();
    } finally {
      row.endMs = performance.now() - started;
      if (!row.complete && !row.error) row.error = 'Response did not finish.';
      active--;
    }
  }
  const server = http.createServer((request, response) => {
    const promise = handle(request, response);
    inflight.add(promise);
    promise.catch(() => undefined).finally(() => inflight.delete(promise));
  });
  server.requestTimeout = 180000;
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 1000;
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const address = server.address();
  origin = `http://127.0.0.1:${address.port}`;
  return {
    origin, url: origin + basePath, address,
    setVariant, prepareCompression,
    snapshot: () => ({metadata: metadata(), rows: structuredClone(ledger), overflow, active,
      inflight: inflight.size, totals: {...totals}, stopped, compressionPreparation: {...compressionPreparation}}),
    async stop() {
      if (stopped) return;
      stopped = true;
      const closed = new Promise(resolve => server.close(resolve));
      for (const socket of sockets) socket.destroy();
      await closed;
      await Promise.allSettled([...inflight]);
    },
  };
}
