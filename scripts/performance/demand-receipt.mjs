// Pure receipt qualification; no SDK imports, timers, browser or network.
import crypto from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {validateHotPlan} from './preload-extension.mjs';

const must = (condition, message) => { if (!condition) throw Error(message); };
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const stockSha = 'cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651';
const stockPng = '0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5';
const stockProgram = '26d75a80faf4049c1e0f9f2ad356084f3f544c3de4cc4654d06e42d112b73e67';
const prefix = '[performance-demand] ';
const integer = value => Number.isSafeInteger(value) && value >= 0;

export function qualifyDemandEvents(events, {imageBytes = 213225472, imageSha256 = stockSha,
  granularity = 262144, maxSnapshots = 512} = {}) {
  must(Array.isArray(events) && events.length <= 4096, 'Expected bounded event journal.');
  must(Number.isSafeInteger(imageBytes) && imageBytes > 0 && imageBytes <= 2147483648
    && /^[0-9a-f]{64}$/.test(imageSha256) && [65536, 262144, 1048576].includes(granularity),
  'Require explicit bounded image identity/granularity.');
  const records = [];
  for (const event of events) {
    const message = event?.detail?.data?.message;
    if (event?.detail?.phase !== 'runtime-log' || typeof message !== 'string' || !message.startsWith(prefix)) continue;
    must(message.length < 600 && Number.isFinite(event.outerMs) && event.outerMs >= 0,
      'Demand observation exceeds bound or lacks an outer clock.');
    const record = JSON.parse(message.slice(prefix.length));
    must(record.version === 1 && ['start', 'snapshot'].includes(record.phase),
      'Demand probe overflow or unknown diagnostic record.');
    must(Number.isFinite(Date.parse(event.detail.at)), 'Demand observation lacks its recorded UTC clock.');
    records.push({...record, outerMs: event.outerMs, at: event.detail.at});
  }
  must(records.length >= 2 && records.length <= maxSnapshots + 1 && records[0].phase === 'start'
    && records.filter(record => record.phase === 'start').length === 1, 'Require one start followed by snapshots.');
  const start = records[0];
  must(start.imageBytes === imageBytes && start.imageSha256 === imageSha256
    && start.granularity === granularity && start.intervalMs === 200
    && start.maxSnapshots === maxSnapshots, 'Demand start identity/options differ.');
  const cells = Math.ceil(imageBytes / granularity), bitmapBytes = Math.ceil(cells / 8);
  let previous = new Uint8Array(bitmapBytes), sequence = 0, reads = 0, requestedBytes = 0,
    elapsedMs = 0, outerMs = start.outerMs;
  const firstObservedChunkOrder = [];
  for (const record of records.slice(1)) {
    must(record.phase === 'snapshot' && record.sequence === ++sequence,
      'Demand snapshot sequence must be contiguous.');
    must(record.imageBytes === imageBytes && record.granularity === granularity
      && integer(record.reads) && record.reads >= reads
      && integer(record.requestedBytes) && record.requestedBytes >= requestedBytes
      && integer(record.elapsedMs) && record.elapsedMs >= elapsedMs
      && record.outerMs >= outerMs && record.invalidReads === 0 && record.counterOverflow === false,
    'Demand counters/clocks/flags differ or regress.');
    must(typeof record.bitmapBase64 === 'string'
      && /^[A-Za-z0-9+/]*={0,2}$/.test(record.bitmapBase64), 'Demand bitmap encoding differs.');
    const bitmap = Buffer.from(record.bitmapBase64, 'base64');
    must(bitmap.length === bitmapBytes && bitmap.toString('base64') === record.bitmapBase64,
      'Demand bitmap length/encoding differs.');
    let uniqueChunks = 0, coveredBytes = 0;
    for (let chunk = 0; chunk < bitmapBytes * 8; chunk++) {
      const mask = 1 << (chunk & 7), byte = chunk >> 3;
      const current = Boolean(bitmap[byte] & mask), was = Boolean(previous[byte] & mask);
      must(!was || current, 'Demand bitmap loses a previously observed chunk.');
      must(chunk < cells || !current, 'Demand bitmap includes out-of-image padding bits.');
      if (!current) continue;
      uniqueChunks++;
      coveredBytes += Math.min(granularity, imageBytes - chunk * granularity);
      if (!was) firstObservedChunkOrder.push(chunk);
    }
    must(record.uniqueChunks === uniqueChunks && record.coveredBytes === coveredBytes,
      'Demand bitmap and reported final counters disagree.');
    previous = bitmap; reads = record.reads; requestedBytes = record.requestedBytes;
    elapsedMs = record.elapsedMs; outerMs = record.outerMs;
  }
  const final = records.at(-1);
  must(final.uniqueChunks > 0 && final.reads > 0, 'Demand union is empty.');
  const ranges = [];
  for (const chunk of firstObservedChunkOrder) {
    const start = chunk * granularity, end = Math.min(imageBytes - 1, start + granularity - 1);
    const previous = ranges.at(-1);
    if (previous && previous.end + 1 === start && end - previous.start + 1 <= 4194304) previous.end = end;
    else ranges.push({start, end});
  }
  return {kind: 'qualified-demand-event-journal-v1', imageBytes, imageSha256, granularity,
    snapshots: sequence, final, records, union: {chunks: final.uniqueChunks,
      coveredBytes: final.coveredBytes, firstObservedChunkOrder, ranges},
    ordering: 'First snapshot introducing each chunk; newly introduced chunks sort ascending within that 200ms observation bucket. Not exact per-call first-demand order.',
    scope: 'Pure event integrity qualification only; no successful task, drain or process closure claim.'};
}

export function qualifyDemandReceipt(receipt, rawReceipt) {
  const raw = Buffer.from(rawReceipt);
  must(raw.length > 0 && raw.length <= 24 * 1024 * 1024
    && isDeepStrictEqual(JSON.parse(raw), receipt), 'Receipt object must match the exact retained bytes.');
  must(receipt?.success === true && receipt.browserClosed === true && receipt.serverClosed === true
    && receipt.outerPidAbsent === true && receipt.pageErrors?.length === 0
    && !receipt.eventOverflow && receipt.browserObservation?.overflow === false,
  'Require successful completed diagnostic with normal observer/process closure guards.');
  must(receipt.arm?.runs === 1 && receipt.arm.idleAfterRunMs >= 1000 && receipt.runs?.length === 1
    && receipt.runs[0].success === true && receipt.runs[0].png?.sha256 === stockPng
    && receipt.sourceSha256 === stockProgram && receipt.finishedAt,
  'Require one successful exact offline task/PNG and at least one second configured drain.');
  const row = receipt.runs[0];
  must(row.idle?.elapsedMs >= 1000 && Number.isFinite(row.idle.end?.atMs)
    && row.idle.end.atMs >= row.resultCollectedAtMs + 1000,
  'Require measured completed idle drain after first result collection.');
  must(receipt.http?.overflow === false && receipt.http.active === 0 && receipt.http.inflight === 0
    && receipt.http.totals?.ambiguousBodyBytes === 0, 'Diagnostic HTTP ledger must be complete/closed.');
  const image = receipt.http.metadata.imageMetadata;
  must(image.bytes === 213225472 && image.sha256 === stockSha, 'Require exact pinned stock image.');
  const events = qualifyDemandEvents(receipt.events);
  must(events.final.outerMs <= row.idle.end.atMs, 'Final snapshot must precede the recorded drain end.');
  return {...events, kind: 'qualified-single-task-demand-diagnostic-v1',
    receiptSha256: sha(raw), sourceArm: receipt.arm.id,
    sourcePins: receipt.provenance, drain: {configuredMs: receipt.arm.idleAfterRunMs,
      elapsedMs: row.idle.elapsedMs, endAtMs: row.idle.end.atMs,
      finalSnapshotBeforeDrainEndMs: row.idle.end.atMs - events.final.outerMs},
    performanceUse: false,
    scope: 'One exact offline first task plus measured idle drain, with normal recorded closure guards. Timer-bearing diagnostic timings are excluded from comparisons.'};
}

export function createDemandHotPlan(qualified) {
  must(qualified?.kind === 'qualified-single-task-demand-diagnostic-v1'
    && qualified.performanceUse === false, 'Derive plans only from a fully qualified diagnostic receipt.');
  return validateHotPlan({kind: 'source-bound-selective-worker-read-plan-v1', phase: 'task',
    chunkSize: qualified.granularity, imageSha256: qualified.imageSha256,
    imageBytes: qualified.imageBytes, receiptSha256: qualified.receiptSha256,
    sourceArm: qualified.sourceArm, cutoffAt: qualified.final.at,
    boundary: 'final-periodic-demand-snapshot-in-one-first-task-plus-idle-diagnostic',
    chunks: qualified.union.chunks, coveredBytes: qualified.union.coveredBytes,
    ranges: qualified.union.ranges,
    ordering: qualified.ordering,
    limitations: ['One fixed offline task, including boot and idle disk demand; not generic arbitrary-program demand.',
      '256KiB union of HttpBase.read calls is demanded disk chunks, not useful file bytes.',
      'Snapshot-bucket ordering is approximate; repeated/internal retry calls remain in raw counters.',
      'Image SHA/chunk size/source receipt are fixed; actual warmed bodies can include normal read-ahead.',
      'Diagnostic timer/logging run is excluded from performance comparisons; candidate must be measured separately.'],
  });
}
