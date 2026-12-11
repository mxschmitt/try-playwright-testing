const output = document.querySelector('#results');
const button = document.querySelector('#run');
const release = 'https://github.com/mxschmitt/try-playwright-testing/releases/download/hosting-probe-20261211/';
const apiAsset = 'https://api.github.com/repos/mxschmitt/try-playwright-testing/releases/tags/hosting-probe-20261211';

async function probe(label, url, headers = {}) {
  const started = performance.now();
  try {
    const response = await fetch(url, {
      headers, credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(20000),
    });
    const reader = response.body?.getReader();
    let bytes = 0;
    const chunks = [];
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 131072) {
        await reader.cancel();
        throw new Error('Response exceeded the 128 KiB probe bound.');
      }
      chunks.push(value);
    }
    const joined = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; }
    const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', joined))]
      .map(x => x.toString(16).padStart(2, '0')).join('');
    return {
      label, ok: response.ok, status: response.status, type: response.type,
      finalOrigin: new URL(response.url).origin, bytes, sha256: digest,
      headers: Object.fromEntries(response.headers.entries()),
      elapsedMs: Math.round(performance.now() - started),
    };
  } catch (error) {
    return { label, ok: false, error: String(error), elapsedMs: Math.round(performance.now() - started) };
  }
}

async function run() {
  button.disabled = true;
  const result = {
    startedAt: new Date().toISOString(), origin: location.origin,
    crossOriginIsolated, sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    serviceWorkerControlled: Boolean(navigator.serviceWorker?.controller),
    checks: [],
  };
  window.__hostingProbe = result;
  const display = () => { output.textContent = JSON.stringify(result, null, 2); };
  display();
  const cases = [
    ['same-origin tiny range', './range-probe.bin', { Range: 'bytes=16-79' }],
    ['same-origin invalid range', './range-probe.bin', { Range: 'bytes=65536-' }],
    ['release tiny range', release + 'range-probe.bin', { Range: 'bytes=16-79' }],
    ['release entire tiny file', release + 'range-probe.bin', {}],
    ['release API binary range',
      'https://api.github.com/repos/mxschmitt/try-playwright-testing/releases/assets/866698051',
      { Accept: 'application/octet-stream', Range: 'bytes=16-79' }],
    ['release image tiny range',
      'https://github.com/mxschmitt/try-playwright-testing/releases/download/chromium-image-experiment-20261211/chromium.erofs',
      { Range: 'bytes=16-79' }],
    ['same-origin image tiny range', './unkernel/chromium.erofs', { Range: 'bytes=16-79' }],
    ['release API metadata', apiAsset, { Accept: 'application/vnd.github+json' }],
  ];
  for (const [label, url, headers] of cases) {
    result.checks.push(await probe(label, url, headers));
    display();
  }
  result.finishedAt = new Date().toISOString();
  result.done = true;
  display();
  button.disabled = false;
}
button.addEventListener('click', run);
if (new URL(location.href).searchParams.has('autorun')) void run();
