// SWEEP · ▶ 60-second demo release gate (Stage 3). VISIBLE Chrome at real speed with the DEFAULT autoplay policy (HEADLESS=1 for CI).
// Two full real-time runs (60 s ± 2 after preparation); one uncut recording: video from the page screencast + an audio track rebuilt
// from the player's own source start/stop log and the exact media it played (labelled: reconstructed mix, not a microphone capture);
// pause/resume keeps position and silences; mute; sound blocked → Enable sound; reduced motion; Escape while preparing; cancel → relaunch;
// one spoken source at a time with ≥250 ms gaps; the original clip uncut; exit restores the caller (incident, selection, camera) and
// creates no operations there.   CONSOLE_URL=http://127.0.0.1:18294 OUT=qa/demo node scripts/demo_acceptance.cjs
const puppeteer = require('puppeteer-core'); const fs = require('fs'); const path = require('path'); const { execFileSync, spawnSync } = require('child_process');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18294', OUT = path.resolve(process.env.OUT || 'qa/demo');
const FF = '/opt/homebrew/bin/ffmpeg', FP = '/opt/homebrew/bin/ffprobe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(fn, t = 60000, every = 100) { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = await fn().catch(() => null); if (v) return v; await sleep(every); } return null; }
const R = []; const note = (k, ok, d) => { R.push({ k, ok: !!ok, d }); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 300) : '')); };
const J = async (m, u, b) => (await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined })).json();
fs.mkdirSync(OUT, { recursive: true });
function spoken(log) {                                   // intervals of audible spoken sources from the player's own log
  const iv = []; const open = {};
  for (const e of log) { if (e.ev === 'start') open[e.src] = e; if (e.ev === 'stop' && open[e.src]) { iv.push({ src: e.src, a: open[e.src].t, b: e.t, off: open[e.src].offset_s }); delete open[e.src]; } }
  for (const [src, e] of Object.entries(open)) iv.push({ src, a: e.t, b: null, off: e.offset_s });
  return iv.sort((x, y) => x.a - y.a);
}
(async () => {
  // the caller: an operator's own incident with one applied report and one pending report
  const U = (await J('POST', '/api/sessions', { preset: 'kalle-code-1og-full' })).session_uuid;
  const tok = (await J('POST', '/api/field/tokens', { session_uuid: U, role: 'warden', callsign: 'Op', ttl_s: 3600 })).token;
  for (const t of ['Houston A.14 is clear.', 'Smoke in Garden Main Entrance.']) await fetch(B + '/api/field/upload', { method: 'POST', headers: { 'X-Field-Token': tok, 'X-Idem-Key': require('crypto').randomUUID(), 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t }) });
  await poll(async () => (await J('GET', `/api/inbox?session_uuid=${U}&filter=all`)).items.every((i) => i.status !== 'RECEIVED'), 60000);
  const first = (await J('GET', `/api/inbox?session_uuid=${U}&filter=all`)).items.find((i) => /Houston/.test(i.transcript || ''));
  await J('POST', `/api/inbox/${first.id}/apply`, { expected_op_rev: (await J('GET', `/api/v10/state?session_uuid=${U}`)).op_rev, request_id: 'ap-op-0001' });
  const snap = async () => { const st = await J('GET', `/api/v10/state?session_uuid=${U}`); const ib = await J('GET', `/api/inbox?session_uuid=${U}&filter=all`);
    return JSON.stringify({ op: st.op_rev, counts: st.counts, zones: st.zones.map((z) => [z.inspection, z.door, z.smoke]), items: ib.items.map((i) => [i.id, i.status, i.proposal && i.proposal.status]).sort() }); };
  const before = await snap();
  const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: process.env.HEADLESS ? 'new' : false,
    defaultViewport: null, protocolTimeout: 600000, args: ['--no-sandbox', '--window-size=1440,980', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
    ignoreDefaultArgs: ['--mute-audio'] });          // default autoplay policy; an occluded visible window must keep rendering
  const pg = (await b.pages())[0] || await b.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.setViewport({ width: 1440, height: 900 });
  await pg.goto(`${B}/?session=${U}`, { waitUntil: 'domcontentloaded' });
  await poll(() => pg.evaluate(() => window.__atlas && window.__atlas.ready && window.__atlas.S.live), 60000);
  await pg.evaluate(() => { const S = window.__atlas.S; S.selRoom = S.manifest.zones.find((x) => /Jungle/.test(x.name)).slot; window.__atlas.ctx_render(); window.__atlas.scene && window.__atlas.scene.rotate(35); }); await sleep(800);
  const ctxOf = () => pg.evaluate(() => ({ sel: window.__atlas.S.selRoom, u: window.__atlas.S.u, view: window.__atlas.S.view, pose: window.__atlas.scene && JSON.stringify(window.__atlas.scene.pose()) }));
  const caller = await ctxOf();
  const btn = await pg.evaluate(() => { const r = document.getElementById('demoLaunch').getBoundingClientRect(); return { text: document.getElementById('demoLaunch').textContent, x: r.right, y: r.top }; });
  note('“▶ 60-second demo” at the upper right of an open incident', /60-second demo/.test(btn.text) && btn.x > 1300 && btn.y < 60, btn);
  // ---- Escape while preparing, then cancel → relaunch (nothing left behind)
  await pg.click('#demoLaunch'); await sleep(250);
  const prepVisible = await pg.evaluate(() => !!document.getElementById('demo') && (!!document.getElementById('dmCancel') || !!document.getElementById('dmExit')));
  await pg.keyboard.press('Escape'); await sleep(400);
  const goneEsc = await pg.evaluate(() => !document.getElementById('demo'));
  await pg.click('#demoLaunch'); await sleep(250); await pg.click((await pg.$('#dmCancel')) ? '#dmCancel' : '#dmExit'); await sleep(400);   // a warmed drill may already be playing
  const goneCancel = await pg.evaluate(() => !document.getElementById('demo'));
  await sleep(20000);                                                     // let the cancelled preparations finish in the background
  const lateCb = await pg.evaluate(() => !document.getElementById('demo') && (!window.__demo || window.__demo.destroyed) && !window.__demo.active);
  note('the start control responds at once; Escape and Cancel during preparation close it; late callbacks reopen nothing and play nothing', prepVisible && goneEsc && goneCancel && lateCb);
  // ---- run 1: one click, real speed, default autoplay policy, recorded
  const cdp = await pg.target().createCDPSession(); const frames = [];
  cdp.on('Page.screencastFrame', (f) => { frames.push({ t: Date.now() / 1000, data: f.data }); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  const tClick = Date.now(); await pg.click('#demoLaunch');
  await poll(() => pg.evaluate(() => window.__demo && window.__demo.playing), 150000, 20);
  const prepMs = Date.now() - tClick;
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1 }); const rec0 = Date.now() / 1000;
  const tAtRec0 = await pg.evaluate(() => window.__demo.t);                  // show time (ms) when the recording started
  for (const [s, name] of [[2000, 'entrance'], [14000, 'voice'], [23000, 'correction'], [30000, 'readback'], [39000, 'decision'], [47000, 'handoff'], [59000, 'final']]) {
    await poll(() => pg.evaluate((x) => window.__demo.t >= x, s), 70000, 40); await pg.screenshot({ path: `${OUT}/frame-${String(s / 1000).padStart(2, '0')}-${name}.png` });
  }
  await poll(() => pg.evaluate(() => !window.__demo.playing && window.__demo.t >= 60000), 15000, 50);
  await sleep(1200); await cdp.send('Page.stopScreencast'); const rec1 = Date.now() / 1000;
  const run1 = await pg.evaluate(() => ({ ms: Math.round(window.__demo.endedAt - window.__demo.startedAt), log: window.__demo.log, cues: window.__demo.cues, blocked: window.__demo.soundBlocked }));
  note('run 1: one click → drill prepared before the clock, then 60 s ± 2 at real speed', run1.ms >= 58000 && run1.ms <= 62000, { prepare_ms: prepMs, show_ms: run1.ms });
  const iv = spoken(run1.log); let overlap = false, gapOk = true;
  for (let i = 1; i < iv.length; i++) { if (iv[i - 1].b == null || iv[i - 1].b > iv[i].a) overlap = true; if (iv[i - 1].b != null && iv[i].a - iv[i - 1].b < 200) gapOk = false; }
  const voice = iv.find((x) => x.src === 'voice'); const clip = (run1.cues || []).find((c) => c.src === 'voice');
  const voiceUncut = voice && clip && voice.off < 0.05 && voice.b - voice.a >= clip.dur_s * 1000 - 120;
  note('sound: one spoken source at a time, gaps ≥ 200 ms measured (250 ms planned), the original clip plays from its first word to its end, sound not blocked after the click',
    !overlap && gapOk && voiceUncut && !run1.blocked, { sources: iv.map((x) => `${x.src}@${x.a}-${x.b}`), clip_s: clip && clip.dur_s, dropped: (run1.cues || []).filter((c) => c.dropped).map((c) => c.src) });
  const ev = await pg.evaluate(() => window.__demo.ev);
  note('evidence from a real drill: entrance identity, door-label room source, local Whisper, Qwen proposal, read-back Yes, Bravo 0 changes, op change, verifier OK, separate incident',
    ev.entrance.token === 'withheld' && /door label/.test(ev.location.source) && ev.voice.engine === 'mlx_whisper' && /locked/i.test(ev.proposal.quote) && ev.readback.answer === 'yes' && ev.blanket.items === 0 && ev.approval.op_after > ev.approval.op_before && ev.signed.verify.ok && ev.session_uuid !== U,
    { asr: ev.voice.engine, s: ev.voice.latency_s, model: ev.proposal.engine, quote: ev.proposal.quote, rb: ev.readback.text, op: [ev.approval.op_before, ev.approval.op_after] });
  // recording: constant 30 fps video + audio rebuilt from the sources the player actually started, at their logged show times
  const dir = path.join(OUT, 'frames'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
  const n = Math.ceil((rec1 - rec0) * 30); let j = -1, w = -1, lastFile = null;
  for (let k = 0; k < n; k++) { const t = rec0 + k / 30; while (j + 1 < frames.length && frames[j + 1].t <= t) j++; const fn = path.join(dir, `f${String(k).padStart(6, '0')}.jpg`); if (j < 0) { fs.writeFileSync(fn, Buffer.from(frames[0].data, 'base64')); continue; } if (j !== w) { fs.writeFileSync(fn, Buffer.from(frames[j].data, 'base64')); w = j; lastFile = fn; } else fs.linkSync(lastFile, fn); }
  const media = {}; const narr = (ev.narration && ev.narration.lines) || {};
  const mdir = path.join(OUT, 'media'); fs.mkdirSync(mdir, { recursive: true });
  const fetchTo = async (url, f) => {                                  // only this console's own /api/ media, no redirects
    const target = new URL(url, B), base = new URL(B);
    if (target.origin !== base.origin || !target.pathname.startsWith('/api/') || target.username || target.password) throw new Error(`refusing media URL ${url}`);
    const r = await fetch(target.href, { redirect: 'error' }); if (!r.ok) throw new Error(`${target.pathname} → HTTP ${r.status}`);
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); return f;
  };
  media.voice = await fetchTo(ev.voice.audio_url, path.join(mdir, 'voice.wav'));
  for (const [k, v] of Object.entries(narr)) media['n-' + k] = await fetchTo(v.url, path.join(mdir, `n-${k}.wav`));
  const inputs = [], filters = []; let idx = 0;
  for (const x of iv) {
    if (!media[x.src]) continue;
    const rel = x.a - tAtRec0; const skip = Math.max(0, -rel) / 1000; const delay = Math.max(0, Math.round(rel));
    const dur = ((x.b ?? 60000) - x.a) / 1000 - skip; if (dur <= 0) continue;
    inputs.push('-i', media[x.src]);
    filters.push(`[${idx + 1}:a]atrim=start=${(x.off + skip).toFixed(3)}:duration=${dur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,adelay=${delay}|${delay}[a${idx}]`); idx++;
  }
  const mixed = path.join(OUT, 'demo-60s-uncut.mp4');
  execFileSync(FF, ['-y', '-loglevel', 'error', '-framerate', '30', '-i', path.join(dir, 'f%06d.jpg'), ...inputs, '-filter_complex', `${filters.join(';')};${Array.from({ length: idx }, (_, i) => `[a${i}]`).join('')}amix=inputs=${idx}:normalize=0,apad[aout]`,
    '-map', '0:v', '-map', '[aout]', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', mixed]);
  fs.rmSync(dir, { recursive: true, force: true });
  const streams = execFileSync(FP, ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', mixed]).toString().trim().split('\n');
  const vdur = +execFileSync(FP, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mixed]).toString().trim();
  // audible check of the clip window in the exported mix: mean volume while Alpha speaks vs a silent span before it
  const vv = (a, d) => { const o = spawnSync(FF, ['-hide_banner', '-ss', String(a), '-t', String(d), '-i', mixed, '-af', 'volumedetect', '-vn', '-f', 'null', '-']).stderr.toString(); const m = o.match(/mean_volume: (-?[\d.]+) dB/); return m ? +m[1] : null; };
  const vClip = voice ? vv((voice.a - tAtRec0) / 1000 + 0.2, 4) : null, vGap = vv((11000 - tAtRec0) / 1000, 0.8);
  note('uncut recording with video AND audio streams; the clip window is audible in the exported mix (rebuilt from the player log + played media, not a microphone capture)',
    streams.includes('video') && streams.includes('audio') && vdur >= 59 && vClip != null && vClip > -45 && (vGap == null || vGap < vClip - 15), { file: mixed, seconds: vdur, streams, clip_dB: vClip, gap_dB: vGap });
  // ---- run 2: Restart at real speed with pause/resume, mute, captions
  await pg.click('#dmReplay'); await poll(() => pg.evaluate(() => window.__demo.playing && window.__demo.t < 2000), 5000, 30);
  await poll(() => pg.evaluate(() => window.__demo.t >= 13500), 20000, 30);
  await pg.click('#dmPause'); const tp = await pg.evaluate(() => window.__demo.t); await sleep(2000);
  const paused = await pg.evaluate(() => ({ t: window.__demo.t, silent: Object.values(window.__demo.audio).every((a) => a.el.paused), active: !!window.__demo.active }));
  await pg.click('#dmPause'); await sleep(500);
  const resumed = await pg.evaluate(() => ({ t: window.__demo.t, src: window.__demo.active && window.__demo.active.key, pos: window.__demo.active && +window.__demo.active.el.currentTime.toFixed(2) }));
  note('pause holds the clock and silences everything; resume continues from the same moment (the clip resumes where it stopped)', paused.t === tp && paused.silent && !paused.active && resumed.t > tp && resumed.src === 'voice' && resumed.pos > 1, { tp, paused, resumed });
  await pg.click('#dmMute'); await sleep(200); const muted = await pg.evaluate(() => Object.values(window.__demo.audio).every((a) => a.el.muted)); await pg.click('#dmMute');
  await pg.click('#dmCc'); const ccOff = await pg.evaluate(() => document.getElementById('dmCap').hidden); await pg.click('#dmCc');
  note('mute silences voice and narration; captions can be hidden and shown', muted && ccOff);
  await poll(() => pg.evaluate(() => !window.__demo.playing && window.__demo.t >= 60000), 70000, 100);
  const run2 = await pg.evaluate(() => Math.round(window.__demo.endedAt - window.__demo.startedAt));
  note('run 2: second real-time playback ends on the final screen (wall time includes the 2 s pause)', run2 >= 60000 && run2 <= 64500 && await pg.evaluate(() => !document.getElementById('dmEnd').hidden), { wall_ms: run2 });
  // ---- exit from several chapters restores the caller; no trailing audio
  const exits = [];
  for (const at of [3000, 13000, 28000, 38000, 48000]) {
    await pg.click('#dmReplay'); await poll(() => pg.evaluate((x) => window.__demo.t >= x, at), 60000, 30);
    await pg.keyboard.press('Escape'); await sleep(400);
    const st = await ctxOf(); const silent = await pg.evaluate(() => [...document.querySelectorAll('audio')].every((a) => a.paused) && (!window.__demo || window.__demo.destroyed));
    exits.push({ at, ok: st.sel === caller.sel && st.u === caller.u && st.pose === caller.pose && st.view === caller.view && silent });
    if (at !== 48000) { await pg.click('#demoLaunch'); await poll(() => pg.evaluate(() => window.__demo && window.__demo.playing), 60000, 50); }
  }
  note('Exit/Escape at every chapter returns to the same incident, selection, view and camera, with no trailing audio', exits.every((x) => x.ok), exits);
  // ---- sound blocked → visible Enable sound (a fresh page; playback started without a user gesture)
  const b2 = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: process.env.HEADLESS ? 'new' : false, protocolTimeout: 600000,
    args: ['--no-sandbox', '--autoplay-policy=document-user-activation-required', '--disable-backgrounding-occluded-windows'], ignoreDefaultArgs: ['--mute-audio'] });   // Chrome's standard rule, stated explicitly
  const p2 = await b2.newPage(); await p2.setViewport({ width: 1280, height: 720 });
  await p2.goto(`${B}/?screen=start&demo=1`, { waitUntil: 'networkidle2' });   // the deep link opens the demo with no user gesture at all
  await sleep(4000);                       // no page evaluation before the first cue: puppeteer evaluations count as user gestures
  const blocked = await p2.evaluate(() => ({ flag: window.__demo.soundBlocked, btn: !!document.getElementById('dmEnable') }));
  if (blocked.btn) { await p2.click('#dmEnable'); await sleep(600); }
  const after = await p2.evaluate(() => ({ btn: !!document.getElementById('dmEnable'), log: window.__demo.log.filter((e) => /blocked|enabled/.test(e.ev)).map((e) => e.ev) }));
  note('without a user gesture the browser blocks sound → “Enable sound” appears and a click enables it', blocked.flag && blocked.btn && !after.btn && after.log.includes('sound-enabled'), { blocked, after });
  await p2.keyboard.press('Escape'); await b2.close();
  // ---- reduced motion
  await pg.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await pg.click('#demoLaunch'); await poll(() => pg.evaluate(() => window.__demo && window.__demo.playing), 60000, 50);
  await poll(() => pg.evaluate(() => window.__demo.t >= 2500), 10000, 50);
  const rm = await pg.evaluate(() => getComputedStyle(document.getElementById('dmEntry')).transform);
  await pg.screenshot({ path: `${OUT}/reduced-motion.png` }); await pg.keyboard.press('Escape'); await pg.emulateMediaFeatures([]);
  note('reduced motion: no zoom, crossfade only', rm === 'none' || rm === 'matrix(1, 0, 0, 1, 0, 0)', { transform: rm });
  await sleep(1200);
  note('the caller’s incident is identical after every show (revision, reports, room facts, counts)', before === await snap());
  note('no page errors', errs.length === 0, errs.slice(0, 3));
  fs.writeFileSync(path.join(OUT, 'demo-acceptance.json'), JSON.stringify({ at: new Date().toISOString(), results: R, prepare_ms: prepMs, run1_ms: run1.ms, run2_wall_ms: run2, cues: run1.cues, spoken: iv, recording: mixed,
    audio_note: 'audio track rebuilt from the player source log and the exact media files it played; not a microphone capture; a human listening check on Mac and iPhone is separate', visible: !process.env.HEADLESS, evidence: ev }, null, 2));
  const pass = R.filter((r) => r.ok).length; console.log(`${pass}/${R.length} demo checks passed`);
  await b.close(); process.exit(pass === R.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
