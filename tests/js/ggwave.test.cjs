// Real ggwave WASM: TX -> PCM -> RX for the 64-slot reference vector, plus 12 init/free cycles.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const factory = require(path.resolve(__dirname, '../../web/vendor/ggwave.js'));
const C = require('../../web/js/sweep-core.js');

const V4 = 'ARI0KhGhAKADAAAAAAAAACAAAAAAAAAAAAAAAIA_ARTN';
let gwP;
const gw = () => (gwP = gwP || factory());

test('AUDIBLE_NORMAL TX produces 905216 bytes = 226304 samples = 4.7146667 s', async () => {
  const g = await gw(); const p = g.getDefaultParameters(); p.sampleRateOut = 48000;
  const h = g.init(p); assert.ok(h >= 0, 'handle must be >= 0 (0 is valid)');
  try {
    const raw = g.encode(h, V4, g.ProtocolId.GGWAVE_PROTOCOL_AUDIBLE_NORMAL, 25);
    assert.equal(raw.length, 905216);
    const f = new Float32Array(raw.slice().buffer);
    assert.equal(f.length, 226304);
    assert.equal((f.length / 48000).toFixed(7), '4.7146667');
  } finally { g.free(h); }
});

test('real WASM TX -> PCM -> RX round trip of the 64-slot vector, validated by CRC/decoder', async () => {
  const g = await gw(); const p = g.getDefaultParameters();
  const tx = g.init(p); let wave;
  try { wave = new Float32Array(g.encode(tx, V4, g.ProtocolId.GGWAVE_PROTOCOL_AUDIBLE_NORMAL, 25).slice().buffer); } finally { g.free(tx); }
  const pcm = new Float32Array(wave.length + 48000); pcm.set(wave, 12000);       // silence before and after
  const rx = g.init(p); let got = '';
  try {
    for (let i = 0; i + 1024 <= pcm.length; i += 1024) {
      const r = g.decode(rx, new Int8Array(pcm.slice(i, i + 1024).buffer));
      if (r && r.length) got = Buffer.from(r).toString('utf8');
    }
  } finally { g.free(rx); }
  assert.equal(got, V4);
  const d = C.decodePacket(got, 64);
  assert.equal(d.codes[63], 4); assert.deepEqual(d.delta, [63, 1]);
});

test('12 init/free cycles; first handle is 0 and stays valid', async () => {
  const g = await gw(); const p = g.getDefaultParameters(); const seen = [];
  for (let i = 0; i < 12; i++) {
    const h = g.init(p); assert.ok(!(h < 0), `cycle ${i}: init failed`); seen.push(h);
    try { const raw = g.encode(h, 'AYxaKgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD__2jJ', g.ProtocolId.GGWAVE_PROTOCOL_AUDIBLE_FAST, 10); assert.ok(raw.length > 0); }
    finally { g.free(h); }
  }
  assert.equal(seen[0], 0);
});
