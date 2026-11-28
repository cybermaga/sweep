/* SWEEP core: manifest validation + fingerprint and SWEEP v1 packet codec.
 * Plain script: works as <script> in the browser (globalThis.SweepCore)
 * and as require() in Node tests. Mirrors app/manifest.py and app/codec.py. */
(function (root) {
  'use strict';

  const SITE_ID_RE = /^[a-z][a-z0-9_-]{0,47}$/;
  const FLOOR_ID_RE = /^[A-Za-z0-9_-]{1,16}$/;
  const CTRL_RE = /[\p{Cc}\p{Cf}]/u;
  const B64_RE = /^[A-Za-z0-9_-]{44}$/;
  const SAFE = Number.MAX_SAFE_INTEGER;
  const NONE = 0xff;

  const CODES = {
    0: ['NO_REPORT', 'UNKNOWN'],
    1: ['REPORTED_CLEAR', 'UNKNOWN'],
    2: ['REPORTED_CLEAR', 'ACCESSIBLE'],
    3: ['UNCONFIRMED', 'UNKNOWN'],
    4: ['UNCONFIRMED', 'LOCKED'],
    5: ['UNCONFIRMED', 'ACCESSIBLE'],
    6: ['PERSON_INSIDE', 'UNKNOWN'],   // Round 10 rescue status; 7 (0b111) stays reserved
  };
  const PERSON_INSIDE_CODE = 6;
  /** (inspection, door) -> wire code; mirrors app/codec.py axes_code. */
  function axesCode(inspection, door) {
    if (inspection === 'PERSON_INSIDE') { if (!['UNKNOWN', 'ACCESSIBLE', 'LOCKED'].includes(door)) throw new PacketError(`no wire code for ${inspection}/${door}`); return PERSON_INSIDE_CODE; }
    for (const [k, v] of Object.entries(CODES)) if (v[0] === inspection && v[1] === door) return +k;
    throw new PacketError(`no wire code for ${inspection}/${door}`);
  }

  class ManifestError extends Error {
    constructor(field, message) { super(field + ': ' + message); this.field = field; }
  }
  class PacketError extends Error {}

  const isInt = (v) => typeof v === 'number' && Number.isInteger(v);

  function normText(v, field) {
    if (typeof v !== 'string') throw new ManifestError(field, 'must be a string');
    if (CTRL_RE.test(v)) throw new ManifestError(field, 'must not contain control characters');
    const s = v.trim().normalize('NFC');
    if (!s) throw new ManifestError(field, 'must not be empty');
    return s;
  }

  function exactKeys(obj, keys, field) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new ManifestError(field, 'must be an object');
    const have = Object.keys(obj);
    const missing = keys.filter((k) => !have.includes(k)).sort();
    const extra = have.filter((k) => !keys.includes(k)).sort();
    if (missing.length) throw new ManifestError(field + '.' + missing[0], 'is required');
    if (extra.length) throw new ManifestError(field + '.' + extra[0], 'is not allowed');
  }

  function validateManifest(raw) {
    exactKeys(raw, ['schema_version', 'site_id', 'name', 'floors', 'zones'], '$');
    if (raw.schema_version !== 1) throw new ManifestError('$.schema_version', 'must be 1');
    if (typeof raw.site_id !== 'string' || !SITE_ID_RE.test(raw.site_id))
      throw new ManifestError('$.site_id', 'must match [a-z][a-z0-9_-]{0,47}');
    const name = normText(raw.name, '$.name');
    if (!Array.isArray(raw.floors) || !raw.floors.length) throw new ManifestError('$.floors', 'must be a non-empty array');
    const floorIds = new Set();
    const floors = raw.floors.map((f, i) => {
      const p = `$.floors[${i}]`;
      exactKeys(f, ['id', 'name', 'level'], p);
      if (typeof f.id !== 'string' || !FLOOR_ID_RE.test(f.id)) throw new ManifestError(p + '.id', 'must match [A-Za-z0-9_-]{1,16}');
      if (floorIds.has(f.id)) throw new ManifestError(p + '.id', 'duplicate floor id');
      if (!isInt(f.level) || Math.abs(f.level) > SAFE) throw new ManifestError(p + '.level', 'must be an integer');
      floorIds.add(f.id);
      return { id: f.id, name: normText(f.name, p + '.name'), level: f.level };
    });
    if (!Array.isArray(raw.zones)) throw new ManifestError('$.zones', 'must be an array');
    const n = raw.zones.length;
    if (n < 6 || n > 64) throw new ManifestError('$.zones', `must contain 6..64 zones (got ${n})`);
    const ids = new Set(), slots = new Set();
    const zones = raw.zones.map((z, i) => {
      const p = `$.zones[${i}]`;
      exactKeys(z, ['slot', 'id', 'floor', 'name', 'aliases', 'rect'], p);
      if (!isInt(z.slot)) throw new ManifestError(p + '.slot', 'must be an integer');
      if (slots.has(z.slot)) throw new ManifestError(p + '.slot', 'duplicate slot');
      slots.add(z.slot);
      if (typeof z.id !== 'string' || !SITE_ID_RE.test(z.id)) throw new ManifestError(p + '.id', 'must match [a-z][a-z0-9_-]{0,47}');
      if (ids.has(z.id)) throw new ManifestError(p + '.id', 'duplicate zone id');
      ids.add(z.id);
      if (!floorIds.has(z.floor)) throw new ManifestError(p + '.floor', 'must reference an existing floor id');
      if (!Array.isArray(z.aliases)) throw new ManifestError(p + '.aliases', 'must be an array');
      const aliases = z.aliases.map((a, j) => normText(a, `${p}.aliases[${j}]`));
      const r = z.rect;
      if (!Array.isArray(r) || r.length !== 4 || !r.every((v) => isInt(v) && Math.abs(v) <= SAFE))
        throw new ManifestError(p + '.rect', 'must be four safe integers [x,z,width,depth]');
      if (r[2] <= 0 || r[3] <= 0) throw new ManifestError(p + '.rect', 'width and depth must be positive');
      return { slot: z.slot, id: z.id, floor: z.floor, name: normText(z.name, p + '.name'), aliases, rect: r.slice() };
    });
    for (let s = 0; s < n; s++) if (!slots.has(s)) throw new ManifestError('$.zones', `slots must be exactly 0..${n - 1}`);
    zones.sort((a, b) => a.slot - b.slot);
    return { schema_version: 1, site_id: raw.site_id, name, floors, zones };
  }

  function asciiCmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; } // ids are ASCII-only

  function canonicalJson(m) {
    const floors = m.floors.slice().sort((a, b) => asciiCmp(a.id, b.id));
    const zones = m.zones.slice().sort((a, b) => a.slot - b.slot);
    return JSON.stringify([1, m.site_id, m.name,
      floors.map((f) => [f.id, f.name, f.level]),
      zones.map((z) => [z.slot, z.id, z.floor, z.name, z.aliases, z.rect])]);
  }

  async function fingerprint(m) {
    const bytes = new TextEncoder().encode(canonicalJson(m));
    const d = new Uint8Array(await root.crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
    return { manifest_sha256: hex, site_hash: (d[0] << 8) | d[1] };
  }

  // ---------- CRC + base64url ----------
  function crc16(bytes) {
    let crc = 0xffff;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= bytes[i] << 8;
      for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
    return crc;
  }
  const ALPH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function b64urlEncode(bytes) { // length must be a multiple of 3 (33 bytes)
    let s = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      s += ALPH[(n >> 18) & 63] + ALPH[(n >> 12) & 63] + ALPH[(n >> 6) & 63] + ALPH[n & 63];
    }
    return s;
  }
  function b64urlDecode(s) {
    const out = new Uint8Array((s.length / 4) * 3);
    for (let i = 0, o = 0; i < s.length; i += 4) {
      const n = (ALPH.indexOf(s[i]) << 18) | (ALPH.indexOf(s[i + 1]) << 12) | (ALPH.indexOf(s[i + 2]) << 6) | ALPH.indexOf(s[i + 3]);
      out[o++] = (n >> 16) & 255; out[o++] = (n >> 8) & 255; out[o++] = n & 255;
    }
    return out;
  }

  function checkDelta(a, b, n) {
    if (a === NONE) { if (b !== NONE) throw new PacketError('delta [FF, x] is invalid'); return; }
    if (!(a >= 0 && a < n)) throw new PacketError('delta slot out of range');
    if (b !== NONE && (!(b >= 0 && b < n) || b === a)) throw new PacketError('second delta slot invalid');
  }

  function encodePacket(siteHash, sessionId, revisionSeq, codes, delta) {
    delta = delta || [NONE, NONE];
    if (!(siteHash >= 0 && siteHash <= 0xffff && sessionId >= 0 && sessionId <= 255 && revisionSeq >= 0 && revisionSeq <= 255))
      throw new PacketError('header field out of range');
    if (codes.length < 1 || codes.length > 64) throw new PacketError('1..64 zone codes required');
    checkDelta(delta[0], delta[1], codes.length);
    const buf = new Uint8Array(33);
    buf[0] = 1; buf[1] = siteHash >> 8; buf[2] = siteHash & 255; buf[3] = sessionId; buf[4] = revisionSeq;
    codes.forEach((c, i) => {
      if (!(c in CODES)) throw new PacketError(`invalid code ${c} at slot ${i}`);
      for (let k = 0; k < 3; k++) { const b = 3 * i + k; if ((c >> k) & 1) buf[5 + (b >> 3)] |= 1 << (b & 7); }
    });
    buf[29] = delta[0]; buf[30] = delta[1];
    const crc = crc16(buf.subarray(0, 31));
    buf[31] = crc >> 8; buf[32] = crc & 255;
    return b64urlEncode(buf);
  }

  function decodePacket(payload, nZones) {
    if (typeof payload !== 'string' || !B64_RE.test(payload)) throw new PacketError('payload must be exactly 44 base64url chars');
    const raw = b64urlDecode(payload);
    if (b64urlEncode(raw) !== payload) throw new PacketError('non-canonical base64');
    if (raw[0] !== 1) throw new PacketError(`unsupported version ${raw[0]}`);
    if (crc16(raw.subarray(0, 31)) !== ((raw[31] << 8) | raw[32])) throw new PacketError('CRC mismatch');
    if (!(nZones >= 6 && nZones <= 64)) throw new PacketError('plan must have 6..64 zones');
    const codes = [];
    for (let i = 0; i < 64; i++) {
      let c = 0;
      for (let k = 0; k < 3; k++) { const b = 3 * i + k; c |= ((raw[5 + (b >> 3)] >> (b & 7)) & 1) << k; }
      if (i >= nZones) { if (c !== 0) throw new PacketError(`non-zero tail at slot ${i}`); continue; }
      if (!(c in CODES)) throw new PacketError(`reserved code ${c} at slot ${i}`);
      codes.push(c);
    }
    checkDelta(raw[29], raw[30], nZones);
    return { version: 1, site_hash: (raw[1] << 8) | raw[2], session_id: raw[3], revision_seq: raw[4], codes, delta: [raw[29], raw[30]] };
  }

  /** Header peek without plan knowledge (version + CRC only), used to route by site_hash. */
  function peekHeader(payload) {
    if (typeof payload !== 'string' || !B64_RE.test(payload)) throw new PacketError('payload must be exactly 44 base64url chars');
    const raw = b64urlDecode(payload);
    if (b64urlEncode(raw) !== payload) throw new PacketError('non-canonical base64');
    if (raw[0] !== 1) throw new PacketError(`unsupported version ${raw[0]}`);
    if (crc16(raw.subarray(0, 31)) !== ((raw[31] << 8) | raw[32])) throw new PacketError('CRC mismatch');
    return { site_hash: (raw[1] << 8) | raw[2], session_id: raw[3], revision_seq: raw[4] };
  }

  /** Receiver ordering decision for (manifest_sha256, session_id, revision_seq). */
  function classifyIncoming(last, pkt) {
    // last: null | {manifest_sha256, session_id, revision_seq, payload}
    if (!last || last.manifest_sha256 !== pkt.manifest_sha256) return { kind: 'NEW_SITE' };
    if (pkt.session_id !== last.session_id) return { kind: 'NEW_SESSION' };
    if (pkt.revision_seq === last.revision_seq)
      return pkt.payload === last.payload ? { kind: 'DUPLICATE' } : { kind: 'CONFLICT' };
    if (pkt.revision_seq < last.revision_seq) return { kind: 'STALE' };
    if (pkt.revision_seq > last.revision_seq + 1) return { kind: 'GAP', missing: pkt.revision_seq - last.revision_seq - 1 };
    return { kind: 'NEXT' };
  }

  // ---------- Round 11: topology (mirrors app/topology.py), escape routing, CRDT merge ----------
  const GAP = 1.0;
  const STAIR_RE = /stair|lobby|corridor|loading|gate|door|entrance|hall/i;
  const EXIT_RE = /lobby|entrance|loading|gate|assembly|exit/i;
  const DESIGNATED_EXITS = { 'delta-campus-12': [2, 3] };
  const BLOCKED_CODE = 4;
  const CRDT_RANK = { 0: 0, 1: 1, 2: 1, 3: 2, 5: 2, 4: 3, 6: 4 };
  function touch(a, b) {
    const [ax, az, aw, ad] = a, [bx, bz, bw, bd] = b;
    const gx = Math.max(bx - (ax + aw), ax - (bx + bw)), gz = Math.max(bz - (az + ad), az - (bz + bd));
    const ox = -gx, oz = -gz;
    return (gx >= 0 && gx <= GAP && oz > 0) || (gz >= 0 && gz <= GAP && ox > 0) || (gx < 0 && gz < 0);
  }
  function stairNodes(m) {
    const out = {};
    for (const f of m.floors) {
      const zs = m.zones.filter((z) => z.floor === f.id); if (!zs.length) continue;
      const named = zs.filter((z) => STAIR_RE.test(z.name + ' ' + z.aliases.join(' ')));
      const pick = named.length ? named[0] : zs.slice().sort((p, q) => (p.rect[0] + p.rect[1]) - (q.rect[0] + q.rect[1]) || p.slot - q.slot)[0];
      out[f.id] = pick.slot;
    }
    return out;
  }
  function adjacency(m) {
    const adj = {}; for (const z of m.zones) adj[z.slot] = new Set();
    const zs = m.zones;
    for (let i = 0; i < zs.length; i++) for (let j = i + 1; j < zs.length; j++) {
      const a = zs[i], b = zs[j];
      if (a.floor === b.floor && touch(a.rect, b.rect)) { adj[a.slot].add(b.slot); adj[b.slot].add(a.slot); }
    }
    const floors = m.floors.slice().sort((p, q) => p.level - q.level); const st = stairNodes(m);
    for (let i = 0; i + 1 < floors.length; i++) {
      const lo = floors[i].id, hi = floors[i + 1].id;
      if (lo in st && hi in st) { adj[st[lo]].add(st[hi]); adj[st[hi]].add(st[lo]); }
    }
    return adj;
  }
  function exitSlots(m) {
    if (DESIGNATED_EXITS[m.site_id]) return DESIGNATED_EXITS[m.site_id].slice();
    const hits = m.zones.slice().sort((p, q) => p.slot - q.slot).filter((z) => EXIT_RE.test(z.name + ' ' + z.aliases.join(' '))).map((z) => z.slot);
    return hits.length ? hits : [0];
  }
  /** Shortest BFS route (neighbours ascending) to the nearest exit avoiding BLOCKED (code 4) rooms; [] = no safe route. */
  function safeEscapeRoute(m, codes, start) {
    const adj = adjacency(m); const exits = new Set(exitSlots(m));
    if (!(start in adj)) return [];
    const prev = new Map([[start, null]]); const q = [start];
    while (q.length) {
      const u = q.shift();
      if (exits.has(u) && (u !== start || codes[u] !== BLOCKED_CODE)) {
        const path = []; let x = u; while (x !== null) { path.push(x); x = prev.get(x); } return path.reverse();
      }
      for (const v of [...adj[u]].sort((p, q2) => p - q2)) if (!prev.has(v) && codes[v] !== BLOCKED_CODE) { prev.set(v, u); q.push(v); }
    }
    return [];
  }
  /** Semilattice join of two partial maps (commutative, associative, idempotent). */
  function crdtMergeCodes(a, b) {
    if (a.length !== b.length) throw new Error('maps of different venues cannot be merged');
    return a.map((x, i) => { const y = b[i]; const rx = CRDT_RANK[x], ry = CRDT_RANK[y]; return rx > ry ? x : ry > rx ? y : Math.max(x, y); });
  }

  // ---------- Round 11: 0x03 Signed Warden Escape Broadcast (77 bytes = 13-byte body + 64-byte Ed25519 signature) ----------
  const SIGNED_LEN = 77, SIGNED_BODY = 13, SIGNED_MAX_ZONES = 21;
  const SIGNED_RE = /^[A-Za-z0-9_-]{103}$/;
  function b64uEncode(bytes) {          // any length, no padding
    let s = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0); const left = bytes.length - i;
      s += ALPH[(n >> 18) & 63] + ALPH[(n >> 12) & 63] + (left > 1 ? ALPH[(n >> 6) & 63] : '') + (left > 2 ? ALPH[n & 63] : '');
    }
    return s;
  }
  function b64uDecode(s) {
    const out = []; let buf = 0, bits = 0;
    for (const ch of s) { const v = ALPH.indexOf(ch); if (v < 0) throw new PacketError('bad base64url'); buf = (buf << 6) | v; bits += 6; if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); } }
    return new Uint8Array(out);
  }
  function signedBody(siteHash, sessionId, revisionSeq, codes) {
    if (!(siteHash >= 0 && siteHash <= 0xffff && sessionId >= 0 && sessionId <= 255 && revisionSeq >= 0 && revisionSeq <= 255)) throw new PacketError('header field out of range');
    if (codes.length < 1 || codes.length > SIGNED_MAX_ZONES) throw new PacketError(`signed frame carries 1..${SIGNED_MAX_ZONES} zones`);
    const buf = new Uint8Array(SIGNED_BODY);
    buf[0] = 3; buf[1] = siteHash >> 8; buf[2] = siteHash & 255; buf[3] = sessionId; buf[4] = revisionSeq;
    codes.forEach((c, i) => {
      if (!(c in CODES)) throw new PacketError(`invalid code ${c} at slot ${i}`);
      for (let k = 0; k < 3; k++) { const b = 3 * i + k; if ((c >> k) & 1) buf[5 + (b >> 3)] |= 1 << (b & 7); }
    });
    return buf;
  }
  /** Parse without trusting: structure only. The caller MUST verify the signature (verifySigned) before using codes. */
  function parseSigned(payload, nZones) {
    if (typeof payload !== 'string' || !SIGNED_RE.test(payload)) throw new PacketError('signed payload must be exactly 103 base64url chars');
    const raw = b64uDecode(payload);
    if (raw.length !== SIGNED_LEN || b64uEncode(raw) !== payload) throw new PacketError('non-canonical signed frame');
    if (raw[0] !== 3) throw new PacketError(`unsupported version ${raw[0]}`);
    if (!(nZones >= 1 && nZones <= SIGNED_MAX_ZONES)) throw new PacketError(`signed frame carries 1..${SIGNED_MAX_ZONES} zones`);
    const codes = [];
    for (let i = 0; i < SIGNED_MAX_ZONES; i++) {
      let c = 0; for (let k = 0; k < 3; k++) { const b = 3 * i + k; c |= ((raw[5 + (b >> 3)] >> (b & 7)) & 1) << k; }
      if (i >= nZones) { if (c !== 0) throw new PacketError(`non-zero tail at slot ${i}`); continue; }
      if (!(c in CODES)) throw new PacketError(`reserved code ${c} at slot ${i}`);
      codes.push(c);
    }
    return { version: 3, site_hash: (raw[1] << 8) | raw[2], session_id: raw[3], revision_seq: raw[4], codes, body: raw.subarray(0, SIGNED_BODY), signature: raw.subarray(SIGNED_BODY) };
  }
  /** Ed25519 verification with native WebCrypto (works offline). Returns the parsed frame or throws PacketError. */
  async function verifySigned(payload, nZones, publicKeyRaw, subtle) {
    const f = parseSigned(payload, nZones);
    const sub = subtle || (root.crypto && root.crypto.subtle);
    const key = await sub.importKey('raw', publicKeyRaw, { name: 'Ed25519' }, false, ['verify']);
    const ok = await sub.verify({ name: 'Ed25519' }, key, f.signature, f.body);
    if (!ok) throw new PacketError('Ed25519 signature invalid');
    return f;
  }
  // ---------- v4.2: 0x04 timestamped signed frame (78 bytes = 14-byte body + 64-byte Ed25519; 15-min TTL) ----------
  const TS_LEN = 78, TS_BODY = 14, TS_MAX_ZONES = 16, TS_TTL_S = 900;
  const TS_RE = /^[A-Za-z0-9_-]{104}$/;
  function tsBody(siteHash, revisionSeq, issuedTs, codes) {
    if (!(siteHash >= 0 && siteHash <= 0xffff && revisionSeq >= 0 && revisionSeq <= 255 && issuedTs >= 0 && issuedTs <= 0xffffffff)) throw new PacketError('header field out of range');
    if (codes.length < 1 || codes.length > TS_MAX_ZONES) throw new PacketError(`timestamped frame carries 1..${TS_MAX_ZONES} zones`);
    const buf = new Uint8Array(TS_BODY);
    buf[0] = 4; buf[1] = siteHash >> 8; buf[2] = siteHash & 255; buf[3] = revisionSeq;
    buf[4] = (issuedTs >>> 24) & 255; buf[5] = (issuedTs >>> 16) & 255; buf[6] = (issuedTs >>> 8) & 255; buf[7] = issuedTs & 255;
    codes.forEach((c, i) => {
      if (!(c in CODES)) throw new PacketError(`invalid code ${c} at slot ${i}`);
      for (let k = 0; k < 3; k++) { const b = 3 * i + k; if ((c >> k) & 1) buf[8 + (b >> 3)] |= 1 << (b & 7); }
    });
    return buf;
  }
  function parseTs(payload, nZones) {
    if (typeof payload !== 'string' || !TS_RE.test(payload)) throw new PacketError('timestamped payload must be exactly 104 base64url chars');
    const raw = b64uDecode(payload);
    if (raw.length !== TS_LEN || b64uEncode(raw) !== payload || raw[0] !== 4) throw new PacketError('not a canonical 0x04 frame');
    if (!(nZones >= 1 && nZones <= TS_MAX_ZONES)) throw new PacketError(`timestamped frame carries 1..${TS_MAX_ZONES} zones`);
    const codes = [];
    for (let i = 0; i < TS_MAX_ZONES; i++) {
      let c = 0; for (let k = 0; k < 3; k++) { const b = 3 * i + k; c |= ((raw[8 + (b >> 3)] >> (b & 7)) & 1) << k; }
      if (i >= nZones) { if (c !== 0) throw new PacketError(`non-zero tail at slot ${i}`); continue; }
      if (!(c in CODES)) throw new PacketError(`reserved code ${c} at slot ${i}`);
      codes.push(c);
    }
    const issued = ((raw[4] << 24) >>> 0) + (raw[5] << 16) + (raw[6] << 8) + raw[7];
    return { version: 4, site_hash: (raw[1] << 8) | raw[2], revision_seq: raw[3], issued_ts: issued, codes, body: raw.subarray(0, TS_BODY), signature: raw.subarray(TS_BODY) };
  }
  /** Ed25519 + TTL: rejects forged frames and frames older than 15 min (skew: phone clock up to 2 min behind). */
  async function verifyTs(payload, nZones, publicKeyRaw, subtle, nowS, ttl = TS_TTL_S, skew = 120) {
    const f = parseTs(payload, nZones);
    const sub = subtle || (root.crypto && root.crypto.subtle);
    const key = await sub.importKey('raw', publicKeyRaw, { name: 'Ed25519' }, false, ['verify']);
    if (!(await sub.verify({ name: 'Ed25519' }, key, f.signature, f.body))) throw new PacketError('Ed25519 signature invalid');
    const age = Math.floor(nowS ?? Date.now() / 1000) - f.issued_ts;
    if (age > ttl || age < -skew) { const e = new PacketError(`frame expired (age ${age} s, TTL ${ttl} s)`); e.expired = true; throw e; }
    f.age_s = age; return f;
  }
  // ---------- v5.1: 0x05 incident-bound signed snapshot (84 bytes = 20-byte body + 64-byte Ed25519; 112 chars) ----------
  const INC_LEN = 84, INC_BODY = 20, INC_MAX_ZONES = 16, INC_TTL_S = 900;
  const INC_RE = /^[A-Za-z0-9_-]{112}$/;
  const u32 = (r, o) => ((r[o] << 24) >>> 0) + (r[o + 1] << 16) + (r[o + 2] << 8) + r[o + 3];
  function incBody(siteHash, incidentId, revision, issuedTs, obsAge10s, codes) {
    if (!(siteHash >= 0 && siteHash <= 0xffff && incidentId >= 1 && incidentId <= 0xffffffff && issuedTs >= 0 && issuedTs <= 0xffffffff && obsAge10s >= 0 && obsAge10s <= 255)) throw new PacketError('header field out of range');
    if (!(revision >= 0 && revision <= 0xffff)) throw new PacketError('revision out of range (0..65535)');
    if (codes.length < 1 || codes.length > INC_MAX_ZONES) throw new PacketError(`incident frame carries 1..${INC_MAX_ZONES} zones`);
    const buf = new Uint8Array(INC_BODY);
    buf[0] = 5; buf[1] = siteHash >> 8; buf[2] = siteHash & 255;
    buf[3] = (incidentId >>> 24) & 255; buf[4] = (incidentId >>> 16) & 255; buf[5] = (incidentId >>> 8) & 255; buf[6] = incidentId & 255;
    buf[7] = revision >> 8; buf[8] = revision & 255;
    buf[9] = (issuedTs >>> 24) & 255; buf[10] = (issuedTs >>> 16) & 255; buf[11] = (issuedTs >>> 8) & 255; buf[12] = issuedTs & 255;
    buf[13] = obsAge10s;
    codes.forEach((c, i) => {
      if (!(c in CODES)) throw new PacketError(`invalid code ${c} at slot ${i}`);
      for (let k = 0; k < 3; k++) { const b = 3 * i + k; if ((c >> k) & 1) buf[14 + (b >> 3)] |= 1 << (b & 7); }
    });
    return buf;
  }
  function parseInc(payload, nZones) {
    if (typeof payload !== 'string' || !INC_RE.test(payload)) throw new PacketError('incident payload must be exactly 112 base64url chars');
    const raw = b64uDecode(payload);
    if (raw.length !== INC_LEN || b64uEncode(raw) !== payload || raw[0] !== 5) throw new PacketError('not a canonical 0x05 frame');
    if (!(nZones >= 1 && nZones <= INC_MAX_ZONES)) throw new PacketError(`incident frame carries 1..${INC_MAX_ZONES} zones`);
    const codes = [];
    for (let i = 0; i < INC_MAX_ZONES; i++) {
      let c = 0; for (let k = 0; k < 3; k++) { const b = 3 * i + k; c |= ((raw[14 + (b >> 3)] >> (b & 7)) & 1) << k; }
      if (i >= nZones) { if (c !== 0) throw new PacketError(`non-zero tail at slot ${i}`); continue; }
      if (!(c in CODES)) throw new PacketError(`reserved code ${c} at slot ${i}`);
      codes.push(c);
    }
    return { version: 5, site_hash: (raw[1] << 8) | raw[2], incident_id: u32(raw, 3), revision: (raw[7] << 8) | raw[8], issued_ts: u32(raw, 9),
      obs_age_s: raw[13] * 10, codes, body: raw.subarray(0, INC_BODY), signature: raw.subarray(INC_BODY) };
  }
  async function verifyInc(payload, nZones, publicKeyRaw, subtle, nowS, ttl = INC_TTL_S, skew = 120) {
    const f = parseInc(payload, nZones);
    const sub = subtle || (root.crypto && root.crypto.subtle);
    const key = await sub.importKey('raw', publicKeyRaw, { name: 'Ed25519' }, false, ['verify']);
    if (!(await sub.verify({ name: 'Ed25519' }, key, f.signature, f.body))) throw new PacketError('Ed25519 signature invalid');
    const age = Math.floor(nowS ?? Date.now() / 1000) - f.issued_ts;
    if (age > ttl || age < -skew) { const e = new PacketError(`frame expired (age ${age} s, TTL ${ttl} s)`); e.expired = true; throw e; }
    f.age_s = age; return f;
  }
  /** Persistent anti-replay watermark for 0x05 (stored per manifest_sha256; survives receiver restarts).
   *  Returns { accept, reset, unchanged, reason, wm } — `wm` is the watermark to persist when accepted. */
  function incWatermark(wm, f) {
    const codes = f.codes.join(',');
    const next = { incident_id: f.incident_id, max_revision: f.revision, max_issued_ts: f.issued_ts, codes_csv: codes };
    if (!wm) return { accept: true, reset: true, unchanged: false, reason: 'first frame', wm: next };
    if (f.incident_id !== wm.incident_id) {
      if (!(f.issued_ts > wm.max_issued_ts)) return { accept: false, reason: 'stale prior incident' };
      return { accept: true, reset: true, unchanged: false, reason: 'new incident: prior room states cleared', wm: next };
    }
    if (f.revision < wm.max_revision || f.issued_ts < wm.max_issued_ts) return { accept: false, reason: `replayed/superseded frame r${f.revision}` };
    if (f.revision === wm.max_revision) {
      if (codes !== wm.codes_csv) return { accept: false, reason: `conflicting frame at r${f.revision}` };
      return { accept: true, reset: false, unchanged: true, reason: `unchanged r${f.revision}`, wm: { ...wm, max_issued_ts: f.issued_ts } };
    }
    return { accept: true, reset: false, unchanged: false, reason: `r${f.revision}`, wm: next };
  }
  function peekVersion(payload) { return typeof payload !== 'string' ? 0 : payload.length === 112 ? 5 : payload.length === 104 ? 4 : payload.length === 103 ? 3 : payload.length === 44 ? 1 : 0; }

  const api = { CODES, NONE, PERSON_INSIDE_CODE, axesCode, adjacency, exitSlots, safeEscapeRoute, crdtMergeCodes, CRDT_RANK, BLOCKED_CODE,
    b64uEncode, b64uDecode, signedBody, parseSigned, verifySigned, peekVersion, SIGNED_LEN, tsBody, parseTs, verifyTs, TS_LEN, TS_TTL_S, incBody, parseInc, verifyInc, incWatermark, INC_LEN, INC_TTL_S, ManifestError, PacketError, validateManifest, canonicalJson, fingerprint,
    crc16, b64urlEncode, b64urlDecode, encodePacket, decodePacket, peekHeader, classifyIncoming };
  root.SweepCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
