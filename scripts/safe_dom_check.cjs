// Browser check of web/js/safe-dom.js on a real page: executable markup, event handlers, dangerous URLs, srcdoc, foreignObject
// and external resources are removed; legitimate HTML tables, forms, same-origin frames and SVG geometry/QR paths survive.
//   CONSOLE_URL=http://127.0.0.1:18294 node scripts/safe_dom_check.cjs
const puppeteer = require('puppeteer-core');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18294';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const pg = await b.newPage(); const external = []; const dialogs = [];
  pg.on('request', (r) => { if (!r.url().startsWith(B) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) external.push(r.url()); });
  pg.on('dialog', async (d) => { dialogs.push(d.message()); await d.dismiss(); });
  await pg.goto(B + '/?screen=start', { waitUntil: 'domcontentloaded' });
  await pg.waitForFunction(() => typeof safeFill === 'function' && !!window.SweepDOM, { timeout: 45000 });
  const r = await pg.evaluate(async () => {
    const host = document.createElement('div'); document.body.append(host);
    const evil = '<img src="https://evil.invalid/p.png" onerror="alert(1)"><a href="javascript:alert(2)">x</a><iframe srcdoc="<script>alert(3)</script>"></iframe>'
      + '<iframe src="https://evil.invalid/"></iframe><script>alert(4)</script><svg><foreignObject><img src=x onerror=alert(5)></foreignObject><image href="https://evil.invalid/i.png"/></svg>'
      + '<div style="background:url(https://evil.invalid/b.png)" onclick="alert(6)" data-ok="1" aria-label="kept">t</div><form action="https://evil.invalid/"><button formaction="javascript:alert(7)">b</button></form>';
    safeFill(host, evil);
    await new Promise((res) => setTimeout(res, 600));
    const html = host.innerHTML;
    const good = document.createElement('div'); document.body.append(good);
    safeFill(good, '<table><tbody><tr><td colspan="2">a</td></tr></tbody></table><select><option value="1" selected>o</option></select><iframe src="/?screen=start" title="sim"></iframe><a href="/atlas/evidence.html#compliance">e</a>');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); document.body.append(svg);
    safeFill(svg, '<path d="M0 0h4v4z" fill="#000"/><rect x="1" y="1" width="2" height="2"/><text x="1" y="2">A &amp; B</text>');
    return { html, tr: good.querySelectorAll('tbody tr td[colspan="2"]').length, opt: good.querySelector('option[selected]')?.value, frame: good.querySelector('iframe')?.getAttribute('src'),
      link: good.querySelector('a')?.getAttribute('href'), svgNs: svg.querySelector('path')?.namespaceURI, svgD: svg.querySelector('path')?.getAttribute('d'), svgText: svg.querySelector('text')?.textContent,
      bbox: svg.querySelector('rect')?.getBBox().width,
      api: ['/api/tts/a.wav', 'https://evil.invalid/api/x', '//evil.invalid/api/x', location.protocol + '//u:p@' + location.host + '/api/x', '/atlas/app.js', 'javascript:alert(1)', '/api/../etc']
        .map((x) => { try { return SweepDOM.apiPath(x); } catch { return null; } }) };
  });
  const checks = [
    ['no script, handler, javascript:, srcdoc, foreignObject', !/script|onerror|onclick|javascript:|srcdoc|foreignobject/i.test(r.html)],
    ['no external resource attribute left', !/evil\.invalid/.test(r.html)],
    ['no dialog and no external request', dialogs.length === 0 && external.length === 0],
    ['aria-* and data-* kept', /aria-label="kept"/.test(r.html) && /data-ok="1"/.test(r.html)],
    ['table rows, select options, same-origin frame and link survive', r.tr === 1 && r.opt === '1' && r.frame === '/?screen=start' && r.link === '/atlas/evidence.html#compliance'],
    ['audio/API URLs: same-origin /api/ only; external, credentials, other paths and javascript: blocked', JSON.stringify(r.api) === JSON.stringify(['/api/tts/a.wav', null, null, null, null, null, null])],
    ['SVG children in the SVG namespace with geometry and entities intact', r.svgNs === 'http://www.w3.org/2000/svg' && r.svgD === 'M0 0h4v4z' && r.svgText === 'A & B' && r.bbox === 2],
  ];
  checks.forEach(([k, ok]) => console.log((ok ? 'PASS ' : 'FAIL ') + k));
  console.log(`${checks.filter((c) => c[1]).length}/${checks.length} safe-dom checks passed`, JSON.stringify({ external, dialogs }));
  await b.close(); process.exit(checks.every((c) => c[1]) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
