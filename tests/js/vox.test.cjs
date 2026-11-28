// Auto-VOX gate: opens only on sustained speech (>0.018 RMS for 180 ms), closes after 1.15 s of silence.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.join(__dirname, '../../web/console/vox.js')).href);
const DT = 128 / 48000; // one AudioWorklet block at 48 kHz
function run(gate, rms, seconds) { const ev = []; for (let t = 0; t < seconds; t += DT) { const e = gate.feed(rms, DT); if (e) ev.push([e, +t.toFixed(3)]); } return ev; }

test('VOX ignores clicks shorter than 180 ms and background hiss', async () => {
  const { VoxGate } = await load(); const g = new VoxGate();
  assert.deepStrictEqual(run(g, 0.05, 0.15), []);
  assert.deepStrictEqual(run(g, 0.01, 2.0), []);
  assert.strictEqual(g.open, false);
});
test('VOX opens after 180 ms of speech and closes after 1.15 s of silence', async () => {
  const { VoxGate } = await load(); const g = new VoxGate();
  const a = run(g, 0.05, 2.0); assert.strictEqual(a.length, 1); assert.strictEqual(a[0][0], 'start'); assert.ok(a[0][1] >= 0.17 && a[0][1] <= 0.19, a);
  const b = run(g, 0.002, 1.0); assert.deepStrictEqual(b, []);          // pause between words keeps it open
  const c = run(g, 0.05, 0.3); assert.deepStrictEqual(c, []);
  const d = run(g, 0.002, 1.5); assert.strictEqual(d.length, 1); assert.strictEqual(d[0][0], 'stop'); assert.ok(d[0][1] >= 1.14 && d[0][1] <= 1.16, d);
});
test('VOX caps one utterance at MAX_S', async () => {
  const { VoxGate } = await load(); const g = new VoxGate({ MAX_S: 3 });
  const e = run(g, 0.05, 4); assert.deepStrictEqual(e.map((x) => x[0]), ['start', 'stop', 'start']); assert.ok(Math.abs(e[1][1] - 3.0) < 0.01, e);   // capped at 3 s, continuous speech re-opens a new utterance
});
