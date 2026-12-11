// Browser-only generation overlay. This mode is preparation, not a timed arm.
const must = (condition, message) => { if (!condition) throw Error(message); };
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
const base64 = bytes => {
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 32768)
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 32768)));
  return btoa(chunks.join(''));
};

export function wrapCacheGenerationKernel(SDK, kernel, helpers) {
  must(Object.keys(helpers).sort().join(',') === 'compile.cjs,generate-preload.cjs,spec.cjs',
    'Expected only the three generation helpers.');
  must(Object.values(helpers).every(text => typeof text === 'string'
    && new TextEncoder().encode(text).length <= 65536), 'Generation helpers exceed their bounds.');
  let used = false, ready = false, spawned = false;
  async function capture(source) {
    const read = (name, limit) => {
      const filename = `/cache-generated/${name}`;
      const size = source.getattr(filename).size;
      must(Number.isSafeInteger(size) && size > 0 && size <= limit, `Invalid generated size: ${name}`);
      const bytes = source.readFile(filename);
      must(bytes.byteLength === size, `Generated file changed: ${name}`);
      return bytes;
    };
    const metadata = JSON.parse(new TextDecoder().decode(read('metadata.json', 65536)));
    const receipt = JSON.parse(new TextDecoder().decode(read('generation-receipt.json', 65536)));
    must(receipt.kind === 'browser-guest-stock-cache-generation-v1'
      && metadata.format === 1 && metadata.packageVersion === '1.64.1'
      && metadata.files?.length === 2, 'Generation metadata is incomplete.');
    const files = [];
    let total = 0;
    for (const name of ['coreBundle.bin', 'utilsBundle.bin', 'metadata.json', 'generation-receipt.json']) {
      const bytes = read(name, name.endsWith('.bin') ? 16 * 1024 * 1024 : 65536);
      total += bytes.length;
      must(total <= 16 * 1024 * 1024 + 131072, 'Generated export exceeds its aggregate bound.');
      const sha256 = hex(await crypto.subtle.digest('SHA-256', bytes));
      if (name.endsWith('.bin')) {
        const entry = metadata.files.find(row => row.name === name);
        must(entry?.dataBytes === bytes.length && entry.dataSha256 === sha256,
          `Generated cache disagrees with its actual guest metadata: ${name}`);
      }
      files.push({name, bytes: bytes.length, sha256, base64: base64(bytes)});
    }
    must(window.__cacheGeneration === undefined, 'Refusing to replace an earlier generated export.');
    Object.defineProperty(window, '__cacheGeneration', {
      value: {kind: 'browser-guest-stock-cache-export-v1', metadata, receipt, files, totalBytes: total},
      writable: false, configurable: false,
    });
  }

  async function mount(guestPath, source, options) {
    must(guestPath === '/work' && !used && source instanceof SDK.MemoryFs
      && !source.exists('/cache') && !source.exists('/cache-generated'),
    'Generation requires one fresh workspace and one Run.');
    used = true;
    let parent, child;
    try {
      source.mkdir('/cache', 0o555);
      parent = await kernel.mount('/work', source, options);
      child = await kernel.mount('/work/cache', new SDK.MemoryFs(helpers), {...options, readOnly: true});
      ready = true;
      let unmounting;
      return new Proxy(parent, {
        get(target, key) {
          if (key === 'unmount') return opts => unmounting ??= (async () => {
            const errors = [];
            try { await capture(source); } catch (error) { errors.push(error); }
            for (const handle of [child, parent]) {
              try { await handle.unmount(opts); } catch (error) { errors.push(error); }
            }
            ready = false;
            if (errors.length) throw new AggregateError(errors, 'Generation export or mount cleanup failed.');
          })();
          const value = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    } catch (error) {
      const errors = [error];
      for (const handle of [child, parent]) {
        if (handle) try { await handle.unmount({timeout: 10000}); }
        catch (cleanupError) { errors.push(cleanupError); }
      }
      throw errors.length === 1 ? error : new AggregateError(errors, 'Generation mount preparation failed.');
    }
  }
  function spawn(file, args, options) {
    must(ready && !spawned && file === 'node' && args?.length === 1 && args[0] === '/work/run.cjs'
      && options?.pty === false && options.cwd === '/work'
      && options.env?.NODE_OPTIONS === '--unhandled-rejections=strict'
      && options.env?.TRY_PLAYWRIGHT_ENGINE === 'chromium',
    'Unexpected generation Node invocation.');
    spawned = true;
    return kernel.spawn(file, ['--require', '/work/cache/generate-preload.cjs', ...args], options);
  }
  return new Proxy(kernel, {
    get(target, key) {
      if (key === 'mount') return mount;
      if (key === 'spawn') return spawn;
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
