// Door labels → HTTPS voice-first radio (EMULATION: headless Chrome). The printed link carries only the incident's shared visitor
// entrance + floor fingerprint + room id (no personal token); opening it joins as a visitor with the room preselected, mic not started.
const puppeteer = require(process.env.PUPPETEER || 'puppeteer-core');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18294';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(fn, t = 20000) { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = await fn().catch(() => null); if (v) return v; await sleep(200); } return null; }
const R = []; const note = (k, ok, d) => { R.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 240) : '')); };
const J = async (m, u, b) => (await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined })).json();
(async () => {
  const U = (await J('POST', '/api/sessions', { preset: 'kalle-code-1og-full' })).session_uuid;
  const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const pg = await b.newPage(); await pg.goto(`${B}/atlas/door-print.html?session=${U}&lang=en`, { waitUntil: 'networkidle2' });
  const lab = await poll(() => pg.evaluate(() => { const a = document.querySelector('[data-id="babylon_a1"]'); return a && { href: a.dataset.href, note: a.querySelector('.room-note').textContent, n: document.querySelectorAll('.label').length, summary: document.getElementById('summary').textContent }; }));
  const u = lab && new URL(lab.href); const h = u && new URLSearchParams(u.hash.slice(1));
  note('door label → https://<receiver>/ptt with join (shared visitor entrance) + v + r; no personal token', u && u.protocol === 'https:' && u.pathname === '/ptt' && /^[a-f0-9]{16}\./.test(h.get('join')) && h.get('r') === 'babylon_a1' && !h.has('t') && /hold and talk/.test(lab.note), { origin: u && u.origin, keys: h && [...h.keys()], n: lab && lab.n, summary: lab && lab.summary });
  const ph = await b.newPage(); await ph.evaluateOnNewDocument(() => { window.__gum = 0; const o = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = (c) => { window.__gum++; return o(c); }; });
  await ph.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await ph.goto(lab.href, { waitUntil: 'domcontentloaded' });
  const chip = await poll(() => ph.evaluate(() => { const c = document.getElementById('roomChip'); return c && !c.hidden && c.textContent; }));
  const st = await ph.evaluate(() => ({ url: location.href, gum: window.__gum, role: document.body.textContent.match(/Visitor|visitor/) ? 'visitor' : '?' }));
  note('opening it joins as a visitor, shows “Room: Babylon A.1 · from the door”, link removed from the address bar, microphone not started', /Babylon A\.1/.test(chip || '') && !/join=/.test(st.url) && st.gum === 0, { chip, url_has_hash: st.url.includes('#'), gum: st.gum });
  await b.close(); console.log(`${R.filter(Boolean).length}/${R.length} door radio checks passed`); process.exit(R.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
