'use strict';
const el=id=>document.getElementById(id);
let lang=(navigator.language || '').toLowerCase().startsWith('ru')?'ru':'en';
const say=(en,ru)=>lang==='ru'?ru:en;
const signalLabel=s=>({help:say('I need help','Мне нужна помощь'),person:say('I see a person','Я вижу человека'),smoke:say('Smoke here','Здесь дым'),locked:say('Door locked','Дверь заперта'),text:say('Written report','Текстовый доклад')})[s];
let config,room,id,signal,draft,receipt,busy=false,key,issue='';
const byteCount=s=>new TextEncoder().encode(s).length;
const storage=()=>{try{localStorage.setItem(key,JSON.stringify({draft,receipt,signal,note:el('note').value,savedAt:Date.now()}));}catch{/* The form remains usable in this tab. */}};
function stale(){return draft && Date.now()-draft.issued_ms>=900000;}
function error(en,ru){el('error').textContent=say(en,ru);}
function paint(){
  document.documentElement.lang=lang;
  ['en','ru'].forEach(x=>el(x).setAttribute('aria-pressed',String(lang===x)));
  el('role').textContent=say('Visitor · door report','Посетитель · доклад у двери');
  el('room').textContent=room?.name || say('Door label','Метка у двери');
  el('entry').hidden=!room || !!draft;el('draft').hidden=!draft;
  el('instructions').textContent=say('Check the name on the door. What did you see?','Сверьте название с табличкой на двери. Что вы видите?');
  document.querySelectorAll('[data-signal]').forEach(b=>{b.textContent=signalLabel(b.dataset.signal);b.setAttribute('aria-pressed',String(b.dataset.signal===signal));});
  el('note-label').textContent=say('Optional note · carried by QR only','Комментарий · передаётся только через QR');
  const note=el('note').value.trim(),length=byteCount(note);
  el('length').textContent=length+' / 100 '+say('UTF-8 bytes','байт');
  el('make').textContent=say('Prepare report','Подготовить доклад');el('make').disabled=(!signal && !note) || length>100;
  el('explain').textContent=say('This page does not record audio. A note stays on this phone until you show its QR.','Страница не записывает звук. Комментарий остаётся в телефоне до показа QR.');
  el('footer').textContent=say('Keep this tab open. A first visit needs local Wi-Fi.','Оставьте вкладку открытой. Для первого открытия нужна местная сеть Wi-Fi.');
  if(config && config.radio && room){const u=new URL(config.radio);const h=new URLSearchParams(u.hash.slice(1));h.set('v',config.manifest);h.set('r',id);u.hash=h.toString();
    const a=document.createElement('a');a.className='radio-link';a.href=u.href;a.textContent=say('Talk to the coordinator by voice (secure radio) →','Говорить со штабом голосом (защищённая рация) →');el('footer').append(document.createElement('br'),a);}
  el('status').textContent=issue?say('Door code unavailable. Check the poster and reconnect to the same Wi-Fi.','Метка недоступна. Проверьте плакат и подключение к местной Wi-Fi.'):receipt?say('Received by the coordinator’s Mac · awaiting review','Mac координатора получил доклад · ждёт проверки'):draft?say('On this phone · not delivered','В телефоне · ещё не доставлено'):config?.relay?say('Rehearsal · local Wi-Fi','Учение · местная Wi-Fi'):say('Local draft · QR handoff','Черновик · передача по QR');
  if(!draft)return;
  el('detail').textContent=signalLabel(draft.signal)+(draft.note?' · '+draft.note:'');
  el('expiry').textContent=stale()?say('Draft expired. Prepare a new observation.','Срок доклада истёк. Подготовьте новый доклад.'):say('Accept until ','Срок до ')+new Date(draft.issued_ms+900000).toLocaleTimeString(lang);
  el('handoff').textContent=receipt?say('Receipt ','Квитанция ')+receipt:say('Show this QR to the coordinator. Their Mac must scan and save it. Showing it here does not send a message.','Покажите QR координатору. Его Mac должен отсканировать и сохранить доклад. Сам показ кода ничего не отправляет.');
  const allow=!!config.relay && !draft.note && draft.signal!=='text' && !receipt && !stale();
  el('send').hidden=!allow;el('send').disabled=busy;el('send').textContent=busy?say('Waiting for Mac…','Ожидаем Mac…'):say('Send anonymous drill signal over Wi-Fi','Отправить учебный сигнал по Wi-Fi');
  el('relay-note').hidden=!allow;
  el('relay-note').textContent=say('Training only. Sends room and selected signal on this local network without encryption.','Только для учения. По местной сети открыто передаются комната и выбранный сигнал.');
  el('edit').disabled=busy;el('edit').textContent=receipt?say('New report','Новый доклад'):say('Edit or start again','Изменить или начать заново');
  el('qr').hidden=!!receipt || stale();
}
function draw(){
  const qr=qrcode(0,'M');qr.addData(DoorCodec.payload(draft),'Byte');qr.make();
  const margin=4,scale=6,n=qr.getModuleCount(),size=(n+2*margin)*scale,canvas=el('qr');
  canvas.width=size;canvas.height=size;
  const g=canvas.getContext('2d');g.fillStyle='white';g.fillRect(0,0,size,size);g.fillStyle='#151515';
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))g.fillRect((x+margin)*scale,(y+margin)*scale,scale,scale);
}
function reset(){
  if(busy)return;
  if(receipt){signal=null;el('note').value='';}
  draft=null;receipt=null;el('error').textContent='';storage();paint();
}
async function send(){
  if(busy || !draft || !config.relay || draft.note || stale() || receipt)return;
  const saved=draft;busy=true;paint();
  const stop=new AbortController(),timer=setTimeout(()=>stop.abort(),6500);
  try{
    const res=await fetch('/drill/signal',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json','X-Sweep-Drill':'1'},body:JSON.stringify({room:id,signal:saved.signal,id:saved.id,issued_ms:saved.issued_ms}),signal:stop.signal});
    if(!res.ok)throw Error();
    const ack=await res.json();
    if(ack.received!==true || ack.id!==saved.id || !/^fr-[0-9a-f]{16}$/.test(ack.receipt))throw Error();
    if(draft?.id===saved.id){receipt=ack.receipt;el('error').textContent='';storage();}
  }catch{error('Receipt unavailable. Keep this QR or retry the same report.','Квитанция пока не получена. Сохраните QR или повторите отправку этого доклада.');}
  finally{clearTimeout(timer);busy=false;paint();}
}
document.querySelectorAll('[data-signal]').forEach(b=>b.onclick=()=>{signal=b.dataset.signal;storage();paint();});
el('note').oninput=()=>{storage();paint();};el('edit').onclick=reset;el('send').onclick=send;
el('make').onclick=()=>{try{draft=DoorCodec.build(config,id,signal || 'text',el('note').value);draw();storage();paint();}catch{draft=null;error('Choose a signal or enter up to 100 bytes of text.','Выберите сигнал или введите до 100 байт текста.');}};
for(const k of ['en','ru'])el(k).onclick=()=>{lang=k;paint();};
function restore(){
  try{
    const data=JSON.parse(localStorage.getItem(key)||'null');
    if(!data)return;
    if(!Number.isFinite(data.savedAt) || Date.now()-data.savedAt>900000){localStorage.removeItem(key);return;}
    if(data.draft){
      const d=data.draft;
      if(d.manifest!==config.manifest || d.incident!==config.incident || d.room_slot!==room.slot || !signalLabel(d.signal) || !Number.isFinite(d.issued_ms) || Date.now()-d.issued_ms>900000 || byteCount(d.note || '')>100 || !/^[0-9a-f-]{36}$/.test(d.id))return;
      draft=d;receipt=/^fr-[0-9a-f]{16}$/.test(data.receipt)?data.receipt:null;draw();
    }
    if(signalLabel(data.signal))signal=data.signal;
    el('note').value=typeof data.note==='string' && byteCount(data.note)<=100?data.note:'';
  }catch{/* Storage is optional for a tab-local handoff. */}
}
async function start(){
  const res=await fetch('/door-data.json',{credentials:'omit'});if(!res.ok)throw Error();
  config=await res.json();const ref=new URLSearchParams(location.hash.slice(1));
  id=ref.get('r');
  if(ref.getAll('v').length!==1 || ref.getAll('r').length!==1 || ref.get('v')!==config.manifest || !Object.hasOwn(config.rooms,id))throw Error();
  room=config.rooms[id];key='sweep-door:'+config.incident+':'+config.manifest+':'+id;
  restore();paint();
}
window.addEventListener('hashchange',()=>location.reload());setInterval(()=>{if(draft && stale())paint();},1000);
start().catch(()=>{issue='invalid';paint();});
