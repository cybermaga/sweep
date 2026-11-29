// One real-time headless capture of the native demo; no external video is rendered.
const puppeteer = require('puppeteer-core');
const fs = require('fs'); const path = require('path');
const B = process.env.CONSOLE_URL || 'http://127.0.0.1:18301';
const OUT = process.env.OUT || 'qa/cinematic-demo';
const sleep = ms => new Promise(r=>setTimeout(r,ms));
async function wait(p,fn,timeout=180000) { const t=Date.now(); while(Date.now()-t<timeout){ if(await p.evaluate(fn))return; await sleep(80); } throw new Error('Timed out waiting for demo state'); }
(async()=>{
  fs.mkdirSync(OUT,{recursive:true});
  const b = await puppeteer.launch({executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:'new',args:['--no-sandbox','--autoplay-policy=no-user-gesture-required','--disable-background-timer-throttling']});
  try {
    const p=await b.newPage(); const errors=[]; p.on('pageerror',e=>errors.push(e.stack||e.message)); await p.setViewport({width:1440,height:900});
    if(process.env.NO_ML_FIXTURE==='1'){
      const ev=await (await fetch(B+'/api/demo/prepare',{method:'POST'})).json();ev.mode={no_ml:true,note:'Explicit frontend NO_ML fixture'};
      let speech=0;await p.setRequestInterception(true);p.on('request',r=>{if(r.url().endsWith('/api/dispatch-tts'))speech++;if(r.method()==='POST'&&r.url().endsWith('/api/demo/prepare'))r.respond({status:200,contentType:'application/json',body:JSON.stringify(ev)});else r.continue();});
      await p.goto(B+'/?screen=start&demo=1',{waitUntil:'domcontentloaded'});
      try{await wait(p,()=>window.__demo?.playing,30000);}catch{/* capture the exact failure below */}
      const diagnostic=await p.evaluate(()=>({ready:window.__demo?.ready,playing:window.__demo?.playing,prepared:window.__demo?.prepared,text:document.getElementById('demo')?.innerText,audio:Object.keys(window.__demo?.audio||{})}));
      await p.screenshot({path:path.join(OUT,'no-ml-diagnostic.png')});console.log(JSON.stringify({diagnostic,errors,speech}));return;
    }
    await p.goto(B+'/?demo=1',{waitUntil:'domcontentloaded'});
    await p.waitForSelector('.ff-h'); await p.screenshot({path:path.join(OUT,'opening.png')});
    await wait(p,()=>window.__demo?.playing);
    const captured=[];
    for(const sec of [1,4,8,13,16,19,21.8,22.5,26,29.5,34.5,36,38.5,42.5,46.5,48,51.5,54,56,57,59]) {
      while(await p.evaluate(()=>window.__demo.t)<sec*1000)await sleep(40);
      const state=await p.evaluate(()=>({t:window.__demo.t,chapter:window.__demo.ch,beat:window.__demo.beat,head:document.getElementById('dmH').textContent}));
      await p.screenshot({path:path.join(OUT,`demo-${String(sec).padStart(2,'0')}s.png`),optimizeForSpeed:true});state.after_capture_ms=await p.evaluate(()=>window.__demo.t);captured.push(state);
    }
    await wait(p,()=>window.__demo?.t>=60000);
    const run=await p.evaluate(()=>({duration_ms:window.__demo.endedAt-window.__demo.startedAt,proposal:window.__demo.ev.proposal.engine,asr:window.__demo.ev.voice.engine,cues:window.__demo.cues,session:window.__demo.ev.session_uuid}));
    await p.click('#dmPhoneExplore'); await p.screenshot({path:path.join(OUT,'phone-photo-before.png')});
    await p.click('#dmPhoneAction'); await p.screenshot({path:path.join(OUT,'phone-photo-after.png')});
    for(const feature of ['voice','reply','help','move','offline']) {await p.click(`[data-phone-feature="${feature}"]`);await p.click('#dmPhoneAction');await p.screenshot({path:path.join(OUT,`phone-${feature}.png`)});}
    fs.writeFileSync(path.join(OUT,'capture.json'),JSON.stringify({captured,run,errors},null,2));
    await p.setViewport({width:390,height:844}); // switching isMobile would reload and discard the completed demo
    await p.click('[data-phone-feature="photo"]');await p.screenshot({path:path.join(OUT,'phone-prototype-mobile.png')});
    fs.writeFileSync(path.join(OUT,'capture.json'),JSON.stringify({captured,run,errors},null,2));
    console.log(JSON.stringify({captured:captured.length,run_ms:run.duration_ms,asr:run.asr,proposal:run.proposal,errors}));
    if(errors.length)process.exitCode=1;
  }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
