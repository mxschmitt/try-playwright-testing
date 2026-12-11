import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ strict: true, options: {
  url: { type: 'string' }, out: { type: 'string' }, 'full-image': { type: 'boolean', default: false },
} });
if (!values.url || !values.out) throw Error('Supply --url HTTPS_SITE_DIRECTORY --out RESULT_JSON');
const base = new URL(values.url);
if (base.protocol !== 'https:' || !base.pathname.endsWith('/')) throw Error('Use an HTTPS site directory.');
const expected = { bytes: 213225472, sha256: 'cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651' };
const result = { startedAt: new Date().toISOString(), base: base.href, expected, checks: [] };
const image = new URL('unkernel/chromium.erofs', base).href;

async function request(label, url, { method = 'GET', headers = {}, cap = 131072 } = {}) {
  const started = performance.now();
  const response = await fetch(url, {
    method, headers: { 'Accept-Encoding': 'identity', ...headers }, signal: AbortSignal.timeout(180000),
  });
  const hash = createHash('sha256');
  let bytes = 0;
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > cap) { await reader.cancel(); throw Error(`${label} exceeded response bound`); }
      hash.update(value);
    }
  }
  const row = { label, status: response.status, bytes, sha256: hash.digest('hex'),
    headers: Object.fromEntries(response.headers), elapsedMs: Math.round(performance.now() - started) };
  result.checks.push(row);
  return row;
}

try {
  await request('HTML', base.href);
  await request('configuration', new URL('unkernel/config.json', base));
  await request('manifest', new URL('unkernel/setup-manifest.json', base));
  await request('SDK HEAD', new URL('unkernel/sdk/web.mjs', base), { method: 'HEAD' });
  await request('Wasm HEAD', new URL('unkernel/sdk/unkernel.wasm', base), { method: 'HEAD' });
  const head = await request('image HEAD', image, { method: 'HEAD' });
  if (head.status !== 200 || +head.headers['content-length'] !== expected.bytes) throw Error('Image HEAD mismatch');
  const range = await request('image small range', image, { headers: { Range: 'bytes=16-79' } });
  if (range.status !== 206 || range.bytes !== 64
    || range.headers['content-range'] !== `bytes 16-79/${expected.bytes}`) throw Error('Small range mismatch');
  const invalid = await request('image invalid range', image, { headers: { Range: `bytes=${expected.bytes}-` } });
  if (invalid.status !== 416 || invalid.headers['content-range'] !== `bytes */${expected.bytes}`)
    throw Error('Invalid range mismatch');
  if (values['full-image']) {
    const full = await request('entire Pages image', image, { cap: expected.bytes });
    if (full.status !== 200 || full.bytes !== expected.bytes || full.sha256 !== expected.sha256)
      throw Error('Entire Pages image mismatch');
  }
  result.success = true;
} catch (error) { result.success = false; result.error = String(error); }
result.finishedAt = new Date().toISOString();
await fs.writeFile(values.out, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ success: result.success, error: result.error,
  checks: result.checks.map(({ label, status, bytes, elapsedMs }) => ({ label, status, bytes, elapsedMs })) }, null, 2));
process.exitCode = result.success ? 0 : 1;
