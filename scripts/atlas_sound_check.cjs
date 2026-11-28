// SWEEP · Atlas's own Share with responder → 3 · Update floor → 16 → Play sound (status only), as a separate case.
// Captures the exact waveform the button hands to Web Audio and decodes it offline with the same ggwave WASM the receiver uses.
// This is a digital loopback in headless Chrome: a physical speaker → iPhone microphone receipt is NOT established here.
//   CONSOLE_URL=http://127.0.0.1:18094 OUT=qa/sound node scripts/atlas_sound_check.cjs
const puppeteer = require(process.env.PUPPETEER || 'puppeteer-core');
const fs = require('fs'); const path = require('path');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18094', OUT = process.env.OUT || 'qa/sound';
const factory = require(path.resolve(__dirname, '../web/vendor/ggwave.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(fn, t = 60000) { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = await fn().catch(() => null); if (v) return v; await sleep(250); } return null; }
const R = []; const note = (k, ok, d) => { R.push({ k, ok: !!ok, d }); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 300) : '')); };
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await b.newPage(); await pg.setViewport({ width: 1440, height: 900 }); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  let lastTransfer = null; pg.on('response', async (res) => { if (/\/transfer$/.test(res.url()) && res.request().method() === 'POST') { try { lastTransfer = await res.json(); } catch { /* ignore */ } } });
  await pg.evaluateOnNewDocument(() => {                     // tap: keep a copy of every buffer that a source node starts
    window.__played = []; const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) { try { if (this.buffer) window.__played.push({ rate: this.buffer.sampleRate, data: Array.from(this.buffer.getChannelData(0)) }); } catch { /* ignore */ } return start.apply(this, a); };
  });
  await pg.goto(B + '/', { waitUntil: 'networkidle2' });
  await poll(() => pg.$('#stDrill')); await pg.click('#stDrill');
  await poll(() => pg.evaluate(() => window.__atlas && window.__atlas.S.live && window.__atlas.ready), 90000); await sleep(1200);
  const op = await pg.evaluate(() => window.__atlas.S.live.op_rev);
  await pg.click('#shareBtn'); await poll(() => pg.$('#mkData'), 15000); await sleep(400);
  await pg.click('#mkData'); await poll(() => pg.$('#sound'), 15000); await sleep(500);
  const g16 = await pg.$('#qData [data-v="groups"]'); if (g16) { await g16.click(); await sleep(300); }
  const shown = await pg.evaluate(() => ({ line: document.querySelector('#qData .qr-line').textContent, pressed: (document.querySelector('#qData [data-v="groups"]') || {}).ariaPressed, state: document.querySelector('#qData .sender-state').textContent }));
  note('3 · Update floor → 16 shows the compact 16-sector signed code at the current revision', /16 logical sectors/.test(shown.line) && new RegExp(`op ${op}\\b`).test(shown.line) && /112 chars/.test(shown.line), shown);
  await pg.screenshot({ path: `${OUT}/share-16-before-sound.png` });
  const shownPayload = lastTransfer && lastTransfer.groups && lastTransfer.groups.payload;
  const t0 = Date.now(); await pg.click('#sound');
  const playing = await poll(() => pg.evaluate(() => /sound playing/.test(document.querySelector('#qData .sender-state').textContent)), 4000);
  await pg.screenshot({ path: `${OUT}/share-16-sound-playing.png` });
  const done = await poll(() => pg.evaluate(() => /played once|sound failed/.test(document.querySelector('#qData .sender-state').textContent) && document.querySelector('#qData .sender-state').textContent), 30000);
  note('Play sound (status only): the sender shows “sound playing”, then “played once — receipt unknown” (never claims delivery)', !!playing && /played once — receipt unknown/.test(done || ''), { playing: !!playing, done, ms: Date.now() - t0 });
  await pg.screenshot({ path: `${OUT}/share-16-sound-done.png` });
  const played = await pg.evaluate(() => window.__played.filter((p) => p.data.length > 48000 * 0.5));
  note('exactly one ggwave waveform was handed to the speaker', played.length === 1, { buffers: played.length, seconds: played[0] && +(played[0].data.length / played[0].rate).toFixed(2) });
  // decode offline with the receiver's ggwave build
  let decoded = '';
  if (played[0]) {
    const g = await factory(); const p = g.getDefaultParameters(); p.sampleRateInp = played[0].rate; const rx = g.init(p);
    try { const wave = Float32Array.from(played[0].data); const pcm = new Float32Array(wave.length + 2 * played[0].rate); pcm.set(wave, played[0].rate);
      const bytes = new Int8Array(pcm.buffer); const chunk = 1024 * 4;
      for (let i = 0; i < bytes.length && !decoded; i += chunk) { const out = g.decode(rx, bytes.subarray(i, i + chunk)); if (out && out.length) decoded = new TextDecoder().decode(out); }
    } finally { g.free(rx); }
  }
    note('the captured waveform decodes (ggwave WASM, same build as the receiver) to exactly the signed 112-character frame shown in the 16-sector QR', decoded.length === 112 && decoded === shownPayload, { decodedLen: decoded.length, equal: decoded === shownPayload });
  note('no page errors', errs.length === 0, errs.slice(0, 3));
  fs.writeFileSync(`${OUT}/atlas-sound.json`, JSON.stringify({ at: new Date().toISOString(), op, results: R, decoded_prefix: decoded.slice(0, 24), note: 'digital loopback in headless Chrome; physical speaker → iPhone mic NOT RUN' }, null, 2));
  const pass = R.filter((r) => r.ok).length; console.log(`${pass}/${R.length} Atlas sound checks passed`);
  await b.close(); process.exit(pass === R.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
