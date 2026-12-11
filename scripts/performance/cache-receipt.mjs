import {stockCacheDescriptor, validateStockCacheDescriptor} from './cache-extension.mjs';

const must = (condition, message) => { if (!condition) throw Error(message); };

/** Qualify cache acceptance only; the controller must still check effects/PNG/cleanup. */
export function qualifyStockCacheReceipt(output, descriptor = stockCacheDescriptor) {
  validateStockCacheDescriptor(descriptor);
  must(typeof output === 'string' && output.length <= 1024 * 1024, 'Expected bounded captured output.');
  const records = [];
  for (const line of output.split('\n')) {
    if (line.length > 65536 || !line.trimStart().startsWith('{')) continue;
    try {
      const value = JSON.parse(line);
      if (value?.kind === 'pw-cached-data-stats') records.push(value);
    } catch { /* Ordinary program output is not a receipt. */ }
  }
  must(records.length === 1, 'Expected exactly one cached-data receipt for this fresh Node process.');
  const stats = records[0], expected = descriptor.runtime;
  must(stats.available === true && stats.identity
    && Object.entries(expected).every(([key, value]) => stats.identity[key] === value)
    && stats.identity.nodeOptions === '--unhandled-rejections=strict'
    && JSON.stringify(stats.identity.execArgv) === JSON.stringify(['--require', '/work/cache/preload.cjs']),
  'Cache runtime or invocation identity differs.');
  must(Array.isArray(stats.loads) && stats.loads.length === descriptor.sources.length,
    'Expected both bundle loads and no disabled/fallback/extra rows.');
  const seen = new Set();
  for (const source of descriptor.sources) {
    const row = stats.loads.find(load => load.file === source.path);
    must(row && row.status === 'accepted' && row.dataBytes === source.dataBytes && !seen.has(row.file),
      `Cache was not accepted for ${source.path}.`);
    seen.add(row.file);
    for (const key of ['readAndGuardMs', 'compileMs', 'evaluateMs'])
      must(Number.isFinite(row[key]) && row[key] >= 0, `Missing cache phase ${key}.`);
  }
  return {kind: 'qualified-stock-cache-acceptance-v1', accepted: true, stats};
}
