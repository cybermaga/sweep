// JS core vs Python reference: fingerprints, packets, ordering classes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const C = require('../../web/js/sweep-core.js');

const ROOT = path.resolve(__dirname, '../..');
const PY = process.env.PYTHON || 'python3';

function py(code, input) {
  return execFileSync(PY, ['-c', code], { cwd: ROOT, input: JSON.stringify(input), env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } }).toString();
}

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

function randomManifest(n, r, unicode) {
  const floors = [{ id: 'G', name: unicode ? 'Erdgeschoss Süd' : 'Ground', level: 0 }, { id: 'B2', name: unicode ? 'Подвал B2 🚧' : 'Basement', level: -2 }];
  const zones = [];
  for (let i = 0; i < n; i++) zones.push({ slot: i, id: `z${i}`, floor: floors[i % 2].id, name: unicode && i % 3 === 0 ? `Café ${i} – Ζώνη` : `Room ${i}`, aliases: unicode && i % 4 === 0 ? ['naïve alias', '東'] : [], rect: [i, Math.floor(r() * 50), 1 + Math.floor(r() * 5), 1 + Math.floor(r() * 5)] });
  return { schema_version: 1, site_id: `rand-${n}`, name: unicode ? 'Ünïcødé Site ✓' : 'Rand', floors, zones };
}

const PY_FP = `import sys,json; sys.path.insert(0,'.')
from app.manifest import validate, fingerprint
out=[]
for m in json.load(sys.stdin):
    h,s=fingerprint(validate(m)); out.append([h,s])
print(json.dumps(out))`;

test('fingerprints match Python on presets, random 6..64 plans and Unicode', async () => {
  const r = rng(7);
  const ms = ['campus-12', 'a320-mro-12', 'power-block-26', 'training-8'].map((p) => JSON.parse(fs.readFileSync(path.join(ROOT, 'manifests', p + '.json'))));
  for (const n of [6, 7, 13, 26, 33, 63, 64]) ms.push(randomManifest(n, r, n % 2 === 0));
  const pyOut = JSON.parse(py(PY_FP, ms));
  for (let i = 0; i < ms.length; i++) {
    const fp = await C.fingerprint(C.validateManifest(ms[i]));
    assert.equal(fp.manifest_sha256, pyOut[i][0], `manifest ${i}`);
    assert.equal(fp.site_hash, pyOut[i][1]);
  }
  assert.equal(pyOut[0][1], 0x8c5a); assert.equal(pyOut[1][1], 0xb156); assert.equal(pyOut[2][1], 0xea36);
});

const PY_PKT = `import sys,json; sys.path.insert(0,'.')
from app.codec import encode, decode
out=[]
for h,sid,seq,codes,d in json.load(sys.stdin):
    p=encode(h,sid,seq,codes,tuple(d)); out.append([p, decode(p,len(codes))['codes']])
print(json.dumps(out))`;

test('packets match Python on random 6..64 slot snapshots incl. slot 63', () => {
  const r = rng(11); const cases = [];
  for (let k = 0; k < 120; k++) {
    const n = 6 + Math.floor(r() * 59); const codes = Array.from({ length: n }, () => Math.floor(r() * 6));
    const a = Math.floor(r() * n); let b = Math.floor(r() * n); if (b === a) b = 255;
    cases.push([Math.floor(r() * 65536), Math.floor(r() * 256), Math.floor(r() * 256), codes, r() < 0.2 ? [255, 255] : [a, b]]);
  }
  cases.push([0x1234, 42, 17, (() => { const c = new Array(64).fill(0); Object.entries({ 0: 1, 1: 4, 2: 2, 7: 5, 8: 3, 31: 1, 63: 4 }).forEach(([k, v]) => (c[k] = v)); return c; })(), [63, 1]]);
  const pyOut = JSON.parse(py(PY_PKT, cases));
  cases.forEach(([h, sid, seq, codes, d], i) => {
    const p = C.encodePacket(h, sid, seq, codes, d);
    assert.equal(p, pyOut[i][0]);
    assert.match(p, /^[A-Za-z0-9_-]{44}$/);
    assert.deepEqual(C.decodePacket(p, codes.length).codes, codes);
  });
  assert.equal(pyOut[pyOut.length - 1][0], 'ARI0KhGhAKADAAAAAAAAACAAAAAAAAAAAAAAAIA_ARTN');
  assert.equal(C.crc16(new TextEncoder().encode('123456789')), 0x29b1);
});

test('receiver ordering: duplicate / conflict / stale / gap / new session / rollover', () => {
  const sha = 'x';
  const last = { manifest_sha256: sha, session_id: 42, revision_seq: 5, payload: 'P5' };
  assert.equal(C.classifyIncoming(null, { manifest_sha256: sha, session_id: 42, revision_seq: 0, payload: 'P0' }).kind, 'NEW_SITE');
  assert.equal(C.classifyIncoming(last, { ...last }).kind, 'DUPLICATE');
  assert.equal(C.classifyIncoming(last, { ...last, payload: 'OTHER' }).kind, 'CONFLICT');
  assert.equal(C.classifyIncoming(last, { ...last, revision_seq: 4, payload: 'P4' }).kind, 'STALE');
  assert.equal(C.classifyIncoming(last, { ...last, revision_seq: 6, payload: 'P6' }).kind, 'NEXT');
  const g = C.classifyIncoming(last, { ...last, revision_seq: 9, payload: 'P9' });
  assert.equal(g.kind, 'GAP'); assert.equal(g.missing, 3);
  assert.equal(C.classifyIncoming(last, { ...last, session_id: 43, revision_seq: 1, payload: 'Q1' }).kind, 'NEW_SESSION');
  const at255 = { ...last, revision_seq: 255 };
  assert.equal(C.classifyIncoming(at255, { ...last, session_id: 43, revision_seq: 1, payload: 'R1' }).kind, 'NEW_SESSION');
  assert.equal(C.classifyIncoming(last, { ...last, manifest_sha256: 'y' }).kind, 'NEW_SITE');
});

test('malformed packets rejected', () => {
  const good = 'AYxaKgIAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAH_ya7';
  assert.throws(() => C.decodePacket(good + '=', 12));
  assert.throws(() => C.decodePacket(good.slice(1), 12));
  assert.throws(() => C.decodePacket(good.slice(0, -1) + '8', 12), /CRC|non-canonical/);
  assert.throws(() => C.decodePacket(good, 5), /6\.\.64/);
  assert.throws(() => C.validateManifest({ ...randomManifest(5, rng(1), false) }), /zones/);
});

// Round 10: wire code 6 = PERSON_INSIDE, identical in Python and JS; code 7 stays reserved
test('code 6 PERSON_INSIDE packets match Python byte for byte; code 7 rejected', () => {
  const r = rng(610); const cases = [];
  for (let k = 0; k < 120; k++) { const n = 6 + Math.floor(r() * 59); cases.push([Math.floor(r() * 65536), Math.floor(r() * 256), Math.floor(r() * 256), Array.from({ length: n }, () => Math.floor(r() * 7))]); }
  cases.push([0x8c5a, 42, 1, Array(64).fill(6)]);
  const js = cases.map(([a, b, c, d]) => C.encodePacket(a, b, c, d));
  const pyOut = JSON.parse(py(`import sys,json; sys.path.insert(0,'.')
from app import codec
print(json.dumps([codec.encode(a,b,c,d) for a,b,c,d in json.load(sys.stdin)]))`, cases));
  assert.deepEqual(js, pyOut);
  cases.forEach(([, , , d], i) => assert.deepEqual(C.decodePacket(js[i], d.length).codes, d));
  assert.deepEqual(C.CODES[6], ['PERSON_INSIDE', 'UNKNOWN']); assert.equal(C.CODES[7], undefined);
  for (const door of ['UNKNOWN', 'ACCESSIBLE', 'LOCKED']) assert.equal(C.axesCode('PERSON_INSIDE', door), 6);
  assert.throws(() => C.encodePacket(1, 1, 1, Array(6).fill(7)), /invalid code 7/);
  const raw = C.b64urlDecode(js[0]); raw[5] |= 0b111; const crc = C.crc16(raw.subarray(0, 31)); raw[31] = crc >> 8; raw[32] = crc & 255;
  assert.throws(() => C.decodePacket(C.b64urlEncode(raw), cases[0][3].length), /reserved code 7/);
});
