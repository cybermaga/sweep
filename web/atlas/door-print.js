import qrcode from '/vendor/qrcode.mjs';
import {esc} from '/atlas/i18n.js';


const query = new URLSearchParams(location.search);
const ru = query.get('lang') === 'de';
const l = (en, rus) => ru ? rus : en;
const el = id => document.getElementById(id);
document.documentElement.lang = ru ? 'de':'en';
el('title').textContent = l('Door labels','Türschilder');
el('summary').textContent = l('Loading floor…','Etage wird geladen…');
el('room-label').textContent = l('Room','Raum');
el('print-one').textContent = l('Print this label','Dieses Schild drucken');
el('print-all').textContent = l('Print entire floor','Gesamte Etage drucken');
async function read(path) {
  const r = await fetch(path,{cache:'no-store'});
  if (!r.ok) throw new Error(l('Could not load this floor. Open the labels from Radio in an active incident.', 'Etage nicht verfügbar. Türschilder über „Funk“ im richtigen Vorfall öffnen.'));
  return r.json();
}

// Two label kinds. RADIO (default): the HTTPS voice-first radio on the receiver, joined through this incident's shared visitor
// entrance (never a personal token) with the room preselected. HTTP (legacy, ?kind=http): the plain-HTTP door bridge.
let KIND = query.get('kind') === 'http' ? 'http' : query.get('kind') === 'radio' ? 'radio' : null;   // unspecified: the bridge when one is set up
function card(zone, state, base, join) {
  const url = new URL(base);
  url.hash = new URLSearchParams(join ? {join, v:state.manifest_sha256, r:zone.id} : {v:state.manifest_sha256,r:zone.id}).toString();
  const qr = qrcode(0,'M'); qr.addData(url.href); qr.make();
  // Four completely blank modules around all sides, retained at every print size.
  const svg = qr.createSvgTag({cellSize:1, margin:4, scalable:true});
  return '<article class="label" data-id="'+esc(zone.id)+'" data-href="'+esc(url.href)+'"><div class="qr" role="img" aria-label="QR · '+esc(zone.name)+'">'+svg+'</div>'+
    '<div><div class="room-kicker">SWEEP / '+esc(state.manifest.site_id)+' / '+esc(zone.floor)+'</div>'+
    '<h2 class="room-name">'+esc(zone.name)+'</h2><p class="room-note">'+(join ? 'Gebäude-WLAN · Scannen, gedrückt halten und zur Koordination sprechen.<br>Venue Wi-Fi · Scan, hold and talk to the coordinator.' : 'Gebäude-WLAN · Scannen und Raum bestätigen.<br>Venue Wi-Fi · Scan and confirm the room.')+'</p>'+
    '<div class="room-ref">'+esc(zone.id)+' · '+esc(state.manifest_sha256.slice(0,8))+'</div></div></article>';
}
function checkBinding(setup, state, session) {
  if (setup.door_status === 'unavailable') throw new Error(l('Cannot reach the door entrance. Reconnect it and reopen this page.', 'Türeinstieg nicht erreichbar. Verbindung herstellen und Seite erneut öffnen.'));
  if (!setup.door_url || setup.door_manifest_sha256 !== state.manifest_sha256) throw new Error(l('Door entrance is not configured for this floor version.', 'Türeinstieg für diese Planversion nicht eingerichtet.'));
  if (setup.door_incident !== session) throw new Error(l('The door entrance is linked to another drill. Open the matching incident or reconnect the entrance.', 'Türeinstieg gehört zu einer anderen Übung. Richtigen Vorfall öffnen oder Einstieg neu verbinden.'));
}
async function load() {
  const session = query.get('session');
  if (!session || !/^[0-9a-f-]{36}$/.test(session)) throw new Error(l('Open these labels from Radio in an active incident.', 'Türschilder über „Funk“ im richtigen Vorfall öffnen.'));
  const [state, setup] = await Promise.all([read('/api/state?session_uuid='+encodeURIComponent(session)),read('/api/setup')]);
  let base, join = null;
  if (!KIND) KIND = setup.door_status && setup.door_status !== 'unconfigured' ? 'http' : 'radio';
  if (KIND === 'http') { checkBinding(setup, state, session); base = setup.door_url; }
  else {
    if (!setup.receiver_url) throw new Error(l('Connect the Mac to a local network before printing door labels.', 'Mac vor dem Drucken der Türschilder mit dem lokalen Netz verbinden.'));
    base = new URL('/ptt', setup.receiver_url).href;
    const r = await fetch('/api/field/visitor-links',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session_uuid:session,ttl_s:21600})});
    if (!r.ok) throw new Error(l('Could not open the visitor entrance for this incident.', 'Einstieg für diesen Vorfall konnte nicht geöffnet werden.'));
    const entry = await r.json(); join = entry.entry_token;
    el('summary').dataset.expires = entry.expires_at;
  }
  const zones=state.manifest.zones;
  document.querySelector('.tools div>p').textContent='SWEEP / '+state.manifest.name;
  const first = query.get('room');
  const selected = zones.find(z=>z.id===first) || zones[0];
  if (!selected) throw new Error(l('No rooms in this floor.','Dieser Plan enthält keine Räume.'));
  safeFill(el('room'), zones.map(z=>'<option value="'+esc(z.id)+'">'+esc(z.name)+'</option>').join(''));
  for (let n=0;n<zones.length;n+=6) {
    const page = document.createElement('div'); page.className='sheet-page';
    safeFill(page, zones.slice(n,n+6).map(z=>card(z,state,base,join)).join(''));
    el('sheet').append(page);
  }
  function select() {el('sheet').querySelectorAll('[data-id]').forEach(node=>node.classList.toggle('selected',node.dataset.id===el('room').value));}
  el('room').value=selected.id; select(); el('room').onchange=select;
  const until = join ? ' · ' + l('valid until ','gültig bis ') + new Date(el('summary').dataset.expires*1000).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) : '';
  el('summary').textContent=l(zones.length+' room labels · One selection or the complete set','Türschilder: '+zones.length+'. Einzelnes Schild oder gesamten Satz drucken')+until+'.';
  el('pick').hidden=false; el('actions').hidden=false;
  async function print(all) {
    const buttons = [el('print-one'), el('print-all')];
    buttons.forEach(button=>button.disabled=true);
    try {
      const latest = await read('/api/setup');
      if (KIND === 'http') checkBinding(latest,state,session);
      if (KIND === 'http' ? latest.door_url !== setup.door_url : latest.receiver_url !== setup.receiver_url) throw new Error(l('The entrance address changed. Reload to generate current labels.', 'Einstiegsadresse geändert. Seite für aktuelle Türschilder neu laden.'));
      document.body.classList.toggle('print-all',all);
      window.print();
    } catch (error) {
      el('sheet').replaceChildren(); el('pick').hidden=true; el('actions').hidden=true;
      el('summary').textContent=error.message;
    } finally { buttons.forEach(button=>button.disabled=false); }
  }
  el('print-one').onclick=()=>print(false);
  el('print-all').onclick=()=>print(true);
  window.addEventListener('afterprint',()=>document.body.classList.remove('print-all'));
}
load().catch(e=>{el('summary').textContent=e.message;});
