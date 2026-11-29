// Responder guidance is derived from the cache, pinned key and receiver verifier.
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const safe = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
  function readPref(key) { try { return localStorage.getItem(key); } catch { return null; } }
  function savePref(key, value) { try { localStorage.setItem(key, value); } catch { /* visit-only preference */ } }
  const pref = readPref('sweep-rx-language');
  const requested = new URLSearchParams(location.search).get('lang');
  const initial = ['de', 'en'].includes(requested) ? requested : pref;
  let ru = initial ? initial === 'de' : /^de/i.test(navigator.language || '');
  let helpOpen = false;
  let last = null;
  let fullIdentity = null;
  let previousUI = '';
  const L = (en, russian) => ru ? russian : en;
  const box = document.createElement('section');
  box.id = 'rxSteps';
  document.querySelector('body > header').after(box);
  window.__rxAtlas = {get last() { return last; }};
  const steps = () => [
    L('Open the receiver', 'Empfänger öffnen'),
    L('Scan the signed data QR', 'Signierten QR scannen'),
    L('Read the situation', 'Lage ansehen')
  ];
  function readiness() {
    const raw = ($('offline')?.textContent || '').trim();
    if (/^OFFLINE READY$/i.test(raw)) return window.__rv4?.keys?.['*'] ? 'ready' : 'key';
    if (/RELOAD/i.test(raw)) return 'reload';
    if (/MISSING|UNAVAILABLE|RESPONDING|FAIL/i.test(raw)) return 'error';
    return 'loading';
  }
  function useLanguage(next) {
    ru = next === 'de'; savePref('sweep-rx-language', next);
    try {
      const url = new URL(location.href);
      if (url.searchParams.has('lang')) { url.searchParams.set('lang', next); history.replaceState(history.state, '', url); }
    } catch { /* embedded views can still change their language in memory */ }
    draw();
    for (const id of ['floorView','groupView']) attachMapHelp(id, true);
  }
  function labels() {
    return '<div class="rx-locales" role="group" aria-label="' + L('Guide language','Sprache der Anleitung') + '"><button type="button" data-rx-lang="en" aria-pressed="' + !ru + '">EN</button><button type="button" data-rx-lang="de" aria-pressed="' + ru + '">DE</button></div>';
  }
  function guide() {
    const items = [
      L('On the same Wi-Fi as the Mac, open code 2 (Responder setup) in the iPhone Camera. Keep Safari connected until OFFLINE READY appears and the key is available.', 'Im WLAN des Mac Code 2 (Empfänger vorbereiten) mit der iPhone-Kamera öffnen. Safari verbunden lassen, bis OFFLINE READY erscheint und der Schlüssel geladen ist.'),
      L('Open the scanner on this page and aim at code 3 (Signed data) on the Mac. After preparation you can turn off both Wi-Fi and cellular. The iPhone Camera opens setup links only; the signed code carries data.', 'Scanner auf dieser Seite öffnen und auf Code 3 (Signierte Daten) am Mac richten. Nach der Vorbereitung dürfen WLAN und Mobilfunk aus sein. Die iPhone-Kamera öffnet Einrichtungslinks; der signierte Code enthält die Daten.'),
      L('Compare the revision on both screens. Open a room or sector for its last report; scan a newer snapshot when it expires.', 'Revision auf beiden Geräten vergleichen. Raum oder Sektor für die letzte Meldung öffnen. Nach Ablauf einen neuen Datensatz scannen.')
    ];
    return `<details class="rx-tour" id="rxTour" ${helpOpen ? 'open' : ''}><summary>${L('How to use this phone','So verwenden Sie das Telefon')}</summary><ol>${items.map((v,i)=>`<li><b>${steps()[i]}</b><p>${v}</p></li>`).join('')}</ol><button type="button" data-rx-done>${L('Got it','Verstanden')}</button></details>`;
  }
  const newScan = newer => `<button id="${newer ? 'rxScan2' : 'rxScan'}" type="button" class="${newer && last?.expires > Date.now()/1000 ? 'rx-ghost' : 'rx-big'}">${newer ? L('Scan a newer data QR','Neuen QR scannen') : L('Scan data QR','Daten-QR scannen')}</button>`;
  function guidance(kind, expired) {
    if (expired) return L('These observations have expired. Ask the coordinator for a fresh signed data QR and scan it here.', 'Dieser Datensatz ist abgelaufen. Neuen signierten Daten-QR bei der Koordination anfordern und hier scannen.');
    if (kind === 'full') return L('Tap a room for its reported status and door or smoke flags. For a reported person, open that room to create a return QR after evacuation. Show the code to the coordinator for confirmation.', 'Raum öffnen: letzte Meldung, Rauch und Türstatus ansehen. Nach der Räumung einen Rückmelde-QR für den Raum mit gemeldeter Person erstellen und der Koordination zur Bestätigung zeigen.');
    if (kind === 'groups') return L('Tap a sector to see its rooms. Details may be incomplete. Ask for the Full floor QR to identify a specific room or send a return.', 'Sektor antippen, um Räume zu sehen. Für einzelne Raumzustände und Rückmeldungen den QR „Gesamte Etage“ anfordern.');
    return L('Open the map for the last signed status and ask the coordinator for a newer update when needed.', 'Karte mit den zuletzt signierten Zuständen öffnen. Aktuelleren Datensatz bei der Koordination anfordern.');
  }
  function fullFromReceiver() {
    const c = window.__rvf?.state?.cur;
    if (!c || c === fullIdentity) return;
    fullIdentity = c;
    if (c.source === 'restored' && last) return;
    last = {kind:'full', venue:c.rec.manifest.name, rev:c.f.op_rev, expires:c.f.expires, at:c.f.issued, n:c.f.n, view:'floorView'};
    const g = $('groupView'); if (g) g.hidden = true;
  }
  const groups = window.SweepGroups;
  if (groups?.onSnapshot) {
    const original = groups.onSnapshot.bind(groups);
    groups.onSnapshot = async (rec, f, payload) => {
      await original(rec, f, payload);
      const grouped = rec?.manifest?.site_id === 'kalle-code-1og-groups-16';
      last = {kind:grouped?'groups':'status', venue:rec?.manifest?.name, rev:f.revision, expires:f.issued_ts + 900, at:f.issued_ts, n:f.codes.length, view:grouped && $('gBanner') ? 'groupView' : 'map', demo:!!window.__rv4?.sig?.demo};
      const face = $('floorView'); if (face) face.hidden = true;
      draw(); attachMapHelp('groupView', true);
    };
  }
  const legacy = window.__rv4;
  if (legacy?.handleSigned) {
    const verify = legacy.handleSigned.bind(legacy);
    legacy.handleSigned = async (...args) => {
      const result = await verify(...args);
      if (result?.verified && [3,4].includes(result.frame)) {
        const rec = window.__receiver?.current, n = rec?.manifest.zones.length;
        const withTime = result.frame === 4;
        const f = withTime ? window.SweepCore.parseTs(args[0],n) : window.SweepCore.parseSigned(args[0],n);
        last = {kind:'status', venue:rec.manifest.name, rev:f.revision_seq, expires:withTime ? f.issued_ts+900 : null, n, view:'map', demo:result.demo};
        for (const id of ['floorView','groupView']) if ($(id)) $(id).hidden=true;
        draw();
      }
      return result;
    };
  }
  function attachMapHelp(id, replace) {
    const overlay = $(id), banner = $(id === 'floorView' ? 'fvBanner' : 'gBanner');
    if (!overlay || !banner || !last || last.view !== id) return;
    const old = overlay.querySelector('.rx-map-guide');
    if (old && !replace) return;
    const now = Math.floor(Date.now()/1000);
    const tip = document.createElement('details'); tip.className='rx-map-guide'; tip.lang=ru?'de':'en';
    tip.open = old ? old.open : false;
    safeFill(tip, `<summary>${L('Responder instructions','Anleitung für Einsatzkräfte')}</summary><p>${guidance(last.kind,now >= last.expires)}</p><button type="button" data-rx-map-done>${L('View map','Zur Karte')}</button>`);
    tip.querySelector('button').onclick = () => { tip.open=false; savePref('sweep-rx-map-tip','seen'); tip.querySelector('summary').focus(); };
    if (old) old.replaceWith(tip); else banner.after(tip);
  }
  function updateViews() {
    fullFromReceiver(); draw(); attachMapHelp('floorView',false); attachMapHelp('groupView',false);
  }
  function draw() {
    const state = readiness(), now = Math.floor(Date.now()/1000), expired = last?.expires != null && now >= last.expires;
    const key = JSON.stringify([ru,state,last?.kind,last?.at,last?.rev,last?.venue,last?.demo,last?.view,!!expired]);
    if (key === previousUI) return;
    previousUI = key;
    const focus = document.activeElement?.id;
    const step = last ? 2 : state === 'ready' ? 1 : 0;
    const title = last ? last.venue || L('Situation','Lage') : step ? L('Scan the data QR','Daten-QR scannen') : L('Open receiver','Empfänger vorbereiten');
    box.lang = ru ? 'de' : 'en';
    const rawBadge = $('offline');
    if (rawBadge) {
      let keyBadge = $('rxKeyStatus');
      if (!keyBadge) {
        keyBadge = document.createElement('span');
        keyBadge.id = 'rxKeyStatus'; keyBadge.className = 'badge wait';
        rawBadge.after(keyBadge);
      }
      const waitingForKey = state === 'key';
      rawBadge.hidden = waitingForKey;
      keyBadge.hidden = !waitingForKey;
      keyBadge.textContent = L('Preparing key…', 'Schlüssel wird vorbereitet…');
    }
    const methods = document.querySelector('.rx-methods summary');
    if (methods) methods.textContent = L('Other ways to receive', 'Weitere Empfangswege');
    document.body.classList.toggle('rx-nosnap', !last && !(window.__receiver?.current && window.__receiver.last?.[window.__receiver.current.sha]));
    let action;
    if (last) {
      const fmt = new Intl.DateTimeFormat(ru?'de':'en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
      action = `<div class="rx-ver"><strong>${last.demo ? L('Verified with the demo key','Mit Demoschlüssel geprüft') : L('Signed snapshot verified on this phone','Signierter Datensatz auf diesem Telefon geprüft')}</strong><span>${L('Revision','Revision')} ${safe(last.rev)} · ${last.kind === 'groups' ? L('overview of 16 sectors','Übersicht über 16 Sektoren') : `${last.n} ${L('rooms','Räume')}`} · ${expired ? L('EXPIRED','ABGELAUFEN') : last.expires == null ? L('expiry unavailable','Ablaufzeit fehlt') : L('valid until','gültig bis')+' '+fmt.format(last.expires*1000)}</span></div><p class="rx-note">${guidance(last.kind,expired)}</p><div class="rx-acts">${!expired ? `<button id="rxView" class="rx-big">${L('View details','Details öffnen')}</button>` : ''}${newScan(true)}</div>`;
    } else if (state === 'ready') {
      action = `<p class="rx-note">${L('Point this scanner at code 3 on the Mac. The signed floor map opens here. Wi-Fi and cellular can now be off.', 'Scanner auf Code 3 am Mac richten. Der signierte Etagenplan öffnet sich hier. WLAN und Mobilfunk dürfen jetzt aus sein.')}</p><div class="rx-acts">${newScan(false)}<button id="rxListen" type="button" class="rx-ghost">${L('Receive by sound','Per Ton empfangen')}</button></div>`;
    } else {
      const msg = {loading:L('Keep this phone on the Mac’s Wi-Fi while the floor plan and scanner are saved.', 'Im WLAN des Mac bleiben, während Plan und Scanner gespeichert werden.'),reload:L('While connected, reload this page once to finish offline setup.', 'Diese Seite bei bestehender Verbindung einmal neu laden, um die Offline-Einrichtung abzuschließen.'),key:L('The offline files are ready. Stay on the local Wi-Fi while the coordinator’s verification key loads.', 'Offline-Dateien bereit. Im lokalen WLAN bleiben, bis der Prüfschlüssel der Koordination geladen ist.'),error:L('Offline setup is incomplete. Reconnect to the Mac’s Wi-Fi and reopen setup code 2.', 'Offline-Einrichtung unvollständig. Mit dem WLAN des Mac verbinden und Einrichtungscode 2 erneut öffnen.')};
      action=`<p class="rx-note" role="status">${msg[state]}</p>${state==='loading' ? '' : `<button class="rx-ghost" type="button" id="rxReload">${L('Reload receiver','Empfänger neu laden')}</button>`}`;
    }
    safeFill(box, `<div class="rx-top"><b>${L('Responder','Einsatzkraft')}</b>${labels()}</div><div class="rx-step"><b>0${step+1} /</b> ${[L('Prepare','Vorbereiten'),L('Receive','Empfangen'),L('Situation','Lage')][step]}</div><h1 class="rx-h">${safe(title)}</h1>${step === 0 ? `<p class="rx-mission">${L('Receive the coordinator’s approved floor map, even after you disconnect.', 'Den freigegebenen Etagenplan auch nach dem Trennen der Netzwerkverbindung empfangen.')}</p>` : ''}${action}${guide()}`);
    if ($('rxReload')) $('rxReload').onclick=()=>location.reload();
    for (const id of ['rxScan','rxScan2']) if ($(id)) $(id).onclick=()=>{ $('scan').click(); const cam=$('cam'); if(cam && !cam.hidden) cam.scrollIntoView({block:'center'}); };
    if ($('rxListen')) $('rxListen').onclick=()=>$('listen').click();
    if ($('rxView')) $('rxView').onclick=()=>{ const view=$(last.view); if(view){view.hidden=false;view.scrollIntoView({block:'start'});} };
    for(const btn of box.querySelectorAll('[data-rx-lang]')) btn.onclick=()=>useLanguage(btn.dataset.rxLang);
    const tour=$('rxTour'); tour.ontoggle=()=>{helpOpen=tour.open;};
    tour.querySelector('button').onclick=()=>{helpOpen=false;savePref('sweep-rx-tour','seen');tour.open=false; ($('rxScan') || $('rxView') || tour.querySelector('summary')).focus();};
    if(focus && $(focus) && box.contains($(focus))) $(focus).focus();
  }
  for(const id of ['floorView','groupView']) if($(id)) new MutationObserver(updateViews).observe($(id),{childList:true});
  if($('offline')) new MutationObserver(draw).observe($('offline'),{childList:true,subtree:true,characterData:true});
  const cam=$('cam'); if(cam) new MutationObserver(()=>{ if(!cam.hidden) cam.scrollIntoView({block:'center'}); }).observe(cam,{attributes:true,attributeFilter:['hidden']});
  setInterval(updateViews,1000); updateViews();
})();
