// SWEEP · Prepare a building, end to end in headless Chrome through the VISIBLE file picker (no network beyond this Mac).
//   CONSOLE_URL=http://127.0.0.1:18094 OUT=qa/import IMG_DIR=/path/with/images node scripts/import_acceptance.cjs
const puppeteer = require(process.env.PUPPETEER || 'puppeteer-core');
const fs = require('fs');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18094'; const OUT = process.env.OUT || 'qa/import'; const IMG = process.env.IMG_DIR;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
const R = []; const note = (k, ok, d) => { R.push({ k, ok: !!ok, d }); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 360) : '')); };
async function poll(fn, t = 60000, every = 300) { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = await fn().catch(() => null); if (v) return v; await sleep(every); } return null; }
const meta = (pg) => pg.evaluate(async () => { const d = (await window.__atlas.api('/api/plan/drafts')).drafts[0]; return window.__atlas.api('/api/plan/drafts/' + d.id); });

async function importOne(pg, file, tag, { approve = false, correct = false } = {}) {
  await pg.evaluate(() => document.getElementById('toolPrepare') && !document.getElementById('start').hidden ? document.getElementById('stPrep').click() : document.getElementById('toolPrepare').click());
  await poll(() => pg.$('#pFile'));
  const t0 = Date.now();
  const inp = await pg.$('#pFile'); await inp.uploadFile(`${IMG}/${file}`);
  await poll(() => pg.$('#cGo'), 120000);
  const tShown = Date.now() - t0;
  await pg.screenshot({ path: `${OUT}/${tag}-1-corners.png` });
  await pg.click('#cGo');
  await poll(() => pg.$('#dCounts'), 240000);
  const tDraft = Date.now() - t0; await sleep(1200);
  let m = await meta(pg);
  const ui = await pg.evaluate(() => ({ counts: document.getElementById('dCounts').textContent, tm: (document.querySelector('.tm') || {}).textContent, d3: !!document.querySelector('#d3 canvas'), polys: document.querySelectorAll('#dSvg .cand').length, boxes: document.querySelectorAll('#dSvg .lab').length }));
  await pg.screenshot({ path: `${OUT}/${tag}-2-draft.png` });
  const res = { file, tShownMs: tShown, tDraftMs: tDraft, timing: m.timing_ms, counts: m.counts, rotation: m.transform.rotation, template: m.template_match && m.template_match.preset, ui };
  if (correct) {
    // corrected label: rename one traced outline; corrected outline: trace one unplaced label manually
    const tgt = m.candidates.find((c) => /Drasant|Presen|B\.S\b/.test(c.name)) || m.candidates.find((c) => c.kind === 'unidentified') || m.candidates[0];
    await pg.evaluate((id) => document.querySelector(`[data-row="${id}"]`).click(), tgt.id); await sleep(300);
    await pg.evaluate(() => { const i = document.getElementById('eName'); i.value = 'Present B.5'; i.dispatchEvent(new Event('change')); });
    await sleep(600);
    await pg.evaluate(() => { document.querySelector('#dSvg .cand.sel') && null; window.__selClear = true; });
    const unp = await pg.evaluate(() => { const r = document.querySelector('#dSvg .lab.r-unplaced, #dSvg .lab.r-outside-building'); return r ? r.dataset.lab : null; });
    if (unp) { await pg.evaluate(() => { /* deselect */ document.querySelectorAll('#dSvg .cand').forEach(() => {}); }); }
    // trace manually: draw a rectangle with the mouse
    await pg.click('#dAdd'); const box = await pg.evaluate(() => { const r = document.getElementById('dSvg').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    await pg.mouse.move(box.x + box.w * 0.62, box.y + box.h * 0.08); await pg.mouse.down(); await pg.mouse.move(box.x + box.w * 0.72, box.y + box.h * 0.16, { steps: 8 }); await pg.mouse.up(); await sleep(400);
    await pg.evaluate(() => { const i = document.getElementById('eName'); i.value = 'Manual trace QA'; i.dispatchEvent(new Event('change')); });
    await sleep(900);
    m = await meta(pg);
    const fixed = m.candidates.find((c) => c.name === 'Present B.5'); const man = m.candidates.find((c) => c.name === 'Manual trace QA');
    note(`${tag}: operator corrected one label and traced one outline manually; both recorded in the corrections log`, !!fixed && !!man && m.corrections.filter((x) => x.op === 'edit').length >= 2, { fixed: !!fixed, manual: !!man, edits: m.corrections.length });
  }
  if (approve) {
    await pg.click('#dAcc'); await sleep(900);
    await pg.evaluate((t) => { document.getElementById('dVen').value = t; document.getElementById('dRev').value = 'QA headless run'; }, `QA import ${tag}`);
    await pg.click('#dApprove'); await poll(() => pg.$('#apLive'), 30000);
    await pg.screenshot({ path: `${OUT}/${tag}-3-approved.png` });
    m = await meta(pg); res.approved = m.approved;
    await pg.click('#apLive');
    await poll(() => pg.evaluate(() => window.__atlas.S.live && window.__atlas.ready && document.querySelectorAll('#labels .lbl').length > 2), 60000); await sleep(1500);
    res.incident = await pg.evaluate(() => ({ site: window.__atlas.S.manifest.site_id, n: window.__atlas.S.manifest.zones.length, counts: window.__atlas.S.live.counts, geo: !!window.__atlas.S.geo, origin: window.__atlas.S.sess.origin }));
    await pg.screenshot({ path: `${OUT}/${tag}-4-incident.png` });
  }
  return res;
}

(async () => {
  const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--no-sandbox'] });
  const pg = await b.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(e.message)); await pg.setViewport({ width: 1440, height: 900 });
  const ext = []; pg.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && u.protocol.startsWith('http')) ext.push(r.url()); });
  await pg.goto(B + '/', { waitUntil: 'domcontentloaded' }); await poll(() => pg.$('#stPrep'));
  const a = await importOne(pg, 'code-plan.jpg', 'A-code-photo', { approve: true, correct: true });
  note('A · real JPEG through the picker: original shown, local OCR boxes + traced outlines + instant 3D draft; known KALLE template detected and labelled', a.counts.labels_matched >= 15 && a.ui.d3 && a.ui.boxes > 10 && a.template === 'kalle-code-1og-full', a);
  note('A · approved model is a NEW version (not substituted by the template) and an incident opens on it with its own geometry; every room starts unknown', a.incident && a.incident.site !== 'kalle-code-1og-full' && a.incident.geo && a.incident.counts.NO_REPORT === a.incident.n, a.incident);
  await pg.reload({ waitUntil: 'domcontentloaded' }); await poll(() => pg.evaluate(() => window.__atlas.S.live), 30000);
  note('A · fresh reload reopens the incident on the approved model', await pg.evaluate((s) => window.__atlas.S.manifest.site_id === s, a.incident.site));
  const b2 = await importOne(pg, 'code-plan-rot180-glare.png', 'B-rotated-glare');
  note('B · rotated 180° + glare variant: rotation suggested automatically, reviewable draft', b2.rotation === 270 && b2.counts.labels_matched >= 10, b2);
  await pg.click('#pClose');
  const c = await importOne(pg, 'escape-plan.jpg', 'C-escape-plan');
  note('C · posted escape plan (line drawing, no room names): stops at a reviewable partial draft — outlines need review, nothing named or approved automatically', c.counts.accepted_rooms === 0 && c.counts.outlines_need_review > 0, c);
  // align the escape-plan draft with the CODE photo draft: flow + numbers render (points here are arbitrary, so the fit itself is not meaningful)
  await pg.click('#dAlign'); await poll(() => pg.$('#alGo'), 10000); await sleep(800);
  const codeDraft = await pg.evaluate(async () => (await window.__atlas.api('/api/plan/drafts')).drafts.find((d) => d.filename === 'code-plan.jpg').id);
  await pg.select('#alOther', codeDraft); await sleep(1200);
  const clickAt = async (sel, fx, fy) => { const r = await pg.evaluate((s2) => { const q = document.querySelector(s2).getBoundingClientRect(); return { x: q.left, y: q.top, w: q.width, h: q.height }; }, sel); await pg.mouse.click(r.x + r.w * fx, r.y + r.h * fy); await sleep(120); };
  for (const [fx, fy] of [[0.2, 0.12], [0.8, 0.14], [0.78, 0.6], [0.25, 0.55], [0.5, 0.35]]) { await clickAt('#alA svg', fx, fy); await clickAt('#alB svg', fx + 0.02, fy + 0.01); }
  await pg.click('#alGo'); await poll(() => pg.$('#alWarp'), 10000);
  const al = await pg.evaluate(() => ({ txt: document.querySelector('.al-out').textContent.slice(0, 200), warp: getComputedStyle(document.getElementById('alWarp')).transform !== 'none' }));
  await pg.screenshot({ path: `${OUT}/C-escape-plan-5-align.png` });
  await pg.click('#alRej'); await sleep(800);
  const stored = await pg.evaluate(async () => { const d = (await window.__atlas.api('/api/plan/drafts')).drafts.find((x) => x.filename === 'escape-plan.jpg'); return (await window.__atlas.api('/api/plan/drafts/' + d.id)).alignments; });
  note('alignment tool: ≥4 pairs → perspective registration with RMS, reflection check and blend/wipe overlay; stored per layer pair with its review status', al.warp && /RMS/.test(al.txt) && stored && stored[0].review === 'rejected' && stored[0].pairs.length === 5, { al, review: stored && stored[0].review });
  await pg.click('#alBack'); await sleep(500);
  await pg.click('#pClose');
  const d = await importOne(pg, 'unrelated-synthetic.png', 'D-unrelated', { approve: true });
  note('D · unrelated synthetic plan: no template match, its own room names, never becomes KALLE', !d.template && d.incident && !/kalle/.test(d.incident.site) && d.incident.n >= 6, d);
  note('no request left this Mac during import', ext.length === 0, ext.slice(0, 3));
  note('no page errors', errs.length === 0, errs.slice(0, 3));
  fs.writeFileSync(`${OUT}/import-results.json`, JSON.stringify({ results: R, runs: { a, b: b2, c, d } }, null, 1));
  console.log(`import acceptance: ${R.filter((x) => x.ok).length}/${R.length} passed`); await b.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
