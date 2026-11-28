// Fresh QA signer stays in memory. No production sessions or keys are read.
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const root = path.resolve(__dirname,'..');
const modules = process.env.SWEEP_QA_MODULES || path.join(root,'node_modules');

const floor = require('../web/receiver/floor.js');
const core = require('../web/js/sweep-core.js');
const media = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json'};
const prefix = '/demo/sweep-receiver/';
const hash = data => crypto.createHash('sha256').update(data).digest();

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'sweep-optical-test-'));
  const out = path.join(tmp,'export');
  const {privateKey,publicKey} = crypto.generateKeyPairSync('ed25519');
  const pin = publicKey.export({format:'jwk'}).x, incident = crypto.randomUUID();
  const exportSite = (key,dir) => spawnSync(process.env.PYTHON || 'python3',[path.join(root,'tools/export_public_receiver.py'),'--out',dir,'--public-key-b64',key,'--incident',incident,'--node-modules',modules],{encoding:'utf8'});
  let browser, server;
  try {
    const result = exportSite(pin,out);
    assert.equal(result.status,0,result.stderr);
    assert.notEqual(exportSite(pin,out).status,0);
    assert.notEqual(exportSite('nYIWycTDMlWakXb1xi1Fw9b1xi1Fw9bCU6Bw5thTi1-VCecDKck',out+'bad').status,0);
    assert.notEqual(exportSite('nYIWycTDMlWakXb1xi1Fw9bCU6Bw5thTi1-VCecDKck',out+'demo').status,0);
    assert.deepEqual(fs.readdirSync(out).sort(), ['core.js','floor.js','index.html','jsQR-LICENSE.txt','jsQR.js','plan.json','profiles','receiver.css','receiver.js','release.json','sw.js'].sort());
    const data=file=>fs.readFileSync(path.join(out,file));
    const plan=core.validateManifest(JSON.parse(data('plan.json')));
    const sha=(await core.fingerprint(plan)).manifest_sha256, n=plan.zones.length;
    const vector=require('../tests/js/floor_vectors.json');
    const production=await floor.verify(vector.payload,{pub:Buffer.from(vector.public_key_hex,'hex'),manifests:[{sha,manifest:plan}],fetchBytes:async name=>data(name),now:vector.issued_at+1});
    assert.equal(production.f.digest,vector.digest);
    const now=Math.floor(Date.now()/1000);
    function packet(rev, options={}) {
      const body=Buffer.alloc(140+2*n), id=options.incident || incident, signer=options.signer || privateKey;
      body.write('SF'); body[2]=1; Buffer.from(id.replaceAll('-',''),'hex').copy(body,3); body.writeUInt32BE(1,19); body.writeUInt16BE(rev,23);
      Buffer.from(sha,'hex').copy(body,25);hash(data('profiles/'+plan.site_id+'.json')).copy(body,57);hash(data('profiles/policy.json')).copy(body,89);
      body[123]=n;body[124+plan.zones.findIndex(z=>z.name.includes('Babylon'))]=options.state || 9;
      body.writeUInt32BE(options.issued || now,124+2*n);body.writeUInt32BE(options.expires || now+600,128+2*n);
      hash(Buffer.from(crypto.createPublicKey(signer).export({format:'jwk'}).x,'base64url')).subarray(0,8).copy(body,132+2*n);
      return Buffer.concat([body,crypto.sign(null,Buffer.concat([Buffer.from('SWEEP_FLOOR_SNAPSHOT/v1\0'),body]),signer)]).toString('base64url');
    }
    const valid=packet(7);
    const checked=await floor.verify(valid,{pub:Buffer.from(pin,'base64url'),manifests:[{sha,manifest:plan}],fetchBytes:async name=>data(name)});
    assert.equal(checked.f.n,39); assert.equal(checked.f.incident,incident);
    const damaged=Buffer.from(valid,'base64url');damaged[damaged.length-1]^=1;
    const verify=payload=>floor.verify(payload,{pub:Buffer.from(pin,'base64url'),manifests:[{sha,manifest:plan}],fetchBytes:async name=>data(name)});
    await assert.rejects(verify(damaged.toString('base64url')),/signature invalid/);
    await assert.rejects(verify(packet(8,{signer:crypto.generateKeyPairSync('ed25519').privateKey})),/unknown key/);
    await assert.rejects(verify(packet(8,{issued:now-50,expires:now-10})),/expired/);
    assert.equal(floor.classify(checked.f,(await verify(packet(6))).f),'STALE');
    assert.equal(floor.classify(checked.f,(await verify(packet(7,{state:3}))).f),'CONFLICT');
    const qrLib=require(path.join(modules,'qrcode-generator/dist/qrcode.js'));
    const qr=qrLib(0,'M');qr.addData(valid,'Byte');qr.make();
    const margin=4,scale=4,size=(qr.getModuleCount()+2*margin)*scale;
    const rgba=new Uint8ClampedArray(size*size*4).fill(255);
    for(let y=0;y<size;y++)for(let x=0;x<size;x++) {
      const row=Math.floor(y/scale)-margin,col=Math.floor(x/scale)-margin;
      if(row>=0 && col>=0 && row<qr.getModuleCount() && col<qr.getModuleCount() && qr.isDark(row,col))rgba.fill(0,4*(y*size+x),4*(y*size+x)+3);
    }
    assert.equal(require(path.join(out,'jsQR.js'))(rgba,size,size).data,valid);
    console.log('Optical fixture PASS: generated QR pixels decoded by the shipped decoder, valid Ed25519, tamper/unknown signer/expired/replay/conflict rejections.');
    // Always exercise service-worker install, cache completeness and scoped fetch offline, with real content hashes.
    const vm=require('node:vm');
    // Render the optical receiver's real view functions in EN and RU, including post-scan priority ordering.
    class Element {
      constructor(){this.children=[];this.textContent='';}
      append(child){this.children.push(child);}
      replaceChildren(){this.children=[];}
      setAttribute(){}
    }
    const nodes={},doc={documentElement:{},getElementById:id=>nodes[id] ||= new Element(),createElement:()=>new Element(),createElementNS:()=>new Element(),addEventListener:()=>{}};
    const phone=vm.createContext({document:doc,navigator:{language:'en'},window:{addEventListener(){}},location:{hash:''},isSecureContext:false,setInterval(){},SweepFloor:floor,plan,frame:checked.f});
    vm.runInContext(data('receiver.js').toString(),phone);
    vm.runInContext("record={manifest:plan};ready=true;words()",phone);
    assert.equal(nodes.heading.textContent,'Scan floor QR');assert.equal(nodes.guide.hidden,false);
    vm.runInContext('draw(frame)',phone);
    assert.equal(nodes.heading.textContent,'Signed floor map');assert.equal(nodes.priority.textContent,'Babylon A.1 · Recheck required · door locked');assert.equal(nodes.guide.hidden,true);
    nodes.ru.onclick();assert.equal(nodes.heading.textContent,'Подписанная карта этажа');assert.match(nodes.priority.textContent,/Babylon A.1 · Перепроверить · дверь заперта/);
    const html=data('index.html').toString();assert.ok(html.indexOf('id="priority"')<html.indexOf('id="scan"'));
    console.log('Responder state rendering PASS: EN and RU title and named priority, prepare→scan→signed map, priority before CTA, setup copy hidden after verification.');
    const absolute='https://receiver.example'+prefix, listeners={}, entries=new Map();
    let cacheNames=[],claimed=false, online=true, corrupt=false;
    const store={match:async name=>entries.get(name)?.clone(),put:async(name,response)=>entries.set(name,response.clone())};
    const caches={open:async name=>{if(!cacheNames.includes(name))cacheNames.push(name);return store;},keys:async()=>cacheNames,delete:async name=>{entries.clear();cacheNames=cacheNames.filter(k=>k!==name);}};
    vm.runInNewContext(data('sw.js').toString(),{self:{registration:{scope:absolute},addEventListener:(name,fn)=>listeners[name]=fn,skipWaiting:async()=>{},clients:{claim:async()=>{claimed=true;}}},caches,URL,Request,Response,Uint8Array,crypto:crypto.webcrypto,fetch:async req=>{
      assert.equal(online,true);const name=(typeof req==='string'?req:req.url).substring(absolute.length);return new Response(corrupt && name==='plan.json'?'{}':data(name));
    }});
    const dispatch=(name,event={})=>new Promise((resolve,reject)=>listeners[name]({...event,waitUntil:value=>Promise.resolve(value).then(resolve,reject),respondWith:value=>Promise.resolve(value).then(resolve,reject)}));
    corrupt=true;await assert.rejects(dispatch('install'));corrupt=false;await dispatch('install');await dispatch('activate');assert.ok(claimed);
    const info=async()=>{let result;await dispatch('message',{data:'verify-cache',ports:[{postMessage:msg=>result=msg}]});return result;};
    assert.ok((await info()).complete);online=false;
    const navigation=await dispatch('fetch',{request:new Request(absolute+'?fresh=1')});assert.match(await navigation.text(),/Prepare receiver/);
    const assetsAtBoot=entries.size;entries.delete(absolute+'jsQR.js');assert.equal((await info()).complete,false);
    console.log('Export/verifier/worker PASS: pinned fresh signer, incident fixture, 39 rooms, '+valid.length+' chars, allowlist, known demo pin rejected, immutable output, corrupt cache refusal, '+assetsAtBoot+' verified resources, nested offline navigation, missing decoder readiness refusal.');
    if(process.argv.includes('--worker-only')) return;
    let disconnect=false;
    const served=[];
    server=http.createServer((req,res)=>{
      const url=new URL(req.url,'http://127.0.0.1');
      if (process.argv.includes('--manual-browser') && url.pathname==='/disconnect' && req.method==='POST') {disconnect=true;res.end('Release origin disabled');return;}
      if (disconnect) {res.writeHead(503).end();return;}
      const name=decodeURIComponent(url.pathname.slice(prefix.length))||'index.html';
      if (!url.pathname.startsWith(prefix)||name.includes('..')||!fs.existsSync(path.join(out,name))) {res.writeHead(404).end();return;}
      served.push(name);res.setHeader('content-type',media[path.extname(name)] || 'text/plain');res.end(data(name));
    });
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    const endpoint='http://127.0.0.1:'+server.address().port+prefix;
    if (process.argv.includes('--manual-browser')) {console.log(endpoint+'\n'+valid);await new Promise(resolve=>process.once('SIGINT',resolve));return;}
    const {default:puppeteer}=await import(require.resolve(path.join(modules,'puppeteer-core')));
    browser=await puppeteer.launch({headless:true,executablePath:process.env.SWEEP_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-sandbox','--disable-dev-shm-usage']});
    const page=await browser.newPage();await page.setViewport({width:390,height:844,isMobile:true});
    await page.goto(endpoint);
    await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Offline ready'),{timeout:25000});
    await page.setOfflineMode(true);await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>!document.querySelector('#scan').disabled);
    const enter=async(payload,expected)=>{
      await page.evaluate(p=>{document.querySelector('details').open=true;document.querySelector('#result').textContent='';document.querySelector('#code').value=p;document.querySelector('#check').click();},payload);
      await page.waitForFunction(s=>document.querySelector('#result').textContent.includes(s),{},expected);
    };
    await enter(valid,'Signature verified');assert.equal(await page.$eval('#heading',x=>x.textContent),'Signed floor map');assert.match(await page.$eval('#rooms',x=>x.textContent),/Babylon A\.1 · Recheck required · door locked/);
    await enter(packet(6),'Older revision');await enter(packet(7,{state:3}),'Conflicting');await enter(valid,'Signature verified');
    await enter(packet(8,{incident:crypto.randomUUID()}),'Incident');await enter(packet(9,{signer:crypto.generateKeyPairSync('ed25519').privateKey}),'unknown key');
    await enter(packet(10,{issued:now-800,expires:now-10}),'expired');await enter('BQ'+'A'.repeat(110),'full-floor QR');
    await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('#rev').textContent.includes('revision 7'));
    await page.goto(endpoint+'#pk=ignored');await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Unexpected key'));
    console.log('Headless mobile-width browser PASS: ready, cold reopened offline, 39 rooms/Babylon locked, replay, conflict, wrong key/incident, expiration, compact refusal, restore, URL-key refusal. Physical optics and sound NOT RUN.');
  } finally {if(browser)await browser.close();if(server?.listening)await new Promise(resolve=>server.close(resolve));fs.rmSync(tmp,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
