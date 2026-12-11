// Benchmark-only browser adapter. No SDK, image or product source is patched.
export const stockCacheDescriptor = Object.freeze({
  kind: 'stock-playwright-cached-data-overlay-v1',
  bytes: 3230492,
  runtime: {
    node: '20.19.2', v8: '11.3.244.8-node.38', arch: 'arm64', platform: 'linux',
    cachedDataVersionTag: 288914376,
    wrapperSha256: 'c7ef4cb391930735912f25b4471d4e183028d51d00c3f8e23ac4f409e46e86b3',
  },
  files: [
    {name: 'compile.cjs', bytes: 1761, sha256: '76357e4b176efbcc27c1c9bd573c59454bf8f2418defd570f23baeb93c900b45'},
    {name: 'coreBundle.bin', bytes: 1919976, sha256: 'db81399a8abfd4ab21edd1e15116057d6ea0d87554a0c5f769d6c6ee69f19c34'},
    {name: 'metadata.json', bytes: 1014, sha256: '7bb93a39e38bf1f787d65fd083a5dc7dff1987c095acabceb81d199c09833b6f'},
    {name: 'preload.cjs', bytes: 3138, sha256: '99aa85df5c09d7f2595890fa054bdde2510a05e0d9589824db7dba68ab940ff2'},
    {name: 'spec.cjs', bytes: 651, sha256: 'e56d4071d69900996f91711718bafeaef6866e0187917ed5e09075be9c2df958'},
    {name: 'utilsBundle.bin', bytes: 1303952, sha256: 'c29431bbbdbe0f83e5106225b36227cd2b9ca51d0421a7fc2dd32433d86d172a'},
  ],
  sources: [
    {path: '/opt/node_modules/playwright-core/lib/coreBundle.js', bytes: 3585406,
      sha256: '829521b67ed7be90c7d6d6098ff39f2241562d47e4ad7ccab13710924a56001d',
      dataBytes: 1919976},
    {path: '/opt/node_modules/playwright-core/lib/utilsBundle.js', bytes: 3085095,
      sha256: '75f1431ea7ee00b2b291a0a72d4fa1c07ae04d999f21a00cd03b8f454a5840fc',
      dataBytes: 1303952},
  ],
});

const must = (condition, message) => { if (!condition) throw Error(message); };
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');

/** The caller must supply a descriptor from a separately verified staging receipt. */
export function validateStockCacheDescriptor(descriptor) {
  must(descriptor?.kind === stockCacheDescriptor.kind && descriptor.runtime
    && descriptor.files?.length === 6 && descriptor.sources?.length === 2,
  'Expected an explicit complete stock cache descriptor.');
  const tag = descriptor.runtime.cachedDataVersionTag;
  must(Number.isInteger(tag) && tag >= 0 && tag <= 0xffffffff, 'A fixed actual cache tag is required.');
  for (const [key, value] of Object.entries(stockCacheDescriptor.runtime)) {
    if (key !== 'cachedDataVersionTag')
      must(descriptor.runtime[key] === value, `Cache descriptor runtime differs: ${key}`);
  }
  const names = descriptor.files.map(file => file.name);
  must(new Set(names).size === 6
    && [...names].sort().join(',') === stockCacheDescriptor.files.map(file => file.name).sort().join(','),
  'Cache descriptor file set differs.');
  let total = 0;
  for (const file of descriptor.files) {
    must(Number.isSafeInteger(file.bytes) && file.bytes > 0 && /^[0-9a-f]{64}$/.test(file.sha256),
      'Cache descriptor requires bounded files and exact SHA256 pins.');
    const bound = file.name.endsWith('.bin') ? 16 * 1024 * 1024 : 65536;
    must(file.bytes <= bound, 'Cache descriptor file exceeds its bound.');
    total += file.bytes;
    if (['compile.cjs', 'preload.cjs', 'spec.cjs'].includes(file.name)) {
      const fixed = stockCacheDescriptor.files.find(row => row.name === file.name);
      must(file.bytes === fixed.bytes && file.sha256 === fixed.sha256, 'Fixed cache loader helper differs.');
    }
  }
  must(total === descriptor.bytes && total <= 16 * 1024 * 1024 + 131072,
    'Cache descriptor aggregate differs or exceeds its bound.');
  const sourcePaths = descriptor.sources.map(source => source.path);
  must(new Set(sourcePaths).size === 2, 'Cache descriptor source paths must be distinct.');
  for (const fixed of stockCacheDescriptor.sources) {
    const source = descriptor.sources.find(row => row.path === fixed.path);
    const dataName = fixed.path.endsWith('/coreBundle.js') ? 'coreBundle.bin' : 'utilsBundle.bin';
    const data = descriptor.files.find(row => row.name === dataName);
    must(source?.bytes === fixed.bytes && source.sha256 === fixed.sha256 && source.dataBytes === data.bytes,
      'Cache descriptor must retain the exact stock source bytes.');
  }
  return descriptor;
}

async function fetchPinned(url, pin, signal) {
  const response = await fetch(url, {signal});
  must(response.ok && response.body, `Cache asset request failed: ${pin.name}`);
  const reader = response.body.getReader();
  const bytes = new Uint8Array(pin.bytes);
  let offset = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      if (offset + value.byteLength > bytes.byteLength) {
        await reader.cancel('Pinned cache asset exceeded its byte bound.');
        throw Error(`Cache asset is too large: ${pin.name}`);
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
  } finally { reader.releaseLock(); }
  must(offset === pin.bytes && hex(await crypto.subtle.digest('SHA-256', bytes)) === pin.sha256,
    `Cache asset identity differs: ${pin.name}`);
  return bytes;
}

/**
 * Preserve the playground's fresh /work, Node and Chromium lifecycles.
 * Fetch and hash the cache at the first Run, not during Linux preparation.
 * Only the exact existing benchmark invocation is eligible for this adapter.
 */
export function wrapStockCachedKernel(SDK, kernel, {assetBase, signal, descriptor = stockCacheDescriptor} = {}) {
  validateStockCacheDescriptor(descriptor);
  const base = new URL(assetBase);
  must(base.origin === location.origin && !base.username && !base.password
    && !base.search && !base.hash && base.pathname.endsWith('/'), 'Cache assets must use a fixed same-origin directory.');
  must(typeof SDK.MemoryFs === 'function', 'SDK lacks MemoryFs.');
  let payload, active, broken = false, run = 0;
  const event = (phase, data = {}) => {
    try {
      window.dispatchEvent(new CustomEvent('try-playwright:performance-cache', {
        detail: {version: 1, phase, run, atPageMs: performance.now(), ...data},
      }));
    } catch { /* The observer does not change execution. */ }
  };
  const load = () => payload ??= Promise.all(descriptor.files.map(async pin =>
    [pin.name, await fetchPinned(new URL(pin.name, base), pin, signal)]));

  async function mountWork(guestPath, source, options) {
    if (guestPath !== '/work') {
      must(guestPath !== '/work/cache', 'The adapter owns the cache mount.');
      return kernel.mount(guestPath, source, options);
    }
    must(!broken && !active, 'The prior cache/work mount has not been released.');
    must(source instanceof SDK.MemoryFs && !source.exists('/cache'),
      'Expected the fresh MemoryFs workspace without a cache directory.');
    const state = active = {run: ++run, spawned: false};
    let workMount, cacheMount;
    try {
      source.mkdir('/cache', 0o555);
      workMount = await kernel.mount(guestPath, source, options);
      event('cache-assets-start');
      const files = await load();
      if (signal?.aborted) throw signal.reason ?? Error('Kernel preparation was cancelled.');
      event('cache-assets-verified', {bytes: descriptor.bytes});
      const cacheFs = new SDK.MemoryFs(Object.fromEntries(files.map(([name, bytes]) => [name, bytes.slice()])));
      cacheMount = await kernel.mount('/work/cache', cacheFs, {...options, readOnly: true});
      state.ready = true;
      event('cache-mounted', {readOnly: true});
      let unmounting;
      return new Proxy(workMount, {
        get(target, key) {
          if (key === 'unmount') return opts => unmounting ??= (async () => {
            try {
              await cacheMount.unmount(opts);
              await workMount.unmount(opts);
              if (active === state) active = undefined;
              event('cache-work-unmounted');
            } catch (error) {
              broken = true;
              throw error;
            }
          })();
          const value = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    } catch (error) {
      broken = true;
      const failures = [error];
      // Returning a rejected mount leaves the product's mount variable unset:
      // release every handle we acquired before propagating that failure.
      for (const mounted of [cacheMount, workMount]) {
        if (mounted) try { await mounted.unmount({timeout: 10000}); }
        catch (cleanupError) { failures.push(cleanupError); }
      }
      throw failures.length === 1 ? error : new AggregateError(failures, 'Cache/work preparation and cleanup failed.');
    }
  }

  function spawn(file, args, options) {
    must(!broken && active?.ready && !active.spawned, 'Expected one fresh Node process per prepared workspace.');
    must(file === 'node' && Array.isArray(args) && args.length === 1 && args[0] === '/work/run.cjs'
      && options?.pty === false && options.cwd === '/work'
      && options.env?.NODE_OPTIONS === '--unhandled-rejections=strict'
      && options.env?.NODE_PATH === '/opt/node_modules:/usr/lib/node_modules:/usr/local/lib/node_modules'
      && options.env?.PLAYWRIGHT_BROWSERS_PATH === '/opt/ms-playwright'
      && options.env?.TRY_PLAYWRIGHT_ENGINE === 'chromium',
    'Cache adapter accepts only the pinned stock benchmark Node invocation.');
    active.spawned = true;
    event('cache-preloaded-spawn');
    return kernel.spawn(file, ['--require', '/work/cache/preload.cjs', ...args], options);
  }

  return new Proxy(kernel, {
    get(target, key) {
      if (key === 'mount') return mountWork;
      if (key === 'spawn') return spawn;
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
