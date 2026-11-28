// SWEEP · Prepare-a-building editor: a real boundary edit moves the matching 3D wall (and nothing else), survives Undo/Redo,
// orbit and reopening. Optionally records one continuous clip (REC=1) via the Chrome screencast; the round cursor dot in the
// clip is an injected overlay that marks where the scripted mouse is.
//   CONSOLE_URL=http://127.0.0.1:18094 OUT=qa/editor IMG=/path/04-code-room-names.jpg REC=1 node scripts/editor_acceptance.cjs
const puppeteer = require(process.env.PUPPETEER || 'puppeteer-core');
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18094', OUT = process.env.OUT || 'qa/editor', IMG = process.env.IMG;
const W = +(process.env.W || 1440), H = +(process.env.H || 900);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(fn, t = 60000) { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = await fn().catch(() => null); if (v) return v; await sleep(250); } return null; }
fs.mkdirSync(OUT, { recursive: true });
const R = []; const note = (k, ok, d) => { R.push({ k, ok: !!ok, d }); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 300) : '')); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

(async () => {
  const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const pg = await b.newPage(); await pg.setViewport({ width: W, height: H });
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  // ---- optional continuous recording
  let frames = [], cdp = null; const fdir = path.join(OUT, 'frames');
  async function startRec() {
    fs.rmSync(fdir, { recursive: true, force: true }); fs.mkdirSync(fdir, { recursive: true });
    cdp = await pg.target().createCDPSession();
    cdp.on('Page.screencastFrame', async (f) => { frames.push({ t: f.metadata.timestamp, data: f.data }); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
  }
  async function stopRec(name) {
    await cdp.send('Page.stopScreencast'); await sleep(300);
    if (frames.length < 2) return null;
    // hold each frame for its real duration (concat demuxer), so the clip plays in real time
    const list = []; frames.forEach((f, i) => { const fn = path.join(fdir, `f${String(i).padStart(5, '0')}.jpg`); fs.writeFileSync(fn, Buffer.from(f.data, 'base64')); const dur = i + 1 < frames.length ? Math.max(0.001, frames[i + 1].t - f.t) : 0.5; list.push(`file '${path.resolve(fn)}'\nduration ${dur.toFixed(4)}`); });
    list.push(`file '${path.resolve(path.join(fdir, `f${String(frames.length - 1).padStart(5, '0')}.jpg`))}'`);
    fs.writeFileSync(path.join(fdir, 'list.txt'), list.join('\n'));
    const mp4 = path.join(OUT, name);
    execFileSync('/opt/homebrew/bin/ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(fdir, 'list.txt'), '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
    const dur = frames[frames.length - 1].t - frames[0].t; fs.rmSync(fdir, { recursive: true, force: true });
    return { mp4, seconds: +dur.toFixed(1), frames: frames.length };
  }
  const cursor = () => pg.evaluate(() => { if (document.getElementById('qaCursor')) return; const d = document.createElement('div'); d.id = 'qaCursor'; d.style.cssText = 'position:fixed;z-index:99999;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:#c8123155;border:2px solid #c81231;pointer-events:none;left:-40px;top:-40px;transition:transform .08s'; document.body.append(d);
    addEventListener('pointermove', (e) => { d.style.left = e.clientX + 'px'; d.style.top = e.clientY + 'px'; }, true); addEventListener('pointerdown', () => { d.style.transform = 'scale(.7)'; }, true); addEventListener('pointerup', () => { d.style.transform = ''; }, true); });
  const glide = async (x0, y0, x1, y1, steps = 30, hold = 16) => { for (let i = 1; i <= steps; i++) { await pg.mouse.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); await sleep(hold); } };

  await pg.goto(B + '/', { waitUntil: 'networkidle2' });
  await poll(() => pg.$('#stPrep')); await pg.click('#stPrep');
  const inp = await poll(() => pg.$('#pFile')); const t0 = Date.now(); await inp.uploadFile(IMG);
  await poll(() => pg.$('#cGo'), 120000); await pg.click('#cGo');
  await poll(() => pg.evaluate(() => window.__prep3d && window.__prep.d && window.__prep.d.status === 'draft'), 240000);
  note('real photo opens as an editable draft with drawing and 3D side by side', await pg.evaluate(() => { const a = document.querySelector('.ed-drawing').getBoundingClientRect(), m = document.querySelector('.ed-model').getBoundingClientRect(); return a.width > 300 && m.width > 300 && Math.abs(a.top - m.top) < 2 && !!document.querySelector('#d3 canvas'); }), { ms: Date.now() - t0 });
  await sleep(1200);
  await cursor();
  if (process.env.REC) await startRec();
  await sleep(700);

  // 1 · select a real room (Babylon) in the drawing list → both views share it
  const sel = await pg.evaluate(() => { const c = window.__prep.d.candidates.find((x) => /babylon/i.test(x.name || '')); return c && c.id; });
  const pos = await pg.evaluate((id) => { const r = document.querySelector(`#dSvg [data-c="${id}"]`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
  await glide(W * 0.2, H * 0.5, pos.x, pos.y, 25); await pg.mouse.down(); await sleep(60); await pg.mouse.up(); await sleep(900);
  const st1 = await pg.evaluate(() => ({ sel: window.__prep.sel, sel3d: window.__prep3d.selected, panel: document.querySelector('.ed-name').textContent, tag: !document.getElementById('d3Tag').hidden }));
  note('clicking the Babylon outline selects it in the drawing, the 3D model and the room panel', st1.sel === sel && st1.sel3d === sel && /Babylon/.test(st1.panel) && st1.tag, st1);

  // 2 · drag one boundary point; the matching 3D wall follows; neighbours and the camera stay
  const before = await pg.evaluate((id) => { const s = window.__prep3d; const others = {}; for (const c of window.__prep.d.candidates) if (c.id !== id && s.groups.has(c.id)) others[c.id] = s.walls(c.id); return { walls: s.walls(id), others, pose: s.pose(), poly: window.__prep.d.candidates.find((c) => c.id === id).poly.map((q) => [...q]) }; }, sel);
  const vx = await pg.evaluate(() => { const vs = [...document.querySelectorAll('#dSvg .vx')]; const r = vs.map((v) => v.getBoundingClientRect()); const i = r.reduce((best, q, j) => (q.left + q.top > r[best].left + r[best].top ? j : best), 0); return { i: +vs[i].dataset.i, x: r[i].left + r[i].width / 2, y: r[i].top + r[i].height / 2 }; });
  await glide(pos.x, pos.y, vx.x, vx.y, 15); await sleep(250);
  await pg.mouse.down(); await glide(vx.x, vx.y, vx.x + 34, vx.y + 26, 40, 22); await sleep(200); await pg.mouse.up(); await sleep(1200);
  const after = await pg.evaluate((id) => { const s = window.__prep3d; const others = {}; for (const c of window.__prep.d.candidates) if (c.id !== id && s.groups.has(c.id)) others[c.id] = s.walls(c.id); return { walls: s.walls(id), others, pose: s.pose(), poly: window.__prep.d.candidates.find((c) => c.id === id).poly, undo: window.__prep.undo.length }; }, sel);
  const movedWalls = after.walls.filter((w) => !before.walls.some((v) => same(v, w))).length;
  const othersSame = Object.keys(before.others).every((k) => same(before.others[k], after.others[k]));
  note('dragging one boundary point moves the matching 3D walls of that room only', movedWalls >= 1 && movedWalls <= 2 && othersSame, { movedWalls, rooms: Object.keys(before.others).length, othersSame });
  note('camera pose is unchanged by the edit', same(before.pose, after.pose));
  const expected = await pg.evaluate(([id, i]) => window.__prep3d.toPlan(window.__prep.d.candidates.find((c) => c.id === id).poly[i]), [sel, vx.i]);
  note('the moved 3D wall ends exactly at the edited drawing point (plan units)', after.walls.some((w) => w.some((p) => Math.abs(p[0] - expected[0]) < 0.01 && Math.abs(p[1] - expected[1]) < 0.01)), { expected });
  await poll(() => pg.evaluate(() => /Saved/.test(document.getElementById('dSaveSt').textContent)), 8000);
  const saved = await pg.evaluate(async (id) => (await window.__atlas.api('/api/plan/drafts/' + window.__prep.d.id)).candidates.find((c) => c.id === id).poly, sel);
  note('the edit is saved on the Mac draft', same(saved, after.poly), { saved: saved.length });
  await pg.screenshot({ path: `${OUT}/edit-1-after-drag.png` });

  // 3 · Undo restores the first shape (drawing + 3D), Redo reapplies it
  const undoBtn = await pg.evaluate(() => { const r = document.getElementById('dUndo').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await glide(vx.x + 34, vx.y + 26, undoBtn.x, undoBtn.y, 25); await pg.mouse.down(); await pg.mouse.up(); await sleep(1100);
  const u = await pg.evaluate((id) => ({ walls: window.__prep3d.walls(id), poly: window.__prep.d.candidates.find((c) => c.id === id).poly }), sel);
  note('Undo restores the original boundary in the drawing and the 3D walls', same(u.poly, before.poly) && same(u.walls, before.walls));
  await pg.screenshot({ path: `${OUT}/edit-2-undo.png` });
  const redoBtn = await pg.evaluate(() => { const r = document.getElementById('dRedo').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await glide(undoBtn.x, undoBtn.y, redoBtn.x, redoBtn.y, 10); await pg.mouse.down(); await pg.mouse.up(); await sleep(1100);
  const rd = await pg.evaluate((id) => ({ walls: window.__prep3d.walls(id), poly: window.__prep.d.candidates.find((c) => c.id === id).poly }), sel);
  note('Redo reapplies the edit', same(rd.poly, after.poly) && same(rd.walls, after.walls));

  // 4 · orbit the corrected model: horizontal drag = azimuth, vertical = elevation
  const cv = await pg.evaluate(() => { const r = document.querySelector('#d3 canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const o0 = await pg.evaluate(() => ({ az: window.__prep3d.azimuthDeg(), el: window.__prep3d.elevationDeg() }));
  await glide(redoBtn.x, redoBtn.y, cv.x - 60, cv.y + 40, 20);
  await pg.mouse.down(); await glide(cv.x - 60, cv.y + 40, cv.x + 170, cv.y + 40, 60, 20); await glide(cv.x + 170, cv.y + 40, cv.x + 170, cv.y + 15, 20, 22); await pg.mouse.up(); await sleep(900);
  const o1 = await pg.evaluate(() => ({ az: window.__prep3d.azimuthDeg(), el: window.__prep3d.elevationDeg() }));
  note('mouse drag over the model orbits it (azimuth and elevation change)', Math.abs(o1.az - o0.az) > 20 && Math.abs(o1.el - o0.el) > 4, { o0, o1 });
  const keepSel = await pg.evaluate(() => window.__prep.sel);
  note('orbiting keeps the selected room', keepSel === sel);
  await sleep(600); await pg.screenshot({ path: `${OUT}/edit-3-orbited.png` });

  // 5 · reopen the saved draft from the drafts list: the edited boundary and its wall are back
  const back = await pg.evaluate(() => { const r = document.querySelector('[data-back-drafts]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await glide(cv.x + 170, cv.y + 15, back.x, back.y, 25); await pg.mouse.down(); await pg.mouse.up();
  await poll(() => pg.$('[data-d]'), 15000); await sleep(900);
  const did = await pg.evaluate(() => window.__prep.last && window.__prep.last.id);
  const row = await pg.evaluate((id) => { const r = document.querySelector(`[data-d="${id}"]`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, did);
  await glide(back.x, back.y, row.x, row.y, 25); await sleep(300); await pg.mouse.down(); await pg.mouse.up();
  await poll(() => pg.evaluate(() => window.__prep.step === 'draft' && window.__prep3d && window.__prep3d.groups.size > 3), 20000); await sleep(800);
  await pg.evaluate((id) => document.querySelector(`[data-row="${id}"]`).click(), sel); await sleep(1000);
  const re = await pg.evaluate((id) => ({ poly: window.__prep.d.candidates.find((c) => c.id === id).poly, walls: window.__prep3d.walls(id) }), sel);
  note('reopening the saved draft restores the edited boundary and the moved 3D wall', same(re.poly, after.poly) && same(re.walls, after.walls));
  await sleep(1200); await pg.screenshot({ path: `${OUT}/edit-4-reopened.png` });
  let rec = null; if (process.env.REC) rec = await stopRec(process.env.REC_NAME || 'editor-boundary-edit.mp4');
  if (rec) note('continuous editor clip recorded', rec.seconds >= 10, rec);
  note('no page errors', errors.length === 0, errors.slice(0, 3));
  fs.writeFileSync(`${OUT}/editor-acceptance.json`, JSON.stringify({ at: new Date().toISOString(), viewport: [W, H], room: sel, results: R, recording: rec }, null, 2));
  const pass = R.filter((r) => r.ok).length; console.log(`${pass}/${R.length} editor checks passed`);
  await b.close(); process.exit(pass === R.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
