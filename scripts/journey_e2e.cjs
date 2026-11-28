// SWEEP · the judge journey end to end on an isolated QA pair, through the real pages (headless Chrome = EMULATION, not an iPhone):
// field radio page (fake microphone playing a synthesized English correction) → receiver proxy → Mac inbox → real local Whisper →
// real local Qwen proposal → exact corrected quote → human Apply in Atlas → updated map → read-only offline assistant →
// blanket-clear guard → responder return confirmed as recheck (never clear) → signed full-floor QR shown on the Mac, read by the
// responder page through a fake camera after going offline (setOfflineMode) → revision matches.
//   CONSOLE_URL=http://127.0.0.1:18094 RECEIVER_URL=https://127.0.0.1:18445 OUT=qa/journey WAV=qa/inputs/correction-padded.wav node scripts/journey_e2e.cjs
// The QA receiver's certificate is not trusted by this Mac's keychain, so the headless harness passes --ignore-certificate-errors
// for the loopback QA receiver only. A physical phone must trust the SWEEP CA instead (no bypass).
const puppeteer = require(process.env.PUPPETEER || 'puppeteer-core');
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18094', RX = process.env.RECEIVER_URL || 'https://127.0.0.1:18445', OUT = process.env.OUT || 'qa/journey';
const WAV = path.resolve(process.env.WAV || 'qa/inputs/correction-padded.wav');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(fn, t = 60000, every = 300) { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = await fn().catch(() => null); if (v) return v; await sleep(every); } return null; }
const R = []; const T = {}; const note = (k, ok, d) => { R.push({ k, ok: !!ok, d }); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 320) : '')); };
const J = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch { /* */ } return j; };
fs.mkdirSync(OUT, { recursive: true });
// ---- optional recording (REC=1): Chrome screencast of the Mac page and of the phone page, real-time, then side by side
const recs = [];
async function startRec(page, name) {
  if (!process.env.REC) return; const cdp = await page.target().createCDPSession(); const fr = [];
  cdp.on('Page.screencastFrame', (f) => { fr.push({ t: Date.now() / 1000, data: f.data }); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1 }); recs.push({ cdp, fr, name, t0: Date.now() / 1000 });
}
async function stopRecs(endT) {
  const out = [];
  for (const r of recs) {
    await r.cdp.send('Page.stopScreencast').catch(() => {});
    const dir = path.join(OUT, 'frames-' + r.name); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    if (!r.fr.length) continue;
    // constant 30 fps on one wall clock: each output frame shows the latest screencast frame at that instant (all clips share t0 and end)
    const t0 = recs[0].t0, n = Math.ceil((endT - t0) * 30); let j = -1, written = -1;
    for (let k = 0; k < n; k++) {
      const t = t0 + k / 30; while (j + 1 < r.fr.length && r.fr[j + 1].t <= t) j++;
      const fn = path.join(dir, `f${String(k).padStart(6, '0')}.jpg`);
      if (j < 0) { fs.writeFileSync(fn, Buffer.from(r.fr[0].data, 'base64')); continue; }
      if (j !== written) { fs.writeFileSync(fn, Buffer.from(r.fr[j].data, 'base64')); written = j; r.last = fn; } else fs.linkSync(r.last, fn);
    }
    const mp4 = path.join(OUT, `take-${r.name}.mp4`);
    execFileSync('/opt/homebrew/bin/ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '30', '-i', path.join(dir, 'f%06d.jpg'), '-vf', 'scale=-2:900', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4]);
    fs.rmSync(dir, { recursive: true, force: true }); out.push(mp4);
  }
  if (out.length >= 2) {
    const both = path.join(OUT, 'sunday-fallback-take-EMULATION.mp4');
    const label = path.join(__dirname, 'emulation-label.png');
    execFileSync('/opt/homebrew/bin/ffmpeg', ['-y', '-loglevel', 'error', ...out.flatMap((o) => ['-i', o]), '-i', label, '-filter_complex', `${out.map((_, i) => `[${i}:v]`).join('')}hstack=inputs=${out.length}:shortest=1[v];[v][${out.length}:v]overlay=16:main_h-overlay_h-16`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', both]);
    out.push(both);
  }
  return out;
}
(async () => {
  const h = await poll(async () => { const x = await J('GET', '/api/health'); return x && x.Whisper?.state === 'ready' && x.Qwen?.state === 'ready' ? x : null; }, 240000, 2000);
  note('local Whisper and local Qwen ready on the QA console; incident egress policy LOCAL_ONLY', !!h && h.egress_policy === 'LOCAL_ONLY', h && { whisper: h.Whisper.detail, qwen: h.Qwen.detail, egress: h.egress_policy, cloud_calls: h.incident_cloud_calls });
  // ---- a fresh live KALLE incident: 39 rooms, nothing reported
  const U = (await J('POST', '/api/sessions', { preset: 'kalle-code-1og-full' })).session_uuid;
  const st0 = await J('GET', `/api/v10/state?session_uuid=${U}`);
  note('new incident starts unknown everywhere (39 no report, op 0)', st0.counts.NO_REPORT === 39 && st0.op_rev === 0, { counts: st0.counts, op: st0.op_rev });
  const bM = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const co = await bM.newPage(); await co.setViewport({ width: 1440, height: 900 }); const errs = []; co.on('pageerror', (e) => errs.push('mac:' + e.message));
  await co.goto(`${B}/?session=${U}`, { waitUntil: 'domcontentloaded' });
  await poll(() => co.evaluate(() => window.__atlas && window.__atlas.ready && window.__atlas.S.u && window.__atlas.S.live), 60000); await sleep(1200);
  await co.screenshot({ path: `${OUT}/01-mac-clean-op0.png` }); await startRec(co, 'mac');
  // ---- field radio on the phone page (emulated iPhone viewport, fake microphone)
  const tok = await J('POST', '/api/field/tokens', { session_uuid: U, role: 'warden', callsign: 'Alpha', ttl_s: 3600 });
  const bP = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-audio-capture=' + WAV + '%noloop'] });
  const ph = await bP.newPage(); ph.on('pageerror', (e) => errs.push('phone:' + e.message));
  await ph.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await startRec(ph, 'phone'); await ph.goto(`${RX}/ptt#t=${tok.token}`, { waitUntil: 'domcontentloaded' });
  await poll(() => ph.evaluate(() => /Connected locally/.test(document.getElementById('conn').textContent)));
  await ph.screenshot({ path: `${OUT}/02-phone-radio-ready.png` });
  const hb = await (await ph.$('#hold')).boundingBox(); await ph.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  const tRec = Date.now(); await ph.mouse.down(); await sleep(6400); await ph.screenshot({ path: `${OUT}/03-phone-recording.png` });
  const tSend = Date.now(); await ph.mouse.up();                                     // voice-first: release sends
  await sleep(300); await ph.screenshot({ path: `${OUT}/04-phone-sending.png` });
  const recv = await poll(() => ph.evaluate(() => /Received by coordinator/.test(document.getElementById('log').textContent) && document.getElementById('log').textContent), 30000);
  T.phone_receipt_ms = Date.now() - tSend;
  await ph.evaluate(() => document.getElementById('log').scrollIntoView()); await ph.screenshot({ path: `${OUT}/05-phone-received.png` });
  note('release sends; the phone shows “Received by coordinator” only after the Mac stored it (not yet reviewed)', !!recv && /not yet reviewed/i.test(recv), { ms: T.phone_receipt_ms });
  // ---- Mac: Whisper transcript, exact final quote, proposal; counts unchanged
  const it = await poll(async () => { const x = (await J('GET', `/api/inbox?session_uuid=${U}&filter=all`)).items.find((i) => i.callsign === 'Alpha'); return x && ['PROPOSAL_READY', 'NEEDS_REVIEW'].includes(x.status) ? x : null; }, 120000, 1000);
  T.send_to_proposal_ms = Date.now() - tSend;
  const row = it && (it.proposal.items || [])[0];
  note('Mac stored the original audio and real local Whisper transcribed it', it && it.has_audio && /whisper/i.test(it.transcription.engine || '') && /Babylon is clear/i.test(it.transcript) && /locked/i.test(it.transcript), it && { transcript: it.transcript, engine: it.transcription.engine, asr_s: it.transcription.latency_s });
  note('proposal engine is the local Qwen model (no cloud)', it && it.proposal.engine === 'qwen', it && { engine: it.proposal.engine });
  note('exact corrected quote: Babylon → Recheck required + Door locked; quote offsets select the final statement in the transcript', row && row.name && /Babylon/.test(row.name) && row.after.inspection === 'UNCONFIRMED' && row.after.door === 'LOCKED' && row.correction && it.transcript.slice(row.start_cp, row.end_cp) === row.quote && /locked/i.test(row.quote) && !/clear/i.test(row.quote), row && { quote: row.quote, span: [row.start_cp, row.end_cp], quotes: row.quotes, reason: row.reason });
  await co.bringToFront(); await poll(() => co.evaluate(() => !!document.getElementById('applyBtn') && !document.getElementById('applyBtn').disabled), 20000); await sleep(800);
  const card = await co.evaluate(() => ({ quote: document.querySelector('.report-quote').textContent, mark: (document.querySelector('.report-quote mark') || {}).textContent, struck: (document.querySelector('.report-quote s.retracted') || {}).textContent, prop: document.querySelector('.proposal').textContent.replace(/\s+/g, ' '), counts: window.__atlas.S.live.counts, op: window.__atlas.S.live.op_rev }));
  note('Atlas card shows the original words with the final quote highlighted (the corrected “clear” struck through) and the proposed change; official counts unchanged before Apply', /^Babylon is locked\.$/.test(card.mark || '') && /clear/i.test(card.struck || '') && /Recheck required/.test(card.prop) && /Door locked/i.test(card.prop) && card.counts.NO_REPORT === 39 && card.op === 0, card);
  await co.screenshot({ path: `${OUT}/06-mac-proposal-before-apply.png` });
  // ---- human Apply
  const tl0 = (await J('GET', `/api/v10/state?session_uuid=${U}`));
  await co.click('#applyBtn');
  const after = await poll(async () => { const s = await J('GET', `/api/v10/state?session_uuid=${U}`); return s.op_rev > tl0.op_rev ? s : null; }, 20000);
  const bab = after && after.zones.find((z) => /babylon/i.test(z.name || '') || z.slot === row.slot);
  const sum = after && Object.values(after.counts).reduce((a, b) => a + b, 0);
  note('Apply changes exactly Babylon to Recheck required + Door locked; counts sum to 39; revision advanced', after && bab && bab.inspection === 'UNCONFIRMED' && bab.door === 'LOCKED' && after.counts.UNCONFIRMED === 1 && after.counts.NO_REPORT === 38 && sum === 39, after && { op: after.op_rev, counts: after.counts, babylon: bab && { inspection: bab.inspection, door: bab.door } });
  await sleep(1800); await co.screenshot({ path: `${OUT}/07-mac-after-apply.png` });
  const again = await J('POST', `/api/inbox/${it.id}/apply`, { expected_op_rev: tl0.op_rev, request_id: 'ap' + it.id.slice(-10) });
  const st2 = await J('GET', `/api/v10/state?session_uuid=${U}`);
  note('a repeated Apply of the same report (same request id) changes nothing', st2.op_rev === after.op_rev && JSON.stringify(st2.counts) === JSON.stringify(after.counts), { op: st2.op_rev, response: again && (again.error || again.status || again.duplicate) });
  // ---- offline assistant: read-only, cites the approved quote and revision
  await co.evaluate(() => document.getElementById('toolAI').click()); await poll(() => co.$('#aiQ'));
  await co.evaluate(() => { const q = document.getElementById('aiQ'); q.value = 'Why is Babylon marked for recheck?'; q.dispatchEvent(new Event('input')); });
  const tAI = Date.now(); await co.click('#aiAsk');
  const ans = await poll(() => co.evaluate(() => { const t = document.getElementById('aiOut').textContent; return /locked/i.test(t) && t; }), 30000);
  T.assistant_ms = Date.now() - tAI;
  const st3 = await J('GET', `/api/v10/state?session_uuid=${U}`);
  const aiState = await co.evaluate(() => document.getElementById('aiState').textContent);
  note('offline assistant answers “Why is Babylon marked for recheck?” from the approved quote at the current revision; asking changes nothing', !!ans && new RegExp(`\\b${after.op_rev}\\b`).test(ans) && st3.op_rev === after.op_rev, { ms: T.assistant_ms, answer: (ans || '').slice(0, 220), backend: aiState.slice(0, 160) });
  await co.screenshot({ path: `${OUT}/08-mac-assistant.png` });
  await co.keyboard.press('Escape'); await sleep(400);
  // ---- semantic guard: a blanket clear changes zero rooms
  const pre = await J('GET', `/api/v10/state?session_uuid=${U}`);
  await ph.bringToFront(); await ph.type('#txt', 'Whole floor is clear'); await ph.click('#sendTxt');
  await poll(() => ph.evaluate(() => (document.getElementById('log').textContent.match(/Received by coordinator/g) || []).length >= 2), 20000);
  const blanket = await poll(async () => { const x = (await J('GET', `/api/inbox?session_uuid=${U}&filter=all`)).items.find((i) => /whole floor/i.test(i.transcript || '')); return x && x.status !== 'RECEIVED' && x.status !== 'ANALYZING' ? x : null; }, 60000, 1000);
  const post = await J('GET', `/api/v10/state?session_uuid=${U}`);
  note('“Whole floor is clear” is refused as a general claim: no room binding, nothing to apply, map unchanged', blanket && !(blanket.proposal.items || []).length && blanket.proposal.status !== 'READY_TO_APPLY' && JSON.stringify(post.counts) === JSON.stringify(pre.counts), blanket && { status: blanket.status, proposal: blanket.proposal.status, issue: blanket.proposal.issue, items: (blanket.proposal.items || []).length, counts: post.counts });
  await co.bringToFront(); await co.evaluate((id) => document.querySelector(`[data-rep="${id}"]`).click(), blanket.id);
  const shownBlanket = await poll(() => co.evaluate(() => /Whole floor/i.test((document.querySelector('.report-quote') || {}).textContent || '') && document.querySelector('.report-card').textContent.replace(/\s+/g, ' ')), 20000); await sleep(500);
  note('the refused blanket report stays visible to the coordinator with the reason and no Apply', !!shownBlanket && /name the rooms/i.test(shownBlanket) && co.evaluate(() => !document.getElementById('applyBtn') || document.getElementById('applyBtn').disabled), (shownBlanket || '').slice(0, 200));
  await co.screenshot({ path: `${OUT}/08b-mac-blanket-refused.png` });
  await co.click('#keepBtn'); await sleep(1200);
  // ---- responder return for Babylon → coordinator confirms → recheck, lock kept, never clear
  const ret = await J('POST', `/api/sessions/${U}/responder-report`, { device_id: 'responder-qa-1', transcript: 'Babylon evacuated, door still locked', slot: row.slot });
  await co.bringToFront(); await poll(() => co.evaluate(() => !!document.getElementById('retOk')), 20000); await sleep(600);
  await co.screenshot({ path: `${OUT}/09-mac-responder-return.png` });
  const r0 = await J('GET', `/api/v10/state?session_uuid=${U}`);
  await co.click('#retOk'); await sleep(1500);
  const r1 = await J('GET', `/api/v10/state?session_uuid=${U}`);
  const bab2 = r1.zones.find((z) => z.slot === row.slot);
  note('responder return waits for the coordinator; after Confirm Babylon stays Recheck required with the lock preserved (never cleared)', ret && ret.item && ret.item.status === 'PENDING' && bab2.inspection === 'UNCONFIRMED' && bab2.door === 'LOCKED' && r1.counts.REPORTED_CLEAR === 0 && r1.op_rev > r0.op_rev, { ret: ret && ret.outcome, babylon: { inspection: bab2.inspection, door: bab2.door }, op: r1.op_rev });
  // ---- signed full-floor QR on the Mac, read by the prepared responder page offline through a fake camera
  await co.evaluate(() => document.getElementById('shareBtn').click()); await poll(() => co.$('#mkData'), 15000);
  let shown = null; co.on('response', async (res) => { if (/\/transfer$/.test(res.url())) { try { shown = await res.json(); } catch { /* */ } } });
  await co.click('#mkData'); await poll(() => co.$('#qData [data-v="floor"]'), 15000); await co.click('#qData [data-v="floor"]'); await sleep(600);
  const line = await co.evaluate(() => document.querySelector('#qData .qr-line').textContent);
  await co.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 }); await sleep(500);                 // Retina-like capture of the displayed code
  const qr = await co.$('#qData svg'); await qr.screenshot({ path: `${OUT}/10-mac-full-floor-qr.png` });
  await co.screenshot({ path: `${OUT}/11-mac-share-full-floor.png` });
  execFileSync(process.env.PYTHON || 'python3', [path.join(__dirname, 'png2y4m.py'), `${OUT}/10-mac-full-floor-qr.png`, `${OUT}/full_qr.y4m`]);
  const bR = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=' + path.resolve(`${OUT}/full_qr.y4m`)] });
  const rx = await bR.newPage(); rx.on('pageerror', (e) => errs.push('rx:' + e.message)); await rx.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await startRec(rx, 'responder'); await rx.goto(`${RX}/receive`, { waitUntil: 'domcontentloaded' });
  const ready = await poll(() => rx.evaluate(() => /Scan the data QR/i.test((document.querySelector('#rxSteps .rx-h') || {}).textContent || '')), 90000, 500);
  note('responder page prepares while connected (offline files + verification key) and reaches “Scan the data QR”', !!ready);
  await rx.setOfflineMode(true); await rx.reload({ waitUntil: 'domcontentloaded' });
  const offline = await poll(() => rx.evaluate(async () => { if (!/Scan the data QR/i.test((document.querySelector('#rxSteps .rx-h') || {}).textContent || '')) return false; try { const r = await fetch('/api/health?probe=' + Date.now(), { cache: 'no-store' }); return !r.ok ? 'mac unreachable (' + r.status + ')' : false; } catch { return 'mac unreachable (network error)'; } }), 30000, 500);
  await rx.screenshot({ path: `${OUT}/12-rx-offline-ready.png` });
  note('emulated offline (DevTools offline mode, not airplane mode): receiver reopens from its cache and is still ready to scan', !!offline);
  await rx.click('#rxScan');
  const ver = await poll(() => rx.evaluate(() => { const v = document.querySelector('.rx-ver'); return v && v.textContent; }), 40000, 400);
  await sleep(600); await rx.screenshot({ path: `${OUT}/13-rx-verified-full-floor.png` });
  const opShown = shown && shown.op_rev;
  note('fake camera reads the Mac’s full-floor QR; the phone verifies the signature offline; revision and room count match the Mac', !!ver && /Signed snapshot verified on this phone/.test(ver) && new RegExp(`Revision ${opShown}\\b`).test(ver) && /39 rooms/.test(ver), { ver, mac: line, op: opShown });
  await rx.evaluate(() => document.getElementById('rxView') && document.getElementById('rxView').click()); await sleep(900);
  await rx.screenshot({ path: `${OUT}/14-rx-full-floor-map.png` });
  await rx.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^\s*Rooms\s*$/.test(x.textContent) && x.offsetParent); if (b) b.click(); }); await sleep(700);
  await rx.screenshot({ path: `${OUT}/15-rx-full-floor-rooms.png` });
  const floorTxt = await rx.evaluate(() => { const r = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && /Babylon/.test(e.textContent)); const row = r && (r.closest('li, tr, button, .fvRow, div') || r); return row ? row.parentElement.textContent.replace(/\s+/g, ' ') : ''; });
  note('full-floor snapshot carries the named room and its independent flags (Babylon: recheck + locked)', /Babylon/.test(floorTxt) && /recheck/i.test(floorTxt) && /lock/i.test(floorTxt), { row: floorTxt.slice(0, 200) });
  const clips = process.env.REC ? await stopRecs(Date.now() / 1000) : [];
  note('no page errors', errs.length === 0, errs.slice(0, 4));
  fs.writeFileSync(`${OUT}/journey.json`, JSON.stringify({ at: new Date().toISOString(), session: U, timings_ms: T, results: R, clips, emulation: 'headless Chrome; fake microphone (synthesized voice), fake camera (Mac QR screenshot), DevTools offline mode — no physical iPhone' }, null, 2));
  const pass = R.filter((r) => r.ok).length; console.log(`${pass}/${R.length} journey checks passed`);
  await bP.close(); await bR.close(); await bM.close(); process.exit(pass === R.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
