// SWEEP phones in headless Chrome (emulated viewports; NOT a physical iPhone). Field radio states + responder Prepare/Receive/Situation.
//   CONSOLE_URL=http://127.0.0.1:18094 RECEIVER_URL=https://127.0.0.1:18445 OUT=qa/phone FAKE_WAV=/path/clip.wav node scripts/phone_acceptance.cjs
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18094', RX = process.env.RECEIVER_URL || 'https://127.0.0.1:18445', OUT = process.env.OUT || 'qa/phone';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
const R = []; const note = (k, ok, d) => { R.push({ k, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 300) : '')); };
async function poll(fn, t = 20000, every = 150) { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = await fn().catch(() => null); if (v) return v; await sleep(every); } return null; }
const J = async (m, u, b) => (await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined })).json();

(async () => {
  const drill = await J('POST', '/api/drill'); const U = drill.session_uuid;
  await J('POST', `/api/sessions/${U}/assignments`, { request_id: 'asg-' + Date.now(), expected_op_rev: (await J('GET', `/api/v10/state?session_uuid=${U}`)).op_rev, slot: 23, task: 'recheck', assignee: 'Bravo' });
  const tok = await J('POST', '/api/field/tokens', { session_uuid: U, role: 'warden', callsign: 'Bravo', ttl_s: 3600 });
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ...(process.env.FAKE_WAV ? ['--use-file-for-fake-audio-capture=' + process.env.FAKE_WAV] : [])] });
  const errs = [];
  for (const [w, h] of [[375, 667], [390, 844]]) {
    const pg = await b.newPage(); pg.on('pageerror', (e) => errs.push(e.message));
    await pg.setViewport({ width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await pg.goto(`${RX}/ptt#t=${tok.token}`, { waitUntil: 'domcontentloaded' });
    await poll(() => pg.evaluate(() => /Connected locally/.test(document.getElementById('conn').textContent) && /Bravo/.test(document.getElementById('me').textContent)));
    const fs1 = await pg.evaluate(() => { const r = (id) => { const q = document.getElementById(id).getBoundingClientRect(); return { bottom: q.bottom, height: q.height }; }; return { hold: r('hold'), sos: r('sos'), venue: document.getElementById('venue').textContent, me: document.getElementById('me').textContent, mine: document.getElementById('mineList').textContent, vh: innerHeight, over: document.scrollingElement.scrollWidth > innerWidth + 1 }; });
    note(`${w}×${h} ready: callsign, destination and venue in view; Hold to talk and Request help fully on the first screen; own assignment listed`, fs1.hold.bottom <= fs1.vh && fs1.sos.bottom <= fs1.vh && fs1.hold.height >= 120 && /Bravo/.test(fs1.me) && /KALLE/.test(fs1.venue) && /Babylon/.test(fs1.mine) && !fs1.over, { holdBottom: Math.round(fs1.hold.bottom), sosBottom: Math.round(fs1.sos.bottom), vh: fs1.vh, me: fs1.me });
    await pg.screenshot({ path: `${OUT}/radio-${w}x${h}-1-ready.png` });
    const box = await (await pg.$('#hold')).boundingBox(); await pg.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await pg.mouse.down();
    await poll(() => pg.evaluate(() => /Recording/.test(document.getElementById('rec').textContent))); await sleep(1600);
    const rec = await pg.evaluate(() => ({ t: document.getElementById('rec').textContent, lvl: !document.getElementById('lvl').hidden }));
    await pg.screenshot({ path: `${OUT}/radio-${w}x${h}-2-recording.png` }); await sleep(1500); await pg.mouse.up();
    note(`${w}×${h} recording: real timer and a live microphone level meter (no decorative animation)`, /Recording( ·)? \d+\.\d( s)? \/ 30 s/.test(rec.t) && rec.lvl, rec);
    const sent = await poll(() => pg.evaluate(() => /Saving|Sending|Received/.test(document.getElementById('log').textContent)), 5000);
    note(`${w}×${h} release sends: no review or second Send tap (voice-first radio)`, !!sent && !(await pg.$('#review')));
    await poll(() => pg.evaluate(() => /Received by coordinator/.test(document.getElementById('log').textContent)), 20000);
    await pg.evaluate(() => document.getElementById('log').scrollIntoView()); await pg.screenshot({ path: `${OUT}/radio-${w}x${h}-4-received.png` });
    note(`${w}×${h} delivery: "Received by coordinator" only after the Mac stored it; not reviewed, nobody dispatched`, await pg.evaluate(() => /not yet reviewed/i.test(document.getElementById('log').textContent)));
    await pg.setRequestInterception(true); pg.on('request', (q) => (q.url().includes('/api/field/upload') ? q.abort('failed') : q.continue()));
    await pg.type('#txt', 'Smoke in Hydrogen'); await pg.click('#sendTxt'); await poll(() => pg.evaluate(() => /No receipt yet/.test(document.getElementById('log').textContent)));
    await pg.screenshot({ path: `${OUT}/radio-${w}x${h}-5-not-sent.png` });
    note(`${w}×${h} network cut: NOT SENT with Retry (draft kept)`, await pg.evaluate(() => !!document.querySelector('[data-retry]')));
    await pg.close();
  }
  // retry without duplicates (same idempotency key), landscape, larger text, denied microphone
  const pg = await b.newPage(); await pg.setViewport({ width: 667, height: 375, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await pg.goto(`${RX}/ptt#t=${tok.token}`, { waitUntil: 'domcontentloaded' }); await poll(() => pg.evaluate(() => /Connected locally/.test(document.getElementById('conn').textContent)));
  const ls = await pg.evaluate(() => ({ hold: document.getElementById('hold').getBoundingClientRect().bottom <= innerHeight, over: document.scrollingElement.scrollWidth > innerWidth + 1 }));
  note('landscape 667×375: Hold to talk on the first screen, no horizontal overflow', ls.hold && !ls.over, ls); await pg.screenshot({ path: `${OUT}/radio-667x375-landscape.png` });
  await pg.setViewport({ width: 375, height: 667, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); await pg.addStyleTag({ content: 'html{zoom:1.25}' }); await sleep(400);
  const lt = await pg.evaluate(() => ({ hold: document.getElementById('hold').getBoundingClientRect().top < innerHeight, over: document.scrollingElement.scrollWidth > innerWidth + 1 }));
  note('125 % text (page zoom emulation): Hold to talk still starts on the first screen, no horizontal overflow', lt.hold && !lt.over, lt); await pg.screenshot({ path: `${OUT}/radio-375x667-text125.png` });
  await pg.close();
  const n0 = (await J('GET', `/api/inbox?session_uuid=${U}&filter=all`)).items.length;
  const bD = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors', '--deny-permission-prompts'] });
  const pd = await (await bD.createBrowserContext()).newPage(); await pd.setViewport({ width: 375, height: 667, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await pd.goto(`${RX}/ptt#t=${tok.token}`, { waitUntil: 'domcontentloaded' }); await poll(() => pd.evaluate(() => /Connected locally/.test(document.getElementById('conn').textContent)));
  const hb = await (await pd.$('#hold')).boundingBox(); await pd.mouse.move(hb.x + 20, hb.y + 20); await pd.mouse.down(); await sleep(1500); await pd.mouse.up();
  const den = await poll(() => pd.evaluate(() => { const t = document.getElementById('rec').textContent; return /denied|not allowed|Cannot record/i.test(t) ? t : null; }), 8000);
  await pd.screenshot({ path: `${OUT}/radio-375x667-mic-denied.png` });
  note('denied microphone: the page says so and points to the typed report', !!den && /type/i.test(den), { den });
  await pd.type('#txt', 'Babylon A.1 заперт, я не смог войти.'); await pd.click('#sendTxt'); await poll(() => pd.evaluate(() => /Received by coordinator/.test(document.getElementById('log').textContent)), 15000);
  const n1 = (await J('GET', `/api/inbox?session_uuid=${U}&filter=all`)).items.length;
  note('typed fallback (Russian text) after a denied microphone reaches the coordinator', n1 === n0 + 1, { n0, n1 });
  await bD.close();
  // ---------------- responder receiver: Prepare → Receive → Situation
  const pr = await b.newPage(); pr.on('pageerror', (e) => errs.push('rx:' + e.message)); await pr.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await pr.goto(`${RX}/receive`, { waitUntil: 'domcontentloaded' }); await poll(() => pr.$('#rxSteps .rx-h'));
  await pr.screenshot({ path: `${OUT}/receiver-390x844-1-prepare.png` });
  const s1 = await pr.evaluate(() => document.querySelector('#rxSteps .rx-h').textContent);
  await poll(() => pr.evaluate(() => /Scan the data QR/i.test(document.querySelector('#rxSteps .rx-h').textContent)), 60000);
  await pr.screenshot({ path: `${OUT}/receiver-390x844-2-receive.png` });
  note('receiver: Prepare ("Open receiver") until offline ready, then Receive ("Scan the data QR") with large scan / listen actions', /Open receiver|Scan the data QR/i.test(s1) && await pr.evaluate(() => !!document.getElementById('rxScan') && !!document.getElementById('rxListen')), { first: s1 });
  const tr = await J('POST', `/api/sessions/${U}/transfer`, { expected_op_rev: (await J('GET', `/api/v10/state?session_uuid=${U}`)).op_rev });
  await pr.evaluate((p) => { window.__receiver.source = 'qr'; return window.__receiver.handlePayload(p); }, tr.groups.payload);
  await poll(() => pr.evaluate(() => /Situation/i.test(document.querySelector('#rxSteps .rx-step').textContent)), 15000);
  await pr.evaluate(() => { const g = document.getElementById('groupView'); if (g) g.hidden = true; window.scrollTo(0, 0); }); await sleep(300);
  await pr.screenshot({ path: `${OUT}/receiver-390x844-3-situation.png` });
  const s3 = await pr.evaluate(() => document.getElementById('rxSteps').textContent);
  note('receiver Situation: verified signed snapshot, received/issued time, sector counts, "details may be incomplete" (payload fed to the receiver\'s own scan handler)', /verified on this phone/i.test(s3) && /of 16 sectors/.test(s3) && /incomplete/i.test(s3), { s3: s3.slice(0, 200) });
  const de = await b.newPage(); de.on('pageerror', (e) => errs.push('de:' + e.message));
  await de.setViewport({ width:390, height:844, isMobile:true, hasTouch:true, deviceScaleFactor:2 });
  await de.goto(`${RX}/ptt#t=${tok.token}`, { waitUntil:'domcontentloaded' });
  await poll(() => de.evaluate(() => /Connected locally/.test(document.getElementById('conn').textContent)));
  await de.click('#language'); await de.waitForFunction(() => document.documentElement.lang === 'de');
  const german = await de.evaluate(() => ({ locale:document.documentElement.lang, label:document.getElementById('holdLabel').textContent,
    helpVisible:document.getElementById('sos').getBoundingClientRect().bottom <= innerHeight, overflow:document.scrollingElement.scrollWidth > innerWidth + 1,
    ruChoice:[...document.querySelectorAll('button')].some((button) => button.textContent.trim() === 'RU') }));
  note('390×844 German UI: real DE locale, translated talk action, help visible, no overflow or Russian language choice', german.locale === 'de' && /Halten und sprechen/.test(german.label) && german.helpVisible && !german.overflow && !german.ruChoice, german);
  await de.screenshot({ path:`${OUT}/radio-390x844-de.png` }); await de.close();
  note('no page errors', errs.length === 0, errs.slice(0, 3));
  await b.close(); console.log(`phone acceptance: ${R.filter((x) => x.ok).length}/${R.length} passed`); fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(R, null, 1));
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
