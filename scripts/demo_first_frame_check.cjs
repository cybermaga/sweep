// SWEEP cinematic product-film gate. Owner-locked seven-chapter 60-second contract.
// Checks60s +/-2, unchanged caller, first paint, all beats, truthful sources, phone prototypes and geometry.
// The complete text-range layout audit is retained; screenshots are paused inspection frames after a real-time pass.
const puppeteer = require('puppeteer-core'); const fs = require('fs'); const path = require('path');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18294', OUT = path.resolve(process.env.OUT || 'qa/demo-first-frame'), ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LIMIT = 300, HOLD = 1500; // first-frame target and bounded artificial preparation delay; steady help frames are intentional.
const IDS = ['plan','join','model','confirm','help','handoff','audit'];
const AT = [0,6400,12600,22000,37800,46200,53200];
const SPEECH = [
  ['say-s1',200,"A fire alarm goes off. How do you reach three hundred and fifty people?"],
  ['say-s2',6550,"One scan turns Mira's phone into a radio. She can send photos, too."],
  ['say-s3',12600,"Listen as Distil Labs picks up Mira's correction."],
  ['voice',16800,null],
  ['say-readback',22200,null],
  ['say-s5',29400,"Gradium asked Mira if that was right. Once she confirms, the coordinator saves her report in ClickHouse."],
  ['say-s4',38000,"Another visitor can't name her room. She sends a photo, and the coordinator writes back."],
  ['say-s6',46400,"Outside, a rescuer scans the map and sees where someone was last reported."],
  ['say-s7',53400,"The safety lead gets the record. Gemini can help review it. Aikido scanned the software."]
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(fn, t = 60000, every = 50) { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = await fn().catch(() => null); if (v) return v; await sleep(every); } return null; }
const R = []; const note = (k, ok, d) => { R.push({ k, ok: !!ok, d }); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 520) : '')); };
const J = async (m, u, b) => (await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined })).json();
fs.mkdirSync(OUT, { recursive: true });

// page-side probe: click time from a capture listener; first frame = the animation frame after the one in which #demo shows its headline and Cancel/Exit
const probe = () => {
  window.__ff = { clickAt: 0, seenAt: 0 };
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('#demoLaunch, #stDemo')) return;
    const p = window.__ff = { clickAt: performance.now(), seenAt: 0 };
    const look = () => {
      if (p !== window.__ff) return;
      const d = document.getElementById('demo'), h = d && d.querySelector('.ff-h'), c = d && (d.querySelector('#dmCancel') || d.querySelector('#dmExit'));
      if (h && h.textContent.trim() && c && h.getBoundingClientRect().height > 0) { requestAnimationFrame(() => { p.seenAt = performance.now(); }); return; }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, true);
};
// page-side layout audit: text blocks may not overlap each other, leave their card, or come closer to the screen edge / card edge than allowed
const layout = (edge, pad) => {
  const d = document.getElementById('demo'), vw = innerWidth, vh = innerHeight, out = { overlap: [], card: [], edge: [], small: [], n: 0 };
  const visible = (n) => { for (let x = n; x && x !== d.parentNode; x = x.parentElement) { const cs = getComputedStyle(x); if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05 || x.hidden) return false; } return true; };
  const blockOf = (n) => { let x = n.parentElement; while (x && /^(inline|contents)$/.test(getComputedStyle(x).display)) x = x.parentElement; return x; };
  // visible box of a node: every scrolling / clipping ancestor limits what can be seen; text cut by a non-scrolling box (or, at desktop width, by any box) is a defect
  const clipOf = (n) => { let all = { l: 0, t: 0, r: vw, b: vh }, hard = { l: -1e9, t: -1e9, r: 1e9, b: 1e9 }; for (let x = n; x && x !== document.body; x = x.parentElement) { const cs = getComputedStyle(x), o = cs.overflowX + cs.overflowY; if (!/(hidden|auto|scroll|clip)/.test(o)) continue;
    const q = x.getBoundingClientRect(), cut = (r) => ({ l: Math.max(r.l, q.left), t: Math.max(r.t, q.top), r: Math.min(r.r, q.right), b: Math.min(r.b, q.bottom) }); all = cut(all); if (vw >= 1000 || !/(auto|scroll)/.test(o)) hard = cut(hard); } return { all, hard }; };
  const blocks = new Map(), lost = new Map(); const tw = document.createTreeWalker(d, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (!n.nodeValue.trim() || !visible(n.parentElement) || n.parentElement.closest('.dm-labels, .roll, svg, canvas')) continue;
    const b = blockOf(n); if (!b) continue; const rg = document.createRange(); rg.selectNodeContents(n);
    for (const q of rg.getClientRects()) { if (q.width < 1 || q.height < 1) continue; const c = clipOf(n.parentElement), a = c.all, h = c.hard; if (q.right <= a.l + 1 || q.left >= a.r - 1 || q.bottom <= a.t + 1 || q.top >= a.b - 1) { if (q.right <= h.l + 1 || q.left >= h.r - 1 || q.bottom <= h.t + 1 || q.top >= h.b - 1) lost.set(b, (n.nodeValue || '').trim().slice(0, 40)); continue; }
      const e = blocks.get(b) || { l: 1e9, t: 1e9, r: -1e9, b: -1e9, text: '', cut: false }; e.l = Math.min(e.l, Math.max(q.left, a.l)); e.t = Math.min(e.t, Math.max(q.top, a.t)); e.r = Math.max(e.r, Math.min(q.right, a.r)); e.b = Math.max(e.b, Math.min(q.bottom, a.b));
      if (q.right > c.hard.r + 1 || q.left < c.hard.l - 1 || q.bottom > c.hard.b + 1 || q.top < c.hard.t - 1) e.cut = true; blocks.set(b, e); }
    if (blocks.has(b)) blocks.get(b).text += n.nodeValue;
  }
  const list = [...blocks.entries()].map(([el, r]) => ({ el, ...r, text: r.text.trim().replace(/\s+/g, ' ').slice(0, 40) })); out.n = list.length;
  for (const [el, text] of lost) out.card.push(`${el.className || el.id || el.tagName}: ${text} (a line is hidden by its box)`);
  const tagOf = (b) => `${b.el.className || b.el.id || b.el.tagName}: ${b.text}`;
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const a = list[i], b = list[j]; if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
    const w = Math.min(a.r, b.r) - Math.max(a.l, b.l), h = Math.min(a.b, b.b) - Math.max(a.t, b.t); if (w > 2 && h > 2) out.overlap.push([tagOf(a), tagOf(b)]); }
  const CARDS = '.dm-phone, .dm-desk, .dm-fin, .dm-poster, .en-visitor, .ff-why > div, .ff-when li, .flow li';
  for (const b of list) {
    if (b.cut) out.card.push(`${tagOf(b)} (clipped)`);
    if (b.l < edge - 0.5 || b.r > vw - edge + 0.5) out.edge.push(`${tagOf(b)} [${Math.round(b.l)}..${Math.round(vw - b.r)}]`);
    const card = b.el.closest(CARDS); if (card && (parseFloat(getComputedStyle(card).borderLeftWidth) > 0 || getComputedStyle(card).backgroundColor !== 'rgba(0, 0, 0, 0)')) { const q = card.getBoundingClientRect(), bw = parseFloat(getComputedStyle(card).borderLeftWidth) || 0; if (b.l - q.left - bw < pad - 0.5 || q.right - bw - b.r < pad - 0.5) out.card.push(`${tagOf(b)} [${Math.round(b.l - q.left - bw)}/${Math.round(q.right - bw - b.r)} px]`); }
    const fs = parseFloat(getComputedStyle(b.el).fontSize), lh = parseFloat(getComputedStyle(b.el).lineHeight); if (fs < 11 || (lh && lh / fs < 1.245)) out.small.push(`${tagOf(b)} ${fs}px/${(lh / fs).toFixed(2)}`);
  }
  const h = d.querySelector('.live #dmH') || d.querySelector('.ff-h'); out.headPx = h ? parseFloat(getComputedStyle(h).fontSize) : null; out.headLines = h ? Math.round(h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).lineHeight)) : null;
  out.headClipped = h ? h.scrollWidth > h.clientWidth + 1 : null;
  return out;
};
const bad = (L) => L.overlap.length + L.card.length + L.edge.length + L.small.length;
const brief = (L) => ({ blocks: L.n, overlap: L.overlap.slice(0, 3), card: L.card.slice(0, 3), edge: L.edge.slice(0, 3), small: L.small.slice(0, 3), headPx: L.headPx });
const firstFrame = (pg) => pg.evaluate(() => { const d = document.getElementById('demo'), h = d && d.querySelector('.ff-h'), s = window.__demo || {};
  return { head: h ? h.textContent : null, text: d ? d.querySelector('#dmPrep').innerText.replace(/\s+/g, ' ') : '', cancel: !!document.getElementById('dmCancel'), exit: !!document.getElementById('dmExit'),
    chapters: d ? [...d.querySelectorAll('.dm-chp')].map((b) => b.dataset.ch) : [], prepared: !!s.prepared, ready: !!s.ready, t: s.t, playing: !!s.playing, label: d && d.querySelector('#dmLabel') ? d.querySelector('#dmLabel').textContent : null }; });
const timing = async (pg) => { await poll(() => pg.evaluate(() => window.__ff.seenAt > 0 && window.__demo && window.__demo.firstFrameMs != null), 5000, 20);
  return pg.evaluate(() => ({ probe_ms: window.__ff.seenAt ? Math.round(window.__ff.seenAt - window.__ff.clickAt) : null, player_ms: window.__demo.firstFrameMs, source: window.__demo.clickSource })); };
const playing = (pg, t = 150000) => poll(() => pg.evaluate(() => window.__demo && window.__demo.playing), t, 20);
const startNow = async (pg) => { await poll(() => pg.evaluate(() => { const b = document.getElementById('dmStart'); if (b && !b.hidden) { b.click(); return true; } return window.__demo && window.__demo.playing; }), 150000, 30); return playing(pg, 10000); };
const seekTo = (pg, t, go = false) => pg.evaluate((x, g) => window.__demo.seek(x, g), t, go);            // the player's own seek (the same one the chapter buttons call)
const wordsOf = (s) => (s.match(/[A-Za-z’'][A-Za-z’'-]*/g) || []).length;

async function softwareScanScope(pg) {
  await pg.evaluate(()=>window.__demo.seek(57100,true));await pg.click('#dmSoftwareSecurity summary');
  const result=await pg.evaluate(()=>({text:document.getElementById('dmSecurityReceipt')?.innerText,observer:document.querySelector('.dm-observer-note')?.innerText,open:document.getElementById('dmSoftwareSecurity')?.open,paused:!window.__demo.playing,t:window.__demo.t}));
  const aik=(await J('GET','/api/health')).Aikido||{},sha=aik.scanned_sha||aik.commit;
  await new Promise(r=>setTimeout(r,150));const held=await pg.evaluate(()=>window.__demo.t);
  await pg.screenshot({path:path.join(OUT,'software-scan-scope.png')});
  await pg.click('#dmSecurityResume');await new Promise(r=>setTimeout(r,150));
  const resumed=await pg.evaluate(t=>window.__demo.playing&&window.__demo.t>t,result.t);
  return {...result,sha,expectedGroups:aik.open_issues,ok:!!sha&&/^[a-f0-9]{40}$/.test(sha)&&result.text?.includes(sha)&&result.text.includes(String(aik.open_issues))&&/software revision/i.test(result.text)&&/does not certify.*legal compliance/i.test(result.text)&&/observer/i.test(result.observer||'')&&result.open&&result.paused&&held===result.t&&resumed};
}
function mapVisibility(final=false) {
  const d=window.__demo,host=document.querySelector(final?'#dmSummaryMap':'#dmStage'),monitor=document.querySelector(final?'#dmEnd':'#dmMac');
  const visible=n=>{if(!n)return false;for(let p=n;p;p=p.parentElement){const s=getComputedStyle(p);if(p.hidden||s.display==='none'||s.visibility==='hidden'||Number(s.opacity)<.6)return false;}return true;};
  const surface=host&&[...host.querySelectorAll('canvas,svg,img')].find(n=>{const r=n.getBoundingClientRect();return visible(n)&&r.width>0&&r.height>0;});
  if(!host||!surface||!monitor)return {ok:false,reason:'Actual map surface or monitor missing',final};
  const r=surface.getBoundingClientRect(),m=monitor.getBoundingClientRect();
  let clip={left:Math.max(r.left,m.left,0),top:Math.max(r.top,m.top,0),right:Math.min(r.right,m.right,innerWidth),bottom:Math.min(r.bottom,m.bottom,innerHeight)};
  for(let p=surface.parentElement;p;p=p.parentElement){const s=getComputedStyle(p),q=p.getBoundingClientRect();if(s.overflowX!=='visible'){clip.left=Math.max(clip.left,q.left);clip.right=Math.min(clip.right,q.right);}if(s.overflowY!=='visible'){clip.top=Math.max(clip.top,q.top);clip.bottom=Math.min(clip.bottom,q.bottom);}}
  const hit=(x,y)=>{if(x<clip.left||x>clip.right||y<clip.top||y>clip.bottom)return false;const top=document.elementFromPoint(x,y);return !!top&&(top===surface||surface.contains(top));};
  const grid=[];for(const x of [.12,.3,.5,.7,.88])for(const y of [.16,.38,.62,.84])grid.push(hit(r.left+r.width*x,r.top+r.height*y));
  let real=false,roomPoints=[];const n=d.manifest.zones.length;
  if(surface.tagName.toLowerCase()==='canvas'){
    const sc=d.scene,gl=sc?.renderer?.getContext?.();real=!!gl&&sc.rooms?.size===n&&!gl.isContextLost();
    if(real)roomPoints=d.manifest.zones.map(z=>{const p=sc.anchor(z.slot,0);return {room:z.name,visible:!!p&&p.vis!==false&&hit(r.left+p.x,r.top+p.y)};});
  }else if(surface.tagName.toLowerCase()==='img'){
    real=surface.complete&&surface.naturalWidth>0&&surface.getAttribute('src')===d.floorSheet?.url;roomPoints=grid.map((v,i)=>({sample:i,visible:v}));
  }else{
    const rooms=[...surface.querySelectorAll('g.room')],polygons=[...surface.querySelectorAll('polygon')];real=rooms.length===n&&rooms.every(g=>{const z=d.manifest.zones.find(z=>z.slot===+g.dataset.slot);return z&&g.querySelector('title')?.textContent===z.name;})||final&&polygons.length>=n;
    roomPoints=(rooms.length?rooms.map(g=>g.querySelector('polygon')):polygons.slice(-n)).filter(Boolean).map(p=>{const q=p.getBoundingClientRect();return {visible:hit(q.left+q.width/2,q.top+q.height/2)};});
  }
  const clippedArea=Math.max(0,clip.right-clip.left)*Math.max(0,clip.bottom-clip.top),uncovered=grid.filter(Boolean).length/grid.length,roomHits=roomPoints.filter(x=>x.visible).length;
  return {ok:real&&visible(surface)&&r.width>=240&&r.height>=(final?140:180)&&clippedArea>=r.width*r.height*.9&&uncovered>=.6&&roomHits>=3,final,type:surface.tagName,bounds:{x:r.x,y:r.y,width:r.width,height:r.height},monitor:{x:m.x,y:m.y,width:m.width,height:m.height},clipped_fraction:r.width*r.height?clippedArea/(r.width*r.height):0,uncovered_fraction:uncovered,actual_geography:real,visible_room_points:roomHits,expected_rooms:n};
}
function workflowDiagram(rootSelector) {
  const tree=document.querySelector(rootSelector+' .dm-workflow-tree');if(!tree)return {ok:false,reason:'Connected workflow missing',rootSelector};
  const nodes=[...tree.querySelectorAll('[data-wf-node]')].map(n=>{const r=n.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {key:n.dataset.wfNode,text:n.innerText,native:n.tagName==='BUTTON',focusable:n.tabIndex>=0&&!n.disabled,visible:r.width>0&&r.height>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&(hit===n||n.contains(hit))};});
  const edges=[...tree.querySelectorAll('[data-wf-edge],.dm-wf-edge,.dm-wf-connector')].filter(n=>{const r=n.getBoundingClientRect();return r.width>0&&r.height>0;}).length;
  const text=tree.innerText,required=['photo','reply','no','yes','handoff','audit'];
  return {ok:required.every(k=>nodes.some(n=>n.key===k&&n.native&&n.focusable))&&nodes.filter(n=>n.visible).length>=2&&nodes.length>=8&&edges>=5&&/phone/i.test(text)&&/read.?back/i.test(text)&&/coordinator/i.test(text)&&/signed.*map/i.test(text)&&/drill.*record/i.test(text),rootSelector,nodes,edges,text};
}
function naturalFinale() {
  const box=document.getElementById('dmEnd'), action=document.getElementById('dmExplore')||[...(box?.querySelectorAll('button,a')||[])].find(x=>/explore/i.test(x.innerText)),label=box?.querySelector('.end-line,.fin-h,h2,h3');
  const visible=n=>{if(!n)return null;const r=n.getBoundingClientRect(),c=getComputedStyle(n),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);let opaque=true;for(let a=n;a;a=a.parentElement){const s=getComputedStyle(a);if(s.display==='none'||s.visibility==='hidden'||Number(s.opacity)<.9)opaque=false;}return {text:n.innerText,bounds:{x:r.x,y:r.y,width:r.width,height:r.height},rendered:opaque&&c.visibility==='visible'&&r.width>0&&r.height>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,unobscured:!!hit&&(hit===n||n.contains(hit))};};
  return {boxHidden:!box||box.hidden,action:visible(action),label:visible(label)};
}
let browserForCleanup;
(async()=>{
  const U=(await J('POST','/api/sessions',{preset:'kalle-code-1og-full'})).session_uuid;
  const health=await J('GET','/api/health'), stack=await J('GET','/api/stack');
  const b=await puppeteer.launch({executablePath:CHROME,headless:'new',protocolTimeout:180000,args:['--no-sandbox','--autoplay-policy=no-user-gesture-required','--disable-background-timer-throttling']}); browserForCleanup=b;
  const pg=await b.newPage(), errs=[]; pg.on('pageerror',e=>errs.push(e.message));
  await pg.setViewport({width:1440,height:900}); await pg.evaluateOnNewDocument(probe);
  let delay=HOLD,noMlFixture=null,noMlSpeechCalls=0; await pg.setRequestInterception(true);
  pg.on('request',r=>{if(noMlFixture&&r.url().endsWith('/api/dispatch-tts'))noMlSpeechCalls++;if(noMlFixture&&r.method()==='POST'&&r.url().endsWith('/api/demo/prepare'))r.respond({status:200,contentType:'application/json',body:JSON.stringify(noMlFixture)}).catch(()=>{});else if(delay&&r.method()==='POST'&&r.url().endsWith('/api/demo/prepare'))setTimeout(()=>r.continue().catch(()=>{}),delay);else r.continue().catch(()=>{});});
  await pg.goto(B+'/?session='+U,{waitUntil:'domcontentloaded'});
  if(!await poll(()=>pg.evaluate(()=>window.__atlas?.ready&&window.__atlas.S.live),60000))throw new Error('Console not ready: '+JSON.stringify({errors:errs,url:pg.url()}));
  const ctxOf=()=>pg.evaluate(()=>({u:window.__atlas.S.u,sel:window.__atlas.S.selRoom,view:window.__atlas.S.view,pose:JSON.stringify(window.__atlas.scene?.pose())}));
  const caller=await ctxOf(), before=JSON.stringify(await J('GET','/api/v10/state?session_uuid='+U));
  const shot=name=>pg.screenshot({path:OUT+'/'+name+'.png',optimizeForSpeed:true});
  await pg.click('#demoLaunch'); const cold=await timing(pg), ff=await firstFrame(pg);
  await shot('opening-desktop');
  const opening=await pg.evaluate(layout,32,24);
  note('cold first frame within300ms establishes350-person fire-drill scenario, entranceQR and coordinator on oneMac',cold.probe_ms<=300&&cold.player_ms<=300&&/350/.test(ff.text)&&/fire.*drill|drill.*fire/i.test(ff.text)&&/entrance|arrival/i.test(ff.text)&&/QR/.test(ff.text)&&/coordinator/i.test(ff.text)&&/Mac/.test(ff.text)&&/recorded (simulation|drill)/i.test(ff.label),{...cold,opening:ff.text});
  note('opening: no overlaps/clipping,32px screen margin and24px card padding',bad(opening)===0,brief(opening));
  await pg.focus('#dmPrep .dm-workflow-expand summary');await pg.keyboard.press('Enter');await sleep(80);
  const openingWorkflow=await pg.evaluate(workflowDiagram,'#dmPrep');note('opening accessibly reveals connected uncertainty, refusal, approval and outcome branches',openingWorkflow.ok,openingWorkflow);await shot('opening-workflow');
  await pg.focus('#dmPrep .dm-workflow-expand summary');await pg.keyboard.press('Enter');
  await pg.click('#dmCancel'); await sleep(2200);
  note('Cancel during preparation closes all sources and leaves the caller untouched',await pg.evaluate(()=>!document.getElementById('demo')&&window.__demo.destroyed&&!window.__demo.active&&Object.values(window.__demo.audio).every(a=>a.el.paused))&&JSON.stringify(await ctxOf())===JSON.stringify(caller));
  delay=0; await pg.click('#demoLaunch'); const warm=await timing(pg);
  if(!await playing(pg,180000))throw new Error('Film did not start: '+JSON.stringify(await pg.evaluate(()=>({errors:document.getElementById('dmPrep')?.innerText,prepared:window.__demo.prepared}))));
  const run=await pg.evaluate(()=>({prepMs:window.__demo.prepMs,holdMs:window.__demo.holdMs,ev:window.__demo.ev,beats:window.__demo.beats,cues:window.__demo.cues,chapters:window.__demo.chapters,audio:Object.values(window.__demo.audio).map(a=>({src:a.key,at:a.at,dur_s:a.dur,text:a.text,dropped:!!a.dropped}))}));
  note('60-second cut starts directly after preparation, without a staged opening countdown',run.holdMs<400&&JSON.stringify(run.chapters.map(c=>c.id))===JSON.stringify(IDS)&&JSON.stringify(run.chapters.map(c=>c.at))===JSON.stringify(AT),{warm,prepMs:run.prepMs,holdMs:run.holdMs});
  const samples=[]; const deadline=Date.now()+67000;
  while(Date.now()<deadline){const x=await pg.evaluate(()=>{const s=window.__demo;return {t:s.t,playing:s.playing,ch:s.ch,beat:s.beat,audible:Object.values(s.audio).filter(a=>!a.el.paused&&!a.el.muted).map(a=>a.key),pose:s.pose,partner:s.partner,meter:s.meter};});samples.push(x);if(!x.playing&&x.t>=60000)break;await sleep(90);}
  const fin=await pg.evaluate(()=>({ms:window.__demo.endedAt-window.__demo.startedAt,log:window.__demo.log,cues:window.__demo.cues}));
  const naturalEnd=await pg.evaluate(naturalFinale);
  note('natural ending exposes a rendered unobscured Explore action and final label',!naturalEnd.boxHidden&&naturalEnd.action?.rendered&&naturalEnd.action.unobscured&&/explore|evidence/i.test(naturalEnd.action.text)&&naturalEnd.label?.rendered&&naturalEnd.label.unobscured&&naturalEnd.label.text.trim().length>0,naturalEnd);
  const finalMap=await pg.evaluate(mapVisibility,true);note('natural ending retains a recognizable actual floor summary',finalMap.ok,finalMap);await shot('natural-end-map');
  note('main film completes60s +/-2; recorded evidence is from a separate incident',fin.ms>=58000&&fin.ms<=62000&&run.ev.session_uuid!==U,{run_ms:fin.ms});
  const seen=new Set(samples.map(x=>x.beat)); const gaps=run.beats.map((x,i)=>(run.beats[i+1]?.t??60000)-x.t);
  note('seven chapters reach every authored beat; help has exactly two steady frames',run.beats.every(x=>seen.has(x.id))&&JSON.stringify(run.beats.filter(x=>x.t>=37800&&x.t<46200).map(x=>[x.id,x.t]))===JSON.stringify([['photoReply',37800],['guidance',42000]])&&run.beats.find(x=>x.id==='click')?.t===34400,{beats:seen.size,help:run.beats.filter(x=>x.t>=37800&&x.t<46200)});
  const intervals=[], active={};
  for(const x of fin.log){if(x.ev==='start')active[x.src]={start:x};if(x.ev==='media-playing'&&active[x.src]&&!active[x.src].playing)active[x.src].playing=x;if(x.ev==='stop'&&active[x.src]){const a=active[x.src];intervals.push({src:x.src,a:a.playing?.t??null,b:x.t,a_wall_ms:a.playing?.wall_ms??null,b_wall_ms:x.wall_ms,off:a.start.offset_s,reason:x.reason,media_time_s:x.media_time_s,media_duration_s:x.media_duration_s});delete active[x.src];}}
  intervals.sort((a,b)=>a.a-b.a);
  const actualGaps=intervals.slice(1).map((x,i)=>x.a_wall_ms==null||intervals[i].b_wall_ms==null||intervals[i].reason!=='ended'?-Infinity:x.a_wall_ms-intervals[i].b_wall_ms);
  const precise=run.audio.slice().sort((a,b)=>a.at-b.at), plannedGaps=precise.slice(1).map((x,i)=>x.at-precise[i].at-precise[i].dur_s*1000);
  const exactCues=precise.length===SPEECH.length&&SPEECH.every(([src,at,words],i)=>precise[i]?.src===src&&precise[i].at===at&&precise[i].text===(words??(src==='voice'?run.ev.voice.transcript:run.ev.readback.text))&&precise[i].dur_s>0&&!precise[i].dropped);
  note('ready ML loads all9 exact speech sources at locked times with dropped[]',exactCues&&fin.cues.length===9&&fin.cues.every(x=>!x.dropped),{audio:precise,dropped:fin.cues.filter(x=>x.dropped)});
  note('scheduled audio durations leave at least570ms between every cue',plannedGaps.length===8&&plannedGaps.every(x=>x>=570),{planned_gaps_ms:plannedGaps});
  note('all9 sources play naturally to completion with no overlap and measured gaps>=570ms',samples.every(x=>x.audible.length<=1)&&intervals.length===9&&JSON.stringify(intervals.map(x=>x.src))===JSON.stringify(SPEECH.map(x=>x[0]))&&actualGaps.every(x=>x>=570)&&intervals.every(x=>x.off===0&&x.reason==='ended'&&Number.isFinite(x.media_time_s)&&Math.abs(x.media_time_s-x.media_duration_s)<=.02&&Math.abs(x.media_duration_s-(precise.find(a=>a.src===x.src)?.dur_s??Infinity))<=.001)&&fin.cues.every(x=>x.air_ms>=400),{intervals,measured_gaps_ms:actualGaps});
  note('real local processing, preserved correction, human Apply, verified handoff',run.ev.voice.engine==='mlx_whisper'&&run.ev.proposal.engine==='qwen'&&/locked/i.test(run.ev.proposal.quote)&&run.ev.readback.answer==='yes'&&run.ev.approval.op_after>run.ev.approval.op_before&&run.ev.signed.verify.ok,{asr:run.ev.voice.engine,model:run.ev.proposal.engine,revision:run.ev.approval.op_after});
  const voiced=fin.cues.filter(x=>!x.dropped&&x.src.startsWith('say-'));
  note('seven local narration lines plus actual readback and original radio signal present',voiced.length===8&&samples.some(x=>x.audible.includes('voice')&&x.meter?.src==='analyser'&&x.meter.level>0),{spoken_lines:voiced.length});
  const layouts=[], want={};
  for(const [i,bt] of run.beats.entries()){await seekTo(pg,bt.t+Math.min(250,(gaps[i]-1)/2));await sleep(80);const L=await pg.evaluate(layout,32,24);layouts.push({beat:bt.id,bad:bad(L),...brief(L)});want[bt.id]=await pg.evaluate(()=>({head:document.getElementById('dmH').innerText,sub:document.getElementById('dmS').innerText,phone:document.getElementById('dmPhone').innerText,desk:document.getElementById('dmDesk').innerText,fin:document.getElementById('dmEnd').innerText}));if(bad(L))await shot('defect-'+bt.id);}
  note('all beats at1440x900: zero overlaps, clipping, tiny type or broken margins',layouts.every(x=>!x.bad),layouts.filter(x=>x.bad));
  const mapFrames=[];for(const [phase,t]of [['model',19000],['confirmation',23000],['Apply',34600],['photo',39000],['guidance',43000]]){await seekTo(pg,t);await sleep(200);const map=await pg.evaluate(mapVisibility,false);mapFrames.push({phase,t,...map});if(!map.ok)await shot('defect-map-'+phase);}
  note('actual geography stays visible through model, confirmation, Apply, photo and help',mapFrames.every(x=>x.ok),mapFrames);
  for(const sec of [1,8,16,19,22.5,26,30,35,36,38,40,43,46,48,50,52,54,57]){await seekTo(pg,sec*1000);await sleep(100);await shot('checkpoint-'+String(sec).padStart(2,'0')+'s');}
  await seekTo(pg,16850);const originalPhone=await pg.$eval('#dmPhone',n=>n.innerText);
  note('actual photo and same-phone reply follow Apply; blanket zero changes and read-back match evidence',run.ev.photo.stored&&run.ev.photo.op_before===run.ev.approval.op_after&&run.ev.photo.op_after===run.ev.approval.op_after&&want.photoReply.phone.includes(run.ev.photo.reply)&&want.photoReply.desk.includes(run.ev.photo.source_label)&&run.ev.blanket.items===0&&/transcript replay/i.test(originalPhone)&&want.ask.phone.includes(run.ev.readback.text));
  note('headlines describe the product without named blackout news',Object.values(want).every(x=>!/Spain|Portugal|Berlin|Köpenick/i.test(x.head+' '+x.sub)));
  const joinFrames=[];
  for(const t of [6600,9000]){await seekTo(pg,t);joinFrames.push(await pg.evaluate(()=>{const d=window.__demo,p=document.getElementById('dmPhone'),link=p.querySelector('.dm-drill-link'),rooms=d.manifest.zones;return {t:d.t,label:document.getElementById('dmLabel').innerText,wan:p.querySelector('.dm-wan-route')?.innerText,route:p.querySelector('.dm-local-route')?.innerText,status:p.querySelector('.dm-local-status')?.innerText,map:p.querySelector('.dm-local-map')?.innerText,scope:[...p.querySelectorAll('.dm-src')].map(x=>x.innerText).join(' '),facts:p.querySelector('.dm-fire-facts')?.innerText,named:d.before.zones.flatMap((z,i)=>(z.smoke===true||z.inspection==='PERSON_INSIDE')?[rooms[i].name]:[]),unchecked:d.before.counts.NO_REPORT,total:rooms.length,visible:!!link&&link.getBoundingClientRect().width>0&&link.getBoundingClientRect().height>0,outsideLinks:[...(link?.querySelectorAll('a[href]')||[])].filter(a=>new URL(a.href).origin!==location.origin).length};}));}
  note('join clearly simulates unavailable outside access while local Wi-Fi and actual named room reports remain visible',joinFrames.every(x=>x.visible&&/recorded drill|simulation/i.test(x.label)&&/internet|WAN/i.test(x.wan||'')&&/unavailable.*drill/i.test(x.wan||'')&&/Mira/i.test(x.route||'')&&/Mac/i.test(x.route||'')&&/Wi.?Fi.*connected/i.test(x.status||'')&&/simulated.*internet.*loss/i.test(x.scope)&&x.outsideLinks===0&&x.map?.includes(String(x.unchecked))&&x.map.includes(String(x.total))&&x.named.length>0&&x.named.every(n=>x.facts?.includes(n))),joinFrames);
  const helpFrames=[];
  for(const t of [37850,41950,42050,46150]){await seekTo(pg,t);await sleep(100);helpFrames.push(await pg.evaluate(()=>{const d=window.__demo;return {t:d.t,beat:d.beat,head:document.getElementById('dmH').innerText,phone:document.getElementById('dmPhone').innerText,desk:document.getElementById('dmDesk').innerText,images:[...document.querySelectorAll('#dmPhone img.dm-real-photo,#dmDesk img.dm-coordinator-photo')].map(x=>({src:x.getAttribute('src'),loaded:x.complete&&x.naturalWidth>0})),helper:document.querySelector('#dmDesk .dm-helper-answer')?.innerText??null,expectedHelper:d.helper};}));}
  const steady=(a,b)=>a.beat===b.beat&&a.head===b.head&&a.phone===b.phone&&a.desk===b.desk;
  note('photo/reply and simultaneous post-Apply guidance/helper each stay stable for4.2s',steady(helpFrames[0],helpFrames[1])&&steady(helpFrames[2],helpFrames[3])&&helpFrames.slice(0,2).every(x=>x.images.length===2&&x.images.every(i=>i.src===run.ev.photo.url&&i.loaded)&&x.phone.includes(run.ev.photo.reply)&&x.desk.includes(run.ev.photo.source_label))&&helpFrames.slice(2).every(x=>x.phone.includes(run.ev.guidance.headline)&&x.expectedHelper?.answer&&x.helper===x.expectedHelper.answer&&x.expectedHelper.snapshot_op_rev===run.ev.approval.op_after),helpFrames);
  note('actual rejection and new confirmed report preserve authority and journal revision',run.ev.rejection.apply_http===409&&run.ev.rejection.op_before===run.ev.rejection.op_after&&run.ev.rejection.report_id!==run.ev.voice.report_id&&want.journal.desk.includes(String(run.ev.approval.op_after)));
  const bravo=[];for(const t of [12700,16850,21700]){await seekTo(pg,t);bravo.push(await pg.$eval('.dm-bravo-proof',n=>({text:n.innerText,visible:n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0})));}
  note('Bravo unbound claim remains steady secondary proof throughout model',bravo.every(x=>x.visible&&x.text.includes(run.ev.blanket.text)&&/\b0\b/.test(x.text))&&bravo.every(x=>x.text===bravo[0].text),bravo);
  note('help uses actual post-Apply guidance, with no certified escape route',run.ev.guidance?.op_rev===run.ev.approval.op_after&&run.ev.guidance.path_certified===false&&run.ev.guidance.path_rooms.length===0&&want.guidance.phone.includes(run.ev.guidance.headline));
  note('Day0 sample and fullQR/compact-sound scopes stay visible',/reviewed KALLE sample/i.test(want.plan.sub+' '+want.plan.phone+' '+want.plan.desk)&&/Full.floor QR/i.test(want.rescuer.desk)&&/compact sector/i.test(want.rescuer.desk));
  await seekTo(pg,8000);
  const fire=await pg.evaluate(()=>{const d=window.__demo;return {rooms:d.before.zones.filter(z=>z.smoke===true).map(z=>d.manifest.zones[z.slot].name),text:document.querySelector('#dmPhone .dm-fire-facts')?.innerText||''};});
  note('the fire drill shows the actual reported smoke location',fire.rooms.length>0&&fire.rooms.every(name=>fire.text.includes(name)),fire);
  note('actual SVG digest and five current compliance rows',await pg.evaluate(()=>!!window.__demo.floorSheet?.sha256.match(/^[a-f0-9]{64}$/)&&window.__demo.auditMatrix?.length===5)&&/SHA-256 [a-f0-9]{16}/.test(want.floorSheet.fin));
  const rxAt=run.beats.find(x=>x.id==='verified')?.t,rxPrep=run.beats.find(x=>x.id==='rescuer')?.t;
  if(!Number.isFinite(rxAt)||!Number.isFinite(rxPrep))throw new Error('Responder preparation and verification beats required');
  await seekTo(pg,rxPrep+100);const scan=await pg.$eval('#dmPhone',n=>({text:n.innerText,viewfinder:!!n.querySelector('.ph-cam .vf')}));
  note('responder has a meaningful prepared scanning state before verification',scan.viewfinder&&/camera ready|scanning|scan/i.test(scan.text),scan);
  await seekTo(pg,rxAt+50);const rxMap=await pg.evaluate(()=>{const n=document.querySelector('#dmPhone .rx-mini'),r=n?.getBoundingClientRect();return {map:!!r&&r.width>0&&r.height>0,makers:document.getElementById('dmRxMakers')?.innerText,babylon:document.getElementById('dmRxBabylon')?.innerText};});
  const priority=run.ev.signed.verify.zones.find(z=>z.insp==='PERSON_INSIDE'),locked=run.ev.signed.verify.zones.find(z=>/Babylon/.test(z.name));
  note('verified phone immediately shows signed mini-map and real priority targets',rxMap.map&&priority&&locked&&rxMap.makers?.includes(priority.name)&&rxMap.babylon?.includes(locked.name),rxMap);
  await seekTo(pg,rxAt+100,true);await pg.click('#dmRxMakers');const rxDetail=await pg.$eval('.dm-rx-detail',n=>n.innerText),rxPaused=await pg.evaluate(()=>({t:window.__demo.t,playing:window.__demo.playing}));await sleep(250);
  const rxHeld=await pg.evaluate(()=>window.__demo.t);await shot('responder-room-detail');await pg.click('#dmRxResume');await sleep(200);
  note('tapping a signed priority room opens actual details, pauses, then resumes',!!priority&&rxDetail.includes(priority.name)&&/person reported inside/i.test(rxDetail)&&rxDetail.includes(String(run.ev.signed.op_rev))&&!rxPaused.playing&&rxHeld===rxPaused.t&&await pg.evaluate(t=>window.__demo.playing&&window.__demo.t>t,rxPaused.t),{detail:rxDetail,paused:rxPaused});
  await seekTo(pg,55200,true);await pg.click('#dmAuditInspect');const auditDetail=await pg.$eval('#dmAuditDetail',n=>n.innerText),auditPaused=await pg.evaluate(()=>({t:window.__demo.t,playing:window.__demo.playing}));await sleep(250);const auditHeld=await pg.evaluate(()=>window.__demo.t);await shot('audit-actual-evidence');await pg.click('#dmAuditResume');await sleep(200);
  note('audit inspection exposes actual quote, applied revision and observer gap, pauses, then resumes',auditDetail.includes(run.ev.proposal.quote)&&auditDetail.includes(String(run.ev.approval.op_after))&&/observer|not assessed|not recorded|human check/i.test(auditDetail)&&!auditPaused.playing&&auditHeld===auditPaused.t&&await pg.evaluate(t=>window.__demo.playing&&window.__demo.t>t,auditPaused.t),{detail:auditDetail,paused:auditPaused});
  const softwareScope=await softwareScanScope(pg);note('historical software scan is separately scoped from drill evidence; inspection pauses and resumes',softwareScope.ok,softwareScope);
  await seekTo(pg,1000,true);await pg.focus('#dmPhone .dm-workflow-expand summary');if(!await pg.$eval('#dmPhone .dm-workflow-expand',n=>n.open))await pg.keyboard.press('Enter');await sleep(80);
  const chapterWorkflow=await pg.evaluate(workflowDiagram,'#dmPhone'),chapterMap=await pg.evaluate(mapVisibility,false);note('first chapter retains the connected inspectable workflow beside the actual floor',chapterWorkflow.ok&&chapterMap.ok,{diagram:chapterWorkflow,map:chapterMap});
  const workflowTreeSelector='#dmPhone .dm-workflow-expand[open] > .dm-workflow-tree',workflowDetailSelector=workflowTreeSelector+' > .dm-workflow-detail:not([hidden])';
  let tabReached=false;for(let i=0;i<16;i++){await pg.keyboard.press('Tab');if(await pg.evaluate(s=>document.activeElement?.matches(s+' [data-wf-node="photo"]'),workflowTreeSelector)){tabReached=true;break;}}
  if(!tabReached)throw new Error('Keyboard Tab did not reach photo uncertainty branch');
  const workflowDetails=[];
  for(const [key,pattern]of [['photo',/photo|image/i],['no',/unchanged|cannot be applied/i],['yes',/coordinator.*Apply/i],['handoff',/signed|verifies/i],['audit',/observer/i]]){
    if(key!=='photo')await pg.focus(workflowTreeSelector+' [data-wf-node="'+key+'"]');await pg.keyboard.press(key==='photo'?'Enter':'Space');
    await pg.waitForSelector(workflowDetailSelector,{visible:true,timeout:5000});
    const detail=await pg.$eval(workflowDetailSelector,n=>({text:n.innerText,visible:!n.hidden&&n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0})),paused=await pg.evaluate(()=>({t:window.__demo.t,playing:window.__demo.playing}));await sleep(100);const held=await pg.evaluate(()=>window.__demo.t);
    const closeFocused=await pg.evaluate(s=>document.activeElement===document.querySelector(s+' [data-wf-close]'),workflowDetailSelector);
    if(key==='photo')await shot('workflow-keyboard-photo');await pg.focus(workflowDetailSelector+' [data-wf-close]');await pg.keyboard.press('Enter');const focusReturned=await pg.evaluate((s,k)=>document.activeElement?.matches(s+' [data-wf-node="'+k+'"]'),workflowTreeSelector,key);
    workflowDetails.push({key,...detail,paused:!paused.playing&&paused.t===held,closeFocused,focusReturned,matches:pattern.test(detail.text)});
  }
  await pg.focus(workflowTreeSelector+' [data-wf-node="audit"]');await pg.keyboard.press('Enter');await pg.waitForSelector(workflowDetailSelector,{visible:true,timeout:5000});await pg.focus(workflowDetailSelector+' [data-wf-resume]');
  const resumeFocused=await pg.evaluate(s=>document.activeElement===document.querySelector(s+' [data-wf-resume]'),workflowDetailSelector);await pg.keyboard.press('Enter');await sleep(100);
  note('desktop keyboard reaches photo fork, inspects refusal/approval/outcomes, restores focus and resumes',tabReached&&resumeFocused&&workflowDetails.every(x=>x.visible&&x.paused&&x.closeFocused&&x.focusReturned&&x.matches)&&await pg.evaluate(()=>window.__demo.playing&&!document.querySelector('#dmPhone .dm-workflow-expand')?.open),workflowDetails);
  const allRows=samples.flatMap(x=>x.partner?.rows||[]);
  note('five partner attributions only; built-in floor export is identified asSWEEP',!allRows.some(x=>/F13|Cortea/i.test(x.name))&&allRows.some(x=>x.key==='sweep'&&x.label==='Built into SWEEP')&&allRows.filter(x=>x.label==='Powered by').every(x=>x.on));
  await seekTo(pg,60000); const finalLayouts=[];
  for(const tab of ['summary','phone','model','how','partners','evidence']){await pg.click('[data-fin="'+tab+'"]');await sleep(100);const L=await pg.evaluate(layout,32,24);finalLayouts.push({tab,bad:bad(L),...brief(L)});if(bad(L))await shot('defect-final-'+tab);}
  note('all six detail panels fit after the film',finalLayouts.every(x=>!x.bad),finalLayouts.filter(x=>x.bad));
  await pg.click('[data-fin="phone"]');const features=[];
  for(const f of ['photo','voice','reply','help','move','offline']){await pg.click('[data-phone-feature="'+f+'"]');const a=await pg.$eval('.phone-prototype-screen',n=>n.innerText);await pg.click('#dmPhoneAction');const z=await pg.$eval('.phone-prototype-screen',n=>n.innerText);const L=await pg.evaluate(layout,32,24);features.push({f,changed:a!==z,bad:bad(L)});}
  await shot('phone-prototype-desktop');
  note('all six interactive phone controls change their illustrated state without overlap',features.every(x=>x.changed&&!x.bad),features);
  await seekTo(pg,8000,true);await sleep(400);await pg.keyboard.press('Escape');await sleep(500);
  note('Escape restores incident/selection/view/camera and stops all sound',JSON.stringify(await ctxOf())===JSON.stringify(caller)&&await pg.evaluate(()=>window.__demo.destroyed&&!window.__demo.active&&Object.values(window.__demo.audio).every(a=>a.el.paused)));
  note('caller revision and room facts unchanged',before===JSON.stringify(await J('GET','/api/v10/state?session_uuid='+U)));
  await pg.setViewport({width:390,height:844});await pg.goto(B+'/?screen=start',{waitUntil:'domcontentloaded'});await pg.waitForSelector('#stDemo');delay=HOLD;await pg.click('#stDemo');const mobile=await timing(pg);await shot('opening-mobile');const Lm=await pg.evaluate(layout,16,16);
  note('mobile first paint within300ms, no overlaps/clipping,16px margins',mobile.probe_ms<=300&&bad(Lm)===0,{...mobile,...brief(Lm)});
  delay=0;if(!await playing(pg,180000))throw new Error('Mobile film did not start');
  const mobileLayouts=[];
  for(const t of [1000,8000,13000,19000,22250,26000,30000,34500,36500,38000,41000,42500,45500,47000,50000,54000,55500,58000]){await seekTo(pg,t);await sleep(80);const L=await pg.evaluate(layout,16,16);mobileLayouts.push({t,bad:bad(L),...brief(L)});if(bad(L))await shot('defect-mobile-'+t);}
  note('all seven mobile chapters fit390x844 without overlap or horizontal clipping',mobileLayouts.every(x=>!x.bad),mobileLayouts.filter(x=>x.bad));
  await seekTo(pg,60000);await pg.click('#dmPhoneExplore');await shot('phone-prototype-mobile');await pg.$eval('.phone-prototype',n=>n.scrollIntoView({block:'center'}));await shot('phone-prototype-mobile-action');await pg.click('#dmPhoneAction');await shot('phone-prototype-mobile-result');
  note('mobile photo preview action changes state',await pg.$eval('.phone-prototype-screen',n=>/Photo sent/.test(n.innerText)));
  await pg.keyboard.press('Escape');
  noMlFixture={...run.ev,mode:{no_ml:true,note:'Explicit frontend NO_ML fixture using the same recorded evidence'}};
  await pg.goto(B+'/?screen=start&demo=1',{waitUntil:'domcontentloaded'});if(!await playing(pg,30000))throw new Error('NO_ML fixture did not start: '+JSON.stringify(await pg.evaluate(()=>({text:document.getElementById('demo')?.innerText,ready:window.__demo?.ready,destroyed:window.__demo?.destroyed}))));await seekTo(pg,9000);
  note('NO_ML response produces captions only and never requests synthesis',await pg.evaluate(()=>Object.keys(window.__demo.audio).length===0&&window.__demo.cues.length===0&&document.getElementById('dmCap').textContent.length>0)&&noMlSpeechCalls===0,{dispatch_tts_calls:noMlSpeechCalls});
  await pg.keyboard.press('Escape');note('no page errors',errs.length===0,errs);
  fs.writeFileSync(path.join(OUT,'demo-first-frame.json'),JSON.stringify({at:new Date().toISOString(),duration_contract_ms:60000,run_ms:fin.ms,natural_end:naturalEnd,final_map:finalMap,map_frames:mapFrames,workflow:{opening:openingWorkflow,chapter:chapterWorkflow,map:chapterMap,keyboard:workflowDetails},software_scan_scope:softwareScope,cold,warm,mobile,cues:fin.cues,precise_audio:precise,planned_gaps_ms:plannedGaps,measured_gaps_ms:actualGaps,spoken:intervals,join_frames:joinFrames,help_frames:helpFrames,results:R,layouts,mobileLayouts,note:'Audio signal and transport checks, not a human listening assessment.'},null,2));
  console.log(R.filter(x=>x.ok).length+'/'+R.length+' cinematic demo checks passed');await b.close();process.exit(R.every(x=>x.ok)?0:1);
})().catch(async e=>{console.error(e);if(browserForCleanup)await browserForCleanup.close().catch(()=>{});process.exit(2);});
