// v10: a Python-signed SWEEP_OPERATION_CONTEXT verifies in JS with domain separation, binds to the exact 0x05 bytes, and
// any tamper / wrong key / wrong frame is rejected. The 0x05 frame itself stays exactly 84 bytes = 112 base64url chars.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const v = JSON.parse(fs.readFileSync(path.join(__dirname, 'context_vector.json'), 'utf8'));
const b64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const DOMAIN = Buffer.from('SWEEP_OPERATION_CONTEXT/v1\0');
const pubKey = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(v.public_key_hex, 'hex')]), format: 'der', type: 'spki' });
function verify(raw, key = pubKey) {
  const n = raw[155]; if (raw[0] !== 0x53 || raw[1] !== 0x43 || raw[2] !== 1 || raw.length !== 236 + 2 * n) return false;
  const body = raw.subarray(0, 172 + 2 * n), sig = raw.subarray(172 + 2 * n);
  return crypto.verify(null, Buffer.concat([DOMAIN, body]), key, sig);
}
test('0x05 frame unchanged: 84 raw bytes / 112 chars', () => { assert.strictEqual(v.status.length, 112); assert.strictEqual(b64u(v.status).length, 84); });
test('context verifies with domain separation and binds to the exact frame / venue / profile', () => {
  const raw = b64u(v.context); assert.ok(verify(raw));
  assert.strictEqual(raw.subarray(25, 57).toString('hex'), crypto.createHash('sha256').update(b64u(v.status)).digest('hex'));
  assert.strictEqual(raw.subarray(57, 89).toString('hex'), v.manifest_sha256);
  assert.strictEqual(raw.subarray(89, 121).toString('hex'), v.profile_sha256);
  assert.strictEqual((raw[23] << 8) | raw[24], v.op_rev);
  assert.strictEqual(raw.readUInt32BE(19), b64u(v.status).readUInt32BE(3));
  assert.ok(v.context.length <= 360);
});
test('tamper, wrong key and missing domain are rejected', () => {
  const raw = b64u(v.context);
  for (const i of [3, 40, 153, 160]) { const b = Buffer.from(raw); b[i] ^= 1; assert.ok(!verify(b), `byte ${i}`); }
  const other = crypto.generateKeyPairSync('ed25519').publicKey; assert.ok(!verify(raw, other));
  const n = raw[155]; assert.ok(!crypto.verify(null, raw.subarray(0, 172 + 2 * n), pubKey, raw.subarray(172 + 2 * n)), 'signature without domain must fail');
});
