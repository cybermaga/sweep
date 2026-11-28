'use strict';
const releaseId = '__RELEASE_ID__';
const $ = id => document.getElementById(id);
const ns = 'http://www.w3.org/2000/svg';
let config, record, database, pub, displayed, stream, requestId = 0, scanning = false, checking = false;
let language = (navigator.language || 'en').toLowerCase().startsWith('ru') ? 'ru' : 'en';
let ready = false;
let preparationFailure = '';
const t = (english,russian) => language === 'ru' ? russian : english;
function stateLabel(state) {
  return {NO_REPORT:t('No report','Доклада нет'),UNCONFIRMED:t('Recheck required','Перепроверить'),REPORTED_CLEAR:t('Reported clear','Осмотрено, людей нет'),PERSON_INSIDE:t('Person reported','Сообщили о человеке')}[state];
}
function words() {
  document.documentElement.lang=language;
  $('en').setAttribute('aria-pressed',String(language==='en'));
  $('ru').setAttribute('aria-pressed',String(language==='ru'));
  $('role').textContent=t('Responder','Спасатель');
  $('heading').textContent=displayed ? t('Signed floor map','Подписанная карта этажа') : ready ? t('Scan floor QR','Сканируйте QR этажа') : t('Prepare receiver','Подготовка приёмника');
  $('guide').hidden=!!displayed;
  $('guide').textContent=ready ? t('Turn off Wi-Fi and mobile data. Point the scanner at the Mac’s full-floor data QR.','Отключите Wi-Fi и сотовые данные. Наведите сканер на QR всего этажа на Mac.') : t('Keep this page connected until setup finishes.','Оставайтесь в сети до окончания подготовки.');
  $('status').textContent=preparationFailure ? t('Preparation incomplete. ','Подготовка прервана. ')+explain(preparationFailure) : displayed ? '' : ready ? t('Offline ready · KALLE 1. OG · full-floor QR','Готов к работе без сети · KALLE 1. OG · QR всего этажа') : t('Preparing this phone…','Подготавливаем телефон…');
  $('scan').textContent=scanning ? t('Cancel camera','Закрыть камеру') : displayed ? t('Scan next update','Сканировать обновление') : t('Scan full-floor data QR','Сканировать QR всего этажа');
  $('enter').textContent=t('Enter a full-floor code','Ввести код всего этажа');
  $('codelabel').textContent=t('Signed code from the coordinator','Подписанный код от координатора');
  $('check').textContent=t('Verify code','Проверить код');
  $('roomlist').textContent=t('All 39 rooms','Все 39 помещений');
  $('map').setAttribute('aria-label',t('Schematic outlines on the KALLE floor','Схема помещений этажа KALLE'));
  $('scope').textContent=t('Optical receiver · schematic floor plan. Use the LAN receiver for compact QR or sound.','Оптический приёмник · схема этажа. Для компактного QR или звука используйте приёмник локальной сети.');
}
function explain(message) {
  if(language!=='ru')return message;
  const pairs=[
    [/Unexpected key/,'Ссылка содержит посторонний ключ. Откройте официальный адрес приёмника.'],
    [/unknown key|signature invalid/,'Подпись или ключ не совпадают с ключом координатора.'],
    [/expired/,'Срок действия снимка истёк. Запросите новый QR.'],
    [/revisio.*ignored|Conflicting|Older revision/,'Получен устаревший или противоречивый снимок. Сохранена предыдущая ревизия.'],
    [/full-floor QR/,'Выберите на Mac подписанный QR всего этажа (39 помещений).'],
    [/Incident|validity window/,'Не совпадает инцидент или срок действия.'],
    [/venue|operational profile|policy|plan|zones/,'Снимок не соответствует сохранённому плану или правилам.'],
    [/future/,'Проверьте время на телефоне.'],
    [/HTTPS/,'Откройте доверенный HTTPS-адрес в браузере с камерой и поддержкой проверки подписи.'],
    [/cache|incomplete|required offline|timed out|worker|fetch|register/i,'Подключитесь и снова откройте ссылку подготовки.'],
    [/storage|database/i,'Не удалось сохранить приёмник. Проверьте свободное место.']
  ];
  return pairs.find(([pattern])=>pattern.test(message))?.[1] || t(message,'Не удалось проверить данные. Повторите подготовку или сканирование.');
}
function localTime(seconds){return new Date(seconds*1000).toLocaleTimeString(language==='ru'?'ru-RU':'en-GB');}
function ageLabel(age){return language==='en' ? SweepFloor.fmtAge(age) : age===253?'за 253 мин или более до выпуска':'за '+age+' мин до выпуска';}


async function bytes(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('A required offline file is unavailable');
  return new Uint8Array(await response.arrayBuffer());
}
function echoCache(worker) {
  return new Promise((resolve,reject) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => { channel.port1.close(); reject(new Error('Offline setup timed out. Reopen while connected.')); }, 5000);
    channel.port1.onmessage = ({data}) => { clearTimeout(timeout); channel.port1.close(); resolve(data); };
    worker.postMessage('verify-cache', [channel.port2]);
  });
}
function getArchive() {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open('sweep-optical:' + new URL('.', location.href).pathname,1);
    req.onupgradeneeded = () => req.result.createObjectStore('verified');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('verified','readwrite');
      const store = tx.objectStore('verified');
      store.put(true,'storage-test');
      store.delete('storage-test');
      tx.oncomplete = () => resolve(db);
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('Device storage is read-only')); };
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Close other receiver tabs and reopen setup.'));
  });
}
function keep(frame, payload) {
  // Read, compare and write within one transaction, including concurrent tabs.
  return new Promise((resolve,reject) => {
    const tx = database.transaction('verified',payload ? 'readwrite':'readonly');
    const store = tx.objectStore('verified');
    const key = config.incident + ':' + config.public_key_b64 + ':' + config.manifest_sha256;
    const get = store.get(key);
    let value, problem;
    get.onsuccess = () => {
      value = get.result;
      if (!payload) return;
      const kind = SweepFloor.classify(value,frame);
      if (kind === 'STALE' || kind === 'CONFLICT') { problem = new Error(kind === 'STALE'?'Older revision ignored':'Conflicting copy of this revision ignored'); tx.abort(); return; }
      if (kind !== 'DUPLICATE') store.put({incident:frame.incident,op_rev:frame.op_rev,digest:frame.digest,payload},key);
    };
    tx.oncomplete = () => resolve(value);
    tx.onabort = tx.onerror = () => reject(problem || tx.error || new Error('Device storage unavailable'));
  });
}
function draw(frame) {
  displayed = frame; $('situation').hidden = false;
  const zones = record.manifest.zones;
  const widths = zones.map(z => z.rect[0] + z.rect[2]), depths = zones.map(z => z.rect[1]+z.rect[3]);
  const map = $('map'); map.replaceChildren();
  map.setAttribute('viewBox', '0 0 '+(Math.max(...widths)+1)+' '+(Math.max(...depths)+1));
  const list = $('rooms'); list.replaceChildren();
  const rows=zones.map((zone,i)=>({zone,state:SweepFloor.stateOf(frame.states[i]),age:frame.ages[i]}));
  const urgency=s=>s.insp==='PERSON_INSIDE'?0:s.locked||s.smoke||s.insp==='UNCONFIRMED'?1:s.insp==='REPORTED_CLEAR'?2:3;
  rows.sort((a,b)=>urgency(a.state)-urgency(b.state));
  const priority = rows.find(row=>urgency(row.state)<2);
  $('priority').textContent=priority ? priority.zone.name+' · '+stateLabel(priority.state.insp)+(priority.state.smoke?t(' · smoke reported',' · дым'):'')+(priority.state.locked?t(' · door locked',' · дверь заперта'):'') : '';
  for (const {zone,state,age} of rows) {
    const label=[zone.name,stateLabel(state.insp),state.smoke?t('smoke reported','дым'):'',state.locked?t('door locked','дверь заперта'):''].filter(Boolean).join(' · ');
    const rect=document.createElementNS(ns,'rect');
    ['x','y','width','height'].forEach((name,i)=>rect.setAttribute(name,zone.rect[i]));
    rect.setAttribute('fill',['#cb4054','#e2ab66','#8db4a5','#e6e1d9'][urgency(state)]);rect.setAttribute('stroke','#605b54');rect.setAttribute('stroke-width','.18');
    const title=document.createElementNS(ns,'title');title.textContent=label;rect.append(title);map.append(rect);
    const li=document.createElement('li');li.textContent=label+(age===254?'':' · '+ageLabel(age));list.append(li);
  }
  $('rev').textContent=t('Verified · revision ','Подпись проверена · ревизия ')+frame.op_rev+t(' · valid until ',' · действует до ')+localTime(frame.expires);
  words();
}
async function accept(payload) {
  if (!SweepFloor.isFloor(payload)) throw new Error('Select the signed full-floor QR on the Mac. This receiver accepts the 39-room optical format.');
  const {f}=await SweepFloor.verify(payload,{pub,manifests:[record],fetchBytes:bytes});
  if (f.incident!==config.incident || f.expires<=f.issued || f.expires-f.issued>900) throw new Error('Incident or validity window differs from this receiver release');
  await keep(f,payload);
  draw(f); $('result').textContent=t('Signature verified on this phone.','Телефон проверил подпись.');
}
async function processCode(payload) {
  if (checking) return;
  checking=true;
  try { await accept(payload); } catch (error) { $('result').textContent=t('Code rejected. ','Код отклонён. ')+explain(error.message); } finally { checking=false; }
}
function expire() {
  if (displayed && Date.now()/1000>displayed.expires) {
    const revision=displayed.op_rev; displayed=null; $('situation').hidden=true;
    $('result').textContent=t('Snapshot expired · revision ','Истёк срок действия снимка · ревизия ')+revision+t('. Scan a current full-floor QR.','. Сканируйте свежий QR всего этажа.'); words();
  }
}
function stop() {
  requestId++; scanning=false; if(stream)stream.getTracks().forEach(t=>t.stop()); stream=null;
  $('camera').srcObject=null; $('camera').hidden=true;words();
}
async function camera() {
  if(scanning){stop();return;}
  const id=++requestId;
  scanning=true;const video=$('camera');words();
  try {
    const acquired=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
    if(id!==requestId){acquired.getTracks().forEach(t=>t.stop());return;}
    stream=acquired;video.hidden=false;video.srcObject=stream;await video.play();
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
    function step(){
      if(id!==requestId)return;
      if(video.readyState>=2 && video.videoWidth){
        const scale=Math.min(1,800/video.videoWidth);canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);
        ctx.drawImage(video,0,0,canvas.width,canvas.height);
        const image=ctx.getImageData(0,0,canvas.width,canvas.height),code=jsQR(image.data,image.width,image.height);
        if(code){stop();void processCode(code.data);return;}
      }
      requestAnimationFrame(step);
    }
    step();
  } catch(error){if (id===requestId){stop();$('result').textContent=t('Camera unavailable. Check Safari camera permission or enter the signed code.','Камера недоступна. Разрешите камеру в Safari или введите подписанный код.');}}
}
async function prepare() {
  if (location.hash && new URLSearchParams(location.hash.slice(1)).has('pk')) throw new Error('Unexpected key in link. Open the official receiver address.');
  if (!isSecureContext || !navigator.serviceWorker || !crypto.subtle || !navigator.mediaDevices?.getUserMedia || typeof jsQR!=='function') throw new Error('Open this address using trusted HTTPS in a browser with camera, storage and signature support.');
  const workerUrl=new URL('./sw.js',location.href).href;
  const previous=await navigator.serviceWorker.getRegistration(location.href);
  if(previous?.active?.scriptURL===workerUrl && navigator.serviceWorker.controller?.scriptURL===workerUrl) {
    void previous.update().catch(()=>{});
  } else {
    await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
  }
  if (!navigator.serviceWorker.controller) await new Promise((resolve,reject)=>{
    const listener=()=>{ clearTimeout(timer); navigator.serviceWorker.removeEventListener('controllerchange',listener); resolve(); };
    const timer=setTimeout(()=>{navigator.serviceWorker.removeEventListener('controllerchange',listener);reject(new Error('Setup incomplete. Reconnect and reload.'));},20000);
    navigator.serviceWorker.addEventListener('controllerchange',listener);
    if (navigator.serviceWorker.controller) listener();
  });
  const cache=await echoCache(navigator.serviceWorker.controller);
  if (cache.releaseId!==releaseId || !cache.complete) throw new Error('Browser cache and release do not match. Reconnect and reload.');
  const decode=new TextDecoder();
  config=JSON.parse(decode.decode(await bytes('./release.json')));pub=SweepFloor.b64uDecode(config.public_key_b64);
  await crypto.subtle.importKey('raw',pub,{name:'Ed25519'},false,['verify']);
  const plan=SweepCore.validateManifest(JSON.parse(decode.decode(await bytes('./plan.json'))));
  const identity=await SweepCore.fingerprint(plan);
  if (identity.manifest_sha256!==config.manifest_sha256 || plan.site_id!==config.site_id || plan.zones.length!==39) throw new Error('Cached floor plan differs from the pinned release');
  record={sha:identity.manifest_sha256,manifest:plan};
  database=await getArchive();
  const last=await keep(null,null);
  if(last?.payload)await processCode(last.payload);
  ready=true;words();
  $('scan').disabled=false;$('check').disabled=false;
}
$('scan').onclick=camera;$('check').onclick=()=>processCode($('code').value.trim());
window.addEventListener('pagehide',stop);
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();else expire();});
setInterval(expire,1000);
for (const key of ['en','ru']) $(key).onclick=()=>{
  language=key;
  if(displayed)draw(displayed);
  words();
  if ($('result').textContent.includes('verified on this phone') || $('result').textContent==='Телефон проверил подпись.') $('result').textContent=t('Signature verified on this phone.','Телефон проверил подпись.');
};
words();
prepare().catch(error=>{preparationFailure=error.message;words();});
