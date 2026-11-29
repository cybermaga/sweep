// SWEEP · Radio / Share entry-QR gate (headless Chrome against an ISOLATED QA console + receiver pair; never a live stand).
// Proves that a phone-entry QR is on screen only while GET /api/setup confirms the receiver answers right now:
//   (a) receiver up    → Radio shows exactly one primary QR, with the transport label that /api/setup reports;
//   (b) receiver KILLED → no entry QR anywhere (primary, cached, advanced, Share field/setup), "Phone connection unavailable",
//                         the cause and #radioRetry; the signed data QR in Share stays available;
//   (c) receiver back  → Retry returns the QR for the same visitor entrance and incident;
//   (d) a cached entrance poster with another origin is never shown as ready (dropped while down, replaced when up).
// Usage (same SWEEP_* environment as the stand, from the repository root):
//   SWEEP_DATA=… SWEEP_CONSOLE_PORT=18421 SWEEP_RECEIVER_PORT=18821 SWEEP_TLS_DIR=… SWEEP_NO_ML=1 \
//   CONSOLE_URL=http://127.0.0.1:18421 RECEIVER_URL=https://127.0.0.1:18821 RECEIVER_PID_FILE=/tmp/stand/receiver.pid \
//   PYTHON=/path/to/python3 OUT=qa/radio-gate node scripts/radio_qr_gate_check.cjs
// The script stops the receiver whose pid is in RECEIVER_PID_FILE (only if that process is `-m app.receiver_server`) and starts it
// again with `$PYTHON -m app.receiver_server` (or RECEIVER_START_CMD) in this environment; the new pid is written back to the file
// and the receiver is left running. It refuses the live ports 8091 / 8092 / 8445.
const puppeteer = require('puppeteer-core');
const fs = require('fs'); const path = require('path'); const { spawn, execFileSync } = require('child_process');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18094', RX = process.env.RECEIVER_URL || 'https://127.0.0.1:18445', OUT = process.env.OUT || 'qa/radio-gate';
const PID_FILE = process.env.RECEIVER_PID_FILE; const ROOT = path.join(__dirname, '..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(fn, t = 30000, every = 250) { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = await fn().catch(() => null); if (v) return v; await sleep(every); } return null; }
const R = []; const note = (k, ok, d) => { R.push({ k, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 420) : '')); };
const J = async (m, u, b) => { const r = await fetch(B + u, { method: m, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return r.json(); };
const port = (u) => new URL(u).port;
if (['8091', '8092'].includes(port(B)) || ['8445', '8092'].includes(port(RX))) { console.error('refusing to run against a live stand port'); process.exit(2); }
if (!PID_FILE) { console.error('RECEIVER_PID_FILE is required (pid of the stand receiver)'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });

function stopReceiver() {
  const pid = parseInt(fs.readFileSync(PID_FILE, 'utf8'), 10);
  const cmd = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
  if (!/app\.receiver_server/.test(cmd)) throw new Error('pid ' + pid + ' is not the stand receiver: ' + cmd.trim());
  process.kill(pid, 'SIGKILL'); return pid;
}
function startReceiver() {
  const log = fs.openSync(path.join(OUT, 'receiver-restart.log'), 'a');
  const custom = process.env.RECEIVER_START_CMD;
  const child = custom ? spawn('/bin/sh', ['-c', 'exec ' + custom], { cwd: ROOT, detached: true, stdio: ['ignore', log, log] })
    : spawn(process.env.PYTHON || 'python3', ['-m', 'app.receiver_server'], { cwd: ROOT, detached: true, stdio: ['ignore', log, log], env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  child.unref(); fs.writeFileSync(PID_FILE, String(child.pid) + '\n'); return child.pid;
}
const reach = async (want) => poll(async () => { const s = await J('GET', '/api/setup'); return s.reachable_from_this_mac === want ? s : null; }, 30000, 400);

// page-side probes
const state = (pg) => pg.evaluate(async () => {
  const sheet = document.getElementById('sheet'); const vis = (e) => e.getClientRects().length > 0 && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const all = [...sheet.querySelectorAll('svg.qr')]; const primary = [...sheet.querySelectorAll('#rPrimary svg.qr')];
  const line = sheet.querySelector('#rVisitors .qr-line'); const tr = sheet.querySelector('#rPrimary .radio-transport'); const adv = sheet.querySelector('#rAdvanced');
  let encodes = null;
  if (primary[0] && line) {                                // the drawn modules are exactly the QR of the address named in Advanced
    const qrcode = (await import('/vendor/qrcode.mjs')).default; const q = qrcode(0, 'M'); q.addData(line.textContent); q.make(); const n = q.getModuleCount(); let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
    encodes = primary[0].querySelector('path').getAttribute('d') === d;
  }
  let poster = null; try { poster = JSON.parse(sessionStorage.getItem('sweep.atlas.visitor.' + window.__atlas.S.u)); } catch { /* none */ }
  const box = primary[0] && primary[0].getBoundingClientRect(); const body = sheet.querySelector('.sh-body'); const bb = body && body.getBoundingClientRect();
  return { qr: all.length, visibleQr: all.filter(vis).length, primaryQr: primary.length, encodes, url: line ? line.textContent : null, posterId: poster && poster.id, posterUrl: poster && poster.url,
    point: (sheet.querySelector('#rPrimary .radio-point') || {}).textContent || '', transport: tr ? tr.textContent.trim() : null, transportKey: tr ? tr.dataset.transport : null,
    primaryText: (sheet.querySelector('#rPrimary') || {}).textContent || '', advOpen: adv ? adv.open : null,
    advIds: ['rVisitorAction', 'rVisitorRefresh', 'rRole', 'rCs', 'rMake', 'rOut', 'rList', 'rDoors', 'rPortable', 'rPreflight'].filter((id) => !adv || !adv.querySelector('#' + id)),
    off: (sheet.querySelector('#rPrimary .conn-off-h') || {}).textContent || '', cause: (sheet.querySelector('#rPrimary .conn-off-cause') || {}).textContent || '', code: (sheet.querySelector('#rPrimary .conn-code') || {}).textContent || '',
    retry: !!sheet.querySelector('#radioRetry'), centred: box && bb ? Math.abs((box.left + box.right) / 2 - (bb.left + bb.right) / 2) < 3 : null, session: window.__atlas.S.u };
});
const shareState = (pg) => pg.evaluate(() => {
  const s = document.getElementById('sheet');
  return { blocks: s.querySelectorAll('.qr3 .qr-block').length, badges: s.querySelectorAll('.qr-badge').length, setupQr: !!s.querySelector('.k-setup .qr'), fieldQr: !!s.querySelector('.k-field .qr'), dataQr: !!s.querySelector('#qData svg'),
    mkField: !!s.querySelector('#mkField'), mkData: !!s.querySelector('#mkData'), retry: !!s.querySelector('#shareRetry'), offs: [...s.querySelectorAll('.conn-off-h')].map((e) => e.textContent), codes: [...s.querySelectorAll('.conn-code')].map((e) => e.textContent),
    setupLine: (s.querySelector('.k-setup .qr-line') || {}).textContent || '', fieldLine: (s.querySelector('.k-field .qr-line') || {}).textContent || '',
    steps: [...s.querySelectorAll('.share-step')].map((e) => e.querySelector('.step-k').textContent + ': ' + e.querySelector('h3').textContent), text: s.textContent };
});
const closeSheet = async (pg) => { await pg.keyboard.press('Escape'); await poll(() => pg.evaluate(() => document.getElementById('sheet').hidden), 5000); };
const openRadio = async (pg) => { await pg.evaluate(() => document.getElementById('toolRadio').click()); await poll(() => pg.evaluate(() => !!document.getElementById('rPrimary')), 8000); };
const openShare = async (pg) => { await pg.evaluate(() => document.getElementById('shareBtn').click()); await poll(() => pg.evaluate(() => !!document.querySelector('.qr3')), 8000); };
const settled = (pg) => poll(() => pg.evaluate(() => { const p = document.getElementById('rPrimary'); return !!p && !p.querySelector('.conn-wait'); }), 15000);

(async () => {
  const s0 = await J('GET', '/api/setup');
  if (!s0.reachable_from_this_mac) { console.error('the stand receiver must be running before this check starts', s0); process.exit(2); }
  const origin = new URL(s0.receiver_url).origin; const pub = s0.certificate_ip === 'public-https';
  const U = (await J('POST', '/api/sessions', { preset: 'kalle-code-1og-full' })).session_uuid;
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const pg = await b.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(e.message)); pg.on('dialog', (d) => d.accept());
  await pg.setViewport({ width: 1440, height: 900 });
  const load = async () => { await pg.goto(`${B}/?session=${U}`, { waitUntil: 'domcontentloaded' }); await poll(() => pg.evaluate(() => window.__atlas && window.__atlas.ready && window.__atlas.S.u && window.__atlas.S.live), 60000); await sleep(600); };
  await load();

  // ---- (a) receiver reachable
  await openRadio(pg); await poll(() => pg.evaluate(() => !!document.querySelector('#rPrimary svg.qr')), 15000);
  const a = await state(pg);
  note('(a) Radio shows exactly one QR, the primary one, centred, and it encodes the current receiver origin', a.qr === 1 && a.visibleQr === 1 && a.primaryQr === 1 && a.encodes === true && a.centred === true && a.url.startsWith(origin + '/ptt#join='), { qr: a.qr, visible: a.visibleQr, encodes: a.encodes, centred: a.centred, url: a.url.replace(/join=.*/, 'join=…') });
  note('(a) primary label and the real transport', a.point === 'Point your iPhone camera here to open the field radio for this floor.' && a.transport === (pub ? 'Public HTTPS bridge · internet tunnel' : 'Building Wi-Fi TLS · local network') && a.transportKey === (pub ? 'public' : 'lan') && /SWEEP CA/.test(a.primaryText) === !pub, { point: a.point, transport: a.transport, certificate_ip: s0.certificate_ip });
  note('(a) warden links and controls sit in a closed "Advanced" block with every existing id', a.advOpen === false && a.advIds.length === 0 && await pg.evaluate(() => document.querySelector('#rAdvanced > summary').textContent === 'Advanced · Warden links & controls'), { open: a.advOpen, missing: a.advIds });
  note('(a) Russian speech claim is truthful', await pg.evaluate(() => /English works best; Russian speech is experimental/.test(document.getElementById('rSpeech').textContent) && !/tested for English only|is not offered/.test(document.getElementById('sheet').textContent)));
  await pg.screenshot({ path: `${OUT}/a-radio-ready.png` });
  await pg.evaluate(() => { document.getElementById('rAdvanced').open = true; document.getElementById('rMake').click(); });
  const ind = await poll(() => pg.evaluate(() => { const l = document.querySelector('#rOut .qr-block .qr-line'); return l && document.querySelector('#rOut svg.qr') ? l.textContent : null; }), 10000);
  note('(a) an individual warden link is issued on the current origin (inside Advanced)', !!ind && ind.startsWith(origin + '/ptt#t='), { line: (ind || '').replace(/#t=.*/, '#t=…') });
  await closeSheet(pg);
  await openShare(pg); await poll(() => pg.evaluate(() => !!document.querySelector('.k-setup .qr')), 10000);
  const sa = await shareState(pg);
  note('(a) Share: two responder steps, setup QR on the current receiver, earlier warden link reused as the field QR', sa.blocks === 3 && sa.badges === 3 && sa.setupQr && sa.fieldQr && sa.setupLine === s0.receiver_url && sa.steps[0] === 'STEP 1: Open the responder receiver.' && sa.steps[1] === 'STEP 2: Scan and verify the signed floor map.', { blocks: sa.blocks, badges: sa.badges, setup: sa.setupQr, field: sa.fieldQr, steps: sa.steps });
  await closeSheet(pg);

  // ---- (b) receiver killed while Radio is open, then re-opened
  await openRadio(pg); await poll(() => pg.evaluate(() => !!document.querySelector('#rPrimary svg.qr')), 15000);
  await pg.evaluate(() => { document.getElementById('rAdvanced').open = true; document.getElementById('rMake').click(); });
  await poll(() => pg.evaluate(() => document.querySelectorAll('#sheet svg.qr').length === 2), 10000);
  const killed = stopReceiver(); const down = await reach(false);
  note('(b) stand receiver process killed; /api/setup reports it', !!down && down.problem === 'receiver_unreachable', down && { pid: killed, problem: down.problem, error: down.error });
  const hidden = await poll(() => pg.evaluate(() => document.querySelectorAll('#sheet svg.qr').length === 0 && !!document.getElementById('radioRetry')), 25000);
  note('(b) a Radio sheet left open drops its primary and advanced QR by itself', !!hidden, await pg.evaluate(() => ({ qr: document.querySelectorAll('#sheet svg.qr').length })));
  await closeSheet(pg); await openRadio(pg); await settled(pg);
  const d1 = await state(pg);
  note('(b) re-opened Radio: no QR at all, "Phone connection unavailable", the actual cause and #radioRetry', d1.qr === 0 && d1.off === 'Phone connection unavailable' && /receiver_unreachable/.test(d1.code) && d1.cause.length > 20 && d1.retry && d1.url === null, { qr: d1.qr, off: d1.off, cause: d1.cause, code: d1.code, retry: d1.retry });
  await pg.screenshot({ path: `${OUT}/b-radio-unavailable.png` });
  const links0 = await pg.evaluate(() => document.querySelectorAll('#rList .link-row').length);
  await pg.evaluate(() => { document.getElementById('rAdvanced').open = true; document.getElementById('rMake').click(); });
  await poll(() => pg.evaluate(() => !!document.querySelector('#rOut .conn-off-mini')), 10000);
  note('(b) no warden link is issued while the receiver is down', await pg.evaluate((n) => !document.querySelector('#rOut svg') && document.querySelectorAll('#rList .link-row').length === n, links0));
  await closeSheet(pg);
  await openShare(pg); await poll(() => pg.evaluate(() => !!document.getElementById('shareRetry')), 15000);
  const sb = await shareState(pg);
  note('(b) Share: field and setup QR hidden with the same state; no link can be created', sb.blocks === 3 && !sb.setupQr && !sb.fieldQr && !sb.mkField && sb.retry && sb.offs.length === 2 && sb.offs.every((x) => x === 'Phone connection unavailable') && sb.codes.every((c) => /receiver_unreachable/.test(c)), { setup: sb.setupQr, field: sb.fieldQr, mkField: sb.mkField, offs: sb.offs });
  await pg.click('#mkData'); const dataUp = await poll(() => pg.evaluate(() => !!document.querySelector('#qData svg.qr') && document.querySelector('#qData .qr-line').textContent), 15000);
  note('(b) the signed data QR does not depend on the phone connection', !!dataUp && /op \d+/.test(dataUp), dataUp);
  await pg.screenshot({ path: `${OUT}/b-share-unavailable.png` });
  await closeSheet(pg);
  // (d, receiver down) a poster cached for another origin must not be drawn
  await pg.evaluate((u) => sessionStorage.setItem('sweep.atlas.visitor.' + u, JSON.stringify({ url: 'https://10.255.255.1:9443/ptt#join=0123456789abcdef.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', id: '0123456789abcdef', expires: Math.floor(Date.now() / 1000) + 3000, capacity: 30 })), U);
  await load(); await openRadio(pg); await settled(pg);
  const d2 = await state(pg);
  note('(d) receiver down + cached poster from another origin: nothing is drawn', d2.qr === 0 && d2.off === 'Phone connection unavailable' && d2.url === null && d2.retry, { qr: d2.qr, off: d2.off, url: d2.url });

  // ---- (c) receiver restarted, Retry
  const pid = startReceiver(); const up = await reach(true);
  note('(c) stand receiver restarted and reachable again', !!up, { pid, receiver_url: up && up.receiver_url });
  const viaRetry = await pg.evaluate(() => { const r = document.getElementById('radioRetry'); if (r) r.click(); return !!r; });
  await poll(() => pg.evaluate(() => !!document.querySelector('#rPrimary svg.qr')), 20000);
  const c = await state(pg);
  note('(c) Retry brings back one primary QR for the same visitor entrance and incident', c.qr === 1 && c.primaryQr === 1 && c.encodes === true && c.url === a.url && c.posterId === a.posterId && c.session === U && !c.retry, { viaRetry, sameUrl: c.url === a.url, sameEntry: c.posterId === a.posterId, session: c.session === U });
  note('(d) the foreign-origin cached poster was replaced by the console’s current entrance, not shown as ready', c.posterUrl === a.url && !/10\.255\.255\.1|0123456789abcdef/.test(c.url + c.posterUrl), { cached: (c.posterUrl || '').replace(/join=.*/, 'join=…') });
  await closeSheet(pg);
  // (d, receiver up) same entrance token cached under another origin: re-based to the current receiver before display
  await pg.evaluate((u) => { const k = 'sweep.atlas.visitor.' + u; const p = JSON.parse(sessionStorage.getItem(k)); p.url = p.url.replace(/^https:\/\/[^/]+/, 'https://10.255.255.1:9443'); sessionStorage.setItem(k, JSON.stringify(p)); }, U);
  await load(); await openRadio(pg); await poll(() => pg.evaluate(() => !!document.querySelector('#rPrimary svg.qr')), 15000);
  const d3 = await state(pg);
  note('(d) receiver up + cached poster on another origin: the QR shown is on the current origin (same entrance)', d3.qr === 1 && d3.encodes === true && d3.url === a.url && d3.posterUrl === a.url, { url: (d3.url || '').replace(/join=.*/, 'join=…') });
  await closeSheet(pg);
  await openShare(pg); await poll(() => pg.evaluate(() => !!document.querySelector('.k-setup .qr')), 10000);
  await pg.click('#mkField'); await poll(() => pg.evaluate(() => !!document.querySelector('.k-field .qr')), 10000);
  const sc = await shareState(pg);
  note('(c) Share after recovery: setup QR back, #mkField issues a field QR on the current origin', sc.setupQr && sc.fieldQr && sc.blocks === 3 && sc.badges === 3 && sc.fieldLine.includes(origin + '/ptt#t=…'), { setup: sc.setupQr, field: sc.fieldQr, line: sc.fieldLine });
  await closeSheet(pg);
  // ---- (e) an entrance the coordinator closed is not silently re-opened
  await openRadio(pg); await poll(() => pg.evaluate(() => !!document.querySelector('#rPrimary svg.qr')), 15000);
  await pg.evaluate(() => { document.getElementById('rAdvanced').open = true; document.getElementById('rVisitorAction').click(); });   // confirm() is accepted by the dialog handler
  await poll(() => pg.evaluate(() => !!document.getElementById('rPrimaryCreate')), 10000);
  const e1 = await state(pg);
  await closeSheet(pg); await openRadio(pg); await settled(pg); await sleep(500);
  const e2 = await state(pg);
  note('(e) "Close visitor entrance" removes the QR and re-opening Radio does not re-issue it', e1.qr === 0 && e2.qr === 0 && /Visitor entrance closed/.test(e2.primaryText) && e2.posterId === null, { afterClose: e1.qr, afterReopen: e2.qr });
  await pg.evaluate(() => document.getElementById('rPrimaryCreate').click()); await poll(() => pg.evaluate(() => !!document.querySelector('#rPrimary svg.qr')), 15000);
  const e3 = await state(pg);
  note('(e) an explicit "Open a new entrance QR" issues a new entrance on the current origin', e3.qr === 1 && e3.encodes === true && !!e3.posterId && e3.posterId !== a.posterId && e3.url.startsWith(origin + '/ptt#join='), { newEntry: e3.posterId !== a.posterId });
  note('no page errors', errs.length === 0, errs.slice(0, 4));
  const pass = R.filter((r) => r.ok).length; console.log(`${pass}/${R.length} radio QR gate checks passed`);
  fs.writeFileSync(`${OUT}/radio-qr-gate.json`, JSON.stringify({ at: new Date().toISOString(), console: B, session: U, results: R, emulation: 'headless Chrome on the Mac; no physical iPhone scanned these codes' }, null, 2));
  await b.close(); process.exit(pass === R.length ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
