// SWEEP atlas console acceptance (headless Chrome against an isolated QA console). Usage:
//   CONSOLE_URL=http://127.0.0.1:18094 OUT=qa/atlas node scripts/atlas_acceptance.cjs
// Records a short screencast (needs ffmpeg) of orbit + tap + Apply. Headless Chrome is NOT a physical iPhone.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18094'; const OUT = process.env.OUT || 'qa/atlas';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
const R = []; const note = (k, ok, d) => { R.push({ k, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 300) : '')); };
async function poll(fn, t = 30000, every = 200) { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = await fn().catch(() => null); if (v) return v; await sleep(every); } return null; }
const inView = (pg, sel) => pg.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; }, sel);

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream'] });
  const pg = await b.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.setViewport({ width: 1440, height: 900 });
  await pg.goto(B + '/?map=full', { waitUntil: 'domcontentloaded' });
  await poll(() => pg.evaluate(() => !!document.getElementById('stDrill')), 30000);
  note('start screen offers "Prepare a building" and "Open a drill"; old ?map=full link lands on the console path', await pg.evaluate(() => !!document.getElementById('stPrep') && !!document.getElementById('stDrill') && !/[?&](map|full)=/.test(location.search)));
  await pg.screenshot({ path: `${OUT}/01-start-1440x900.png` });
  await pg.click('#stDrill');
  await pg.waitForFunction(() => window.__atlas?.ready && document.querySelector('#applyBtn:not([disabled])') && document.querySelectorAll('#labels .lbl').length > 5 && window.__atlas.S.inbox.some(item => item.status === 'PROPOSAL_READY' && item.transcript && item.proposal?.status === 'READY_TO_APPLY'), { timeout: 150000 });
  await sleep(1200);
  const s0 = await pg.evaluate(() => ({ u: window.__atlas.S.u, op: window.__atlas.S.live.op_rev, counts: window.__atlas.S.live.counts, origin: window.__atlas.S.sess.origin, babylon: window.__atlas.S.manifest.zones.find((z) => /Babylon/.test(z.name)).slot }));
  const card = await pg.evaluate(() => ({ quote: document.querySelector('.report-quote').textContent, prop: document.querySelector('.proposal').textContent, h2: document.querySelector('.report-card h2').textContent, play: !document.getElementById('playBtn').disabled }));
  note('drill: isolated simulation session with real sample events (op 3) and ONE pending report', s0.origin === 'simulation' && s0.op === 3 && s0.counts.NO_REPORT === 36, s0);
  note('opening scene: Babylon card shows the original phrase, Recheck required + Door locked proposal, playable audio, Apply enabled', /Babylon is clear/i.test(card.quote) && /correction/i.test(card.quote) && /Recheck required \+ Door locked/.test(card.prop) && card.play, card);
  note('Babylon carries a dashed "Awaiting review" proposal on the model while the accepted layer is unchanged', await pg.evaluate((sl) => { const sc = window.__atlas.scene; const r = sc.rooms.get(sl); return r.prop.visible && !r.lock.visible && /Awaiting review/.test(document.querySelector(`#labels .lbl[data-slot="${sl}"]`).textContent); }, s0.babylon));
  for (const [sel, name] of [['#toolRadio', 'Radio'], ['#toolInstr', 'Instructions'], ['#toolAI', 'Offline AI'], ['#toolShare', 'Share with responder'], ['#applyBtn', 'Apply'], ['.report-quote', 'original words'], ['#handoff .handoff-mini', 'responder preview']]) note(`1440×900 first viewport shows ${name}`, await inView(pg, sel));
  note('leader line connects the selected room to its report card', await pg.evaluate(() => !!document.querySelector('#leader path')));
  await pg.screenshot({ path: `${OUT}/02-drill-1440x900.png` });
  const ratio = await pg.evaluate(() => { const f = document.getElementById('floor-panel').getBoundingClientRect().width, d = document.getElementById('desk').getBoundingClientRect().width; return +(f / d).toFixed(2); });
  note('the building gets roughly 60–65 % of the working width', ratio >= 0.58 && ratio <= 0.68, { ratio });

  // Reloading a link from another console must preserve the last usable local incident.
  const entry = await b.newPage();
  try {
    const missing = require('node:crypto').randomUUID();
    await entry.goto(B + '/?session=' + missing);
    await entry.waitForSelector('#start .entry-status', {visible: true});
    note('missing link explains the problem and preserves the valid resume target', await entry.evaluate(id =>
      /missing|нет инцидента/.test(document.querySelector('.entry-status').textContent)
      && !!document.querySelector('#stResume') && localStorage.getItem('sweep.atlas.session') === id, s0.u));

    let failState = true;
    let drillPosts = 0;
    await entry.setRequestInterception(true);
    entry.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path === '/api/v10/state' && failState) return request.respond({status: 503, contentType: 'application/json', body: '{}'});
      if (path === '/api/drill' && request.method() === 'POST') {
        drillPosts++;
        return request.abort('connectionreset');
      }
      return request.continue();
    });
    await entry.click('#stResume');
    await entry.waitForSelector('#stRetry');
    failState = false;
    await entry.click('#stRetry');
    await entry.waitForFunction(id => window.__atlas.S.u === id && window.__atlas.S.live?.op_rev === 3, {}, s0.u);
    note('temporary outage retries the same floor and revision', await entry.evaluate(() => document.querySelector('#start').hidden));

    await entry.goto(B + '/?screen=start');
    await entry.waitForSelector('#stDrill');
    await entry.evaluate(() => {const button = document.querySelector('#stDrill'); button.click(); button.click();});
    await entry.waitForSelector('#stRetry');
    await entry.click('#stRetry');
    await entry.waitForFunction(() => !document.querySelector('#stRetry') && !!document.querySelector('[data-u]'));
    note('a lost creation receipt refreshes the list without repeating the POST', drillPosts === 1);
  } finally { await entry.close(); }
  // ---------------- physical interaction (mouse) + screencast
  let rec = null; try { if (process.env.SKIP_VIDEO !== '1') rec = await pg.screencast({ path: `${OUT}/orbit-and-apply.webm` }); } catch (e) { console.log('screencast unavailable:', e.message); }
  const st = await pg.evaluate(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  const pose0 = await pg.evaluate(() => ({ az: window.__atlas.scene.azimuthDeg(), el: window.__atlas.scene.elevationDeg(), zoom: window.__atlas.scene.camera.zoom }));
  const bx = await pg.evaluate((sl) => window.__atlas.scene.anchor(sl, 0), s0.babylon);
  await pg.mouse.move(st.x + bx.x, st.y + bx.y); await pg.mouse.down();                        // drag STARTING OVER A ROOM
  for (let i = 1; i <= 24; i++) { await pg.mouse.move(st.x + bx.x - i * 14, st.y + bx.y - i * 2); await sleep(16); }
  await pg.mouse.up(); await sleep(700);
  const pose1 = await pg.evaluate(() => ({ az: window.__atlas.scene.azimuthDeg(), el: window.__atlas.scene.elevationDeg(), sel: window.__atlas.S.selRoom }));
  note('mouse drag that starts over a room orbits (yaw changes) and does not select the room', Math.abs(pose1.az - pose0.az) > 20 && pose1.sel === null, { pose0, pose1 });
  const c = { x: st.x + st.w / 2, y: st.y + st.h / 2 };
  await pg.mouse.move(c.x, c.y); await pg.mouse.down(); for (let i = 1; i <= 20; i++) { await pg.mouse.move(c.x, c.y + i * 25); await sleep(16); } await pg.mouse.up(); await sleep(600);
  const elHi = await pg.evaluate(() => window.__atlas.scene.elevationDeg());
  await pg.mouse.move(c.x, c.y); await pg.mouse.down(); for (let i = 1; i <= 30; i++) { await pg.mouse.move(c.x, c.y - i * 25); await sleep(12); } await pg.mouse.up(); await sleep(600);
  const elLo = await pg.evaluate(() => window.__atlas.scene.elevationDeg());
  note('vertical drag changes elevation and stays within ≈18–75°', Math.abs(elHi - elLo) > 20 && Math.min(elHi, elLo) >= 17.5 && Math.max(elHi, elLo) <= 75.5, { elHi: +elHi.toFixed(1), elLo: +elLo.toFixed(1) });
  // full 360° of yaw: keep rotating
  let turned = 0, prevAz = await pg.evaluate(() => window.__atlas.scene.azimuthDeg());
  for (let k = 0; k < 8; k++) { await pg.mouse.move(c.x, c.y); await pg.mouse.down(); for (let i = 1; i <= 10; i++) { await pg.mouse.move(c.x + i * 18, c.y); await sleep(12); } await pg.mouse.up(); await sleep(300);
    const a = await pg.evaluate(() => window.__atlas.scene.azimuthDeg()); let d = a - prevAz; if (d > 180) d -= 360; if (d < -180) d += 360; turned += Math.abs(d); prevAz = a; }
  note('orbit continues through a full 360° of yaw', turned >= 360, { turnedDeg: Math.round(turned) });
  // tap on Babylon at the new angle selects it
  const bx2 = await pg.evaluate((sl) => { const sc = window.__atlas.scene; const r = sc.rooms.get(sl); return sc.project(r.c[0], r.c[1], 0.02); }, s0.babylon);
  await pg.mouse.click(st.x + bx2.x, st.y + bx2.y); await sleep(700);
  note('a tap selects the correct room at the new angle', await pg.evaluate((sl) => window.__atlas.S.selRoom === sl, s0.babylon));
  const z0 = await pg.evaluate(() => window.__atlas.scene.camera.zoom);
  await pg.mouse.move(c.x, c.y); await pg.mouse.wheel({ deltaY: -400 }); await sleep(600);
  const z1 = await pg.evaluate(() => window.__atlas.scene.camera.zoom);
  note('wheel zooms', z1 > z0 * 1.1, { z0, z1 });
  const t0 = await pg.evaluate(() => window.__atlas.scene.controls.target.toArray());
  await pg.keyboard.down('Shift'); await pg.mouse.move(c.x, c.y); await pg.mouse.down(); for (let i = 1; i <= 10; i++) { await pg.mouse.move(c.x + i * 12, c.y + i * 6); await sleep(16); } await pg.mouse.up(); await pg.keyboard.up('Shift'); await sleep(500);
  const t1 = await pg.evaluate(() => window.__atlas.scene.controls.target.toArray());
  note('Shift-drag pans', Math.hypot(t1[0] - t0[0], t1[2] - t0[2]) > 0.5, { t0, t1 });
  await pg.click('#fitBtn'); await sleep(700);
  const fit = await pg.evaluate(() => ({ az: window.__atlas.scene.azimuthDeg(), zoom: window.__atlas.scene.camera.zoom, t: window.__atlas.scene.controls.target.toArray() }));
  note('Fit floor returns the whole floor (zoom 1, centred)', Math.abs(fit.zoom - 1) < 0.01 && Math.hypot(...fit.t) < 0.05, fit);
  await pg.focus('#stage'); const azk0 = await pg.evaluate(() => window.__atlas.scene.azimuthDeg()); await pg.keyboard.press('ArrowLeft'); await sleep(300); await pg.keyboard.press('ArrowUp'); await sleep(300);
  const azk1 = await pg.evaluate(() => window.__atlas.scene.azimuthDeg());
  note('keyboard (arrow keys) rotates the model; buttons exist for rotate / tilt / focus / fit', Math.abs(azk1 - azk0) > 5 && await pg.evaluate(() => ['rotL', 'rotR', 'tiltU', 'tiltD', 'focus', 'fit'].every((k) => document.querySelector(`[data-cam="${k}"]`))), { azk0, azk1 });
  // select the report again, then Apply; pose must survive
  await pg.evaluate(() => { const r = document.querySelector('#rows [data-rep]') || null; if (r) r.click(); });
  await pg.evaluate((sl) => window.__atlas.S.selRoom = sl, s0.babylon); await pg.evaluate(() => { window.__atlas.S.selReport = null; }); await sleep(300);
  const poseBefore = await pg.evaluate(() => window.__atlas.scene.pose());
  const ask = async (q) => pg.evaluate(async (q2) => (await window.__atlas.api('/api/assistant', { method: 'POST', body: JSON.stringify({ session_uuid: window.__atlas.S.u, question: q2, lang: 'en' }) })), q);
  const a0 = await ask('Why is Babylon marked for recheck?');
  note('assistant before Apply: Babylon has no accepted report (unknown, not safe); asking changes nothing', /no report yet/i.test(a0.answer) && (await pg.evaluate(() => window.__atlas.S.live.op_rev)) === 3, { answer: a0.answer, op: a0.op_rev });
  await pg.waitForSelector('#applyBtn:not([disabled])'); await pg.click('#applyBtn');
  const applied = await poll(() => pg.evaluate((sl) => { const v = window.__atlas.S.live; return v.op_rev > 3 && v.zones[sl].inspection === 'UNCONFIRMED' && v.zones[sl].door === 'LOCKED' ? v : null; }, s0.babylon), 15000);
  const opA = applied ? applied.op_rev : -1;
  const tlA = await pg.evaluate(() => window.__atlas.S.tl.filter((e) => e.op_rev > 3).length);
  note('one Apply = one timeline event (the correction commits its two frames atomically)', tlA === 1, { opA, events: tlA });
  await sleep(800);
  const poseAfter = await pg.evaluate(() => window.__atlas.scene.pose());
  note('Apply → revision op 4, Babylon Recheck required + Door locked, counters move together', !!applied && applied.counts.UNCONFIRMED === 2 && applied.counts.NO_REPORT === 35 && applied.counts_sum === 39, applied && applied.counts);
  note('the room and the revision change together on screen (lock marker, label, counters)', await pg.evaluate((sl, o) => window.__atlas.scene.rooms.get(sl).lock.visible && /Door locked/i.test(document.querySelector(`#labels .lbl[data-slot="${sl}"]`).textContent) && document.querySelector('.metric.m-UNCONFIRMED b').textContent === '2' && new RegExp('op ' + o).test(document.getElementById('plate').textContent), s0.babylon, opA));
  note('camera pose is preserved across report arrival and Apply', Math.abs(poseBefore.az - poseAfter.az) < 1e-3 && Math.abs(poseBefore.zoom - poseAfter.zoom) < 1e-3, { poseBefore, poseAfter });
  await pg.screenshot({ path: `${OUT}/03-applied-1440x900.png` });
  if (rec) { await sleep(500); await rec.stop(); }
  const a1 = await ask('Why is Babylon marked for recheck?');
  note('assistant after Apply cites the approved quote, the room and new revision', /Recheck required/.test(a1.answer) && /Babylon is locked/.test(a1.answer) && a1.op_rev === opA && a1.linked_rooms[0].name === 'Babylon A.1', { answer: a1.answer });
  const a2 = await ask('Who needs help?'); const a3 = await ask('What changed since revision 3?');
  note('assistant: "Who needs help?" names the person report; "What changed since revision 3?" names Babylon', /Makers Space/.test(a2.answer) && /Babylon A\.1/.test(a3.answer) && /op 3/.test(a3.answer), { a2: a2.answer, a3: a3.answer });
  // Offline AI sheet in the UI
  await pg.click('#toolAI'); await poll(() => pg.evaluate(() => document.querySelectorAll('.guide-asks button').length === 3), 5000);
  await pg.evaluate(() => document.querySelectorAll('.guide-asks button')[1].click());
  await poll(() => pg.evaluate(() => /Babylon/.test((document.querySelector('#aiOut blockquote') || {}).textContent || '')), 15000);
  note('Offline AI sheet: three immediate queries, observed backend state, separate Ask vs File a report', await pg.evaluate(() => /Answers from|Local model available|on this Mac/.test(document.getElementById('aiState').textContent) && !!document.getElementById('aiAsk') && !!document.getElementById('aiFile') && !!document.querySelector('#aiOut [data-slot]')));
  await pg.screenshot({ path: `${OUT}/04-offline-ai-1440x900.png` });
  await pg.keyboard.press('Escape'); await sleep(300);
  // replay
  await pg.click('#vReplay'); await poll(() => pg.evaluate(() => !document.getElementById('hist').hidden && window.__atlas.S.replay === 3), 8000); await sleep(800);
  note('Replay: historical view of op 3 is read-only, Babylon back to No report with its proposal still dashed (awaiting review)', await pg.evaluate((sl) => { const S = window.__atlas.S; return S.v.op_rev === 3 && S.v.zones[sl].inspection === 'NO_REPORT' && window.__atlas.scene.rooms.get(sl).prop.visible && document.body.classList.contains('historical') && /Historical/.test(document.getElementById('hist').textContent); }, s0.babylon));
  await pg.screenshot({ path: `${OUT}/05-replay-op3-1440x900.png` });
  await pg.click('#histLive'); await sleep(600);
  note('Back to live restores the current revision', await pg.evaluate((o) => window.__atlas.S.replay === null && document.getElementById('hist').hidden && window.__atlas.S.live.op_rev === o, opA));
  // views
  await pg.click('#vRooms'); await sleep(500);
  note('Rooms view: top-down named plan with all 39 rooms', await pg.evaluate(() => document.querySelectorAll('#plan2d .room').length === 39 && !document.getElementById('plan2d').hidden));
  await pg.click('#vSource'); await sleep(800);
  note('Source drawing shows the photographed plan and disables geometry controls', await pg.evaluate(() => !!document.querySelector('#sourceView img') && [...document.querySelectorAll('[data-cam]')].every((b) => b.disabled)));
  await pg.screenshot({ path: `${OUT}/06-source-1440x900.png` });
  await pg.click('#vBuilding'); await sleep(400);
  // share: three QR purposes
  await pg.click('#toolShare'); await poll(() => pg.evaluate(() => document.querySelectorAll('.qr3 .qr-block').length === 3), 8000);
  await pg.evaluate(() => document.getElementById('mkField') && document.getElementById('mkField').click()); await sleep(800);
  await pg.evaluate(() => document.getElementById('mkData') && document.getElementById('mkData').click());
  await poll(() => pg.evaluate(() => !!document.querySelector('.k-data .qr')), 10000);
  const qr = await pg.evaluate(() => ({ badges: [...document.querySelectorAll('.qr-badge')].map((e) => e.textContent), line: (document.querySelector('.k-data .qr-line') || {}).textContent, kinds: ['k-field', 'k-setup', 'k-data'].map((k) => !!document.querySelector(`.${k} .qr`)) }));
  note('Share: field radio join QR, responder setup QR and signed data QR are visibly distinct, each with URL/revision line', qr.kinds.every(Boolean) && new RegExp('op ' + opA).test(qr.line) && qr.badges.length === 3, qr);
  await pg.screenshot({ path: `${OUT}/07-share-3qr-1440x900.png` });
  await pg.keyboard.press('Escape'); await sleep(300);
  // modes
  await pg.select('#modeSel', 'shelter'); await sleep(1500);
  const mode = await pg.evaluate(() => ({ title: document.getElementById('title').textContent, line: document.getElementById('ctxLine').textContent, c: window.__atlas.S.live.counts }));
  note('mode switch changes decision support only: shelter target unavailable; counts unchanged', /Shelter target unavailable/.test(mode.line) && mode.c.UNCONFIRMED === 2 && mode.c.NO_REPORT === 35, mode);
  await pg.select('#modeSel', 'none'); await sleep(1000);
  // responder return → coordinator confirmation: recheck, never clear; lock flag preserved
  await pg.evaluate(async (u) => window.__atlas.api(`/api/sessions/${u}/responder-report`, { method: 'POST', body: JSON.stringify({ device_id: 'resp-qa-1', transcript: 'Babylon A.1 checked, nobody inside' }) }), s0.u);
  await pg.evaluate(() => { window.__atlas.S.selRoom = null; window.__atlas.S.selReport = null; }); await poll(() => pg.evaluate(() => (window.__atlas.S.live.pending || []).length === 1), 8000);
  await pg.evaluate(() => window.__atlas.ctx_render && window.__atlas.ctx_render()); await poll(() => pg.$('#retOk'), 8000);
  await pg.screenshot({ path: `${OUT}/07b-responder-return-1440x900.png` });
  await pg.click('#retOk'); await poll(() => pg.evaluate(() => !(window.__atlas.S.live.pending || []).length), 8000);
  note('responder return: shown as unsigned review; Confirm → Recheck required (never clear), door-locked flag preserved', await pg.evaluate((sl) => { const z = window.__atlas.S.live.zones[sl]; return z.inspection === 'UNCONFIRMED' && z.door === 'LOCKED'; }, s0.babylon));
  // finish with unresolved rooms surfaces exceptions; signing needs a written reason
  await pg.click('#toolFinish'); await poll(() => pg.$('#fSign'), 8000);
  const fin0 = await pg.evaluate(() => document.querySelector('.sh-body').textContent);
  await pg.click('#fSign'); await sleep(400);
  const fin1 = await pg.evaluate(() => document.getElementById('fOut').textContent);
  await pg.type('#fReason', 'Drill ended by coordinator; rooms left open on purpose'); await pg.click('#fSign');
  const fin2 = await poll(() => pg.evaluate(() => { const t = document.getElementById('fOut').textContent; return /EXCEPTIONS/i.test(t) ? t : null; }), 10000);
  note('Review & finish lists the open exceptions, refuses without a reason, then records OVERRIDE_WITH_EXCEPTIONS (never a clean clearance)', /not clean/i.test(fin0) && /No report/.test(fin0) && /reason is required/i.test(fin1) && /OVERRIDE_WITH_EXCEPTIONS/.test(fin2 || ''), { fin1, fin2 });
  await pg.screenshot({ path: `${OUT}/07c-finish-1440x900.png` });
  await pg.keyboard.press('Escape'); await sleep(300);
  // expand + back
  await pg.click('#expandBtn'); await sleep(500); const exp = await pg.evaluate(() => document.body.classList.contains('expanded') && /Back to console/.test(document.getElementById('expandBtn').textContent));
  await pg.click('#expandBtn'); await sleep(400); note('Expand is an explicit local action with an obvious Back to console', exp && await pg.evaluate(() => !document.body.classList.contains('expanded')));
  // refresh restores session + revision
  await pg.reload({ waitUntil: 'domcontentloaded' }); await poll(() => pg.evaluate(() => window.__atlas && window.__atlas.S.live && window.__atlas.S.live.op_rev >= opA), 30000);
  const live = await pg.evaluate(async (u) => (await window.__atlas.api('/api/v10/state?session_uuid=' + u)).op_rev, s0.u);
  note('refresh restores the current operational session and its actual revision', await pg.evaluate((u, l) => window.__atlas.S.u === u && window.__atlas.S.live.op_rev === l, s0.u, live), { live });
  // First screens at other sizes, then the visible EN/DE language selector.
  for (const [w, h] of [[1280, 720], [820, 1000], [600, 900]]) {
    await pg.setViewport({ width: w, height: h }); await sleep(1200);
    const vis = { radio: await inView(pg, '#toolRadio'), ai: await inView(pg, '#toolAI'), instr: await inView(pg, '#toolInstr'), share: await inView(pg, '#shareBtn'), stageTop: await pg.evaluate(() => Math.round(document.getElementById('stage').getBoundingClientRect().top)), over: await pg.evaluate(() => document.scrollingElement.scrollWidth > innerWidth + 1) };
    note(`${w}×${h}: Radio, Instructions, Offline AI and Share in the first viewport; model starts on screen; no horizontal overflow`, vis.radio && vis.ai && vis.instr && vis.share && vis.stageTop < h - 120 && !vis.over, vis);
    await pg.screenshot({ path: `${OUT}/08-console-${w}x${h}.png` });
  }
  await pg.setViewport({ width: 1440, height: 900 }); await pg.click('#navBack');
  await pg.waitForSelector('#stLang', {visible:true}); await pg.click('#stLang');
  await pg.waitForFunction(() => document.documentElement.lang === 'de' && !!document.getElementById('stResume'));
  await pg.click('#stResume'); await pg.waitForFunction(() => document.getElementById('start').hidden && window.__atlas?.S?.live);
  note('Visible language selector opens the current incident in German, with translated controls and no RU choice', await pg.evaluate(() => document.documentElement.lang === 'de' && /iPhone-Funk/.test(document.getElementById('toolRadio').textContent) && /Karte teilen/.test(document.getElementById('shareBtn').textContent) && /Auf diesem Mac aufnehmen/.test(document.getElementById('recordBtn').textContent) && ![...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'RU')));
  await pg.screenshot({ path: `${OUT}/09-de-1440x900.png` });
  await pg.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true }); await sleep(1000);
  note('390×844: no horizontal overflow', await pg.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth + 1));
  await pg.screenshot({ path: `${OUT}/10-390x844.png` });
  note('no page errors', errs.length === 0, errs.slice(0, 3));
  await b.close();
  // WebGL unavailable → named 2D fallback
  const b2 = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-webgl', '--disable-webgl2', '--disable-3d-apis'] });
  const p2 = await b2.newPage(); await p2.setViewport({ width: 1280, height: 800 });
  await p2.goto(B + '/?session=' + s0.u, { waitUntil: 'domcontentloaded' }); await sleep(4000);
  note('without WebGL: functional named 2D plan with an explicit state message', await p2.evaluate(() => !document.getElementById('glNote').hidden && /WebGL/.test(document.getElementById('glNote').textContent) && document.querySelectorAll('#plan2d .room').length === 39));
  await p2.screenshot({ path: `${OUT}/11-webgl-fallback.png` }); await b2.close();
  const p = R.filter((x) => x.ok).length; console.log(`atlas acceptance: ${p}/${R.length} passed`); fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(R, null, 1));
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
