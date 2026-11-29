// SWEEP · coordinator shell regression (headless Chrome): permanent grid layout without DOM re-parenting, stage-relative camera
// insets, the whole compass ring in view, room picking after a resize, the restored "Record on this Mac" handler, and no
// overlapping actionable controls or horizontal overflow at 1440×900 EN, 1280×800 DE and 390×844.
//   CONSOLE_URL=http://127.0.0.1:18301 node scripts/shell_layout_check.cjs      (isolated QA instance: it creates a drill session)
const puppeteer = require('puppeteer-core');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18094';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const R = []; const note = (k, ok, d) => { R.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 320) : '')); };

// what a user can actually see of an element: its box clipped by every scrolling / clipping ancestor
const OVERLAPS = () => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > .05 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && !e.closest('[hidden]') && !e.closest('details:not([open]) > :not(summary)'); };
  const seen = (e) => { const r = e.getBoundingClientRect(); let b = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) { const o = getComputedStyle(p); if (o.overflowX !== 'visible' || o.overflowY !== 'visible') { const q = p.getBoundingClientRect(); b = { left: Math.max(b.left, q.left), top: Math.max(b.top, q.top), right: Math.min(b.right, q.right), bottom: Math.min(b.bottom, q.bottom) }; } }
    return b; };
  const all = [...document.querySelectorAll('button, a[href], select, input:not([type=hidden]), textarea, [role="tab"], summary, #techStrip .tp')].filter(vis).map((e) => [e, seen(e)]).filter(([, b]) => b.right - b.left > 2 && b.bottom - b.top > 2);
  const ov = [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const [a, ra] = all[i], [c, rc] = all[j]; if (a.contains(c) || c.contains(a)) continue;
    const w = Math.min(ra.right, rc.right) - Math.max(ra.left, rc.left), h = Math.min(ra.bottom, rc.bottom) - Math.max(ra.top, rc.top); if (w > 1 && h > 1) ov.push(`${a.id || a.className} × ${c.id || c.className}`); }
  const clipped = all.filter(([e, b]) => e.closest('.shell-head, .shell-foot') && (b.right > innerWidth + 1 || b.left < -1)).map(([e]) => e.id || e.className);
  const ell = [...document.querySelectorAll('#techStrip .tp b, #techStrip .tp small')].filter(vis).filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim());
  return { n: all.length, ov, clipped, ell, overflowX: document.scrollingElement.scrollWidth > innerWidth + 1, locale: document.documentElement.lang };
};

(async () => {
  const d = await (await fetch(B + '/api/drill', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const errs = []; const diagnostics = [];
  const open = async (w, h, lang, mobile) => { const pg = await b.newPage(); pg.on('pageerror', (e) => errs.push(e.message));
    pg.on('console', (m) => { if (['error', 'warn'].includes(m.type())) diagnostics.push(m.text()); });
    pg.on('requestfailed', (r) => diagnostics.push(`${r.url()} ${r.failure()?.errorText}`));
    await pg.setViewport({ width: w, height: h, isMobile: !!mobile, hasTouch: !!mobile });
    await pg.evaluateOnNewDocument((l) => { localStorage.setItem('sweep.atlas.lang', l); localStorage.setItem('sweep.atlas.world', 'hologram'); }, lang);
    await pg.goto(`${B}/?session=${d.session_uuid}`, { waitUntil: 'domcontentloaded' });
    try { await pg.waitForFunction(() => !!document.querySelector('#stage canvas') && window.__atlas?.scene?.rooms?.size > 0, { timeout: 45000 }); }
    catch (e) { console.error('Scene readiness failed', await pg.evaluate(() => ({ url:location.href, ready:window.__atlas?.ready, canvas:!!document.querySelector('#stage canvas'), scene:!!window.__atlas?.scene, roomCount:window.__atlas?.scene?.rooms?.size, fallback:document.getElementById('glNote')?.textContent })), errs, diagnostics.slice(-12)); await b.close(); throw e; }
    await sleep(1000); return pg; };

  const pg = await open(1440, 900, 'en');
  const dom = await pg.evaluate(() => ({ sp: document.querySelectorAll('[id^="sp"]').length, immersive: document.body.classList.contains('immersive'),
    parents: Object.fromEntries(['navBack', 'netBadge', 'metrics', 'routeLanguage', 'vBuilding', 'toolRadio', 'toolInstr', 'toolAI', 'shareBtn', 'toolFinish', 'toolCompliance', 'techStrip', 'recordBtn', 'mapTools', 'tacBar'].map((id) => [id, document.getElementById(id)?.closest('.shell-head, .shell-foot, #floor-panel')?.className.split(' ')[0] || document.getElementById(id)?.closest('#floor-panel')?.id || null])) }));
  note('no SPMOVE containers, no "immersive" mode: every control sits in its permanent header / stage / footer container', dom.sp === 0 && !dom.immersive && ['navBack', 'netBadge', 'metrics', 'vBuilding'].every((k) => dom.parents[k] === 'shell-head') && ['toolRadio', 'toolInstr', 'toolAI', 'shareBtn', 'toolFinish', 'toolCompliance', 'techStrip', 'recordBtn'].every((k) => dom.parents[k] === 'shell-foot') && !!dom.parents.mapTools && !!dom.parents.tacBar, dom);
  const grid = await pg.evaluate(() => { const q = (s) => document.querySelector(s).getBoundingClientRect(); const h = q('.shell-head'), m = q('#desk'), f = q('.shell-foot'), st = q('#stage'), rd = q('#report-desk');
    return { head: Math.round(h.height), foot: Math.round(f.height), sum: Math.round(h.height + m.height + f.height), vh: innerHeight, desk: Math.round(rd.width), stageRight: Math.round(st.right), deskLeft: Math.round(rd.left), pageScroll: document.scrollingElement.scrollHeight > innerHeight + 1 }; });
  note('desktop grid: 56px header · stage + report desk · 52px footer fill the viewport; the page itself does not scroll', grid.head === 56 && grid.foot === 52 && Math.abs(grid.sum - grid.vh) <= 1 && grid.desk >= 400 && grid.stageRight <= grid.deskLeft + 1 && !grid.pageScroll, grid);

  const fit = async () => pg.evaluate(() => { const sc = window.__atlas.scene, st = document.getElementById('stage').getBoundingClientRect(), c = document.querySelector('#stage canvas').getBoundingClientRect();
    const rooms = [...sc.rooms.keys()].map((s) => sc.anchor(s, 0)).every((q) => q.x > sc.insets.l - 2 && q.y > sc.insets.t - 2 && q.x < st.width - sc.insets.r + 2 && q.y < st.height - sc.insets.b + 2);
    return { canvas: Math.abs(c.width - st.width) < 2 && Math.abs(c.height - st.height) < 2, scene: Math.abs(sc.size.w - st.width) < 2 && Math.abs(sc.size.h - st.height) < 2, rooms, ins: sc.insets, right: sc.insets.r }; });
  const sizes = {};
  for (const [w, h] of [[1280, 720], [1680, 1000], [1440, 900]]) {
    await pg.setViewport({ width: w, height: h });
    // ResizeObserver schedules a camera fit on the next animation frame.
    await pg.waitForFunction((width, height) => {
      const stage = document.getElementById('stage').getBoundingClientRect();
      const size = window.__atlas.scene.size;
      return innerWidth === width && innerHeight === height &&
        Math.abs(size.w - stage.width) < 2 && Math.abs(size.h - stage.height) < 2;
    }, { timeout: 4000 }, w, h);
    sizes[`${w}x${h}`] = await fit();
  }
  note('stage-relative insets: canvas and camera follow the real #stage size after each resize; rooms stay inside the free area; the report column is not subtracted twice', Object.values(sizes).every((s) => s.canvas && s.scene && s.rooms && s.right <= 16), sizes);
  const ringOk = await pg.evaluate(() => { const sc = window.__atlas.scene; if (!sc.ringScreen) return null; const st = document.getElementById('stage').getBoundingClientRect(); return sc.ringScreen().every((q) => q.x >= -1 && q.y >= -1 && q.x <= st.width + 1 && q.y <= st.height + 1); });
  note('4D hologram: every bearing of the 360° compass ring is inside the stage', ringOk === true, { ringOk });
  await pg.evaluate(() => document.querySelector('[data-world="apple"]').click()); await sleep(1200);
  const apple = await fit();
  note('Apple 3D refits to the building (no ring in its bounds) and keeps canvas = stage', apple.canvas && apple.rooms, apple);
  await pg.evaluate(() => document.querySelector('[data-world="hologram"]').click()); await sleep(1000);

  const slot = await pg.evaluate(() => window.__atlas.S.manifest.zones.find((z) => /Jungle/.test(z.name)).slot);
  const pt = await pg.evaluate((s) => { const q = window.__atlas.scene.anchor(s, 0), c = document.querySelector('#stage canvas').getBoundingClientRect(); return [c.left + q.x, c.top + q.y]; }, slot);
  await pg.mouse.click(pt[0], pt[1]); await sleep(900);
  note('room picking uses the projected position (click on Jungle selects Jungle, leader line drawn)', await pg.evaluate((s) => window.__atlas.S.selRoom === s && /Jungle/.test(document.querySelector('#card h2')?.textContent || '') && !!document.querySelector('#leader path'), slot));
  await pg.click('#expandBtn'); await sleep(700);
  const exp = await pg.evaluate(() => { const st = document.getElementById('stage').getBoundingClientRect(), sc = window.__atlas.scene; return { cls: document.body.classList.contains('expanded'), wide: st.width > innerWidth - 4, scene: Math.abs(sc.size.w - st.width) < 2 }; });
  await pg.click('#expandBtn'); await sleep(600);
  note('Expand widens the stage and the camera refits; Back restores the grid', exp.cls && exp.wide && exp.scene && await pg.evaluate(() => !document.body.classList.contains('expanded')), exp);
  await pg.click('#moreLabel'); await sleep(250); await pg.click('#recordBtn'); await sleep(900);
  note('"Record on this Mac" opens its sheet from a real click (handler restored)', await pg.evaluate(() => !document.getElementById('sheet').hidden && !!document.querySelector('#sheet .sh-body, #sheet .paper-sheet')));
  await pg.close();

  for (const [w, h, lang, mobile] of [[1440, 900, 'en', false], [1280, 800, 'de', false], [390, 844, 'en', true], [390, 844, 'de', true]]) {
    const p2 = await open(w, h, lang, mobile); const o = await p2.evaluate(OVERLAPS);
    note(`${w}×${h} ${lang.toUpperCase()}: requested locale active, 0 overlapping actionable controls, nothing clipped in header/footer, no chip ellipsis, no horizontal overflow`, o.locale === lang && o.ov.length === 0 && o.clipped.length === 0 && o.ell.length === 0 && !o.overflowX, o);
    await p2.close();
  }
  note('no page errors', errs.length === 0, errs.slice(0, 3));
  await b.close();
  const ok = R.filter(Boolean).length; console.log(`${ok}/${R.length} shell layout checks passed`); process.exit(ok === R.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
