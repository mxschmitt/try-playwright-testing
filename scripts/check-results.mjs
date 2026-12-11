import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
const root = new URL('../results/', import.meta.url);
const json = name => JSON.parse(fs.readFileSync(new URL(name, root)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const guest = json('guest-qualification.json'), summary = json('summary.json');
const http = json('pages-http.json'), fetches = json('browser-fetch.json');
assert.equal(guest.success, true);
assert.equal(guest.browserClosed, true);
assert.equal(guest.pageErrors.length, 0);
assert(!guest.eventOverflow && !guest.requestOverflow);
const first = guest.runs.find(x => x.label === 'default-first');
const repeat = guest.runs.find(x => x.label === 'default-repeat');
assert.equal(first.sessionId, repeat.sessionId);
assert.notEqual(first.runId, repeat.runId);
assert.notEqual(first.pid, repeat.pid);
for (const [row, file] of [[first, 'guest-first.png'], [repeat, 'guest-repeat.png']]) {
  const bytes = fs.readFileSync(new URL(file, root));
  assert.equal(sha(bytes), row.png.sha256);
  assert.equal(bytes.length, row.png.bytes);
  assert.equal(bytes.readUInt32BE(16), 1280);
  assert.equal(bytes.readUInt32BE(20), 720);
  assert(row.events.some(e => e.detail.phase === 'fixture_exit' && e.detail.data.ended.code === 0));
}
assert.equal(first.png.sha256, repeat.png.sha256);
assert(guest.resetEvents.some(e => e.detail.phase === 'session-retired'
  && e.detail.sessionId === first.sessionId && e.detail.data.complete));
assert(guest.resetEvents.some(e => e.detail.phase === 'session-ready'
  && e.detail.sessionId !== first.sessionId));
const syntax = guest.runs.find(x => x.label === 'syntax-failure');
assert(syntax.output.includes('SyntaxError'));
assert.equal(syntax.displayedPngCountAfterFailure, 0);
assert(syntax.events.some(e => e.detail.phase === 'fixture_exit' && e.detail.data.ended.code === 1));
assert(syntax.events.some(e => e.detail.phase === 'session-retired' && e.detail.data.complete));
assert(guest.cancelStdoutBeforeClick.includes('cancel-probe-active'));
assert(guest.cancelEvents.some(e => e.detail.phase === 'spawn_ready' && e.detail.data.pid > 0));
assert(guest.cancelEvents.some(e => e.detail.phase === 'session-retired' && e.detail.data.complete));
const cancelled = guest.cancelEvents.find(e => e.detail.phase === 'warm_run_end');
assert.equal(cancelled.detail.data.success, false);
const recovery = guest.runs.find(x => x.label === 'recovery-after-cancel');
assert.notEqual(recovery.sessionId, cancelled.detail.sessionId);
assert(recovery.events.some(e => e.detail.phase === 'fixture_exit' && e.detail.data.ended.code === 0));
for (const row of summary.runs) {
  const raw = guest.runs.find(x => x.runId === row.runId);
  assert.equal(row.runMs, raw.events.find(x => x.detail.phase === 'warm_run_end').detail.elapsedMs);
}
const full = http.checks.find(x => x.label === 'entire Pages image');
assert.equal(full.bytes, summary.image.bytes);
assert.equal(full.sha256, summary.image.sha256);
assert.equal(http.checks.find(x => x.label === 'image small range').status, 206);
assert.equal(http.checks.find(x => x.label === 'image invalid range').status, 416);
const checks = fetches.hostedProbe.checks;
assert.equal(checks.find(x => x.label === 'same-origin image tiny range').status, 206);
for (const label of ['release tiny range', 'release API binary range', 'release image tiny range'])
  assert.equal(checks.find(x => x.label === label).error, 'TypeError: Failed to fetch');
assert.equal(json('cleanup.json').outerPidAbsent, true);
assert(!guest.requests.some(r => /\/(?:api|service|file-uploads)\//.test(new URL(r.url).pathname)));
assert.equal(guest.imageResponses.length, 544);
for (const response of guest.imageResponses) {
  assert.equal(response.status, 206);
  const [, start, end, total] = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.range);
  assert.equal(+total, summary.image.bytes);
  assert.equal(+response.length, +end - +start + 1);
}
console.log('Retained Pages image, CORS, guest, PNG, timing and cleanup evidence checks passed.');
