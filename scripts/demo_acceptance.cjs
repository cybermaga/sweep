// SWEEP · ▶ 60-second demo release gate. Headless Chrome at real speed with the DEFAULT autoplay policy.
// Two full real-time runs (60 s ± 2 after preparation); one uncut recording: video from the page screencast + an audio track rebuilt
// from the player's own source start/stop log and the exact media it played (labelled: reconstructed mix, not a microphone capture);
// pause/resume keeps position and silences; mute; sound blocked → Enable sound; reduced motion; Escape while preparing; cancel → relaunch;
// All nine locked speech sources with ≥570 ms measured gaps; original clip uncut; exit restores the caller (incident, selection, camera) and
// creates no operations there.   CONSOLE_URL=http://127.0.0.1:8091 OUT=/tmp/sweep-demo-qa node scripts/demo_acceptance.cjs
const puppeteer = require('puppeteer-core'); const fs = require('fs'); const path = require('path'); const { execFileSync, spawnSync } = require('child_process');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18294', OUT = path.resolve(process.env.OUT || '/tmp/sweep-demo-qa');
const FF = '/opt/homebrew/bin/ffmpeg', FP = '/opt/homebrew/bin/ffprobe';
const SKIP_VIDEO = process.env.SKIP_VIDEO !== '0'; // Audio audit by default; external video rendering is deferred.
const CHAPTERS = [['plan',0],['join',6400],['model',12600],['confirm',22000],['help',37800],['handoff',46200],['audit',53200]];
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
async function poll(fn, t = 60000, every = 100) { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = await fn().catch(() => null); if (v) return v; await sleep(every); } return null; }
const R = []; const note = (k, ok, d) => { R.push({ k, ok: !!ok, d }); console.log((ok ? 'PASS ' : 'FAIL ') + k + (d !== undefined ? ' · ' + JSON.stringify(d).slice(0, 300) : '')); };
const J = async (m, u, b, headers={}) => {const response=await fetch(B+u,{method:m,headers:{'Content-Type':'application/json',...headers},body:b?JSON.stringify(b):undefined});const raw=await response.text();if(!response.ok)throw new Error(`${m} ${u}: HTTP ${response.status} ${raw.slice(0,300)}`);try{return JSON.parse(raw);}catch{throw new Error(`${m} ${u}: expected JSON response`);}};
fs.mkdirSync(OUT, { recursive: true });
function spoken(log) {                                   // intervals of audible spoken sources from the player's own log
  const iv = []; const open = {};
  for (const e of log) {
    if(e.src==='say-open')continue;
    if(e.ev==='start')open[e.src]={start:e,playing:null};
    if(e.ev==='media-playing'&&open[e.src]&&!open[e.src].playing)open[e.src].playing=e;
    if(e.ev==='stop'&&open[e.src]){const {start,playing}=open[e.src];iv.push({src:e.src,a:playing?.t??null,b:e.t,a_wall_ms:playing?.wall_ms??null,b_wall_ms:e.wall_ms??null,request_a:start.t,off:start.offset_s,reason:e.reason,media_time_s:e.media_time_s,media_duration_s:e.media_duration_s});delete open[e.src];}
  }
  for (const [src, {start,playing}] of Object.entries(open)) iv.push({src,a:playing?.t??null,b:null,request_a:start.t,off:start.offset_s});
  return iv.sort((x, y) => x.a - y.a);
}
function pcm16(buf) {
  if(buf.toString('ascii',0,4)!=='RIFF'||buf.toString('ascii',8,12)!=='WAVE')throw new Error('Not a RIFF WAV');
  let fmt, data;
  for(let at=12;at+8<=buf.length;){const id=buf.toString('ascii',at,at+4),n=buf.readUInt32LE(at+4);if(at+8+n>buf.length)throw new Error('Truncated WAV');
    if(id==='fmt ')fmt={format:buf.readUInt16LE(at+8),channels:buf.readUInt16LE(at+10),rate:buf.readUInt32LE(at+12),bits:buf.readUInt16LE(at+22)};
    if(id==='data')data=buf.subarray(at+8,at+8+n);at+=8+n+(n&1);}
  if(!fmt||!data||fmt.format!==1||fmt.bits!==16||!fmt.channels||!fmt.rate||data.length%(fmt.channels*2))throw new Error('Unsupported PCM format');
  return {...fmt,data};
}
function compareAudio(original,played,key) {
  if(original.equals(played))return {src:key,ok:true,identical:true,removed_s:0};
  if(key==='voice')return {src:key,ok:false,error:'Original radio bytes changed'};
  try{const a=pcm16(original),b=pcm16(played),sameFormat=a.channels===b.channels&&a.rate===b.rate,frames=b.data.length/(b.channels*2);
    let peak=0,lastLoud=-1;
    for(let i=0;i<a.data.length;i+=2){const v=Math.abs(a.data.readInt16LE(i));if(i>=b.data.length)peak=Math.max(peak,v);if(v>32)lastLoud=Math.floor(i/(a.channels*2));}
    const retainedQuiet=(frames-lastLoud-1)/a.rate;
    return {src:key,ok:sameFormat&&b.data.length<a.data.length&&a.data.subarray(0,b.data.length).equals(b.data)&&peak<=32&&retainedQuiet>=.12,identical:false,removed_s:(a.data.length-b.data.length)/(a.channels*2*a.rate),removed_peak_pcm16:peak,retained_quiet_s:retainedQuiet,rate:a.rate,channels:a.channels};
  }catch(e){return {src:key,ok:false,error:e.message};}
}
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
function naturalFinale() {
  const box=document.getElementById('dmEnd'), action=document.getElementById('dmExplore')||[...(box?.querySelectorAll('button,a')||[])].find(x=>/explore/i.test(x.innerText)),label=box?.querySelector('.end-line,.fin-h,h2,h3');
  const visible=n=>{if(!n)return null;const r=n.getBoundingClientRect(),c=getComputedStyle(n),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);let opaque=true;for(let a=n;a;a=a.parentElement){const s=getComputedStyle(a);if(s.display==='none'||s.visibility==='hidden'||Number(s.opacity)<.9)opaque=false;}return {text:n.innerText,bounds:{x:r.x,y:r.y,width:r.width,height:r.height},rendered:opaque&&c.visibility==='visible'&&r.width>0&&r.height>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,unobscured:!!hit&&(hit===n||n.contains(hit))};};
  return {boxHidden:!box||box.hidden,action:visible(action),label:visible(label)};
}
let browserForCleanup, blockedBrowserForCleanup;
let receipt={at:new Date().toISOString(),status:'running',results:R};
const saveReceipt=()=>fs.writeFileSync(path.join(OUT,'demo-acceptance.json'),JSON.stringify(receipt,null,2));
(async () => {
  // A fresh synthetic caller: deterministic typed coordinator action plus one genuine pending phone signal.
  // The film itself still exercises the actual local ML stack; setup must not depend on inference.
  const unique=()=>require('crypto').randomUUID();
  const U = (await J('POST', '/api/sessions', { preset: 'kalle-code-1og-full', simulation:true })).session_uuid;
  const manifest=(await J('GET',`/api/state?session_uuid=${U}`)).manifest;
  const houston=manifest.zones.find(z=>/^Houston\b/.test(z.name)),garden=manifest.zones.find(z=>/^Garden\b/.test(z.name));
  if(!houston||!garden)throw new Error('Caller fixture rooms are missing from the selected manifest');
  const callerRevision=(await J('GET', `/api/v10/state?session_uuid=${U}`)).op_rev;
  const proposed=await J('POST','/api/reports/analyze',{session_uuid:U,request_id:unique(),source:'typed',engine:'rules',transcript:`${houston.name} is clear.`,callsign:'Op',focus:[houston.slot],expected_op_rev:callerRevision});
  if(proposed.status!=='READY_TO_APPLY'||proposed.engine!=='rules'||proposed.items.length!==1||proposed.items[0].slot!==houston.slot)throw new Error('Typed caller proposal did not bind exactly to Houston');
  const committed=await J('POST','/api/reports/commit',{session_uuid:U,proposal_id:proposed.proposal_id,expected_op_rev:callerRevision,request_id:unique()});
  const appliedState=await J('GET', `/api/v10/state?session_uuid=${U}`);
  if(committed.outcome!=='ACCEPTED'||committed.duplicate||appliedState.op_rev<=callerRevision||appliedState.zones.find(z=>z.slot===houston.slot)?.inspection!=='REPORTED_CLEAR')throw new Error('Caller baseline must contain one genuinely applied report');
  const tok = (await J('POST', '/api/field/tokens', { session_uuid: U, role: 'warden', callsign: 'Op', ttl_s: 3600 })).token;
  const pendingAck=await J('POST','/api/field/upload',{signal:'smoke',room_slot:garden.slot},{'X-Field-Token':tok,'X-Idem-Key':unique()});
  const pending=(await J('GET',`/api/inbox?session_uuid=${U}&filter=all`)).items.find(i=>i.id===pendingAck.report_id);
  const pendingState=await J('GET',`/api/v10/state?session_uuid=${U}`);
  if(!pending||pending.status!=='PROPOSAL_READY'||pending.proposal?.engine!=='rules'||pending.proposal.items.length!==1||pending.proposal.items[0].slot!==garden.slot||pendingState.op_rev!==appliedState.op_rev||pendingState.zones.find(z=>z.slot===garden.slot)?.smoke!==false)throw new Error('Caller must retain a real pending smoke report without changing approved room facts');
  const snap = async () => { const st = await J('GET', `/api/v10/state?session_uuid=${U}`); const ib = await J('GET', `/api/inbox?session_uuid=${U}&filter=all`);
    return JSON.stringify({ op: st.op_rev, counts: st.counts, zones: st.zones.map((z) => [z.inspection, z.door, z.smoke]), items: ib.items.map((i) => [i.id, i.status, i.proposal && i.proposal.status]).sort() }); };
  const before = await snap();
  const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new',
    defaultViewport: null, protocolTimeout: 600000, args: ['--no-sandbox', '--window-size=1440,980', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
    ignoreDefaultArgs: ['--mute-audio'] });          // default autoplay policy; an occluded visible window must keep rendering
  browserForCleanup = b;
  const pg = (await b.pages())[0] || await b.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.evaluateOnNewDocument(() => {
    const blobs = new Map(), create = URL.createObjectURL, revoke = URL.revokeObjectURL;
    Object.defineProperty(window, '__qaAudioBlobs', { value: blobs });
    URL.createObjectURL = function (object) { const url = Reflect.apply(create, this, arguments); if (object instanceof Blob) blobs.set(url, object); return url; };
    URL.revokeObjectURL = function (url) { const result = Reflect.apply(revoke, this, arguments); blobs.delete(String(url)); return result; };
  });
  await pg.setViewport({ width: 1440, height: 900 });
  await pg.goto(`${B}/?session=${U}`, { waitUntil: 'domcontentloaded' });
  await poll(() => pg.evaluate(() => window.__atlas && window.__atlas.ready && window.__atlas.S.live), 60000);
  await pg.evaluate(() => { const S = window.__atlas.S; S.selRoom = S.manifest.zones.find((x) => /Jungle/.test(x.name)).slot; window.__atlas.ctx_render(); window.__atlas.scene && window.__atlas.scene.rotate(35); }); await sleep(800);
  const ctxOf = () => pg.evaluate(() => ({ sel: window.__atlas.S.selRoom, u: window.__atlas.S.u, view: window.__atlas.S.view, pose: window.__atlas.scene && JSON.stringify(window.__atlas.scene.pose()) }));
  const caller = await ctxOf();
  const btn = await pg.evaluate(() => { const r = document.getElementById('demoLaunch').getBoundingClientRect(); return { text: document.getElementById('demoLaunch').textContent, x: r.right, y: r.top }; });
  note('Product demo launch is visible at the upper right of an open incident', /Product demo|60-second demo/.test(btn.text) && btn.x > 1300 && btn.y < 60, btn);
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
  if (!SKIP_VIDEO) await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1 }); const rec0 = Date.now() / 1000;
  const tAtRec0 = await pg.evaluate(() => window.__demo.t);                  // show time (ms) when the recording started
  for (const [s, name] of [[1000,'plan'],[8000,'join'],[16000,'model'],[19000,'correction'],[22500,'readback'],[30000,'confirm'],[34500,'approval'],[38500,'photo'],[42500,'guidance'],[48000,'handoff'],[54000,'svg'],[55500,'legal'],[57000,'security']]) {
    await poll(() => pg.evaluate((x) => window.__demo.t >= x, s), 70000, 40); await pg.screenshot({ path: `${OUT}/frame-${String(s / 1000).padStart(2, '0')}-${name}.png` });
  }
  await poll(() => pg.evaluate(() => !window.__demo.playing && window.__demo.t >= 60000), 15000, 50);
  await sleep(1200); if (!SKIP_VIDEO) await cdp.send('Page.stopScreencast'); const rec1 = Date.now() / 1000;
  const run1 = await pg.evaluate(() => ({ ms: Math.round(window.__demo.endedAt - window.__demo.startedAt), log: window.__demo.log, cues: window.__demo.cues, blocked: window.__demo.soundBlocked, audio:Object.values(window.__demo.audio).map(a=>({src:a.key,at:a.at,dur_s:a.dur,text:a.text,dropped:!!a.dropped})) }));
  const naturalEnd=await pg.evaluate(naturalFinale);
  note('natural ending exposes a rendered unobscured Explore action and final label',!naturalEnd.boxHidden&&naturalEnd.action?.rendered&&naturalEnd.action.unobscured&&/explore|evidence/i.test(naturalEnd.action.text)&&naturalEnd.label?.rendered&&naturalEnd.label.unobscured&&naturalEnd.label.text.trim().length>0,naturalEnd);
  note('run 1: one click → drill prepared before the clock, then 60 s ± 2 at real speed', run1.ms >= 58000 && run1.ms <= 62000, { prepare_ms: prepMs, show_ms: run1.ms });
  const iv = spoken(run1.log);
  const actualGaps=iv.slice(1).map((x,i)=>iv[i].reason!=='ended'||iv[i].b_wall_ms==null||x.a_wall_ms==null?-Infinity:x.a_wall_ms-iv[i].b_wall_ms);
  const precise=run1.audio.slice().sort((a,b)=>a.at-b.at), plannedGaps=precise.slice(1).map((x,i)=>x.at-precise[i].at-precise[i].dur_s*1000);
  const voice = iv.find((x) => x.src === 'voice'); const clip = (run1.cues || []).find((c) => c.src === 'voice');
  const naturalComplete=x=>x.a!=null&&x.b!=null&&x.reason==='ended'&&x.off===0&&Number.isFinite(x.media_time_s)&&Number.isFinite(x.media_duration_s)&&Math.abs(x.media_time_s-x.media_duration_s)<=.02&&Math.abs(x.media_duration_s-(precise.find(a=>a.src===x.src)?.dur_s??Infinity))<=.001;
  const voiceUncut = voice && clip && naturalComplete(voice);
  const ev = await pg.evaluate(() => window.__demo.ev);
  note('all nine exact speech sources load at locked times without dropped cues',precise.length===9&&SPEECH.every(([src,at,words],i)=>precise[i]?.src===src&&precise[i].at===at&&precise[i].text===(words??(src==='voice'?ev.voice.transcript:ev.readback.text))&&precise[i].dur_s>0&&!precise[i].dropped)&&run1.cues.length===9&&run1.cues.every(c=>!c.dropped),{audio:precise,dropped:run1.cues.filter(c=>c.dropped)});
  note('scheduled and actual speech gaps are at least570ms; all nine sources play completely, original voice uncut and sound enabled',
    plannedGaps.length===8&&plannedGaps.every(x=>x>=570)&&iv.length===9&&JSON.stringify(iv.map(x=>x.src))===JSON.stringify(SPEECH.map(x=>x[0]))&&actualGaps.every(x=>x>=570)&&iv.every(naturalComplete)&&voiceUncut&&!run1.blocked,
    {planned_gaps_ms:plannedGaps,measured_gaps_ms:actualGaps,sources:iv,clip_s:clip?.dur_s});
  note('evidence from a real drill: entrance identity, door-label room source, local Whisper, Qwen proposal, read-back Yes, Bravo 0 changes, op change, verifier OK, separate incident',
    ev.entrance.token === 'withheld' && /door label/.test(ev.location.source) && ev.voice.engine === 'mlx_whisper' && /locked/i.test(ev.proposal.quote) && ev.readback.answer === 'yes' && ev.blanket.items === 0 && ev.approval.op_after > ev.approval.op_before && ev.signed.verify.ok && ev.session_uuid !== U,
    { asr: ev.voice.engine, s: ev.voice.latency_s, model: ev.proposal.engine, quote: ev.proposal.quote, rb: ev.readback.text, op: [ev.approval.op_before, ev.approval.op_after] });
  note('seven locked chapters, actual rejected report, photo and current floor evidence',await pg.evaluate(expected=>JSON.stringify(window.__demo.chapters.map(x=>[x.id,x.at]))===JSON.stringify(expected)&&window.__demo.auditMatrix?.length===5&&/^[a-f0-9]{64}$/.test(window.__demo.floorSheet?.sha256),CHAPTERS)&&ev.rejection.apply_http===409&&ev.rejection.op_before===ev.rejection.op_after&&ev.rejection.report_id!==ev.voice.report_id&&ev.photo.stored&&ev.photo.op_before===ev.approval.op_after&&ev.photo.op_after===ev.approval.op_after);
  note('help guidance references the actual post-Apply revision and no certified escape route',ev.guidance?.op_rev===ev.approval.op_after&&ev.guidance.path_certified===false&&ev.guidance.path_rooms.length===0);
  note('human Apply visual stays locked to34.4s',await pg.evaluate(()=>window.__demo.beats.find(x=>x.id==='click')?.t===34400));
  const helpTiming=await pg.evaluate(()=>({help:window.__demo.beats.filter(x=>x.t>=37800&&x.t<46200).map(x=>[x.id,x.t])}));
  note('help follows Apply with photoReply37.8s and guidance42s',JSON.stringify(helpTiming.help)===JSON.stringify([['photoReply',37800],['guidance',42000]]),helpTiming);
  const helpFrames=[];
  for(const t of [37850,41950,42050,46150]){await pg.evaluate(x=>window.__demo.seek(x,false),t);await sleep(100);helpFrames.push(await pg.evaluate(()=>{const d=window.__demo;return {t:d.t,beat:d.beat,head:document.getElementById('dmH').innerText,phone:document.getElementById('dmPhone').innerText,desk:document.getElementById('dmDesk').innerText,images:[...document.querySelectorAll('#dmPhone img.dm-real-photo,#dmDesk img.dm-coordinator-photo')].map(x=>({src:x.getAttribute('src'),loaded:x.complete&&x.naturalWidth>0})),helper:document.querySelector('#dmDesk .dm-helper-answer')?.innerText??null,expectedHelper:d.helper};}));}
  const steady=(a,b)=>a.beat===b.beat&&a.head===b.head&&a.phone===b.phone&&a.desk===b.desk;
  note('stable4.2s photo/reply and4.2s simultaneous actual guidance/helper use their recorded source receipts',steady(helpFrames[0],helpFrames[1])&&steady(helpFrames[2],helpFrames[3])&&helpFrames.slice(0,2).every(x=>x.images.length===2&&x.images.every(i=>i.src===ev.photo.url&&i.loaded)&&x.phone.includes(ev.photo.reply)&&x.desk.includes(ev.photo.source_label))&&helpFrames.slice(2).every(x=>x.phone.includes(ev.guidance.headline)&&x.expectedHelper?.answer&&x.helper===x.expectedHelper.answer&&x.expectedHelper.snapshot_op_rev===ev.approval.op_after),helpFrames);
  const headlines=[];
  for(const [,t]of CHAPTERS){await pg.evaluate(x=>window.__demo.seek(x+100,false),t);headlines.push(await pg.$eval('#dmH',n=>n.innerText));}
  note('chapter headlines contain no named blackout news',headlines.every(x=>!/Spain|Portugal|Berlin|Köpenick/i.test(x)),headlines);
  const softwareScope=await softwareScanScope(pg);note('historical software scan is separately scoped from drill evidence; inspection pauses and resumes',softwareScope.ok,softwareScope);
  const bravo=[];for(const t of [12700,16650,21700]){await pg.evaluate(x=>window.__demo.seek(x,false),t);bravo.push(await pg.$eval('.dm-bravo-proof',n=>({text:n.innerText,visible:n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0})));}
  note('actual Bravo zero-change proof stays visible throughout model',ev.blanket.items===0&&bravo.every(x=>x.visible&&x.text.includes(ev.blanket.text)&&/\b0\b/.test(x.text)&&x.text===bravo[0].text),bravo);
  const rxAt=await pg.evaluate(()=>window.__demo.beats.find(x=>x.id==='verified')?.t);if(!Number.isFinite(rxAt))throw new Error('Verified responder beat required');await pg.evaluate(t=>window.__demo.seek(t+50,false),rxAt);
  const rxMap=await pg.evaluate(()=>{const n=document.querySelector('#dmPhone .rx-mini'),r=n?.getBoundingClientRect();return {map:!!r&&r.width>0&&r.height>0,makers:document.getElementById('dmRxMakers')?.innerText,babylon:document.getElementById('dmRxBabylon')?.innerText};});
  const priority=ev.signed.verify.zones.find(z=>z.insp==='PERSON_INSIDE'),locked=ev.signed.verify.zones.find(z=>/Babylon/.test(z.name));
  note('verified responder immediately sees actual signed mini-map and priority targets',rxMap.map&&priority&&locked&&rxMap.makers?.includes(priority.name)&&rxMap.babylon?.includes(locked.name),rxMap);
  await pg.evaluate(()=>window.__demo.seek(60000,false));
  // recording: constant 30 fps video + audio rebuilt from the sources the player actually started, at their logged show times
  const dir = path.join(OUT, 'frames');
  if (!SKIP_VIDEO) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
  const n = Math.ceil((rec1 - rec0) * 30); let j = -1, w = -1, lastFile = null;
  for (let k = 0; k < n; k++) { const t = rec0 + k / 30; while (j + 1 < frames.length && frames[j + 1].t <= t) j++; const fn = path.join(dir, `f${String(k).padStart(6, '0')}.jpg`); if (j < 0) { fs.writeFileSync(fn, Buffer.from(frames[0].data, 'base64')); continue; } if (j !== w) { fs.writeFileSync(fn, Buffer.from(frames[j].data, 'base64')); w = j; lastFile = fn; } else fs.linkSync(lastFile, fn); }
  }
  const media = {};
  const mdir = path.join(OUT, 'media'); fs.mkdirSync(mdir, { recursive: true });
  // Export the exact blob sources used by this player, including its locally synthesised narration.
  // The historical backend narration list can differ from the film's current say-* sources.
  const playedMedia = await pg.evaluate(async () => {
    const result = {};
    for (const [key, a] of Object.entries(window.__demo.audio)) {
      if (!/^[a-z0-9-]+$/.test(key) || !a.el.src.startsWith('blob:' + location.origin + '/')) throw new Error('Unexpected audio source');
      const playedBlob = window.__qaAudioBlobs.get(a.el.src);
      if (!(playedBlob instanceof Blob)) throw new Error('Played audio Blob was not captured or was revoked');
      const bytes = new Uint8Array(await playedBlob.arrayBuffer()); let bin = '';
      for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const originalUrl=new URL(a.raw_url,location.origin);
      if(originalUrl.origin!==location.origin)throw new Error('Unexpected original audio origin');
      const response=await fetch(originalUrl);if(!response.ok)throw new Error('Original audio unavailable');
      const original=new Uint8Array(await response.arrayBuffer());let raw='';
      for(let i=0;i<original.length;i+=8192)raw+=String.fromCharCode(...original.subarray(i,i+8192));
      result[key] = {played:btoa(bin),original:btoa(raw)};
    }
    return result;
  });
  const sourceComparisons=[];
  for (const [key, encoded] of Object.entries(playedMedia)) {const played=Buffer.from(encoded.played,'base64'),original=Buffer.from(encoded.original,'base64');const file=path.join(mdir,key+'.wav');fs.writeFileSync(file,played);fs.writeFileSync(path.join(mdir,key+'-original.wav'),original);media[key]=file;sourceComparisons.push(compareAudio(original,played,key));}
  note('independent PCM audit: original radio byte-identical; narration keeps identical samples and format, removing only quiet suffix with120ms retained',sourceComparisons.length===9&&sourceComparisons.every(x=>x.ok),sourceComparisons);
  note('every played speech interval has its exact player media bytes', iv.every(x => !!media[x.src]), {sources:iv.map(x=>x.src)});
  const inputs = [], filters = []; let idx = 0;
  for (const x of iv) {
    if (!media[x.src]) continue;
    const rel = x.a - tAtRec0; const skip = Math.max(0, -rel) / 1000; const delay = Math.max(0, Math.round(rel));
    const dur = ((x.b ?? 60000) - x.a) / 1000 - skip; if (dur <= 0) continue;
    inputs.push('-i', media[x.src]);
    filters.push(`[${idx + (SKIP_VIDEO ? 0 : 1)}:a]atrim=start=${((x.off || 0) + skip).toFixed(3)}:duration=${dur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,adelay=${delay}|${delay}[a${idx}]`); idx++;
  }
  const mixed = path.join(OUT, SKIP_VIDEO ? 'demo-audio-audit.wav' : 'demo-60s-uncut.mp4');
  execFileSync(FF, ['-y', '-loglevel', 'error', ...(!SKIP_VIDEO ? ['-framerate', '30', '-i', path.join(dir, 'f%06d.jpg')] : []), ...inputs, '-filter_complex', `${filters.join(';')};${Array.from({ length: idx }, (_, i) => `[a${i}]`).join('')}amix=inputs=${idx}:normalize=0,apad[aout]`,
    ...(SKIP_VIDEO ? ['-map', '[aout]', '-c:a', 'pcm_s16le', '-t', '60'] : ['-map', '0:v', '-map', '[aout]', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart']), mixed]);
  if (!SKIP_VIDEO) fs.rmSync(dir, { recursive: true, force: true });
  const streams = execFileSync(FP, ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', mixed]).toString().trim().split('\n');
  const vdur = +execFileSync(FP, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mixed]).toString().trim();
  // audible check of the clip window in the exported mix: mean volume while Alpha speaks vs a silent span before it
  const vv = (a, d) => { const o = spawnSync(FF, ['-hide_banner', '-ss', String(a), '-t', String(d), '-i', mixed, '-af', 'volumedetect', '-vn', '-f', 'null', '-']).stderr.toString(); const m = o.match(/mean_volume: (-?[\d.]+) dB/); return m ? +m[1] : null; };
  const quiet = iv.slice(1).map((x,i)=>({a:iv[i].b,b:x.a})).find(g=>g.a!=null&&g.b-g.a>=300);
  const vClip = voice ? vv((voice.a - tAtRec0) / 1000 + 0.2, Math.min(4,clip.dur_s-.3)) : null, vGap = quiet ? vv((quiet.a + 50 - tAtRec0)/1000, (quiet.b-quiet.a-100)/1000) : null;
  note('60-second reconstructed audio mix has an audible clip and a quiet speech gap; optional video stream is present when requested',
    (SKIP_VIDEO || streams.includes('video')) && streams.includes('audio') && vdur >= 59 && vClip != null && vClip > -45 && (vGap == null || vGap < vClip - 15), { file: mixed, seconds: vdur, streams, clip_dB: vClip, gap_dB: vGap, note:'Exact source media and player timing; not a speaker/microphone capture or Web Audio output recording.' });
  // ---- run 2: Restart at real speed with pause/resume, mute, captions
  await pg.click('#dmReplay'); await poll(() => pg.evaluate(() => window.__demo.playing && window.__demo.t < 2000), 5000, 30);
  await poll(() => pg.evaluate(() => window.__demo.t >= 18000), 24000, 30);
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
  const replayEnd=await pg.evaluate(naturalFinale);
  note('run 2: second real-time playback ends with visible unobscured final controls (wall time includes the2s pause)',run2>=60000&&run2<=64500&&!replayEnd.boxHidden&&replayEnd.action?.rendered&&replayEnd.action.unobscured&&replayEnd.label?.rendered&&replayEnd.label.unobscured,{wall_ms:run2,finale:replayEnd});
  // ---- exit from several chapters restores the caller; no trailing audio
  const exits = [];
  for (const at of [3000,8000,18000,27000,40000,49000,56000]) {
    await pg.evaluate(x=>window.__demo.seek(x,true),at); await sleep(350);
    await pg.keyboard.press('Escape'); await sleep(400);
    const st = await ctxOf(); const silent = await pg.evaluate(() => [...document.querySelectorAll('audio')].every((a) => a.paused) && (!window.__demo || window.__demo.destroyed));
    exits.push({ at, ok: st.sel === caller.sel && st.u === caller.u && st.pose === caller.pose && st.view === caller.view && silent });
    if (at !== 56000) { await pg.click('#demoLaunch'); await poll(() => pg.evaluate(() => window.__demo && window.__demo.playing), 60000, 50); }
  }
  note('Exit/Escape at every chapter returns to the same incident, selection, view and camera, with no trailing audio', exits.every((x) => x.ok), exits);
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
  await b.close(); browserForCleanup=null; // Only one headless Chrome process is permitted.
  // Preserve the completed unrestricted real runs even if the late fallback-only check fails.
  receipt={...receipt,prepare_ms:prepMs,run1_ms:run1.ms,natural_end:naturalEnd,software_scan_scope:softwareScope,run2_wall_ms:run2,cues:run1.cues,precise_audio:precise,planned_gaps_ms:plannedGaps,measured_gaps_ms:actualGaps,source_comparisons:sourceComparisons,spoken:iv,help_timing:helpTiming,help_frames:helpFrames,recording:mixed,evidence:ev,visible:false,video_rendered:!SKIP_VIDEO,
    audio_note:'Exact source bytes reconstructed at actual media-playing times; not a microphone or Web Audio output capture.',
    natural_browser_audio:{scope:'Unrestricted main runs, started with a real launch click; no play override was installed.',run1_sound_blocked:run1.blocked,natural_completed_sources:iv.filter(x=>x.reason==='ended').length},
    fallback_policy:{mode:'Controlled NotAllowedError simulation in a separate fresh browser only.',unforced_without_gesture:'Not asserted. Headless Chrome can permit playback despite the autoplay-policy flag; this check does not claim a natural browser block.'}};
  saveReceipt();
  try {
    const b2=await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:'new',protocolTimeout:90000,args:['--no-sandbox','--disable-backgrounding-occluded-windows'],ignoreDefaultArgs:['--mute-audio']});
    blockedBrowserForCleanup=b2;
    const p2=await b2.newPage();await p2.setViewport({width:1280,height:720});
    const fallbackErrors=[];p2.on('pageerror',e=>fallbackErrors.push(e.message));
    await p2.evaluateOnNewDocument(()=>{
      const nativePlay=HTMLMediaElement.prototype.play;
      const policy={simulated:true,trustedUnlock:false,rejections:0,delegated:0,nativeResolved:0};
      Object.defineProperty(window,'__qaAutoplayPolicy',{value:policy});
      document.addEventListener('click',event=>{if(event.isTrusted&&event.target instanceof Element&&event.target.closest('#dmEnable'))policy.trustedUnlock=true;},true);
      HTMLMediaElement.prototype.play=function(){
        if(!policy.trustedUnlock){policy.rejections++;return Promise.reject(new DOMException('QA controlled autoplay policy requires the trusted Enable sound click','NotAllowedError'));}
        policy.delegated++;const result=Reflect.apply(nativePlay,this,arguments);
        return Promise.resolve(result).then(value=>{policy.nativeResolved++;return value;});
      };
    });
    const client=await p2.target().createCDPSession();
    const observe=async()=>{const r=await client.send('Runtime.evaluate',{expression:`JSON.stringify({policy:window.__qaAutoplayPolicy,flag:window.__demo?.soundBlocked,button:!!document.getElementById('dmEnable'),t:window.__demo?.t,log:window.__demo?.log||[],active:window.__demo?.active?{src:window.__demo.active.key,paused:window.__demo.active.el.paused,time:window.__demo.active.el.currentTime}:null})`,returnByValue:true,userGesture:false});return JSON.parse(r.result.value||'null');};
    await p2.goto(`${B}/?screen=start&demo=1`,{waitUntil:'domcontentloaded',timeout:30000});
    const blocked=await poll(async()=>{const o=await observe();return o?.button&&o.flag&&o.policy?.rejections>0?o:null;},60000,100);
    if(!blocked)throw Error('Controlled fallback did not expose Enable sound within60s');
    await p2.screenshot({path:path.join(OUT,'autoplay-controlled-block.png')});
    await p2.click('#dmEnable'); // A trusted browser input is the sole unlock.
    const after=await poll(async()=>{const o=await observe();return o?.policy?.trustedUnlock&&o.policy.nativeResolved>0&&!o.button&&o.log.some(e=>e.ev==='media-playing')&&o.active&&!o.active.paused&&o.active.time>.05?o:null;},12000,100);
    receipt.fallback_policy={...receipt.fallback_policy,blocked,after,page_errors:fallbackErrors};
    note('controlled unavailable-autoplay simulation: trusted Enable sound click releases real native Blob playback',!!after&&fallbackErrors.length===0,{blocked,after,page_errors:fallbackErrors,simulation:true});
    await p2.screenshot({path:path.join(OUT,'autoplay-controlled-enabled.png')});
    await p2.keyboard.press('Escape');
  } catch(error) {
    receipt.fallback_policy={...receipt.fallback_policy,error:error.message};
    note('controlled unavailable-autoplay fallback completed',false,{error:error.message,simulation:true});
  } finally {
    if(blockedBrowserForCleanup)await blockedBrowserForCleanup.close().catch(()=>{});blockedBrowserForCleanup=null;
    receipt.status=R.every(x=>x.ok)?'passed':'failed';saveReceipt();
  }
  const pass = R.filter((r) => r.ok).length; console.log(`${pass}/${R.length} demo checks passed`);
  process.exit(pass === R.length ? 0 : 1);
})().catch(async (e) => { console.error(e);receipt.status='error';receipt.error=e.message;saveReceipt();await Promise.allSettled([browserForCleanup?.close(), blockedBrowserForCleanup?.close()]); process.exit(2); });
