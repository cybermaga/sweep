// Headless audit of the interactive evidence workflow; no external AI calls.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18301';
const OUT = process.env.OUT || 'qa/evidence-workflow';
const R = [];
const check = (name, ok, detail) => { R.push({name,ok:!!ok,detail}); console.log(`${ok?'PASS':'FAIL'} ${name}`); };
(async()=>{
  fs.mkdirSync(OUT,{recursive:true});
  const list = await (await fetch(B+'/api/incidents')).json();
  const U = list.incidents.find(x=>x.origin==='simulation'||x.demo)?.session_uuid;
  if(!U) throw new Error('Prepare a synthetic drill on this isolated stand first.');
  const browser = await puppeteer.launch({headless:'new',executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-sandbox']});
  try {
    const p=await browser.newPage(); const errors=[]; p.on('pageerror',e=>errors.push(e.message));
    await p.setViewport({width:1440,height:900});
    await p.goto(`${B}/atlas/evidence.html?session=${U}&lang=en#compliance`,{waitUntil:'domcontentloaded'});
    await p.waitForSelector('#workflowDetail h4');
    check('compliance preserves five rows and visible deep link',await p.$eval('#compliance',e=>!e.hidden&&e.querySelectorAll('.comp .tr:not(.th)').length===5&&e.getBoundingClientRect().top<300));
    check('audit pack retains exact legal heading and five executive cards',await p.$eval('#compliance',e=>e.querySelector('h1').textContent==='Audit & Legal Pack'&&/Regulatory & Audit Readiness \(DE \/ EU\)/.test(e.querySelector('h2').textContent)&&e.querySelectorAll('.ev-audit-card h3').length===5));
    await p.screenshot({path:path.join(OUT,'audit-pack.png')});
    await p.click('[data-audit-filter="verified"]');
    check('run-verified filter uses incident flags and excludes historical export tests',await p.evaluate(()=>{const rows=[...document.querySelectorAll('.ev-audit-card')];return rows.every(r=>r.hidden===(r.dataset.runVerified!=='true'))&&rows[3].hidden&&rows[4].hidden;}));
    await p.click('[data-audit-filter="observer"]');
    check('observer filter reveals the actual workplace observer obligation',await p.evaluate(()=>{const shown=[...document.querySelectorAll('.ev-audit-card')].filter(r=>!r.hidden);return shown.length===1&&shown[0].textContent.includes('ArbSchG')&&!!shown[0].querySelector('.vs-obs');}));
    await p.click('[data-audit-filter="all"]');
    check('all filter restores five rows without removing evidence',await p.$$eval('.ev-audit-card',rows=>rows.length===5&&rows.every(r=>!r.hidden)));
    await p.click('.ev-audit-card .ev-flow-link');
    check('legal card opens its real workflow step',await p.$eval('#flow-record',e=>e.getAttribute('aria-selected')==='true'));
    const headings=[];
    for(const step of ['capture','review','record','handoff']) {
      await p.click('#flow-'+step); headings.push(await p.$eval('#workflowDetail h4',e=>e.textContent));
      check(step+' selection updates accessible state',await p.$eval('#flow-'+step,e=>e.getAttribute('aria-selected')==='true'&&e.tabIndex===0));
    }
    check('all four steps show different content',new Set(headings).size===4);
    await p.focus('#flow-handoff'); await p.keyboard.press('Home');
    check('workflow keyboard navigation',await p.$eval('#flow-capture',e=>document.activeElement===e&&e.getAttribute('aria-selected')==='true'));
    await p.screenshot({path:path.join(OUT,'compliance-workflow.png')});
    await p.click('#flow-record'); await p.screenshot({path:path.join(OUT,'compliance-record.png')});
    await p.click('#flowPrepare'); await p.waitForSelector('#preview:not([hidden])');
    check('workflow action opens the actual unsigned record preview',await p.evaluate(()=>!document.getElementById('record').hidden&&!document.getElementById('preview').hidden&&window.__drillRecord?.signed===false));
    await p.evaluate(()=>scrollTo(0,0)); await p.screenshot({path:path.join(OUT,'overview.png')});
    // Reopen a clean report so the helper must reveal the real preparation control,
    // rather than passing because the earlier workflow already created a preview.
    await p.goto(`${B}/atlas/evidence.html?session=${U}&lang=en#compliance`,{waitUntil:'domcontentloaded'});
    await p.reload({waitUntil:'domcontentloaded'}); // A fragment-only goto does not reload this document.
    await p.waitForSelector('#workflowDetail h4');
    await p.click('#evHelper'); check('toolbar opens assistant',await p.$eval('#copilot',e=>!e.hidden));
    const helperNext = async (typed=false) => {
      const response=p.waitForResponse(r=>r.url()===B+'/api/assistant'&&r.request().method()==='POST');
      if(typed) {await p.type('#copilot input','What should I click next?'); await p.click('#copilot .copilot-row button');}
      else await p.click('#copilot .copilot-asks button:nth-child(3)');
      const result=await (await response).json();
      await p.waitForSelector('#copilot .copilot-act[href="#prep"]');
      return result;
    };
    const next=await helperNext();
    check('evidence helper next targets record and human checks instead of a room',next.page==='evidence'&&/unsigned/.test(next.answer)&&next.actions.map(a=>a.href).join(',')==='#prep,#obligations'&&next.actions.every(a=>a.slot===undefined));
    check('helper starts with an unprepared preview',await p.$eval('#preview',e=>e.hidden));
    await p.click('#copilot .copilot-act[href="#prep"]');
    check('helper record link closes drawer and focuses the actual preparation button',await p.evaluate(()=>location.hash==='#prep'&&document.getElementById('copilot').hidden&&document.activeElement===document.getElementById('prep')));
    await p.waitForFunction(()=>{const r=document.getElementById('prep').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;});
    await p.keyboard.press('Enter'); await p.waitForSelector('#preview:not([hidden])');
    check('helper-linked Prepare creates the actual unsigned preview',await p.evaluate(()=>!document.getElementById('preview').hidden&&window.__drillRecord?.signed===false));
    await p.click('#evHelper'); await helperNext();
    await p.click('#copilot .copilot-act[href="#obligations"]');
    check('helper human-check link focuses obligations and closes drawer',await p.evaluate(()=>location.hash==='#obligations'&&document.getElementById('copilot').hidden&&document.activeElement===document.getElementById('obligations')));
    await p.waitForFunction(()=>{const r=document.getElementById('obligations').getBoundingClientRect();return r.top<innerHeight&&r.bottom>0;});
    await p.click('#evHelper'); const typed=await helperNext(true);
    check('typed Next keeps evidence context with this incident',typed.page==='evidence'&&/unsigned/.test(typed.answer)&&typed.actions.map(a=>a.href).join(',')==='#prep,#obligations');
    await p.keyboard.press('Escape'); check('Escape closes assistant',await p.$eval('#copilot',e=>e.hidden));
    await p.click('#navTech');
    check('partner page contains only the five verified integrations',await p.$$eval('.ev-partner',cards=>cards.map(c=>c.dataset.partner).sort().join(',')==='aikido,clickhouse,distil,gemini,gradium'));
    await p.screenshot({path:path.join(OUT,'partner-cards.png')});
    const stack=await(await fetch(B+'/api/stack')).json();
    const measured=stack.distil?.measured;
    check('model metric matches the measured receipt rather than a fixed claim',await p.$eval('[data-partner="distil"]',(e,m)=>m?e.textContent.includes((m.f1*100).toFixed(1)+'%')&&e.textContent.includes((m.base_f1*100).toFixed(1)+'%')&&e.textContent.includes('Historical evaluation'):e.textContent.includes('No measured model receipt'),measured));
    check('Gemini availability controls the real action',await p.$eval('[data-partner-action="gemini"]',(e,ready)=>e.disabled===!ready,stack.gemini?.state==='ready'));
    await p.click('[data-partner-action="receipt"]');
    check('Aikido action expands the actual receipt',await p.$eval('#partner-receipt-aikido',e=>e.open&&e.querySelector('pre').textContent.includes('state')));
    await p.click('[data-partner-action="helper"]');
    check('Distil action opens the real helper',await p.$eval('#copilot',e=>!e.hidden)); await p.keyboard.press('Escape');
    check('journal and demo actions target real routes',await p.evaluate(u=>document.querySelector('[data-partner="clickhouse"] .acts a').getAttribute('href')===`/?session=${u}`&&document.querySelector('[data-partner="gradium"] .acts a').getAttribute('href')==='/?demo=1',U));
    await p.click('#navRec');
    await p.waitForFunction(()=>{const image=document.querySelector('.ev-floor-preview img');return image&&image.complete&&image.naturalWidth>0;});
    check('overview shows an actual SVG preview independently of record preparation',await p.$eval('.ev-floor-preview img',e=>e.getAttribute('src').includes('/floor-report.svg')&&e.naturalWidth>0));
    await p.emulateMediaType('print'); await p.evaluate(()=>scrollTo(0,0)); await p.screenshot({path:path.join(OUT,'print.png')}); await p.emulateMediaType('screen');
    await p.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
    await p.goto(`${B}/atlas/evidence.html?session=${U}&lang=de#compliance`,{waitUntil:'domcontentloaded'}); await p.waitForSelector('#workflowDetail h4');
    check('German workflow and no horizontal page overflow',await p.evaluate(()=>document.getElementById('workflowDetail').textContent.includes('Menschliche Prüfung bleibt')&&document.documentElement.scrollWidth<=innerWidth));
    await p.screenshot({path:path.join(OUT,'compliance-mobile-de.png')});
    await p.goto(`${B}/atlas/evidence.html?lang=de#compliance`,{waitUntil:'domcontentloaded'}); await p.waitForSelector('#workflowDetail h4');
    check('missing incident is explicitly labelled',await p.$eval('#compliance',e=>/Kein Vorfall übergeben|Kein Vorfall ausgewählt/.test(e.textContent)));
    check('no page errors',errors.length===0,errors);
    fs.writeFileSync(path.join(OUT,'results.json'),JSON.stringify({results:R},null,2));
    console.log(`${R.filter(r=>r.ok).length}/${R.length} evidence workflow checks passed`);
    if(R.some(r=>!r.ok)) process.exitCode=1;
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
