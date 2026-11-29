// Partner popovers (hover, keyboard, touch, language), Compliance routing with the current incident, sapphire surfaces in Apple 3D.
//   CONSOLE_URL=http://127.0.0.1:18294 node scripts/popover_compliance_check.cjs
const puppeteer = require('puppeteer-core');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18294';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const U = (await (await fetch(B + '/api/sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ preset: 'kalle-code-1og-full' }) })).json()).session_uuid;
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const R = []; const note = (k, ok, d) => { R.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d) : '')); };
  const pg = await b.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.setViewport({ width: 1440, height: 900 });
  await pg.evaluateOnNewDocument(() => { localStorage.setItem('sweep.atlas.world', 'apple'); localStorage.setItem('sweep.atlas.lang', 'en'); });
  await pg.goto(`${B}/?session=${U}`, { waitUntil: 'domcontentloaded' });
  await pg.waitForSelector('.info-tip[data-tip-for="#toolRadio"]', { timeout: 45000 }); await sleep(500);
  const sel = '.info-tip[data-tip-for="#toolRadio"]';
  await pg.hover(sel); await sleep(700);
  const h1 = await pg.evaluate(() => { const p = document.getElementById('infoPop'); return p && !p.hidden ? { strip: p.querySelector('.ip-strip')?.textContent, status: p.querySelector('.ip-status')?.textContent } : null; });
  note('hover opens the Gradium popover with a measured status', !!h1 && /Gradium · Phonon 31M/.test(h1.strip) && /^[●○]/.test(h1.status), h1);
  await pg.hover('#toolRadio'); await sleep(400);
  note('whole radio control opens its live partner telemetry', await pg.evaluate(() => !document.getElementById('infoPop').hidden && /Gradium/.test(document.querySelector('#infoPop .ip-strip')?.textContent || '')));
  await pg.focus(sel); await sleep(300);
  note('focus after hover keeps it open (idempotent)', await pg.evaluate(() => !document.getElementById('infoPop').hidden));
  await pg.evaluate(() => { document.documentElement.lang = 'de'; }); await sleep(400);
  note('language change updates the open popover in German', /Gradium · Phonon 31M, lokale/.test(await pg.evaluate(() => document.querySelector('#infoPop .ip-strip').textContent)));
  await pg.evaluate(() => { document.documentElement.lang = 'en'; });
  await pg.keyboard.press('Escape'); await sleep(200);
  note('Escape closes', await pg.evaluate(() => document.getElementById('infoPop').hidden));
  const st = await pg.evaluate(async () => { const b = document.querySelector('.info-tip[data-tip-for="#toolAI"]'); b.dispatchEvent(new MouseEvent('mouseenter')); await new Promise((r) => setTimeout(r, 800)); return document.querySelector('#infoPop .ip-status')?.className + '|' + document.querySelector('#infoPop .ip-status')?.textContent; });
  const served = ((await (await fetch(B + '/api/health')).json()).Qwen || {}).detail || '';
  note('Distil status matches the model actually served (active only for the Distil LoRA)', /distil/i.test(served) ? (/ok/.test(st) && /Distil/.test(st)) : (/pending/.test(st) && /not (active|loaded)/.test(st)), { served, st });
  const ak = await pg.evaluate(async () => { const b = document.querySelector('.info-tip[data-tip-for="#netBadge"]'); b.dispatchEvent(new MouseEvent('mouseenter')); await new Promise((r) => setTimeout(r, 800)); return document.querySelector('#infoPop .ip-strip').textContent + '|' + document.querySelector('#infoPop .ip-status').className; });
  note('Aikido never claims "Verified" without a verified receipt', !/Verified/.test(ak.split('|')[0]) || /ok/.test(ak), ak);
  const dup = await pg.evaluate(() => { const keys = [...document.querySelectorAll('.info-tip')].map((b) => b.dataset.tipKey); return keys.length - new Set(keys).size + document.querySelectorAll('button .info-tip, a .info-tip').length; });
  note('no duplicate badges and none nested inside buttons/links', dup === 0, dup);
  const href = await pg.evaluate(() => document.getElementById('toolCompliance')?.href || '');
  note('console Compliance link carries the incident and language', href.includes('session=' + U) && /lang=en/.test(href) && href.endsWith('#compliance'), href);
  // touch: tap toggles
  const tp = await b.newPage(); await tp.emulate(puppeteer.KnownDevices['iPhone 13 Pro Max'] || { viewport: { width: 430, height: 932, isMobile: true, hasTouch: true }, userAgent: 'Mozilla/5.0 (iPhone)' });
  await tp.goto(`${B}/?session=${U}`, { waitUntil: 'domcontentloaded' });
  await tp.waitForSelector('.info-tip', { timeout: 45000 }); await sleep(500);
  const tapSel = await tp.evaluate(() => { const b = [...document.querySelectorAll('.info-tip')].find((x) => x.getClientRects().length); return b ? b.dataset.tipKey : null; });
  if (tapSel) { await tp.tap(`.info-tip[data-tip-key="${tapSel}"]`); await sleep(500); }
  note('tap opens a popover on a touch phone', !!tapSel && await tp.evaluate(() => !document.getElementById('infoPop').hidden), tapSel);
  await tp.close();
  // Apple 3D: start + prep + sheet surfaces stay sapphire
  await pg.goto(`${B}/?screen=start`, { waitUntil: 'domcontentloaded' });
  try { await pg.waitForFunction(() => document.querySelector('#stCompliance')?.getAttribute('href')?.includes('lang=en'), { timeout: 45000 }); }
  catch (e) { console.error('Start readiness failed', await pg.evaluate(() => ({url:location.href, lang:document.documentElement.lang, text:document.querySelector('#start')?.textContent?.slice(0,500), link:document.querySelector('#stCompliance')?.getAttribute('href')})), errs); await b.close(); throw e; } await sleep(500);
  const bg = await pg.evaluate(() => getComputedStyle(document.getElementById('start')).backgroundImage + '|' + getComputedStyle(document.querySelector('#start .start-brand')).color + '|' + document.body.dataset.world);
  note('Apple 3D start screen is sapphire with a white brand', /gradient/.test(bg) && /rgb\(255, 255, 255\)/.test(bg) && /apple/.test(bg), bg);
  const cl = await pg.evaluate(() => document.getElementById('stCompliance')?.getAttribute('href'));
  note('start screen has a Compliance link', /evidence\.html\?.*lang=en#compliance/.test(cl || ''), cl);
  await pg.waitForSelector('#startPartners button[data-partner="gemini"]');
  note('start screen exposes exactly five interactive partners', await pg.$$eval('#startPartners button', buttons => buttons.length === 5 && new Set(buttons.map(b=>b.dataset.partner)).size === 5));
  await pg.click('#startPartners [data-partner="gemini"]'); await sleep(500);
  note('Gemini model label never treats missing configuration as a model', await pg.evaluate(() => { const p=document.querySelector('#infoPop .ip-strip'); return p && /Google DeepMind/.test(p.textContent) && !/· no\b|API_KEY/.test(p.textContent); }));
  // evidence page: compliance section bound to the incident, scrolled, no silent substitution, popovers present
  const ev = await b.newPage(); await ev.setViewport({ width: 1440, height: 900 });
  await ev.goto(`${B}/atlas/evidence.html?session=${U}&lang=en#compliance`, { waitUntil: 'domcontentloaded' });
  await ev.waitForFunction(() => /SHA-256 [0-9a-f]{16}/.test(document.getElementById('svgDigest')?.textContent || ''), { timeout: 45000 }); await sleep(500);
  const c = await ev.evaluate(() => { const s = document.getElementById('compliance'); return s ? { title: s.querySelector('h2')?.textContent, rows: s.querySelectorAll('.tr:not(.th)').length, bound: s.textContent.includes(new URLSearchParams(location.search).get('session')), substituted: /no incident was passed/.test(s.textContent), inView: s.getBoundingClientRect().top < 300, digest: document.getElementById('svgDigest')?.textContent || '', badges: document.querySelectorAll('.info-tip').length } : null; });
  note('Compliance section: title, 5 rows, bound to this incident, scrolled into view, SVG digest of the revision', !!c && /Regulatory & Audit Readiness \(DE \/ EU\)/.test(c.title) && c.rows === 5 && c.bound && !c.substituted && c.inView && /SHA-256 [0-9a-f]{16}/.test(c.digest), c);
  const sourceLinks = await ev.$$eval('#compliance a.src', (links) => links.map((a) => a.href));
  note('Compliance source links retain their authored official external destinations', sourceLinks.length >= 5 && sourceLinks.every((href) => { const u = new URL(href); return u.protocol === 'https:' && ['www.gesetze-im-internet.de', 'www.baua.de', 'eur-lex.europa.eu'].includes(u.hostname); }), sourceLinks);
  const ev2 = await b.newPage(); await ev2.goto(`${B}/atlas/evidence.html?lang=de#compliance`, { waitUntil: 'domcontentloaded' });
  await ev2.waitForSelector('#compliance h2', { timeout: 45000 }); await sleep(500);
  note('without an incident the page says so (no silent substitution), in German', await ev2.evaluate(() => /Kein Vorfall übergeben|Kein Vorfall ausgewählt/.test(document.getElementById('compliance')?.textContent || '')));
  note('no page errors', errs.length === 0, errs.slice(0, 3));
  console.log(`${R.filter(Boolean).length}/${R.length} popover/compliance checks passed`);
  await b.close(); process.exit(R.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
