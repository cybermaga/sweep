// Round 11 · JS (SweepCore) vs Python: escape routing, CRDT merge, 0x03 Ed25519 frames via native WebCrypto.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const C = require('../../web/js/sweep-core.js');

const ROOT = path.resolve(__dirname, '../..');
const PY = process.env.PYTHON || 'python3';
const py = (code, input) => execFileSync(PY, ['-c', code], { cwd: ROOT, input: JSON.stringify(input), env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } }).toString();
const load = (id) => C.validateManifest(require(path.join(ROOT, 'manifests', id + '.json')));
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

test('Delta Campus: Earth Room route flips to The Assembly when Elevator Lobby is blocked', () => {
  const m = load('delta-campus-12'); const nm = (r) => r.map((s) => m.zones[s].name);
  const c = Array(12).fill(0);
  assert.deepEqual(nm(C.safeEscapeRoute(m, c, 9)), ['Earth Room', 'Podcast Studio', 'Call Booths', 'Elevator Lobby']);
  c[2] = 4;
  assert.deepEqual(nm(C.safeEscapeRoute(m, c, 9)), ['Earth Room', 'Podcast Studio', 'The Atrium Stage', 'The Assembly']);
  c[3] = 4; assert.deepEqual(C.safeEscapeRoute(m, c, 9), []);
});

test('adjacency, exits and routes identical to Python on all presets x 300 random maps', () => {
  const r = rng(11); const cases = [];
  for (const id of ['delta-campus-12', 'campus-12', 'a320-mro-12', 'power-block-26', 'training-8']) {
    const m = load(id);
    for (let k = 0; k < 60; k++) cases.push({ id, codes: m.zones.map(() => [0, 1, 2, 3, 4, 4, 5, 6][Math.floor(r() * 8)]), start: Math.floor(r() * m.zones.length) });
  }
  const js = cases.map(({ id, codes, start }) => { const m = load(id); const adj = C.adjacency(m); return { route: C.safeEscapeRoute(m, codes, start), exits: C.exitSlots(m), adj: Object.fromEntries(Object.entries(adj).map(([k, v]) => [k, [...v].sort((a, b) => a - b)])) }; });
  const pyOut = JSON.parse(py(`import sys,json; sys.path.insert(0,'.')
from app.manifest import load_preset; from app import topology as T
out=[]
for c in json.load(sys.stdin):
    m=load_preset(c['id']); a=T.adjacency(m)
    out.append({'route':T.safe_escape_route(m,c['codes'],c['start']),'exits':T.exit_slots(m),'adj':{str(k):sorted(v) for k,v in a.items()}})
print(json.dumps(out))`, cases));
  assert.deepEqual(js, pyOut);
});

test('crdtMergeCodes: commutative, associative, idempotent, equal to Python', () => {
  const codes = [0, 1, 2, 3, 4, 5, 6];
  for (const a of codes) for (const b of codes) for (const c of codes) {
    assert.deepEqual(C.crdtMergeCodes([a], [b]), C.crdtMergeCodes([b], [a]));
    assert.deepEqual(C.crdtMergeCodes([a], [a]), [a]);
    assert.deepEqual(C.crdtMergeCodes(C.crdtMergeCodes([a], [b]), [c]), C.crdtMergeCodes([a], C.crdtMergeCodes([b], [c])));
  }
  const pairs = codes.flatMap((a) => codes.map((b) => [a, b]));
  const pyOut = JSON.parse(py(`import sys,json; sys.path.insert(0,'.')
from app.topology import crdt_merge_codes as J
print(json.dumps([J([a],[b])[0] for a,b in json.load(sys.stdin)]))`, pairs));
  assert.deepEqual(pairs.map(([a, b]) => C.crdtMergeCodes([a], [b])[0]), pyOut);
});

test('0x03: Python-signed frames verify in WebCrypto; every 1-bit flip is forged=false', async () => {
  const r = rng(3); const cases = [];
  for (let k = 0; k < 20; k++) { const n = 1 + Math.floor(r() * 21); cases.push([Math.floor(r() * 65536), Math.floor(r() * 256), Math.floor(r() * 256), Array.from({ length: n }, () => Math.floor(r() * 7))]); }
  const out = JSON.parse(py(`import sys,json,base64; sys.path.insert(0,'.')
from app import codec
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization
k=Ed25519PrivateKey.generate()
pub=k.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
print(json.dumps({'pub':base64.urlsafe_b64encode(pub).decode().rstrip('='),'p':[codec.encode_signed(a,b,c,d,k) for a,b,c,d in json.load(sys.stdin)]}))`, cases));
  const pub = C.b64uDecode(out.pub); assert.equal(pub.length, 32);
  for (let i = 0; i < cases.length; i++) {
    const p = out.p[i]; assert.equal(p.length, 103);
    const f = await C.verifySigned(p, cases[i][3].length, pub, webcrypto.subtle);
    assert.deepEqual(f.codes, cases[i][3]); assert.equal(f.revision_seq, cases[i][2]);
    assert.equal(C.b64uEncode(C.signedBody(...cases[i])), C.b64uEncode(f.body));       // JS and Python bodies are byte-identical
  }
  const raw = C.b64uDecode(out.p[0]); let forged = 0;
  for (let i = 0; i < 77; i++) { const bad = raw.slice(); bad[i] ^= 1 << (i % 8); try { await C.verifySigned(C.b64uEncode(bad), cases[0][3].length, pub, webcrypto.subtle); } catch { forged++; } }
  assert.equal(forged, 77);
  // an "unsigned" spoof (valid structure, random signature, every exit blocked) is rejected
  const spoof = new Uint8Array(77); spoof.set(C.signedBody(0xa30b, 42, 255, Array(12).fill(4))); webcrypto.getRandomValues(spoof.subarray(13));
  await assert.rejects(() => C.verifySigned(C.b64uEncode(spoof), 12, pub, webcrypto.subtle), /signature invalid/);
});

test('0x03: WebCrypto-signed frame verifies in Python', async () => {
  const kp = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const pub = new Uint8Array(await webcrypto.subtle.exportKey('raw', kp.publicKey));
  const body = C.signedBody(0xa30b, 7, 9, [0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 6, 0]);
  const sig = new Uint8Array(await webcrypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, body));
  const frame = new Uint8Array(77); frame.set(body); frame.set(sig, 13);
  const res = JSON.parse(py(`import sys,json,base64; sys.path.insert(0,'.')
from app import codec
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
d=json.load(sys.stdin); pk=Ed25519PublicKey.from_public_bytes(base64.urlsafe_b64decode(d['pub']+'='*(-len(d['pub'])%4)))
ok=codec.decode_signed(d['p'],12,pk)['codes']
bad=bytearray(codec.b64u_decode(d['p'])); bad[40]^=4
try: codec.decode_signed(codec.b64u(bytes(bad)),12,pk); forged=True
except codec.PacketError: forged=False
print(json.dumps({'codes':ok,'forged_accepted':forged}))`, { pub: C.b64uEncode(pub), p: C.b64uEncode(frame) }));
  assert.deepEqual(res.codes, [0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 6, 0]); assert.equal(res.forged_accepted, false);
});

test('0x03 103-char frame fits one ggwave AUDIBLE_FAST message and decodes back', async () => {
  const factory = require(path.join(ROOT, 'web/vendor/ggwave.js')); const g = await factory();
  const p = C.b64uEncode(new Uint8Array(77).fill(7)); const P = g.getDefaultParameters(); P.sampleRateOut = 48000; P.sampleRateInp = 48000;
  for (const proto of ['GGWAVE_PROTOCOL_AUDIBLE_FAST', 'GGWAVE_PROTOCOL_AUDIBLE_NORMAL']) {
    const tx = g.init(P); let wave; try { wave = new Float32Array(g.encode(tx, p, g.ProtocolId[proto], 25).slice().buffer); } finally { g.free(tx); }
    const pcm = new Float32Array(wave.length + 48000); pcm.set(wave, 12000);
    const rx = g.init(P); let got = '';
    try { for (let i = 0; i + 1024 <= pcm.length; i += 1024) { const r = g.decode(rx, new Int8Array(pcm.slice(i, i + 1024).buffer)); if (r && r.length) got = Buffer.from(r).toString('utf8'); } } finally { g.free(rx); }
    assert.equal(got, p, proto); console.log(`# ${proto}: ${(wave.length / 48000).toFixed(2)} s for 103 chars`);
  }
});

test('v4.2 · 0x04 timestamped frame: Python-signed verifies in WebCrypto; expired (TTL > 15 min) and forged are rejected', async () => {
  const now = Math.floor(Date.now() / 1000);
  const cases = [[0xa30b, 9, now, [0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 6, 0]], [0x1234, 255, now - 100, Array(16).fill(5)], [1, 0, now, [6]]];
  const out = JSON.parse(py(`import sys,json,base64; sys.path.insert(0,'.')
from app import codec
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization
k=Ed25519PrivateKey.generate(); pub=k.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
print(json.dumps({'pub':base64.urlsafe_b64encode(pub).decode().rstrip('='),'p':[codec.encode_ts(a,b,c,d,k) for a,b,c,d in json.load(sys.stdin)]}))`, cases));
  const pub = C.b64uDecode(out.pub);
  for (let i = 0; i < cases.length; i++) {
    const p = out.p[i]; assert.equal(p.length, 104);
    const f = await C.verifyTs(p, cases[i][3].length, pub, webcrypto.subtle, now + 10);
    assert.deepEqual(f.codes, cases[i][3]); assert.equal(f.issued_ts, cases[i][2]); assert.equal(f.revision_seq, cases[i][1]);
    assert.equal(C.b64uEncode(C.tsBody(cases[i][0], cases[i][1], cases[i][2], cases[i][3])), C.b64uEncode(f.body));
  }
  await assert.rejects(() => C.verifyTs(out.p[0], 12, pub, webcrypto.subtle, now + 901), (e) => e.expired === true && /expired/.test(e.message));
  await assert.rejects(() => C.verifyTs(out.p[0], 12, pub, webcrypto.subtle, now - 121), /expired/);
  const raw = C.b64uDecode(out.p[0]); raw[6] ^= 1;                 // re-dating the frame breaks the signature
  await assert.rejects(() => C.verifyTs(C.b64uEncode(raw), 12, pub, webcrypto.subtle, now), /signature invalid/);
  assert.equal(C.peekVersion(out.p[0]), 4);
});

test('v5.1 · 0x05 incident frame: Python-signed verifies in WebCrypto; bit flip, wrong key, expired and future are rejected', async () => {
  const now = Math.floor(Date.now() / 1000);
  const out = JSON.parse(py(`
import json, sys
sys.path.insert(0, '.')
from app.audit import Signer
from app import codec
from pathlib import Path
import tempfile
s = Signer(Path(tempfile.mkdtemp()) / "k")
c = [0, 0, 4, 0, 0, 0, 0, 4, 0, 1, 6, 0]
p = codec.encode_inc(0xa30b, 0x0BADF00D, 300, ${now}, 7, c, s.key)
print(json.dumps({"p": p, "pub": s.public_b64, "codes": c}))`, {}));
  assert.equal(out.p.length, 112); assert.equal(C.peekVersion(out.p), 5);
  const pub = C.b64uDecode(out.pub);
  const f = await C.verifyInc(out.p, 12, pub, webcrypto.subtle, now + 10);
  assert.deepEqual(f.codes, out.codes); assert.equal(f.incident_id, 0x0BADF00D); assert.equal(f.revision, 300); assert.equal(f.obs_age_s, 70); assert.equal(f.site_hash, 0xa30b);
  // the JS body is byte-identical to the Python body
  assert.deepEqual([...C.incBody(0xa30b, 0x0BADF00D, 300, now, 7, out.codes)], [...f.body]);
  await assert.rejects(() => C.verifyInc(out.p, 12, pub, webcrypto.subtle, now + 901), (e) => e.expired === true);
  await assert.rejects(() => C.verifyInc(out.p, 12, pub, webcrypto.subtle, now - 121), /expired/);
  const raw = C.b64uDecode(out.p); raw[15] ^= 1;
  await assert.rejects(() => C.verifyInc(C.b64uEncode(raw), 12, pub, webcrypto.subtle, now), /signature invalid|reserved/);
  const kp = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const wrong = new Uint8Array(await webcrypto.subtle.exportKey('raw', kp.publicKey));
  await assert.rejects(() => C.verifyInc(out.p, 12, wrong, webcrypto.subtle, now), /signature invalid/);
});

test('v5.1 · persistent watermark: restart replay rejected, unchanged refresh labelled, new incident resets green states', () => {
  const f = (incident_id, revision, issued_ts, codes) => ({ incident_id, revision, issued_ts, codes });
  let r = C.incWatermark(null, f(7, 3, 1000, [1, 0, 4]));
  assert.ok(r.accept && r.reset); let wm = r.wm;
  wm = JSON.parse(JSON.stringify(wm));                                                   // persisted to IndexedDB, reloaded after a restart
  r = C.incWatermark(wm, f(7, 2, 1100, [0, 0, 0])); assert.ok(!r.accept && /replayed\/superseded frame r2/.test(r.reason));
  r = C.incWatermark(wm, f(7, 3, 999, [1, 0, 4])); assert.ok(!r.accept);                  // older envelope of the same revision
  r = C.incWatermark(wm, f(7, 3, 1200, [1, 0, 4])); assert.ok(r.accept && r.unchanged && !r.reset); wm = r.wm;
  assert.equal(wm.max_issued_ts, 1200);
  r = C.incWatermark(wm, f(7, 3, 1300, [1, 1, 4])); assert.ok(!r.accept && /conflicting frame at r3/.test(r.reason));
  r = C.incWatermark(wm, f(7, 4, 1300, [1, 1, 4])); assert.ok(r.accept && !r.unchanged); wm = r.wm;
  r = C.incWatermark(wm, f(8, 1, 1250, [0, 0, 0])); assert.ok(!r.accept && /stale prior incident/.test(r.reason));
  r = C.incWatermark(wm, f(8, 1, 1400, [0, 0, 0])); assert.ok(r.accept && r.reset);       // new incident: never inherits the old greens
});
