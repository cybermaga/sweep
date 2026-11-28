// Burst test: 300 structured signals through the real HTTPS receiver → console path (30 tokens × 10 each, concurrent), EMULATED clients.
// Reports rate, failures, p50/p95 receipt time, duplicates (each signal sent twice with the same idempotency key), P1 queue state and oldest
// unprocessed item. Synthetic button presses — not a 300-device or audio latency claim.
//   CONSOLE_URL=http://127.0.0.1:18294 RECEIVER_URL=https://127.0.0.1:18645 node scripts/burst_300.cjs
// TLS stays verified: trust the local SWEEP CA explicitly, e.g. NODE_EXTRA_CA_CERTS=run/tls/ca.pem node scripts/burst_300.cjs
if (/^https:/.test(process.env.RECEIVER_URL || 'https:') && !process.env.NODE_EXTRA_CA_CERTS) {
  console.error('Set NODE_EXTRA_CA_CERTS to the SWEEP local CA (run/tls/ca.pem) so the receiver certificate is verified.'); process.exit(2);
}
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18294', RX = process.env.RECEIVER_URL || 'https://127.0.0.1:18645';
const J = async (m, u, b, h = {}) => { const t0 = performance.now(); const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', ...h }, body: b ? JSON.stringify(b) : undefined }); const j = await r.json().catch(() => null); return { s: r.status, j, ms: performance.now() - t0 }; };
const KINDS = ['smoke', 'locked', 'person', 'help'];
(async () => {
  const U = (await J('POST', B + '/api/sessions', { preset: 'kalle-code-1og-full' })).j.session_uuid;
  const toks = []; for (let i = 0; i < 30; i++) toks.push((await J('POST', B + '/api/field/tokens', { session_uuid: U, role: 'warden', callsign: `W${i}`, ttl_s: 3600 })).j.token);
  const jobs = []; for (let i = 0; i < 300; i++) jobs.push({ tok: toks[i % 30], kind: KINDS[i % 4], slot: (i * 7) % 39, idem: `burst-${String(i).padStart(4, '0')}-xyz` });
  const t0 = performance.now(); const lat = []; let fail = 0, dupOk = 0; const codes = {};
  await Promise.all(toks.map(async (tk) => { for (const j of jobs.filter((x) => x.tok === tk)) {
    const r = await J('POST', RX + '/api/field/upload', { signal: j.kind, room_slot: j.slot }, { 'X-Field-Token': tk, 'X-Idem-Key': j.idem });
    codes[r.s] = (codes[r.s] || 0) + 1; if (r.s === 200 && r.j && r.j.received) lat.push(r.ms); else fail++;
    const d = await J('POST', RX + '/api/field/upload', { signal: j.kind, room_slot: j.slot }, { 'X-Field-Token': tk, 'X-Idem-Key': j.idem });   // retry after a "lost" response
    if (d.s === 200 && d.j && d.j.duplicate) dupOk++;
  } }));
  const wall = (performance.now() - t0) / 1000; lat.sort((a, b) => a - b); const pct = (p) => lat.length ? +lat[Math.min(lat.length - 1, Math.floor(p * lat.length))].toFixed(1) : null;
  await new Promise((r) => setTimeout(r, 3000));
  const ib = (await J('GET', `${B}/api/inbox?session_uuid=${U}&filter=all`)).j.items; const now = Date.now();
  const pend = ib.filter((x) => x.status === 'RECEIVED'); const p1 = ib.filter((x) => x.priority === 'P1');
  const st = (await J('GET', `${B}/api/v10/state?session_uuid=${U}`)).j;
  const out = { session: U, sent: 300, accepted: lat.length, failed: fail, http: codes, wall_s: +wall.toFixed(2), rate_per_s: +(lat.length / wall).toFixed(1), receipt_ms: { p50: pct(0.5), p95: pct(0.95), max: pct(0.999) },
    duplicates: { retried: 300, recognised_as_duplicate: dupOk, stored_items: ib.length }, p1_items: p1.length, p1_unprocessed: p1.filter((x) => x.status === 'RECEIVED').length,
    oldest_unprocessed_s: pend.length ? Math.round((now - Math.min(...pend.map((x) => Date.parse(x.received_at)))) / 1000) : 0, map_changed: st.op_rev, counts_sum: Object.values(st.counts).reduce((a, b) => a + b, 0), note: 'EMULATED structured button inputs from 30 tokens; not a 300-device or audio test' };
  console.log(JSON.stringify(out, null, 1)); require('fs').writeFileSync(process.env.OUT || '/tmp/burst.json', JSON.stringify(out, null, 1));
})().catch((e) => { console.error(e); process.exit(2); });
