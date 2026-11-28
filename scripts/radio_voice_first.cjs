// SWEEP · voice-first field radio (headless Chrome = EMULATION; fake microphone plays a synthesized English clip, not an iPhone).
// hold → speak → release sends once (no review/Send tap) · slide-off cancel · tap mode + Cancel · permission prompt that takes the gesture ·
// background · denied mic → text · two phones at once · offline: saved on the phone, re-sent once · reload restores the saved draft ·
// a door link preselects the room for voice · zero video requests.
//   CONSOLE_URL=http://127.0.0.1:18194 RECEIVER_URL=https://127.0.0.1:18545 OUT=qa/radio WAV=/path/clip.wav node scripts/radio_voice_first.cjs
const puppeteer = require('puppeteer-core'); const fs = require('fs'); const path = require('path');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18194', RX = process.env.RECEIVER_URL || 'https://127.0.0.1:18545', OUT = process.env.OUT || 'qa/radio';
const WAV = path.resolve(process.env.WAV);
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(fn, t = 30000, every = 250) { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = await fn().catch(() => null); if (v) return v; await sleep(every); } return null; }
const R = []; const note = (k, ok, d) => { R.push({ k, ok: !!ok, d }); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 260) : '')); };
const J = async (m, u, b) => (await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined })).json();
fs.mkdirSync(OUT, { recursive: true });
const ARGS = ['--no-sandbox', '--ignore-certificate-errors', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-audio-capture=' + WAV];
async function phone(b, url, w = 390, h = 844) {
  const pg = await b.newPage(); pg.__errs = []; pg.on('pageerror', (e) => pg.__errs.push(e.message));
  await pg.evaluateOnNewDocument(() => { window.__gum = []; const md = navigator.mediaDevices; if (md && md.getUserMedia) { const o = md.getUserMedia.bind(md); md.getUserMedia = (c) => { window.__gum.push(JSON.stringify(c)); return (window.__gumDelay ? new Promise((r) => setTimeout(r, window.__gumDelay)) : Promise.resolve()).then(() => o(c)); }; } });
  await pg.setViewport({ width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await pg.goto(url, { waitUntil: 'domcontentloaded' });
  await poll(() => pg.evaluate(() => /Connected locally|Локальная/.test(document.getElementById('conn').textContent)), 20000);
  return pg;
}
async function hold(pg, ms, { away = false } = {}) {
  const r = await (await pg.$('#hold')).boundingBox(); const x = r.x + r.width / 2, y = r.y + r.height / 2;
  await pg.mouse.move(x, y); await pg.mouse.down(); await poll(() => pg.evaluate(() => window.__ptt.R.phase === 'recording'), 8000, 50);
  await sleep(ms); if (away) { await pg.mouse.move(x, y - 400, { steps: 6 }); await sleep(150); }
  await pg.mouse.up();
}
const status = (pg) => pg.evaluate(() => [...document.querySelectorAll('#log li')].map((li) => li.textContent));
(async () => {
  const U = (await J('POST', '/api/sessions', { preset: 'kalle-code-1og-full' })).session_uuid;
  const items = async () => (await J('GET', `/api/inbox?session_uuid=${U}&filter=all`)).items;
  const tok = async (cs) => (await J('POST', '/api/field/tokens', { session_uuid: U, role: 'warden', callsign: cs, ttl_s: 3600 })).token;
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ARGS });
  const ph = await phone(b, `${RX}/ptt#t=${await tok('Alpha')}`);
  await ph.screenshot({ path: `${OUT}/01-ready-390.png` });
  const first = await ph.evaluate(() => ({ label: document.getElementById('holdLabel').textContent, sub: document.getElementById('holdSub').textContent, holdTop: document.getElementById('hold').getBoundingClientRect().top, vh: innerHeight, camera: !!document.querySelector('input[capture]'), video: document.querySelectorAll('video').length }));
  note('radio opens straight on “Hold to talk · Release to send”, in the first screen, no camera input', /Hold to talk/.test(first.label) && /Release to send/.test(first.sub) && first.holdTop < first.vh * 0.6 && !first.camera && !first.video, first);
  // 1 · one hold = one send, no review step
  const n0 = (await items()).length;
  await hold(ph, 3500);
  const got = await poll(() => ph.evaluate(() => /Received by coordinator/.test(document.querySelector('#log li')?.textContent || '') && document.querySelector('#log li').textContent), 30000);
  await sleep(1500); const n1 = (await items()).length;
  const sawReview = await ph.evaluate(() => !!document.getElementById('review') && !document.getElementById('review').hidden);
  note('hold → speak → release: sent on release, “Received by coordinator” after the Mac stored it, exactly one report, no second Send tap', !!got && n1 === n0 + 1 && !sawReview, { n0, n1, got });
  await ph.screenshot({ path: `${OUT}/02-received-390.png` });
  const vid = await ph.evaluate(() => window.__gum.filter((c) => /"video":(true|\{)/.test(c)).length);
  note('microphone requests are audio-only (zero video requests)', vid === 0, await ph.evaluate(() => window.__gum.slice(0, 2)));
  // 1b · read-back: the Mac shows one template sentence; “Yes, correct” is recorded for the coordinator; the map is unchanged
  const rbq = await poll(() => ph.evaluate(() => { const b = document.getElementById('rbBox'); return !b.hidden && b.querySelector('[data-rb="yes"]') && b.textContent; }), 60000, 500);
  await ph.screenshot({ path: `${OUT}/02b-readback-390.png` });
  const opBefore = (await J('GET', `/api/v10/state?session_uuid=${U}`)).op_rev;
  if (rbq) await ph.click('#rbBox [data-rb="yes"]');
  const conf = await poll(async () => (await items()).find((i) => i.speaker && i.speaker.state === 'confirmed'), 10000);
  const shownOk = await poll(() => ph.evaluate(() => /Confirmed/.test(document.getElementById('rbBox').textContent)), 6000, 200);   // the phone re-renders after its own response
  note('read-back: the phone shows “Heard … / I understood: Babylon A.1 …”, Yes is recorded for the coordinator, the map does not change', !!rbq && /I understood: Babylon A\.1/.test(rbq) && !!conf && shownOk && (await J('GET', `/api/v10/state?session_uuid=${U}`)).op_rev === opBefore, { rbq: rbq && rbq.slice(0, 160), conf: !!conf, shownOk, after: await ph.evaluate(() => document.getElementById('rbBox').textContent.slice(-220)), op: [opBefore, (await J('GET', `/api/v10/state?session_uuid=${U}`)).op_rev] });
  // 2 · slide off = cancel
  const n2 = (await items()).length;
  await hold(ph, 1500, { away: true }); await sleep(1500);
  const cancelMsg = await ph.evaluate(() => document.getElementById('rec').textContent);
  note('sliding the finger off the button cancels — nothing sent', /Cancelled|Отменено/.test(cancelMsg) && (await items()).length === n2, { cancelMsg });
  // 3 · tap mode + Cancel, then tap mode send
  await ph.click('#tapMode'); await sleep(200);
  await ph.click('#hold'); await poll(() => ph.evaluate(() => window.__ptt.R.phase === 'recording'), 8000, 50); await sleep(800);
  const cancelVisible = await ph.evaluate(() => !document.getElementById('cancelRec').hidden);
  await ph.click('#cancelRec'); await sleep(1200);
  const n3 = (await items()).length;
  note('tap mode: tap starts, visible Cancel stops without sending', cancelVisible && n3 === n2, { cancelVisible });
  await ph.click('#hold'); await poll(() => ph.evaluate(() => window.__ptt.R.phase === 'recording'), 8000, 50); await sleep(2500); await ph.click('#hold');
  await poll(async () => (await items()).length === n3 + 1, 20000);
  note('tap mode: tap again sends exactly one report', (await items()).length === n3 + 1);
  await ph.click('#tapMode');
  // 4 · permission prompt that takes the gesture: release before the microphone opens → nothing recorded, “Microphone ready”
  const b2 = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ARGS });          // a second phone = its own browser window (a background tab counts as hidden)
  const ph2 = await phone(b2, `${RX}/ptt#t=${await tok('Bravo')}`);
  await ph2.evaluate(() => { window.__gumDelay = 1500; });
  const r2 = await (await ph2.$('#hold')).boundingBox(); await ph2.mouse.move(r2.x + 50, r2.y + 50); await ph2.mouse.down(); await sleep(300); await ph2.mouse.up();
  await sleep(2200);
  const ready = await ph2.evaluate(() => ({ msg: document.getElementById('rec').textContent, phase: window.__ptt.R.phase }));
  const nb = (await items()).filter((i) => i.callsign === 'Bravo').length;
  note('first permission prompt takes the gesture: ends cleanly, “Microphone ready. Hold and speak.”, nothing sent', /Microphone ready/.test(ready.msg) && ready.phase === 'idle' && nb === 0, ready);
  await ph2.evaluate(() => { window.__gumDelay = 0; });
  // 5 · two phones recording at the same time
  const nB = (await items()).length;
  const ra = await (await ph.$('#hold')).boundingBox(), rb = await (await ph2.$('#hold')).boundingBox();
  await Promise.all([ph.mouse.move(ra.x + 60, ra.y + 60), ph2.mouse.move(rb.x + 60, rb.y + 60)]);
  await Promise.all([ph.mouse.down(), ph2.mouse.down()]); await sleep(3000); await Promise.all([ph.mouse.up(), ph2.mouse.up()]);
  await poll(async () => (await items()).length === nB + 2, 30000);
  note('two phones recording at once: both reports arrive, neither blocks the other', (await items()).length === nB + 2, { before: nB, after: (await items()).length });
  await ph.bringToFront();
  // 6 · background during recording → nothing sent
  const nG = (await items()).length;
  const rg = await (await ph.$('#hold')).boundingBox(); await ph.mouse.move(rg.x + 60, rg.y + 60); await ph.mouse.down(); await poll(() => ph.evaluate(() => window.__ptt.R.phase === 'recording'), 8000, 50); await sleep(900);
  await ph.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(600); await ph.mouse.up();
  await ph.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); });
  await sleep(1500);
  note('page hidden during a recording: stopped, nothing sent', (await items()).length === nG && /hidden|фон/.test(await ph.evaluate(() => document.getElementById('rec').textContent)));
  // 7 · offline: saved on the phone, then sent once when the Mac answers; reload restores the saved draft
  const nO = (await items()).length;
  await ph.bringToFront(); await ph.setOfflineMode(true);
  await hold(ph, 2500);
  const saved = await poll(() => ph.evaluate(() => /Saved on this phone · waiting for connection/.test(document.querySelector('#log li')?.textContent || '') && document.querySelector('#log li').textContent), 15000);
  await ph.screenshot({ path: `${OUT}/03-saved-offline.png` });
  note('no connection: “Saved on this phone · waiting for connection” only after it was stored on the phone', !!saved && (await items()).length === nO, { saved });
  await ph.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await ph.setOfflineMode(false); await ph.reload({ waitUntil: 'domcontentloaded' });
  await poll(async () => (await items()).length >= nO + 1, 40000, 500); await sleep(4000);
  note('reopened page restores the saved recording and sends it exactly once', (await items()).length === nO + 1, { before: nO, after: (await items()).length });
  // 8 · denied microphone → typed report
  const ctxD = await b.createBrowserContext(); await (await b.defaultBrowserContext()).overridePermissions(RX, []);
  const bD = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors', '--deny-permission-prompts'] });
  const pd = await phone(bD, `${RX}/ptt#t=${await tok('Charlie')}`);
  const rd = await (await pd.$('#hold')).boundingBox(); await pd.mouse.move(rd.x + 40, rd.y + 40); await pd.mouse.down(); await sleep(900); await pd.mouse.up();
  const den = await poll(() => pd.evaluate(() => { const t = document.getElementById('rec').textContent; return /not allowed|Нет доступа|could not start/i.test(t) && t; }), 8000);
  await pd.type('#txt', 'Smoke in Hydrogen'); await pd.click('#sendTxt');
  const typed = await poll(async () => (await items()).find((i) => i.callsign === 'Charlie'), 15000);
  note('denied microphone: says so, the typed report still reaches the Mac', !!den && !!typed, { den });
  await bD.close(); await ctxD.close();
  // 9 · door link preselects the room for a voice report that does not name it
  const sha = (await J('GET', `/api/state?session_uuid=${U}`)).manifest_sha256;
  const b3 = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ARGS });
  const pr = await phone(b3, `${RX}/ptt#t=${await tok('Delta')}&v=${sha}&r=babylon_a1`);
  const chip = await poll(() => pr.evaluate(() => { const c = document.getElementById('roomChip'); return !c.hidden && c.textContent; }), 15000);
  await pr.screenshot({ path: `${OUT}/04-door-room-390.png` });
  await hold(pr, 4500);   // a whole sentence: a clip cut mid-correction ("Correction, Babylon-") is correctly sent back as a question
  const dq = await poll(async () => { const it = (await items()).find((i) => i.callsign === 'Delta'); return it && it.status !== 'RECEIVED' && it.transcription.status !== 'PENDING' ? it : null; }, 60000, 800);
  note('door link: the radio shows “Room: Babylon A.1 · from the door” and the voice report carries that room to the Mac', /Babylon A\.1/.test(chip || '') && dq && dq.room_hint && dq.room_hint.name === 'Babylon A.1', { chip, hint: dq && dq.room_hint, transcript: dq && dq.transcript, items: dq && (dq.proposal.items || []).map((x) => x.name) });
  // 9b · the coordinator applies it → the phone shows the separate milestone “Applied to map”
  if (dq && dq.proposal && dq.proposal.status === 'READY_TO_APPLY') {
    await J('POST', `/api/inbox/${dq.id}/apply`, { expected_op_rev: (await J('GET', `/api/v10/state?session_uuid=${U}`)).op_rev, request_id: 'ap-radio-' + Date.now() });
  }
  const appl = await poll(() => pr.evaluate(() => /Applied to map/.test(document.querySelector('#log li')?.textContent || '') && document.querySelector('#log li').textContent), 25000, 500);
  note('after the coordinator applies it, the phone shows “Applied to map” (separate from “Received by coordinator”)', !!appl, { appl, proposal: dq && dq.proposal && dq.proposal.status });
  // 10 · narrow phone, RU
  const p375 = await phone(b3, `${RX}/ptt#t=${await tok('Echo')}`, 375, 667);
  await p375.click('#language'); await sleep(400);
  const ru = await p375.evaluate(() => ({ label: document.getElementById('holdLabel').textContent, title: document.querySelector('.dest b').textContent, over: document.scrollingElement.scrollWidth > innerWidth + 1, holdBottom: document.getElementById('hold').getBoundingClientRect().bottom, vh: innerHeight }));
  await p375.screenshot({ path: `${OUT}/05-ru-375.png` });
  note('RU at 375×667: «Рация со штабом», «Зажмите и говорите», button in the first screen, no sideways scroll', /Рация со штабом/.test(ru.title) && /Зажмите и говорите/.test(ru.label) && ru.holdBottom <= ru.vh && !ru.over, ru);
  const errs = [ph, ph2, pr, p375].flatMap((p) => p.__errs);
  note('no page errors', errs.length === 0, errs.slice(0, 3));
  fs.writeFileSync(`${OUT}/radio.json`, JSON.stringify({ at: new Date().toISOString(), session: U, results: R, emulation: 'headless Chrome; fake microphone (synthesized clip); not a physical iPhone' }, null, 2));
  const pass = R.filter((r) => r.ok).length; console.log(`${pass}/${R.length} voice-first radio checks passed`);
  await b.close(); await b2.close(); await b3.close(); process.exit(pass === R.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
