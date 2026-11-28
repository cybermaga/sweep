// SWEEP_FLOOR_SNAPSHOT v1: a Python-signed full-floor snapshot verifies in the receiver's own JS core (web/receiver/floor.js), binds to the phone's
// manifest / profile / policy bytes, and every tamper / wrong key / expiry / missing-zone / replay / conflict case is rejected.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const F = require('../../web/receiver/floor.js');
const v = JSON.parse(fs.readFileSync(path.join(__dirname, 'floor_vectors.json'), 'utf8'));
const ROOT = path.join(__dirname, '..', '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifests', `${v.site_id}.json`), 'utf8'));
const pub = Uint8Array.from(Buffer.from(v.public_key_hex, 'hex'));
const base = (over = {}) => ({ pub, manifests: [{ sha: v.manifest_sha256, manifest }], fetchBytes: async (p) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'operational_profiles', p.replace(/^profiles\//, '')))), now: v.issued_at + 5, ...over });

test('0x05 stays 84 bytes / 112 chars and the floor snapshot is a different magic', () => {
  assert.ok(F.isFloor(v.payload)); assert.ok(!F.isFloor('A'.repeat(112))); assert.ok(v.chars <= F.MAX_CHARS);
  assert.strictEqual(Buffer.from(F.b64uDecode(v.payload)).subarray(0, 2).toString(), 'SF');
});
test('valid snapshot verifies with the pinned key and exposes every zone', async () => {
  const r = await F.verify(v.payload, base());
  assert.strictEqual(r.f.n, 39); assert.strictEqual(r.f.op_rev, v.op_rev); assert.strictEqual(r.f.incident, v.incident);
  assert.deepStrictEqual(r.f.states, v.states); assert.deepStrictEqual(r.f.ages, v.ages); assert.strictEqual(r.f.digest, v.digest);
  assert.strictEqual(r.rec.manifest.zones.length, 39);
  const ix = (id) => manifest.zones.findIndex((z) => z.id === id), st = (id) => F.stateOf(r.f.states[ix(id)]);
  assert.strictEqual(st('babylon_a1').insp, 'UNCONFIRMED'); assert.ok(st('babylon_a1').locked);             // correction survives
  assert.ok(st('garden_main_entrance').smoke); assert.strictEqual(st('makers_space_a5').insp, 'PERSON_INSIDE');
});
test('tamper, truncation, wrong key, wrong venue/profile, missing zones, expiry, future are all rejected', async () => {
  for (const t of v.tampered) await assert.rejects(F.verify(t, base()), /signature invalid|unknown key|length|version|mode/);
  await assert.rejects(F.verify(v.truncated, base()), /length/);
  await assert.rejects(F.verify(v.payload + '=', base()), /base64url/);
  const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  await assert.rejects(F.verify(v.payload, base({ pub: Uint8Array.from(other) })), /unknown key/);
  await assert.rejects(F.verify(v.payload, base({ pub: null })), /no pinned/);
  await assert.rejects(F.verify(v.payload, base({ manifests: [] })), /venue plan this phone does not have/);
  const fewer = { ...manifest, zones: manifest.zones.slice(0, 38) };
  await assert.rejects(F.verify(v.payload, base({ manifests: [{ sha: v.manifest_sha256, manifest: fewer }] })), /missing zones/);
  await assert.rejects(F.verify(v.payload, base({ fetchBytes: async () => new Uint8Array([1, 2, 3]) })), /another operational profile/);
  await assert.rejects(F.verify(v.payload, base({ now: v.expires_at + 1 })), /expired/);
  await assert.rejects(F.verify(v.payload, base({ now: v.issued_at - 1000 })), /future/);
});
test('replay / conflict watermark per incident', () => {
  const cur = { incident: v.incident, op_rev: 5, digest: 'aa' };
  assert.strictEqual(F.classify(null, cur), 'NEW');
  assert.strictEqual(F.classify({ incident: v.incident, op_rev: 5, digest: 'aa' }, cur), 'DUPLICATE');
  assert.strictEqual(F.classify({ incident: v.incident, op_rev: 5, digest: 'bb' }, cur), 'CONFLICT');
  assert.strictEqual(F.classify({ incident: v.incident, op_rev: 6, digest: 'bb' }, cur), 'STALE');
  assert.strictEqual(F.classify({ incident: v.incident, op_rev: 4, digest: 'bb' }, cur), 'NEWER');
  assert.strictEqual(F.classify({ incident: 'other', op_rev: 9, digest: 'bb' }, cur), 'NEW_INCIDENT');
});
