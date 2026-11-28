// Headless Chrome acceptance: real screenshots + mesh inspection + QR + offline receiver.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const SHOTS = path.join(ROOT, 'artifacts/screens');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CONSOLE = process.env.CONSOLE_URL || 'http://127.0.0.1:18094';
const RECEIVER = process.env.RECEIVER_URL || 'https://127.0.0.1:18445/receive?ui=legacy';   // v5 phone is the default; legacy checks use ?ui=legacy
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = { checks: [], screens: {} };
function check(name, ok, detail) { results.checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' · ' + JSON.stringify(detail) : ''}`); }

async function shot(page, name) { const f = path.join(SHOTS, name); await page.screenshot({ path: f }); results.screens[name] = f; }
async function poll(page, fn, timeout = 30000, every = 25) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { const v = await page.evaluate(fn); if (v) return v; await sleep(every); }
  throw new Error('timeout waiting for ' + fn.toString().slice(0, 80));
}
async function dockFits(page) { return page.evaluate(() => { const dk = document.getElementById('dock'); const d = dk.getBoundingClientRect(), w = document.getElementById('sceneWrap').getBoundingClientRect(); return d.left >= w.left && d.right <= w.right && dk.scrollWidth <= dk.clientWidth + 1 && [...dk.children].every((k) => { const r = k.getBoundingClientRect(); return (r.width === 0 && r.height === 0) || (r.right <= d.right + 0.5 && r.left >= d.left - 0.5); }); }); }
async function dockClean(page) { return page.evaluate(() => { const bad = []; document.querySelectorAll('#dock *').forEach((e) => { if (!e.offsetParent) return; const cs = getComputedStyle(e); if (/…|\.\.\./.test(e.childNodes.length === 1 && e.firstChild.nodeType === 3 ? e.textContent : '')) bad.push('ellipsis-char:' + e.textContent); if (cs.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth) bad.push('clipped:' + e.textContent); if (e.scrollWidth > e.clientWidth + 1 && cs.overflow === 'hidden' && e.id !== 'dock') bad.push('overflow:' + e.textContent); }); return { ok: bad.length === 0, bad, labels: [...document.querySelectorAll('#demoButtons .demo')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()) }; }); }
async function lockLabelClear(page, slot) { return page.evaluate((s) => window.__sweep.lockLabelClear(s), slot); }
async function clickDemo(page, i) { await page.click(`[data-demo="${i}"]`); await sleep(200); }
async function idle(page) { await poll(page, () => window.__sweep && !window.__sweep.busy(), 90000, 100); await sleep(400); }

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', userDataDir: path.join(ROOT, 'run/qa/chrome-console'),
    args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--disable-audio-output'], protocolTimeout: 300000 });
  // --disable-audio-output: null audio sink so WebAudio time advances in headless regardless of the host's output device
  // (with a real/aggregate device attached, headless Chrome's AudioContext clock can stall). Real speaker playback is a manual check.
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const csp = []; page.on('console', (m) => { if (/Content Security Policy|Refused to |unsafe-eval|EvalError/i.test(m.text())) csp.push(m.text().slice(0, 160)); });
  const cspEv = []; await page.exposeFunction('__cspReport', (x) => { cspEv.push(x); });          // survives reloads (window.__csp would not)
  await page.evaluateOnNewDocument(() => { document.addEventListener('securitypolicyviolation', (e) => { window.__cspReport(e.violatedDirective + ' ' + e.blockedURI + ' ' + (e.sourceFile || '')); }); });
  await page.setViewport({ width: 1280, height: 720 });
  // fresh rehearsal for a deterministic start
  await page.goto(CONSOLE + '/legacy', { waitUntil: 'networkidle0' });   // v5: the v4.2 console moved to /legacy (regression suite)
  await poll(page, () => window.__sweep && window.__sweep.ready);
  // v4: The Delta Campus is the initial venue; the 101 prior checks then run unchanged on Campus 12
  const first = await page.evaluate(() => ({ site: window.__sweep.S.manifest.site_id, tab: document.querySelector('.tab[aria-selected="true"]').dataset.preset, acts: document.querySelectorAll('#demoButtons [data-act]').length, next: !!document.getElementById('v4Next') }));
  await page.evaluate(() => document.querySelector('.tab[data-preset="campus-12"]').click()); await poll(page, () => window.__sweep.S.manifest.site_id === 'campus-12', 15000, 50); await sleep(500);   // v4.2: venue tabs live in Venues ▾ on the calm venues
  await page.evaluate(() => document.getElementById('newBtn').click()); await sleep(800);
  await page.evaluate(() => window.__sweep.setTimeScale(4));
  await sleep(600);
  await shot(page, '01-ghost.png');
  check('no page scroll at 1280x720', await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight && document.scrollingElement.scrollWidth <= innerWidth));
  check('start shows 12 NO REPORT', (await page.$eval('#noReportNum', (e) => e.textContent)) === '12');
  const clean = await page.evaluate(() => ({ lbl: document.querySelector('#counter .lbl').textContent, legend: document.getElementById('legend').textContent,
    techHidden: ['cinemaBar', 'nextSweep', 'statusLine', 'cinemaHud'].every((id) => { const e = document.getElementById(id); return !e || getComputedStyle(e).display === 'none' || e.hidden; }),
    hashHidden: [...document.querySelectorAll('.hash')].every((e) => getComputedStyle(e).display === 'none'), guide: !document.getElementById('guideCard').hidden && document.getElementById('guideCard').offsetParent !== null,
    detail: window.__sweep.detailState(), steps: document.querySelectorAll('#guideCard .gStep').length, run: document.getElementById('guideRun').textContent }));
  check('clean start: UNCHECKED / BLIND SPOTS LEFT, plain legend, no engineering telemetry', /UNCHECKED/.test(clean.lbl) && /BLIND SPOTS LEFT/.test(clean.lbl) && /CHECKED & CLEAR/.test(clean.legend) && /LOCKED/.test(clean.legend) && /PERSON INSIDE/.test(clean.legend) && clean.techHidden && clean.hashHidden, clean);
  check('overview shows a clean model: parapets only, no furniture / door frames', clean.detail.parapets === 12 && clean.detail.interiorsShown === 0 && clean.detail.doorsShown === 0 && !clean.detail.detail, clean.detail);
  check('guide card open on a clean start with 3 steps and the guided-demo button', clean.guide && clean.steps === 3 && /Run Full Guided Demo/.test(clean.run), clean);
  // product manual EN / RU
  await page.evaluate(() => document.getElementById('aboutBtn').click()); await sleep(300);
  const manEn = await page.evaluate(() => ({ open: !document.getElementById('manualModal').hidden, secs: ['manPurpose', 'manRoles', 'manColors', 'manControls'].map((id) => document.getElementById(id).textContent) }));
  check('manual EN: purpose, two roles, map colours, controls', manEn.open && /Purpose/.test(manEn.secs[0]) && /What SWEEP does/.test(manEn.secs[0]) && /Side 1/.test(manEn.secs[1]) && /Side 2/.test(manEn.secs[1]) && /UNCHECKED/.test(manEn.secs[2]) && /CHECKED & CLEAR/.test(manEn.secs[2]) && /LOCKED · NOT ENTERED/.test(manEn.secs[2]) && /Hold to Report/.test(manEn.secs[3]) && /Send 33B/.test(manEn.secs[3]), { open: manEn.open });
  await page.evaluate(() => document.querySelector('#manualModal .langSeg [data-lang="ru"]').click()); await sleep(300);
  const manRu = await page.evaluate(() => ({ title: document.getElementById('manTitle').textContent, secs: ['manPurpose', 'manRoles', 'manColors', 'manControls'].map((id) => document.getElementById(id).textContent), guide: document.getElementById('gPurpose').textContent }));
  await shot(page, '13-product-manual-ru.png');
  check('manual RU: all 4 sections translated, guide follows the language', manRu.title === 'Что такое SWEEP?' && /Зачем нужна платформа/.test(manRu.secs[0]) && /Две стороны/.test(manRu.secs[1]) && /Цвета на карте/.test(manRu.secs[2]) && /Кнопки управления/.test(manRu.secs[3]) && /Офлайн-контроль обхода/.test(manRu.guide), { title: manRu.title });
  await page.evaluate(() => document.querySelector('#manualModal .langSeg [data-lang="en"]').click()); await sleep(200);
  await page.evaluate(() => document.getElementById('manTour').click()); await sleep(300);
  check('“Start tour” closes the manual and keeps the guide open', await page.evaluate(() => document.getElementById('manualModal').hidden && !document.getElementById('guideCard').hidden));
  check('default engine Qwen3.5-4B in the segmented toggle', await page.$eval('#engineSeg [aria-pressed="true"]', (e) => e.dataset.engine === 'qwen' && e.textContent.includes('Qwen3.5-4B')));
  check('studio pipeline: ACES + RoomEnvironment + UnrealBloom + OrbitControls + MeshPhysicalMaterial glass', await page.evaluate(() => Object.values(window.__sweep.pipeline()).every(Boolean)), await page.evaluate(() => window.__sweep.pipeline()));
  const fill = await page.evaluate(() => window.__sweep.modelFill());
  check('larger isometric framing: model fills >= 65% of the scene height', fill.h >= 0.65 && fill.h <= 0.95, fill);
  check('selective bloom: only a subset of objects is on the bloom layer', await page.evaluate(() => { const g = window.__sweep.glowCount(); return g.glow > 0 && g.glow < g.all; }), await page.evaluate(() => window.__sweep.glowCount()));
  check('no raw checkbox / radio / select visible on the main screen', await page.evaluate(() => [...document.querySelectorAll('input[type=checkbox], input[type=radio], select')].filter((e) => e.offsetParent !== null && getComputedStyle(e).opacity !== '0').length === 0));
  check('technical controls live in the Studio / Text popover (closed, ids kept)', await page.evaluate(() => document.getElementById('studioMenu').hidden && ['micSelect', 'toggleMode', 'revLine', 'typedInput', 'vibeBtn', 'driftBtn', 'newBtn', 'health'].every((id) => document.querySelector('#studioMenu #' + id))));
  const dockFit = await page.evaluate(() => { const d = document.getElementById('dock').getBoundingClientRect(), w = document.getElementById('sceneWrap').getBoundingClientRect(); const dk = document.getElementById('dock'); const kids = [...dk.children].map((c) => c.getBoundingClientRect()); return { fits: d.left >= w.left && d.right <= w.right && dk.scrollWidth <= dk.clientWidth + 1 && kids.every((k) => (k.width === 0 && k.height === 0) || (k.right <= d.right + 0.5 && k.left >= d.left - 0.5)), scroll: [dk.scrollWidth, dk.clientWidth], demos: document.querySelectorAll('#demoButtons .demo .n').length }; });
  check('glass command dock fits the scene with 4 numbered scenarios', dockFit.fits && dockFit.demos === 4, dockFit);
  { const dc = await dockClean(page); check('1280: dock labels whole, no ellipsis', dc.ok, dc); }
  check('Campus question verbatim', (await page.$eval('#question', (e) => e.textContent)) === 'After every evacuation, someone radios "All clear." Who checked the restrooms on B2?');

  await page.evaluate(() => { window.__maxZoom = 1; window.__zoomIv = setInterval(() => { window.__maxZoom = Math.max(window.__maxZoom, window.__sweep.cameraZoom()); }, 30); });
  await clickDemo(page, 0);   // Full radio exchange
  const both = await poll(page, () => { const s = window.__sweep; return s.zoneHeight(6) >= 3.199 && s.zoneHeight(7) >= 3.199 && !document.getElementById('playback').hidden ? [s.zoneHeight(6), s.zoneHeight(7), document.getElementById('playback').textContent] : null; }, 120000);
  await shot(page, '02-both-green.png');
  check('r1: both rooms at 3.20 m together', both[0] >= 3.199 && both[1] >= 3.199, both);
  check('playback label r1 of r2', /r1 of r2/.test(both[2]), both[2]);
  const tBoth = Date.now();
  check('counter 12 -> 10 at r1', !!(await poll(page, () => document.getElementById('noReportNum').textContent === '10', 3000, 10).catch(() => false)));
  const base6 = await page.evaluate(() => window.__sweep.zoneWallBounds(6));
  check('B2 restrooms fully visible (no slab of another floor in front)', await page.evaluate(() => window.__sweep.unoccluded(6) && window.__sweep.unoccluded(7)));
  check('east walls base anchored at slab (minY≈0, maxY≈3.2)', Math.abs(base6.minY) < 1e-3 && Math.abs(base6.maxY - 3.2) < 0.02, base6);
  const falling = await poll(page, () => { const s = window.__sweep; const w = s.zoneHeight(7), e = s.zoneHeight(6); return w > 0.3 && w < 2.6 && e >= 3.199 ? { west: w, east: e, wb: s.zoneWallBounds(7) } : null; }, 15000, 10);
  const heldMs = Date.now() - tBoth;
  await shot(page, '03-west-falling.png');
  check('intermediate both-green held >= 1.2 s before west starts falling', heldMs >= 1200, { held_ms: heldMs });
  check('03: 0.05 < west.height < 3.20, east = 3.20', falling.west > 0.05 && falling.west < 3.2 && falling.east >= 3.199 && falling.west < 2.6, falling);
  check('west base stays anchored while falling', Math.abs(falling.wb.minY) < 1e-3 && falling.wb.maxY < 2.6 && falling.wb.maxY > 0.3, falling.wb);
  await idle(page);
  await page.evaluate(() => window.__sweep.setTimeScale(1));
  const dz = await page.evaluate(() => { clearInterval(window.__zoomIv); return { max: window.__maxZoom, now: window.__sweep.cameraZoom() }; });
  check('Director: dolly/whip reached macro (>= 2.7x) during playback and returned to 1.0x before idle', dz.max >= 2.7 && dz.now === 1, dz);
  const fin = await page.evaluate(() => ({ e: window.__sweep.zoneHeight(6), w: window.__sweep.zoneHeight(7), n: document.getElementById('noReportNum').textContent, plates: [...document.querySelectorAll('body *')].filter((el) => el.children.length <= 1 && el.offsetParent && /REVOKED \(LOCKED\)/.test(el.textContent) && !/REVOKED \(LOCKED\)/.test([...el.children].map((c) => c.textContent).join('')) ).length, callout: (document.querySelector('.callBox') || {}).textContent, lock: window.__sweep.lockVisible(7), wl: document.querySelectorAll('.zlabel')[7].textContent }));
  await shot(page, '04-revoked.png');
  check('final: east 3.20 green, west 0.05', fin.e >= 3.199 && Math.abs(fin.w - 0.05) < 1e-6, fin);
  check('final counter stays 10', fin.n === '10');
  check('one plain-language revocation callout: B2 WEST: Reported clear first → Corrected: Door was locked', /B2 WEST: Reported clear first → Corrected: Door was locked/.test(fin.callout), { callout: fin.callout });
  check('revocation text shown exactly once', await page.evaluate(() => [...document.querySelectorAll('.callBox, #banner, #playback, .notice, #liveSubtitle')].filter((el) => el.offsetParent && /Corrected:/.test(el.textContent)).length === 1));
  const subt = await page.$eval('#liveSubtitle', (e) => ({ text: e.textContent, visible: !e.hidden }));
  check('live subtitle explains the correction in plain words', subt.visible && /Correction caught: West Restrooms revoked → Door Locked/.test(subt.text), subt);
  check('Campus: locked label clear of lock and other labels', await page.evaluate(() => window.__sweep.lockLabelClear(7)), await page.evaluate(() => window.__sweep.lockLabelClear(7, true)));
  check('west shows lock + 🔒 LOCKED · NOT ENTERED', fin.lock && /LOCKED · NOT ENTERED/.test(fin.wl), fin.wl);

  await page.evaluate(() => window.__sweep.openZone(7));
  await poll(page, () => document.getElementById('zoneBody').textContent.includes('West was locked.'));
  const hist = await page.$eval('#zoneBody', (e) => e.textContent);
  await shot(page, '05-west-history.png');
  check('west history from chDB: both records + verbatim quote', hist.includes('REVOKED_LOCKED') && hist.includes('B2 east and west restrooms checked. Both empty…') && hist.includes('read from chDB'));
  const panelOk = await page.evaluate(() => { const p = document.getElementById('zonePanel').getBoundingClientRect(); const z = window.__sweep.zoneScreen(7); const st = document.getElementById('stage').getBoundingClientRect(); const c = document.getElementById('counter').getBoundingClientRect(); const zx = z.x + st.left, zy = z.y + st.top; const overZone = zx >= p.left && zx <= p.right && zy >= p.top && zy <= p.bottom; const overCounter = !(c.right < p.left || c.left > p.right || c.bottom < p.top || c.top > p.bottom); return { overZone, overCounter }; });
  check('zone panel covers neither selected zone nor counter', !panelOk.overZone && !panelOk.overCounter, panelOk);
  await page.evaluate(() => document.querySelector('#zoneClose').click());

  await page.evaluate(() => window.__sweep.togglePhone(true));
  await poll(page, () => { const f = document.getElementById('phoneIframe'); return f.contentWindow && f.contentWindow.__receiver && f.contentWindow.__receiver.ready; }, 20000);
  await poll(page, () => { const d = document.getElementById('phoneIframe').contentDocument; const o = d.getElementById('venue').selectedOptions[0]; return o && /Campus 12/.test(o.textContent); }, 15000).catch(() => {});   // venue sync can lag under load
  await sleep(300);
  const waiting = await page.evaluate(() => { const d = document.getElementById('phoneIframe').contentDocument; const w = d.getElementById('waiting'); return { text: w.textContent, visible: !w.hidden, venue: d.getElementById('venue').selectedOptions[0]?.textContent }; });
  check('Side 2 waits blind before the snapshot (same venue plan, 0 reports)', waiting.visible && waiting.text === 'WAITING FOR 33-BYTE RADIO/AUDIO SNAPSHOT · 0 REPORTS' && /Campus 12/.test(waiting.venue), waiting);
  await page.evaluate(() => document.querySelector('#sendBtn').click());
  await poll(page, () => document.getElementById('pkCode').textContent.length === 44 && !document.getElementById('beamBtn').disabled);
  await page.evaluate(() => document.querySelector('#qrToggle').click());
  await poll(page, () => document.querySelector('#qrBox svg') && document.getElementById('payloadText').textContent.length === 44);
  const qr = await page.evaluate(async () => {
    if (!window.jsQR) await new Promise((res) => { const s = document.createElement('script'); s.src = '/vendor/jsQR.js'; s.onload = res; document.head.append(s); });
    const svg = document.querySelector('#qrBox svg'); const xml = new XMLSerializer().serializeToString(svg);
    const img = new Image(); img.src = 'data:image/svg+xml;base64,' + btoa(xml); await img.decode();
    const c = document.createElement('canvas'); c.width = 600; c.height = 600; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 600, 600); x.drawImage(img, 0, 0, 600, 600);
    const code = window.jsQR(x.getImageData(0, 0, 600, 600).data, 600, 600);
    return { decoded: code && code.data, payload: document.getElementById('payloadText').textContent };
  });
  await sleep(500);
  await shot(page, '06-data-qr.png');
  check('Data-QR decodes (local jsQR) to the frozen 44-char payload', qr.decoded === qr.payload && /^[A-Za-z0-9_-]{44}$/.test(qr.payload), qr);
  results.payload_r2 = qr.payload;
  results.payload_sid = await page.evaluate(() => window.__sweep.S.frozen.session_id);
  await page.evaluate(() => document.querySelector('#sendClose').click());

  // split stage: Side 1 -> beam (real AUDIBLE_NORMAL sound + on-screen hand-over) -> Side 2 titanium iPhone
  const beamP = page.evaluate(() => window.__sweep.beam());
  await poll(page, () => !document.getElementById('beam').hidden, 5000);
  const beamTxt = await page.$eval('#beam span', (e) => e.textContent);
  await beamP; await sleep(1400);
  const side2 = await page.evaluate(() => { const d = document.getElementById('phoneIframe').contentDocument; return { tag: document.querySelector('.phoneTag').textContent, n: d.getElementById('noReport').textContent, waitingHidden: d.getElementById('waiting').hidden, notice: d.getElementById('notice').textContent, delta: [...d.querySelectorAll('#deltaList li')].map((l) => l.textContent), polygons: d.querySelectorAll('#map polygon').length, pk: document.getElementById('pkCode').textContent }; });
  await shot(page, '10-split-two-sides.png');
  { const dc = await dockClean(page); check('split view: dock 2–4 show numbers only, no ellipsis', dc.ok && dc.labels.slice(1).every((t, i) => t === String(i + 2)), dc); }
  check('split view: locked label clear of lock and other labels', await page.evaluate(() => window.__sweep.lockLabelClear(7)), await page.evaluate(() => window.__sweep.lockLabelClear(7, true)));
  check('dock fits with the Side 2 phone open', await dockFits(page), await page.evaluate(() => { const dk = document.getElementById('dock'); const d = dk.getBoundingClientRect(); const w = document.getElementById('sceneWrap').getBoundingClientRect(); return { scene: [Math.round(w.left), Math.round(w.right)], dock: [Math.round(d.left), Math.round(d.right)], scroll: [dk.scrollWidth, dk.clientWidth], kids: [...dk.children].map((c) => [c.id || c.className, Math.round(c.getBoundingClientRect().left), Math.round(c.getBoundingClientRect().right)]) }; }));
  check('beam shows the packet (44 chars · 3.37 s, ggwave AUDIBLE_FAST since v4) between the two sides', beamTxt === '44 chars · 3.37 s', beamTxt);
  check('beam really played the ggwave sound under strict CSP (no "sound failed")', /sound played/.test(side2.notice) && !/failed/.test(side2.notice), side2.notice);
  check('Side 2 titanium iPhone synced: Delta Diff + isometric map', side2.tag === 'SIDE 2 · FIELD RESPONDER · ✈️ AIRPLANE MODE' && side2.n === '10' && side2.waitingHidden && /on-screen beam/.test(side2.notice) && side2.delta.some((t) => t.startsWith('WEST RESTROOMS')) && side2.polygons >= 12 && side2.pk.length === 44, side2);
  await page.evaluate(() => window.__sweep.togglePhone(false)); await sleep(500);

  // 1440x900 legibility
  await page.setViewport({ width: 1440, height: 900 }); await sleep(800);
  const sizes = await page.evaluate(() => ({ q: parseFloat(getComputedStyle(document.getElementById('question')).fontSize), n: parseFloat(getComputedStyle(document.getElementById('noReportNum')).fontSize), scroll: document.scrollingElement.scrollHeight <= innerHeight }));
  await shot(page, '04-revoked-1440x900.png');
  check('1440x900: dock fits', await dockFits(page));
  // ---------------- Hollywood: cinema bar, cutaway, B2 macro (engineering HUD switched on from ⚙ Studio)
  await page.evaluate(() => window.__sweep.setTechHud(true)); await sleep(200);
  const bar = await page.evaluate(() => { const b = document.getElementById('cinemaBar'); return { buttons: b.querySelectorAll('button').length, inputs: b.querySelectorAll('input, select').length, inDock: !!b.closest('#dock'), labels: [...b.querySelectorAll('button')].map((x) => x.textContent) }; });
  check('cinema bar: 4 styled buttons, no inputs, outside the dock', bar.buttons === 4 && bar.inputs === 0 && !bar.inDock, bar);
  const cuts = [];
  for (let i = 0; i < 3; i++) { await page.click('#cutawayBtn'); await sleep(150); cuts.push(await page.evaluate(() => window.__sweep.archStats().cutaway)); }
  check('cutaway cycles 100% → 55% → 0% → 100%', JSON.stringify(cuts) === JSON.stringify([0.55, 0, 1]), cuts);
  const arch = await page.evaluate(() => window.__sweep.archStats());
  check('Campus architecture: shells, doors on all 12 rooms, restroom micro-interiors', arch.shells === 2 && arch.doors === 12 && arch.kinds.restroom === 2 && arch.interiorMeshes > 100, arch);
  const ds = await page.evaluate(() => window.__sweep.doorState(7));
  check('B2 West: door shut in frame, amber deadbolt on, plumbing in X-ray', ds.angleDeg === 0 && ds.bolt && ds.xray && !ds.interior, ds);
  const topo = await page.evaluate(() => ({ t: window.__sweep.topologyStats(), hud: document.getElementById('nextSweep').textContent }));
  check('topology: particle vortex + next optimal sweep route to ARCHIVE', topo.t.particles > 0 && topo.t.routeObjs >= 2 && topo.t.next === 9 && /ARCHIVE/.test(topo.hud), topo);
  check('B2 still un-occluded with the glass facade', await page.evaluate(() => window.__sweep.unoccluded(6) && window.__sweep.unoccluded(7)));
  check('no raw inputs on the main screen after adding the cinema bar', await page.evaluate(() => [...document.querySelectorAll('input[type=checkbox], input[type=radio], input[type=range], select')].filter((e) => e.offsetParent !== null && getComputedStyle(e).opacity !== '0').length === 0));
  await page.evaluate(() => window.__sweep.focusZone(7, 3.6)); await sleep(900);
  const mac = await page.evaluate(() => ({ zoom: window.__sweep.cameraZoom(), hud: !document.getElementById('cinemaHud').hidden, line: document.getElementById('cinemaLine').textContent }));
  await sleep(700);
  await shot(page, '11-hollywood-b2-macro.png');
  check('macro: revocation plate clear of every zone label (incl. its own)', await page.evaluate(() => { const b = document.querySelector('.callBox'); if (!b) return false; const r = b.getBoundingClientRect(); return [...document.querySelectorAll('.zlabel')].filter((l) => l.offsetParent).every((l) => { const q = l.getBoundingClientRect(); return q.right <= r.left || q.left >= r.right || q.bottom <= r.top || q.top >= r.bottom; }); }));
  check('macro lock 3.6x on B2 West with viewfinder and LOGPROB', Math.abs(mac.zoom - 3.6) < 0.01 && mac.hud && /CAM 02 · MACRO LOCK · 3\.6× DOLLY · LOGPROB \d\.\d{3}/.test(mac.line), mac);
  await page.evaluate(() => window.__sweep.resetView()); await sleep(900);
  const rz = await page.evaluate(() => ({ zoom: window.__sweep.cameraZoom(), hud: document.getElementById('cinemaHud').hidden }));
  check('resetView → camera.zoom === 1, viewfinder hidden', rz.zoom === 1 && rz.hud, rz);
  await page.evaluate(() => window.__sweep.focusZone(7, 3.6)); await sleep(900);
  const dm = await page.evaluate(() => window.__sweep.detailState());
  check('macro reveals micro-interiors and door frames (zoom >= 2)', dm.detail && dm.interiorsShown > 0 && dm.doorsShown === 12, dm);
  await page.evaluate(() => window.__sweep.resetView()); await sleep(900);
  await page.evaluate(() => window.__sweep.setTechHud(false)); await sleep(200);
  check('tech HUD off again → cinema bar hidden', await page.evaluate(() => getComputedStyle(document.getElementById('cinemaBar')).display === 'none'));
  { const dc = await dockClean(page); check('1440x900: dock labels whole, no ellipsis', dc.ok, dc); }
  check('1440x900: question >= 34 px, counter digits >= 88 px, no scroll', sizes.q >= 34 && sizes.n >= 88 && sizes.scroll, sizes);
  await page.setViewport({ width: 1280, height: 720 }); await sleep(500);

  for (const [preset, file, revSlot, keepSlot, startN] of [['a320-mro-12', '08-a320-turnaround.png', 7, 6, '12'], ['power-block-26', '09-power-block-26.png', 15, 14, '26']]) {
    await page.click(`.tab[data-preset="${preset}"]`); await poll(page, (p) => window.__sweep.S.manifest.site_id === p, 10000, 50).catch(() => {});
    await poll(page, () => true); await sleep(500);
    await page.evaluate((p) => window.__sweep.S.manifest.site_id === p, preset);
    // make sure the venue session is fresh
    if ((await page.$eval('#noReportNum', (e) => e.textContent)) !== startN) { await page.evaluate(() => document.getElementById('newBtn').click()); await sleep(800); }
    const qtext = await page.$eval('#question', (e) => e.textContent);
    check(`${preset}: contextual question`, qtext === (preset === 'a320-mro-12' ? 'Before pushback, ground crew radios "Walkaround complete." Who checked the right engine cowling?' : 'Before energizing 110kV, shift crew radios "Vault clear." Who checked the west transformer bay?'), qtext);
    await clickDemo(page, 0); await idle(page);
    const st = await page.evaluate((a, b) => ({ rev: window.__sweep.S.states[a], keep: window.__sweep.S.states[b], hr: window.__sweep.zoneHeight(a), hk: window.__sweep.zoneHeight(b), n: document.getElementById('noReportNum').textContent, callout: (document.querySelector('.callBox') || {}).textContent }), revSlot, keepSlot);
    await shot(page, file);
    check(`${preset}: dock fits`, await dockFits(page));
    check(`${preset}: locked-zone label clear of the 3D lock and of other labels; floor labels clear of compass marks`, await lockLabelClear(page, revSlot), await page.evaluate((x) => window.__sweep.lockLabelClear(x, true), revSlot));
    check(`${preset}: revoked pair fully visible (no upper slab in front)`, await page.evaluate((a, b) => window.__sweep.unoccluded(a) && window.__sweep.unoccluded(b), revSlot, keepSlot));
    const ovc = await page.evaluate(() => { const box = document.querySelector('.callBox'); if (!box) return { none: true }; const r = box.getBoundingClientRect(); const hits = [...document.querySelectorAll('.zlabel')].filter((l) => { const q = l.getBoundingClientRect(); return !(q.right <= r.left || q.left >= r.right || q.bottom <= r.top || q.top >= r.bottom); }).map((l) => l.textContent); return { hits }; });
    check(`${preset}: callout plate covers no zone label`, !ovc.none && ovc.hits.length === 0, ovc);
    if (preset === 'a320-mro-12') {
      const a = await page.evaluate(() => window.__sweep.archStats());
      const f0 = await page.evaluate(() => [window.__sweep.fanAngle(6), window.__sweep.fanAngle(7)]); await sleep(600);
      const f1 = await page.evaluate(() => [window.__sweep.fanAngle(6), window.__sweep.fanAngle(7)]);
      const n = Object.fromEntries(a.nacelles.map((x) => [x.slot, x]));
      check('A320: 18 fuselage frames, LiDAR cloud, 2 nacelles × 18 blades × 4 latches', a.frames === 18 && a.lidar && n[6].blades === 18 && n[7].blades === 18 && n[6].latches === 4 && n[7].latches === 4, a);
      check('A320: confirmed left fan idles, locked right fan stopped, right latches glow HDR', f1[0] !== f0[0] && f1[1] === f0[1] && n[7].lit && !n[6].lit, { f0, f1, n });
      await page.setViewport({ width: 1440, height: 900 }); await sleep(800);
      await page.evaluate(() => window.__sweep.setTechHud(true));
      await page.evaluate(() => window.__sweep.focusZone(7, 4.0)); await sleep(900);
      const m2 = await page.evaluate(() => ({ zoom: window.__sweep.cameraZoom(), line: document.getElementById('cinemaLine').textContent }));
      await shot(page, '12-hollywood-a320-nacelle-macro.png');
      check('A320 nacelle macro 4.0x with viewfinder', Math.abs(m2.zoom - 4.0) < 0.01 && /4\.0× DOLLY/.test(m2.line), m2);
      await page.evaluate(() => window.__sweep.resetView()); await sleep(900);
      check('A320 resetView → camera.zoom === 1', await page.evaluate(() => window.__sweep.cameraZoom() === 1));
      await page.evaluate(() => window.__sweep.setTechHud(false));
      await page.setViewport({ width: 1280, height: 720 }); await sleep(600);
    }
    if (preset === 'power-block-26') {
      const pb = await page.evaluate(() => window.__sweep.archStats());
      check('Power Block: transformer tanks with 3 HV bushings each, turbines, switchgear', pb.bushings === 6 && pb.kinds.turbine === 2 && pb.kinds.switchgear >= 3, pb);
      const ov = await page.evaluate(() => { const l = document.querySelectorAll('.zlabel'); const a = l[14].getBoundingClientRect(), b = l[15].getBoundingClientRect(); return { overlap: !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top), a: [Math.round(a.left), Math.round(a.right)], b: [Math.round(b.left), Math.round(b.right)] }; });
      check('Power Block 26: East/West transformer bay labels do not overlap', !ov.overlap, ov);
    }
    check(`${preset}: revoked zone collapsed + locked, partner stays green`, st.rev.door_access === 'LOCKED' && st.keep.inspection_status === 'REPORTED_CLEAR' && Math.abs(st.hr - 0.05) < 1e-6 && st.hk >= 3.199, st);
  }

  // ---------------- round 9: partner stack (ClickHouse analytics, signed audit, ALL CLEAR interlock, plan import, VOX, CSP)
  await page.setViewport({ width: 1280, height: 720 }); await sleep(400);
  await page.evaluate(() => { document.getElementById('signoffBtn').click(); });
  const blocked = await poll(page, () => { const b = document.getElementById('soBody'); return !document.getElementById('signoffModal').hidden && b.textContent.length > 20 && { text: b.textContent, attn: document.querySelectorAll('.zlabel[data-attn="1"]').length, status: window.__sweep.S.lastSignoff && window.__sweep.S.lastSignoff.status }; }, 15000);
  await shot(page, '15-allclear-blocked.png');
  check('🛡 Sign Off All Clear with blind spots → 409 Incomplete Sweep Warning, locked door listed, rooms highlighted', blocked.status === 409 && /Incomplete Sweep Warning/.test(blocked.text) && /LOCKED/.test(blocked.text) && /unchecked rooms/.test(blocked.text) && blocked.attn >= 20, { status: blocked.status, attn: blocked.attn });
  await page.evaluate(() => document.getElementById('soClose').click());
  await page.evaluate(() => document.getElementById('stackBtn').click());
  const stack = await poll(page, () => { const t = document.querySelectorAll('#anTiles .tile'); return t.length === 6 && document.querySelectorAll('#partnerCard tr').length >= 6 && document.getElementById('benchTable').textContent.length > 40 && {
    tiles: [...t].map((x) => x.textContent), partners: [...document.querySelectorAll('#partnerCard tr td:first-child')].map((x) => x.textContent), bench: document.getElementById('benchTable').textContent, mode: document.getElementById('chMode').textContent, a: window.__sweep.S.analytics }; }, 20000);
  check('🗄 Audit & Stack: live chDB analytics (/api/analytics) with caught revocation', stack.a.accepted_reports >= 1 && stack.a.false_clears_prevented >= 1 && stack.a.coverage_pct > 0 && /Local Embedded chDB Mode/.test(stack.mode), { a: { accepted: stack.a.accepted_reports, prevented: stack.a.false_clears_prevented, coverage: stack.a.coverage_pct }, mode: stack.mode });
  check('Partner Architecture card: 5 partners mapped to their nodes', ['Google DeepMind', 'Distil Labs', 'ClickHouse', 'Gradium', 'Aikido Security'].every((p) => stack.partners.includes(p)), stack.partners);
  check('Benchmarks table: Rules vs base Qwen on FINAL blind v3 + dev-blind v2 + Distil row NOT RUN', /blind_v3 \(final\)/.test(stack.bench) && /dev-blind, inspected/.test(stack.bench) && /blind_v2/.test(stack.bench) && /Rules\/Regex/.test(stack.bench) && /Qwen3\.5-4B/.test(stack.bench) && /Distil fine-tuned.*NOT RUN/.test(stack.bench), stack.bench.slice(0, 160));
  await shot(page, '14-audit-stack-en.png');
  await page.evaluate(() => document.querySelector('#stackModal .langSeg [data-lang="ru"]').click());
  const stackRu = await poll(page, () => /Архитектура партнёров/.test(document.getElementById('partnerHead').textContent) && /Покрытие/.test(document.getElementById('anTiles').textContent) && document.getElementById('partnerHead').textContent, 10000);
  check('Audit & Stack switches to RU', !!stackRu, stackRu);
  await page.evaluate(() => document.getElementById('stackClose').click());
  await page.evaluate(() => document.getElementById('aboutBtn').click()); await sleep(300);
  const pRu = await page.evaluate(() => document.getElementById('manPartners').textContent);
  await page.evaluate(() => document.querySelector('#manualModal .langSeg [data-lang="en"]').click()); await sleep(200);
  const pEn = await page.evaluate(() => document.getElementById('manPartners').textContent);
  check('manual "Partners & Stack" section in EN | RU', /Partners & Stack/.test(pEn) && /Distil Labs/.test(pEn) && /Партнёры и стек/.test(pRu) && /ClickHouse/.test(pRu), { en: pEn.slice(0, 40), ru: pRu.slice(0, 40) });
  await page.evaluate(() => document.getElementById('manClose').click());
  const audit = await page.evaluate(async () => { const r = await fetch(`/api/audit?session_uuid=${window.__sweep.S.session.session_uuid}`); const d = await r.json(); return { ok: r.ok, cd: r.headers.get('content-disposition'), sig: d.signature && d.signature.alg, pk: d.signature && d.signature.public_key.length, chain: d.quote_chain.length, crc: d.snapshot.crc16_ibm3740, sha: d.manifest_sha256 === window.__sweep.S.session.manifest_sha256 }; });
  check('⬇ Export Signed Audit JSON: Ed25519 signature, quote chain, CRC-16 snapshot, manifest sha256', audit.ok && /attachment/.test(audit.cd) && audit.sig === 'Ed25519' && audit.pk === 64 && audit.chain >= 1 && /^0x[0-9a-f]{4}$/.test(audit.crc) && audit.sha, audit);
  // Day-0: sample floor plan image → venue JSON → 3D scene
  const imp = await page.evaluate(async () => { const r = await window.__sweep.importSample(); return { src: r.source, site: window.__sweep.S.manifest.site_id, zones: window.__sweep.S.manifest.zones.length, n: document.getElementById('noReportNum').textContent, labels: document.querySelectorAll('.zlabel').length }; });
  await sleep(900); await shot(page, '16-clinic-8-import.png');
  check('📷 Try sample emergency plan image → clinic-8 (8 rooms) on the 3D scene', imp.site === 'clinic-8' && imp.zones === 8 && imp.n === '8' && imp.labels === 8 && /offline parser/.test(imp.src), imp);
  // certify: every clinic room reported clear (Rules engine, typed), then the interlock issues a signed certificate
  const done = await page.evaluate(async () => { const S = window.__sweep.S; const out = [];
    for (const z of S.manifest.zones) { const r = await fetch('/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_uuid: S.session.session_uuid, report_id: crypto.randomUUID(), source: 'typed', engine: 'rules', transcript: `${z.name} checked, empty.` }) }); out.push((await r.json()).outcome); }
    return out; });
  await page.reload({ waitUntil: 'load', timeout: 60000 }); await poll(page, () => window.__sweep && window.__sweep.ready, 60000);
  const ready = await page.evaluate(() => ({ n: document.getElementById('noReportNum').textContent, ready: document.getElementById('signoffBtn').dataset.ready, site: window.__sweep.S.manifest.site_id }));
  await page.evaluate(() => document.getElementById('signoffBtn').click());
  const cert = await poll(page, () => !document.getElementById('signoffModal').hidden && /CERTIFIED/.test(document.getElementById('soBody').textContent) && { text: document.getElementById('soBody').textContent, status: window.__sweep.S.lastSignoff.status }, 15000);
  await shot(page, '17-allclear-certified.png');
  check('all 8 rooms clear → button turns emerald → 200 Signed Clearance Certificate', done.every((o) => o === 'ACCEPTED') && ready.n === '0' && ready.ready === 'true' && cert.status === 200 && /Quote chain SHA-256/.test(cert.text) && /Ed25519/.test(cert.text), { done, ready, status: cert.status });
  await page.evaluate(() => document.getElementById('soClose').click());

  // ---------------- round 10: judge trap, PERSON_INSIDE (code 6), casualty card, human-centred sign-off with a reason
  await page.click('.tab[data-preset="campus-12"]'); await poll(page, () => window.__sweep.S.manifest.site_id === 'campus-12', 10000, 50); await sleep(500);
  await page.evaluate(() => document.getElementById('newBtn').click()); await poll(page, () => document.getElementById('noReportNum').textContent === '12', 10000, 50); await sleep(400);
  if (await page.$eval('#guideCard', (e) => e.hidden)) await page.evaluate(() => window.__sweep.setGuide(true));
  const trapBtn = await page.$eval('#judgeTrap', (e) => e.textContent);
  await page.click('#judgeTrap');
  const trap = await poll(page, () => { const r = document.getElementById('trapResult'); return !r.hidden && /^No change|^Map changed/.test(r.textContent) && { text: r.textContent, n: document.getElementById('noReportNum').textContent, green: Object.values(window.__sweep.S.states).filter((x) => x.inspection_status === 'REPORTED_CLEAR').length, issue: window.__sweep.S.lastResult && window.__sweep.S.lastResult.issue }; }, 90000);
  await shot(page, '18-judge-trap.png');
  check('🎯 Judge Trap “Ground floor all clear!” → no room turns green, plain explanation', /Judge Trap/.test(trapBtn) && trap.text === 'No change: general “all clear” is not accepted — name the rooms checked' && trap.green === 0 && trap.n === '12', trap);
  await clickDemo(page, 0); await idle(page);
  await clickDemo(page, 3); await idle(page);
  const pin = await page.evaluate(() => ({ laundry: window.__sweep.S.states[10], archive: window.__sweep.S.states[9], rs: window.__sweep.rescueState(10), sub: document.getElementById('liveSubtitle').textContent, call: (document.querySelector('.callBox') || {}).textContent, legend: document.getElementById('legend').textContent, dock: document.querySelector('[data-demo="3"]').title }));
  await shot(page, '19-person-inside-laundry.png');
  check('4th dock scenario on Campus 12 = casualty with location correction', /Correction: not archive, next door in the laundry room, conscious and breathing!/.test(pin.dock), pin.dock);
  check('PERSON_INSIDE: Laundry red beacon (rings), archive rolled back to UNCONFIRMED', pin.laundry.inspection_status === 'PERSON_INSIDE' && pin.archive.inspection_status === 'UNCONFIRMED' && pin.rs.visible && pin.rs.rings === 4 && /PERSON INSIDE · RESCUE/.test(pin.rs.tag), pin);
  check('rescue subtitle + 45° callout + 4-colour legend', /🚨 PERSON INSIDE: LAUNDRY/.test(pin.sub) && /PERSON INSIDE · LAUNDRY/.test(pin.call || '') && /UNCHECKED/.test(pin.legend) && /CHECKED & CLEAR/.test(pin.legend) && /LOCKED/.test(pin.legend) && /PERSON INSIDE/.test(pin.legend), pin);
  await page.evaluate(() => window.__sweep.openZone(10));
  const cas = await poll(page, () => { const c = document.getElementById('casualtyCard'); return c && { text: c.textContent }; }, 10000);
  await shot(page, '20-casualty-card.png');
  check('click red zone → 🚨 CASUALTY / RESCUE CARD from chDB: location, door, condition from the quote, time', /CASUALTY \/ RESCUE CARD/.test(cas.text) && /Laundry · Basement B2/.test(cas.text) && /conscious · breathing/.test(cas.text) && /UTC · r\d+/.test(cas.text) && /verbatim, ClickHouse chDB/.test(cas.text), cas);
  await page.evaluate(() => document.getElementById('zoneClose').click());
  await page.evaluate(() => document.getElementById('signoffBtn').click());
  const warn = await poll(page, () => { const w = document.getElementById('soWarn'); return w && !document.getElementById('signoffModal').hidden && { text: w.textContent, focus: document.activeElement && document.activeElement.id, dis: document.getElementById('soOverride').disabled, status: window.__sweep.S.lastSignoff.status }; }, 15000);
  await shot(page, '21-incomplete-sweep-warning.png');
  check('🛡 Sign Off All Clear → ⚠ Incomplete Sweep Warning: unchecked, locked West, 🚨 Laundry; Keep Sweep Open focused; override disabled', warn.status === 409 && /Incomplete Sweep Warning/.test(warn.text) && /PERSON INSIDE: Laundry/.test(warn.text) && /West Restrooms · LOCKED/.test(warn.text) && warn.focus === 'soKeep' && warn.dis, warn);
  await page.type('#soReason', 'ok ');
  const still = await page.$eval('#soOverride', (e) => e.disabled);
  await page.type('#soReason', 'B2 West sealed for renovation, keyholder confirmed');
  const en = await page.$eval('#soOverride', (e) => !e.disabled);
  await page.evaluate(() => { document.getElementById('soReason').value = 'B2 West sealed for renovation, keyholder confirmed'; document.getElementById('soReason').dispatchEvent(new Event('input')); });
  await page.click('#soOverride');
  const ovr = await poll(page, () => window.__sweep.S.lastSignoff && window.__sweep.S.lastSignoff.decision === 'OVERRIDE_WITH_EXCEPTIONS' && { text: document.getElementById('soBody').textContent, reason: window.__sweep.S.lastSignoff.override_reason }, 15000);
  const an = await page.evaluate(async () => (await (await fetch(`/api/analytics?session_uuid=${window.__sweep.S.session.session_uuid}`)).json()));
  await shot(page, '22-override-with-reason.png');
  check('override needs ≥ 6 chars, then a signed OVERRIDE_WITH_EXCEPTIONS row is written to chDB', still && en && ovr.reason === 'B2 West sealed for renovation, keyholder confirmed' && /SIGNED OFF WITH EXCEPTIONS/.test(ovr.text) && an.signoffs_override === 1 && an.person_inside.length === 1, { still, en, reason: ovr.reason, override: an.signoffs_override });
  await page.evaluate(() => document.getElementById('soClose').click());
  await page.evaluate(async () => { await window.__sweep.sendSnapshot(); await window.__sweep.beam(); }); await sleep(800);
  const ph = page.frames().find((f) => /\/phone\/receive/.test(f.url()));
  // the phone already holds an older Campus session: a NEW_SESSION packet waits for the responder's explicit "Switch"
  const sw = await ph.evaluate(() => { const b = document.querySelector('#notice button'); if (b && /Switch/.test(b.textContent)) { b.click(); return document.getElementById('notice').textContent; } return null; });
  const phone = await poll(ph, () => { const r = document.getElementById('rescue'); return r && !r.hidden && { banner: r.textContent, st: [...document.querySelectorAll('.s-PERSON_INSIDE')].map((e) => e.textContent), code: window.__receiver && window.SweepCore.decodePacket(window.__receiver.last[window.__receiver.current.sha].payload, 12).codes[10] }; }, 20000);
  await shot(page, '23-phone-person-inside.png');
  check('33-byte packet with code 6 → offline phone shows red 🚨 PERSON INSIDE: LAUNDRY banner and list badge', phone.code === 6 && /🚨 PERSON INSIDE: LAUNDRY/.test(phone.banner) && phone.st.length === 1, { ...phone, newSessionSwitch: sw });
  await page.evaluate(() => window.__sweep.togglePhone(false));

  // ---------------- v4 (Round 11): Delta Campus escape routing, Space autopilot, anti-panic filter, unsigned-frame rejection, Wallet geo-pass
  check('v4: Delta Campus loads first with 5 acts + ▶ Next Step', first.site === 'delta-campus-12' && first.tab === 'delta-campus-12' && first.acts === 5 && first.next, first);
  await page.setViewport({ width: 1440, height: 900 }); await sleep(400);
  await page.click('.tab[data-preset="delta-campus-12"]'); await poll(page, () => window.__sweep.S.manifest.site_id === 'delta-campus-12', 15000, 50); await sleep(600);
  await page.evaluate(() => document.getElementById('newBtn').click()); await poll(page, () => window.__sweep.S.session.revision === 0, 10000, 50); await sleep(600);
  const r0 = await page.evaluate(() => ({ text: document.getElementById('v4Route').textContent, esc: window.__sweep.scene.escapeState(), insp: !document.getElementById('v4Inspector').hidden }));
  check('v4.2: Fire protocol (default) keeps responders off the Elevator Lobby: suggested access Earth → Podcast → Atrium → The Assembly (3D)', /Suggested access \(unverified\)/.test(r0.text) && /Earth Room → Podcast Studio → The Atrium Stage → The Assembly/.test(r0.text) && r0.esc.route.join() === '9,7,8,3' && r0.esc.dots === 7 && r0.insp, r0);
  const step = async (n) => { await page.focus('body'); await page.keyboard.press('Space'); await sleep(500); await poll(page, () => window.__v4.step >= 1 && !window.__v4.busy && !window.__sweep.busy(), 150000, 100); await sleep(1200);
    return page.evaluate(() => ({ step: window.__v4.step, prompt: document.getElementById('v4Prompt').textContent, rev: window.__sweep.S.session.revision, route: document.getElementById('v4Route').textContent, esc: window.__sweep.scene.escapeState().route.join(),
      feed: [...document.querySelectorAll('#v4Feed .vd')].map((x) => x.textContent), tri: document.getElementById('v4TriList').textContent, cas: (document.getElementById('casualtyCard') || {}).textContent || '' })); };
  const s1 = await step(1);
  check('v4 Space → Step 1: occupant rumour not broadcast by the anti-panic filter, map unchanged', s1.step === 1 && /Step 1 of 5/.test(s1.prompt) && s1.rev === 0 && /Not broadcast · hearsay/.test(s1.feed[0] || '') && s1.esc === '9,7,8,3', s1);
  await shot(page, '24-v4-step1-panic-filtered.png');
  const s2 = await step(2);
  await shot(page, '25-v4-step2-reroute-assembly.png');
  check('v4 Space → Step 2: lobby reported BLOCKED, suggested access stays Earth → Podcast → Atrium → The Assembly, Mars rescue card + triage', s2.step === 2 && s2.esc === '9,7,8,3' && /REROUTED AROUND Elevator Lobby: Earth Room → Podcast Studio → The Atrium Stage → The Assembly/.test(s2.route) && /Mars Room/.test(s2.tri) && /CASUALTY \/ RESCUE CARD/.test(s2.cas) && /Published/.test(s2.feed[0] || ''), s2);
  const phv4 = () => page.frames().find((f) => /\/phone\/receive/.test(f.url()));
  const s3 = await step(3);
  const p3 = await phv4().evaluate(() => ({ aik: !document.getElementById('aikido').hidden && document.getElementById('aikido').textContent, plan: document.getElementById('plan2d').dataset.route }));
  await shot(page, '26-v4-step3-unsigned-rejected.png');
  check('v4 Space → Step 3: Airplane-Mode phone rejects the unsigned 0x03 frame (🛡 AIKIDO GUARD), safe route kept', s3.step === 3 && /AIKIDO GUARD: Unsigned Audio Frame Rejected! Safe Route Preserved/.test(p3.aik || '') && /signature invalid/.test(p3.aik), { p3 });
  const s4 = await step(4);
  const p4 = await phv4().evaluate(() => ({ sig: document.getElementById('sigBadge').textContent, turn: document.getElementById('turn').textContent, plan: document.getElementById('plan2d').dataset.route, spoken: (window.__rv4.spoken || []).join(' | ') }));
  await shot(page, '27-v4-step4-signed-reroute.png');
  check('v4.2 Space → Step 4: signed 0x04 (TTL 15 min) verified on the phone, arrow via Atrium to Assembly + spoken', s4.step === 4 && /VERIFIED WARDEN SIGNATURE · Ed25519 · r\d+ · \d+ s old · valid 15 min/.test(p4.sig) && !/DEMO/.test(p4.sig) && /REROUTED AROUND (BLOCKED AREA|FIRE & SMOKE PROTOCOL): Go via Podcast → Atrium to Assembly Exit/.test(p4.turn) && p4.plan === '9>7>8>3' && /Avoid Elevator Lobby/.test(p4.spoken), p4);
  const s5 = await step(5);
  const w5 = await page.evaluate(() => ({ warn: !!document.getElementById('soWarn'), cloud: (document.querySelector('.v4cloud') || {}).textContent || '', status: window.__sweep.S.lastSignoff && window.__sweep.S.lastSignoff.status, phase: document.body.dataset.phase }));
  await shot(page, '28-v4-step5-signoff-cloud.png');
  check('v4 Space → Step 5: Incomplete Sweep Warning + 🟢 Cloud reconnect summary (Phase 2)', s5.step === 5 && w5.warn && w5.status === 409 && /Phase 2 · Cloud reconnect/.test(w5.cloud) && /ClickHouse/.test(w5.cloud) && w5.phase === '2', w5);
  await page.evaluate(() => document.getElementById('soClose').click());
  // quorum + rescue buckets through the HTTP API
  const q = await page.evaluate(async () => { const u = window.__sweep.S.session.session_uuid; const post = async (b) => (await fetch('/api/occupant-report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_uuid: u, ...b }) })).json();
    const a = await post({ role: 'occupant', device_id: 'occ-a', transcript: 'Heavy smoke in Jupiter Room', engine: 'rules' }); const a2 = await post({ role: 'occupant', device_id: 'occ-a', transcript: 'Heavy smoke in Jupiter Room!', engine: 'rules' });
    const b = await post({ role: 'occupant', device_id: 'occ-b', transcript: 'Jupiter room full of smoke', engine: 'rules' }); const sos = await post({ role: 'occupant', device_id: 'occ-c', transcript: "I'm trapped in the Coworking Lounge, injured leg", engine: 'rules' });
    return { a: a.outcome, a2: a2.hazards[0].count, b: b.outcome, sos: sos.outcome, j: window.__sweep.S.states[11] }; });
  check('v4: 1 occupant = PENDING (1/2, same device does not count twice), 2nd independent device = CONFIRMED; SOS → rescue queue', q.a === 'PENDING_VERIFICATION' && q.a2 === 1 && q.b === 'CONFIRMED' && q.sos === 'RESCUE_QUEUED', q);
  // Apple Wallet geo-pass sheet on the phone (no Apple certificate on this Mac → interactive lock-screen preview)
  await page.evaluate(() => window.__sweep.togglePhone(true)); await sleep(600);
  const wl = await phv4().evaluate(async () => { const r = await window.__rv4.walletFlow(); const l = document.getElementById('lockScreen'); const txt = l.textContent; const before = window.__rv4.openedFromAlarm || 0; document.getElementById('lockTap').click(); await new Promise((x) => setTimeout(x, 300)); return { r, shown: txt, hidden: l.hidden, opened: (window.__rv4.openedFromAlarm || 0) - before }; });
  check('v4: Apple Wallet geo-pass → lock-screen preview (📍 Near Donaustraße 44 · Delta Campus Safety Pass) → tap opens the escape map', wl.r === 'preview' && /Near Donaustraße 44/.test(wl.shown) && /Delta Campus Safety Pass/.test(wl.shown) && /Tap for Offline Escape Route/.test(wl.shown) && wl.hidden && wl.opened === 1, wl);
  const wp = await page.evaluate(async () => { const st = await (await fetch('/api/wallet-pass/status')).json(); const d = await fetch('/api/wallet-pass?zone=earth_room&demo=1'); const n = await fetch('/api/wallet-pass?zone=earth_room');
    return { ready: st.apple_signed_ready, team: st.team_id, lat: st.lat, ct: d.headers.get('content-type'), cd: d.headers.get('content-disposition'), size: (await d.arrayBuffer()).byteLength, real: n.status }; });
  check('v4: /api/wallet-pass status + demo .pkpass (application/vnd.apple.pkpass); real pass refused until pass.cer is imported', wp.ready === false && wp.team === 'HS6MUY46DF' && wp.lat === 52.4798357 && wp.ct === 'application/vnd.apple.pkpass' && /delta-campus-safety\.pkpass/.test(wp.cd) && wp.size > 2000 && wp.real === 409, wp);
  const osT = await page.evaluate(async () => { document.querySelector('#v4Os [data-os="android"]').click(); await new Promise((r) => setTimeout(r, 200)); const a = document.getElementById('phoneFrame').classList.contains('android') && document.getElementById('phoneIframe').contentDocument.body.dataset.os; document.querySelector('#v4Os [data-os="ios"]').click(); return a; });
  check('v4: 📱 iPhone | 🤖 Android Side 2 frame toggle reaches the phone app', osT === 'android', osT);
  // ---------------- v4.2: calm console, disaster protocols, reverse-audio confirmation, 0x04 TTL, SOS priority
  await page.evaluate(() => window.__sweep.togglePhone(false)); await sleep(300);
  const lay = await page.evaluate(() => {
    const vis = (el) => el && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
    const r = (el) => el.getBoundingClientRect(); const hit = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
    const dockBtns = [...document.querySelectorAll('#dock button')].filter(vis).map((b) => b.id || b.className);
    const rail = document.getElementById('leftRail'); const others = ['dock', 'zonePanel', 'phonePanel', 'v4Prompt', 'hud'].map((id) => document.getElementById(id)).filter(vis);
    const emoji = /\p{Extended_Pictographic}/u.test(['top', 'leftRail', 'dock', 'liveSubtitle', 'v4Prompt'].map((id) => (document.getElementById(id) || {}).innerText || '').join(' '));
    return { calm: document.body.classList.contains('calm'), dockBtns, railW: Math.round(r(rail).width), overlaps: others.filter((o) => hit(r(rail), r(o))).map((o) => o.id),
      header: ['protocolBar', 'noReportNum', 'openRescueNum', 'signoffBtn', 'venuesBtn', 'systemBtn'].every((id) => vis(document.getElementById(id))), tabsHidden: !vis(document.querySelector('#tabs')), emoji };
  });
  check('v4.2: calm console — single header (Venues ▾ · protocols · UNCHECKED + RESCUE · Sign Off · System ▾), one 320 px left rail overlapping nothing, 4-button dock, no emoji', lay.calm && lay.header && lay.tabsHidden && lay.railW === 320 && lay.overlaps.length === 0 && JSON.stringify(lay.dockBtns) === JSON.stringify(['pttBtn', 'v4Next', 'phoneBtn', 'toolsBtn']) && !lay.emoji, lay);
  await shot(page, '29-v42-calm-console.png');
  await page.evaluate(() => window.__sweep.togglePhone(true)); await sleep(800);
  const proto = async (p) => { await page.click(`#protocolBar [data-protocol="${p}"]`); await page.waitForFunction((q) => window.__sweep.S.session.protocol && window.__sweep.S.session.protocol.protocol === q, { timeout: 5000 }, p); await sleep(150);
    return page.evaluate(() => ({ ms: window.__v4.protocolMs, st: window.__sweep.scene.protocolState(), list: document.getElementById('protoChecklist').innerText, title: document.getElementById('protoTitle').textContent,
      adv: (() => { try { return document.getElementById('phoneIframe').contentDocument.getElementById('advisory').textContent; } catch { return null; } })() })); };
  const pq = await proto('earthquake');
  const pb = await proto('blackout');
  const pf = await proto('fire');
  const rk = (st, k) => st.rings.filter((x) => x.kind === k).map((x) => x.slot).sort((a, b) => a - b).join();
  check('v4.2: Fire ↔ Earthquake ↔ Blackout switch rings, labels, checklist and the phone advisory (< 250 ms round trip)',
    rk(pq.st, 'blocked') === '2' && rk(pq.st, 'caution') === '8' && rk(pq.st, 'priority') === '9,10,11' && /Shut off Shared Kitchen power/.test(pq.list) && /Earthquake/.test(pq.adv || '')
    && rk(pb.st, 'blocked') === '' && rk(pb.st, 'priority') === '2,6,7' && /Priority 1: check Elevator Lobby cabs/.test(pb.list) && /blackout/i.test(pb.adv || '')
    && rk(pf.st, 'blocked') === '2' && /Isolate elevators/.test(pf.list) && pq.ms < 250 && pb.ms < 250 && pf.ms < 250, { pq: { ms: pq.ms, st: pq.st, adv: pq.adv }, pb: { ms: pb.ms, st: pb.st }, pf: pf.ms });
  await shot(page, '30-v42-protocol-fire.png');
  await proto('earthquake');
  const eq1 = await page.evaluate(async () => { const d = await window.__sweep.signoff(); const text = document.getElementById('soBody').innerText; document.getElementById('soClose').click(); return { status: d.status, prev: d.prevention, text }; });
  await page.evaluate(() => document.querySelector('#protoChecklist [data-check="kitchen_shutoff"]').click());
  await page.waitForFunction(() => window.__sweep.S.session.protocol.checklist.find((c) => c.id === 'kitchen_shutoff').done, { timeout: 5000 });
  const eq2 = await page.evaluate(async () => { const d = await window.__sweep.signoff(); document.getElementById('soClose').click(); return { status: d.status, prev: d.prevention }; });
  check('v4.2: Earthquake interlock — Sign Off lists “Unverified prevention task: Shared Kitchen utility shutoff” until the task is ticked', eq1.status === 409 && /Unverified prevention task: Shared Kitchen utility shutoff/.test(eq1.text) && eq1.prev.length === 1 && (eq2.prev || []).length === 0, { eq1, eq2 });
  await proto('fire');
  const ev = await phv4().evaluate(async () => { const b = document.getElementById('evacBtn'); return { visible: !b.hidden, label: b.textContent, text: await window.__rv4.evacChirpText(10) }; });
  await page.evaluate((t) => window.__v4.onChirp(t), ev.text); await sleep(600);
  const pend = await page.evaluate(async () => { const d = await window.__sweep.signoff(); document.getElementById('soClose').click(); return { bar: (document.getElementById('v4Responders') || {}).innerText, mars: window.__sweep.S.states[10].inspection_status, status: d.status, person: d.person_inside.map((x) => x.name) }; });
  await shot(page, '31-v42-responder-pending.png');
  check('v4.2: reverse phone chirp → “Field phone audio report: Mars Room — person evacuated · Confirm / Dismiss”; PERSON_INSIDE stays, Sign Off still 409', ev.visible && /Mars Room/.test(ev.label) && /^SW1\|e\|[A-Za-z0-9_-]+\|10$/.test(ev.text) && /Field phone audio report: Mars Room — person evacuated/.test(pend.bar) && pend.mars === 'PERSON_INSIDE' && pend.status === 409 && pend.person.includes('Mars Room'), { ev, pend });
  await page.click('#v4Responders [data-rsp-do="confirm"]');
  await page.waitForFunction(() => window.__sweep.S.states[10].inspection_status === 'UNCONFIRMED' && [...document.querySelectorAll('#v4Feed .vd')].some((x) => /Confirmed by coordinator/.test(x.textContent)), { timeout: 20000 }).catch(() => {});
  const conf = await page.evaluate(() => ({ mars: window.__sweep.S.states[10], feed: [...document.querySelectorAll('#v4Feed .vd')].map((x) => x.textContent).slice(0, 3) }));
  check('v4.2/v5.1: only the coordinator’s Confirm lifts Mars Room (PERSON_INSIDE → UNCONFIRMED recheck, not clear), logged in the voice & AI log', conf.mars.inspection_status === 'UNCONFIRMED' && conf.feed.some((x) => /Confirmed by coordinator/.test(x)), conf);
  const snap4 = await page.evaluate(async () => (await fetch(`/api/signed-snapshot?frame=4&session_uuid=${window.__sweep.S.session.session_uuid}`)).json());
  const ttl = await phv4().evaluate(async (p) => { const f = window.SweepCore.parseTs(p, 12); const r = await window.__rv4.handleSigned(p, 'dictaphone replay', f.issued_ts + 1000); return { r, aik: document.getElementById('aikido').textContent }; }, snap4.payload);
  check('v4.2: offline phone rejects a 0x04 frame older than 15 min (AIKIDO GUARD: Expired Audio Frame Rejected (TTL > 15m))', ttl.r.rejected && ttl.r.kind === 'expired' && /Expired Audio Frame Rejected \(TTL > 15m\)/.test(ttl.aik) && snap4.payload.length === 104, ttl);
  const sos = await page.evaluate(async () => (await (await fetch('/api/occupant-report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_uuid: window.__sweep.S.session.session_uuid, role: 'occupant', device_id: 'occ-q', transcript: 'Someone stuck in Mars Room, can anyone help?' }) })).json()));
  check('v4.2: “Someone stuck in Mars Room, can anyone help?” → RESCUE_QUEUED (never dropped as hearsay)', sos.outcome === 'RESCUE_QUEUED' && sos.item.slot === 10, { outcome: sos.outcome });
  await page.evaluate(() => window.__sweep.togglePhone(false));

  await page.evaluate(() => window.__sweep.togglePhone(false));
  await page.setViewport({ width: 1280, height: 720 }); await sleep(300);
  const voxUi = await page.evaluate(() => ({ el: !!document.getElementById('voxToggle'), label: document.getElementById('voxToggle').closest('label').textContent }));
  check('📻 Auto-VOX switch present in Studio menu', voxUi.el && /Auto-VOX/.test(voxUi.label), voxUi);
  check('0 Content-Security-Policy violations in the console (strict CSP on, incl. eval)', csp.length === 0 && cspEv.length === 0, { console: csp.slice(0, 3), events: cspEv.slice(0, 3) });
  check('no page errors in console', errors.length === 0, errors);
  await browser.close();

  // ---------------- receiver: offline PWA
  const spki = fs.readFileSync(path.join(ROOT, 'run/qa/spki.txt'), 'utf8').trim();
  const rb = await puppeteer.launch({ executablePath: CHROME, headless: 'new', userDataDir: path.join(ROOT, 'run/qa/chrome-receiver'), args: ['--ignore-certificate-errors-spki-list=' + spki] });
  const rp = await rb.newPage(); await rp.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true });
  const rcsp = []; rp.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) rcsp.push(m.text().slice(0, 160)); });
  await rp.goto(RECEIVER, { waitUntil: 'networkidle0' });
  await poll(rp, () => window.__receiver && window.__receiver.ready, 20000);
  if (!(await rp.$eval('#offline', (e) => e.dataset.ready))) { await rp.reload({ waitUntil: 'networkidle0' }); await poll(rp, () => window.__receiver && window.__receiver.ready, 20000); }
  check('receiver OFFLINE READY online', (await rp.$eval('#offline', (e) => e.textContent)) === 'OFFLINE READY');
  await poll(rp, () => window.__rv4 && window.__rv4.ready, 20000);
  const rv0 = await rp.evaluate(async () => { await window.__rv4.loadKey(); return { site: window.__receiver.current.manifest.site_id, keys: Object.keys(window.__rv4.keys).length, sw: (await caches.keys()).join(',') }; });
  check('v4 receiver: Delta Campus is the default venue; venue Ed25519 key cached while online; SW v14 (v10 context + profiles precache)', rv0.site === 'delta-campus-12' && rv0.keys >= 1 && /sweep-receiver-v14/.test(rv0.sw), rv0);
  const signed = await (await fetch(CONSOLE.replace(/\/$/, '') + '/api/signed-snapshot')).json();
  const { webcrypto, createPrivateKey, createHash } = require('crypto');
  const seed = createHash('sha256').update('sweep-demo-warden-key-v1 (public test key, never trusted for real venues)').digest();
  const demoKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  const SC = require(path.join(ROOT, 'web/js/sweep-core.js'));
  const body = SC.signedBody(parseInt(signed.site_hash, 16), signed.session_id, (signed.revision_seq + 1) & 255, signed.codes.map(() => 0));
  const demoSig = new Uint8Array(require('crypto').sign(null, Buffer.from(body), demoKey));
  const demoFrame = new Uint8Array(77); demoFrame.set(body); demoFrame.set(demoSig, 13);
  await rp.setOfflineMode(true);
  await rp.reload({ waitUntil: 'load' });
  await poll(rp, () => window.__receiver && window.__receiver.ready, 20000);
  const off = await rp.evaluate(async () => ({ badge: document.getElementById('offline').textContent, controller: !!navigator.serviceWorker.controller, venues: document.querySelectorAll('#venue option').length }));
  check('offline reload served by active ServiceWorker; manifests read from IndexedDB', off.badge === 'OFFLINE READY' && off.controller && off.venues >= 4, off);
  await poll(rp, () => window.__rv4 && window.__rv4.ready, 20000);
  const so = await rp.evaluate(async (p, d) => { const a = await window.__rv4.handleSigned(p, 'test'); const b = await window.__rv4.handleSigned(d, 'demo-key attacker'); const c = await window.__rv4.handleSigned(p, 'replay');
    return { a: a && a.verified, demo: a && a.verified && document.getElementById('sigBadge').textContent, b: b && b.rejected, bwhy: b && b.why, c: c && c.why, turn: document.getElementById('turn').textContent }; }, signed.payload, SC.b64uEncode(demoFrame));
  check('v4 receiver OFFLINE: warden-signed 0x03 verified with WebCrypto; a demo-key frame and a replayed frame are rejected', so.a === true && !/DEMO/.test(so.demo) && so.b === true && /signature/.test(so.bwhy) && /replayed/.test(so.c || '') && /REROUTED AROUND/.test(so.turn), so);
  const rd = await rp.evaluate(async () => { const r = await fetch('/receive/'); return { redirected: r.redirected, url: r.url, ok: r.ok }; });
  check('v4.2 receiver: /receive/ redirects to /receive', rd.redirected && /\/receive$/.test(rd.url) && rd.ok, rd);
  const ls = await rp.evaluate(async () => { document.getElementById('lockBtn').click(); await new Promise((r) => setTimeout(r, 150)); const t = document.getElementById('lockScreen').textContent; document.getElementById('lockTap').click(); await new Promise((r) => setTimeout(r, 200));
    return { t, hidden: document.getElementById('lockScreen').hidden, opened: window.__rv4.openedFromAlarm }; });
  check('v4 receiver: 🔔 lock-screen alarm preview → tap wakes the offline escape map', /DELTA CAMPUS ALARM/.test(ls.t) && /Tap to open your offline escape route/.test(ls.t) && ls.hidden && ls.opened >= 1, ls);
  // r0 of the same session (all NO_REPORT), then the console's frozen r2 snapshot
  const sid = Number(results.payload_sid);
  await rp.evaluate((sid) => window.__receiver.handlePayload(window.SweepCore.encodePacket(0x8c5a, sid, 0, new Array(12).fill(0), [255, 255])), sid);
  await sleep(200);
  await rp.evaluate((p) => window.__receiver.handlePayload(p), results.payload_r2);
  await sleep(600);
  const rs = await rp.evaluate(() => ({ n: document.getElementById('noReport').textContent, notice: document.getElementById('notice').textContent, changed: [...document.querySelectorAll('#zones li.changed .nm')].map((e) => e.textContent) }));
  await rp.screenshot({ path: path.join(SHOTS, '07-receiver-offline.png') }); results.screens['07-receiver-offline.png'] = path.join(SHOTS, '07-receiver-offline.png');
  check('receiver offline: r2 applied (revision gap flagged) with Delta Diff on West Restrooms', rs.n === '10' && /Revision gap/.test(rs.notice) && rs.changed.some((t) => t.startsWith('West Restrooms')), rs);
  await rp.evaluate((p) => window.__receiver.handlePayload(p), results.payload_r2); await sleep(200);
  check('receiver duplicate detected', /DUPLICATE/.test(await rp.$eval('#notice', (e) => e.textContent)));
  check('receiver: 0 CSP violations', rcsp.length === 0, rcsp.slice(0, 3));
  await rb.close();

  fs.writeFileSync(path.join(ROOT, 'artifacts/browser.json'), JSON.stringify(results, null, 2));
  const failed = results.checks.filter((c) => !c.ok);
  console.log(`${results.checks.length - failed.length}/${results.checks.length} browser checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('BROWSER TEST ERROR', e); process.exit(2); });
