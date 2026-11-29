// SWEEP field page: hold-to-speak report to the COORDINATOR (not a shared voice channel). Records on this phone with MediaRecorder, converts to 16 kHz mono
// PCM WAV on this phone (iPhone records MP4/AAC, not WebM), uploads with an idempotency key, shows "Received" only after the coordinator's computer has
// persisted it, and keeps an unsent queue (NOT SENT + retry). No SpeechRecognition, no network dictation, no third-party requests.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const MAX_S = 30;
  const params = new URLSearchParams(location.hash.slice(1));
  const search = new URLSearchParams(location.search);
  let doorLabel = {v: params.get('v') || search.get('v'), r: params.get('r') || search.get('r')};
  let doorHint, doorManifest;
  function saved(storage, key) { try { return window[storage].getItem(key); } catch { return null; } }
  function remember(storage, key, value) { try { window[storage].setItem(key, value); } catch { /* storage may be unavailable */ } }
  let entrance = params.get('join') || '';
  let TOKEN = entrance ? '' : (params.has('t') ? params.get('t') : saved('sessionStorage', 'sweep-field-token') || '');
  if (params.has('t')) {
    remember('sessionStorage', 'sweep-field-token', TOKEN);
    history.replaceState(null, '', location.pathname);
  }
  let lang = saved('localStorage', 'sweep.atlas.lang') === 'de' ? 'de' : 'en';
  const tr = (en, de) => lang === 'de' ? de : en;
  let access = TOKEN || entrance ? 'checking' : 'missing';
  let joining = false, visitorNonce = '';
  let pendingSignal, knownRooms = [], lastSignalId;
  let participant, connection, guideKey, guideOpen = false, pressing = false;
  let photoDraft = null, photoBusy = false, photoPhase = 'idle';
  const VIA_BRIDGE = !/^(\d+\.\d+\.\d+\.\d+|localhost|\[[0-9a-f:]+\])$/i.test(location.hostname);      // a public HTTPS tunnel, not the building's own network
  function labels() {
    document.documentElement.lang = lang;
    document.title = tr('SWEEP · Field radio', 'SWEEP · Funkgerät');
    for (const el of document.querySelectorAll('[data-de]')) {
      if (!el.dataset.en) el.dataset.en = el.textContent;
      el.textContent = tr(el.dataset.en, el.dataset.de);
    }
    const language = $('language');
    language.textContent = tr('DE', 'EN'); language.lang = tr('de', 'en');
    language.setAttribute('aria-label', tr('Deutsch', 'English'));
    $('txt').placeholder = tr('Smoke in Garden Main Entrance', 'Rauch am Eingang Garden');
    $('guideRoom').setAttribute('aria-label', tr('My room', 'Mein Raum'));
    if (typeof holdUi === 'function' && R) { holdUi(); fillRoomPick(); }
    if (connection) setConn(...connection);
    if (participant) showParticipant(participant);
    showAccess();
    renderSignalPanel();
    render();
    renderPhoto();
  }
  function showGuide(open, expanded = false) {
    guideOpen = open;
    $('quickGuide').hidden = !open;
    $('guideDetails').open = open && expanded;
    $('guideHelp').setAttribute('aria-expanded', String(open && expanded));
  }
  function showAccess() {
    const ready = access === 'ready';
    $('radioRoom').hidden = !ready; $('guideHelp').hidden = !ready;
    $('joinState').hidden = ready; $('checkLink').hidden = access !== 'offline';
    if (ready) return;
    const invalid = access === 'invalid' || access === 'missing';
    $('joinTitle').textContent = invalid ? tr('Request a field radio link', 'Funklink anfordern') :
      access === 'offline' ? tr('Waiting for the local network', 'Warten auf das lokale Netzwerk') : tr('Checking your field link…','Funklink wird geprüft…');
    $('joinDetail').textContent = invalid ? tr('Ask the coordinator to show a new Field radio QR for this incident, then scan it.','Bitten Sie die Zentrale um einen neuen Funk-QR-Code für diesen Einsatz und scannen Sie ihn.') :
      tr('Join the same Wi-Fi as the coordinator’s Mac. Internet access is optional.', 'Verbinden Sie sich mit demselben WLAN wie der Mac der Zentrale. Internet ist optional.');
  }
  function showParticipant(you) {
    const warden = you.role === 'warden';
    $('me').textContent = you.label + ' · ' + (warden ? tr('warden','Evakuierungshelfer') : tr('occupant','Teilnehmer'));
  }
  $('guideDone').onclick = () => {
    showGuide(false);
    remember('localStorage', guideKey, 'seen');
    $('hold').focus({preventScroll:true});
  };
  $('guideHelp').onclick = () => {
    const expanded = !guideOpen || !$('guideDetails').open;
    showGuide(true, expanded);
    if (expanded) {
      $('quickGuide').scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest'});
      $('guideDetails').querySelector('summary').focus({preventScroll:true});
    }
  };
  $('guideDetails').ontoggle = () => $('guideHelp').setAttribute('aria-expanded', String($('guideDetails').open));
  $('language').onclick = () => {
    lang = lang === 'en' ? 'de' : 'en';
    remember('localStorage', 'sweep.atlas.lang', lang); labels();
    if (access === 'ready') refresh();
  };
  $('checkLink').onclick = () => refresh();
  const api = (p) => '/' + p.replace(/^\//, '');                 // same origin: the receiver proxy (:8445) or the console itself
  const state = { rec: null, chunks: [], t0: 0, timer: null, stream: null, blob: null, wav: null, mime: '', busy: false };
  const log = [];                                           // { id, kind, status, idem, at, blob?, text?, note }
  const outbox = window.sweepOutbox;
  let activeScope = '', flushing, retryTimer;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rid = () => 'k' + Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, '0')).join('');
  function setConn(kind, en, de) { if (VIA_BRIDGE && en === 'Connected locally') { en = 'Connected'; de = 'Verbunden'; } connection = [kind, en, de]; const c = $('conn'); c.className = 'pill ' + kind; c.textContent = tr(en, de); }
  if (VIA_BRIDGE) document.querySelectorAll('.net-line').forEach((n) => { n.textContent = '🌐 Internet bridge to the building’s Mac · speech is processed there'; n.removeAttribute('data-de'); });
  function render() {
    const labels = {
      RECEIVED: ['ok', tr('Received by coordinator', 'Von der Zentrale empfangen')],
      APPLIED: ['ok', tr('Applied to map', 'In Karte übernommen')],
      NOT_SENT: ['wait', tr('Saved on this phone · waiting for connection', 'Auf dem Telefon gespeichert · wartet auf Verbindung')],
      UNSAVED: ['bad', tr('Not saved on this phone · keep this page open', 'Nicht gespeichert · diese Seite offen lassen')],
      SAVING: ['wait', tr('Saving on this phone…', 'Wird auf dem Telefon gespeichert…')],
      SENDING: ['wait', tr('Sending…', 'Wird gesendet…')]
    };
    const latest = log.find(entry => entry.id === lastSignalId);
    $('signalReceipt').hidden = !latest;
    if (latest) {
      const name = signalNames()[latest.signal];
      const result = latest.status === 'APPLIED' ? tr('Applied to the map by the coordinator', 'Von der Zentrale in die Karte übernommen') : latest.status === 'RECEIVED' ? tr('Stored by the coordinator’s Mac · awaiting review', 'Auf dem Mac gespeichert · Prüfung ausstehend') :
        latest.status === 'SENDING' ? tr('Sending…', 'Wird gesendet…') : latest.terminal ?
          tr('Rejected · see details below', 'Abgelehnt · Details unten') :
          tr('Delivery unconfirmed · retry below', 'Empfang unbestätigt · unten erneut senden');
      $('signalReceipt').textContent = name + ' · ' + result;
      $('signalReceipt').dataset.status = latest.status;
    }
    const kinds = {'Voice report': 'Aufnahme', 'Typed message': 'Text', 'Photo report': 'Foto', 'REQUEST HELP': 'Hilferuf'};
    const rows = log.slice().reverse().map((entry) => {
      const [kind, status] = entry.terminal ? ['bad', tr('Rejected', 'Abgelehnt')] : labels[entry.status === 'NOT_SENT' && entry.saved === false ? 'UNSAVED' : entry.status] || labels.SENDING;
      const label = entry.signal ? signalNames()[entry.signal] : tr(entry.kind, kinds[entry.kind] || entry.kind);
      const retry = entry.status === 'NOT_SENT' && !entry.terminal ? ` <button data-retry="${entry.id}">${tr('Retry', 'Erneut senden')}</button>` : '';
      const remove = entry.status === 'NOT_SENT' ? ` <button data-discard="${entry.id}">${tr('Discard', 'Verwerfen')}</button>` : '';
      const receipt = entry.status === 'RECEIVED' ? '<br><span class="muted small">' +
        tr('Stored, not yet reviewed. Nobody is dispatched by this message.', 'Gespeichert, noch nicht geprüft. Diese Meldung löst keine Entsendung aus.') + '</span>' : '';
      return `<li><span class="tag ${kind}">${status}</span>${esc(label)} · ${esc(new Date(entry.at).toLocaleTimeString())}` +
        (entry.room ? ' · ' + esc(entry.room) : '') + (entry.note ? ' · ' + esc(entry.note) : '') + retry + remove + receipt + '</li>';
    });
    safeFill($('log'), rows.join('') || '<li class="muted">' + tr('Nothing sent yet.', 'Noch nichts gesendet.') + '</li>');
    document.querySelectorAll('[data-retry]').forEach((b) => { b.onclick = () => send(log.find((x) => x.id === b.dataset.retry)); });
    document.querySelectorAll('[data-discard]').forEach(b => { b.onclick = async () => {
      const entry = log.find(x => x.id === b.dataset.discard);
      if (!entry || entry.busy) return;
      entry.terminal = true;
      try { await outbox.remove(activeScope, entry.idem); } catch { if (entry.saved) return; }
      log.splice(log.indexOf(entry), 1); render();
    }; });
  }
  async function call(method, path, body, headers) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), /\/(upload|door-sign)$/.test(path) ? 45000 : 15000);
    let r, j;
    try {
      r = await fetch(api(path), { method, body, headers: { 'X-Field-Token': TOKEN, ...(headers || {}) }, cache: 'no-store', signal:ctrl.signal });
      try { j = await r.json(); } catch { /* receipt may have been interrupted */ }
    } finally { clearTimeout(timer); }
    if (!r.ok) { const e = new Error((j && (j.error || j.message)) || `HTTP ${r.status}`); e.status = r.status; throw e; }
    if (connection && connection[0] === 'wait') setConn('ok', 'Connected locally', 'Lokal verbunden');   // any answered request proves the Mac is reachable again
    return j;
  }
  window.sweepField = Object.freeze({
    get ready() { return access === 'ready'; },
    guidance: (slot) => call('POST', 'api/field/guidance', JSON.stringify({ slot, lang }), { 'Content-Type': 'application/json' }),
    getRooms: () => knownRooms.map((name, slot) => ({name, slot})),
    locale: () => lang,
    identity: () => participant?.checkin_scope || '',
    takeDoorHint() { const hint = doorHint; doorHint = null; return hint; },
    readDoorSign(jpeg) {
      if (access !== 'ready' || !window.isSecureContext) throw new Error('Trusted field radio required');
      return call('POST', '/api/field/door-sign', jpeg, {'Content-Type':'image/jpeg'});
    },
    verifyDoorLabel(v, r) {
      return access === 'ready' && doorManifest ? outbox.doorRoom({v, r}, doorManifest) : null;
    },
    post(path, body) {
      if (path !== '/api/field/checkins' || access !== 'ready') throw new Error('Field radio unavailable');
      return call('POST', path, JSON.stringify(body), {'Content-Type':'application/json'});
    }
  });
  async function restore(scope) {
    if (!scope || activeScope === scope) return;
    activeScope = scope;
    try {
      const rows = await outbox.load(scope);
      for (const entry of rows.sort((a,b) => a.at - b.at)) {
        if (!log.some(row => row.idem === entry.idem)) {
          log.push({...entry, status:'NOT_SENT', saved:true});
          if (entry.signal) lastSignalId = entry.id;
        }
      }
    } catch { /* A fresh report can still be delivered directly. */ }
    render();
  }
  function schedule() {
    clearTimeout(retryTimer);
    if (document.hidden || access !== 'ready') return;
    const ordinaryBusy = log.some(e => e.busy && !urgentSignal(e));
    const waiting = log.filter(e => e.status === 'NOT_SENT' && !e.terminal && !e.busy && (!ordinaryBusy || urgentSignal(e)));
    if (waiting.length) retryTimer = setTimeout(drain, Math.max(0, Math.min(...waiting.map(e => e.due || 0)) - Date.now()));
  }
  function urgentSignal(e) { return e.signal === 'help' || e.signal === 'person'; }
  function drain() {
    if (document.hidden || access !== 'ready' || flushing) return;
    flushing = true;
    const due = log.filter(e => e.status === 'NOT_SENT' && !e.terminal && !e.busy && (e.due || 0) <= Date.now());
    // Emergency signals have independent requests. Drain large audio and ordinary reports one at a time.
    for (const e of due.filter(urgentSignal)) send(e);
    if (!log.some(e => e.busy && !urgentSignal(e))) {
      const next = due.find(e => !urgentSignal(e));
      if (next) send(next);
    }
    flushing = false;
    schedule();
  }
  async function send(e) {                                  // upload one queued item; retry-safe because the idempotency key is fixed per item
    if (!e || !activeScope || access !== 'ready' || e.busy || e.terminal || e.status === 'RECEIVED' || e.status === 'APPLIED') return;
    e.busy = true;
    e.status = 'SAVING'; e.note = ''; render();
    const scope = activeScope;
    try { await outbox.put(scope, e); e.saved = true; } catch { e.saved = false; }
    e.status = 'SENDING'; render();
    try {
      if (document.hidden) throw new Error(tr('Waiting for this page to reopen', 'Zum Senden diese Seite öffnen'));
      const hdrs = {'X-Idem-Key':e.idem, 'X-Field-Observed-Ms':String(e.at), 'X-Field-Lang': lang, ...(!e.signal && Number.isInteger(e.slot) ? {'X-Field-Room-Slot': String(e.slot), ...(e.roomVia ? {'X-Field-Room-Source': e.roomVia === 'door' ? 'door' : 'list'} : {})} : {})};
      const ack = e.blob ? await call('POST', 'api/field/upload', e.blob, {...hdrs, 'Content-Type': 'audio/wav'})
        : await call('POST', 'api/field/upload', JSON.stringify(e.signal ? {signal: e.signal, room_slot: e.slot} : {text: e.text}), {...hdrs, 'Content-Type':'application/json'});
      if (!ack || ack.received !== true || !ack.report_id) throw new Error('no acknowledgement');
      e.status = 'RECEIVED'; e.note = ack.duplicate ? 'duplicate ignored' : ''; e.reportId = ack.report_id; setConn('ok', 'Connected locally', 'Lokal verbunden');
      if (!e.signal && !ack.duplicate) watchReadback(e.reportId);
      await outbox.remove(scope,e.idem).catch(() => {});
      delete e.blob; delete e.text;
    } catch (err) {
      e.status = 'NOT_SENT'; e.attempts = (e.attempts || 0) + 1;
      e.terminal = !outbox.retryable(err.status);
      e.due = Date.now() + outbox.nextDelay(e.attempts);
      e.note = e.terminal ? (err.message || tr('Rejected by coordinator', 'Meldung von der Zentrale abgelehnt')) :
        tr('Receipt pending · retry when this page is open', 'Empfangsbestätigung ausstehend · erneut senden, wenn die Seite geöffnet ist');
      try { await outbox.put(scope,e); } catch { e.note += tr(' · keep this tab open', ' · diesen Tab offen lassen'); }
      if (err.status === 401 || err.status === 403) invalidLink();
      else if (!err.status) setConn('wait', 'Waiting for local connection', 'Warten auf lokale Verbindung');
    } finally { e.busy = false; }
    render();
    drain();
  }
  // ---- read-back: the Mac says back, in one template sentence, what it understood — or asks one question (which room?)
  // The speaker's answer is recorded for the coordinator; it never changes the map by itself.
  // The read-back question is also SPOKEN on the phone (local Phonon voice on the Mac). iOS only lets a page play sound after a
  // touch, so one AudioContext is unlocked on the first press of Hold to talk and reused for every question.
  let speakCtx = null, speakSrc = null, spokenFor = '';
  function unlockSpeech() { try { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; if (!speakCtx) speakCtx = new AC(); if (speakCtx.state === 'suspended') speakCtx.resume(); } catch (e) { /* captions still work */ } }
  function stopSpeech() { try { if (speakSrc) speakSrc.stop(); } catch (e) { /* already ended */ } speakSrc = null; }
  document.addEventListener('pointerdown', unlockSpeech, { passive: true });
  async function speakReadback(rid, text, force, what) {
    if (!speakCtx || !text || (!force && spokenFor === rid + '|' + text)) return;
    spokenFor = rid + '|' + text;
    for (let i = 0; i < 14 && rbFor === rid; i++) {
      let a; try { a = await call('POST', 'api/field/readback-audio', JSON.stringify(what ? {report_id: rid, what} : {report_id: rid}), {'Content-Type': 'application/json'}); } catch (err) { return; }
      if (a.state === 'ready' && a.wav_b64) {
        try {
          const bin = atob(a.wav_b64), bytes = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
          const buf = await new Promise((ok, no) => speakCtx.decodeAudioData(bytes.buffer, ok, no));
          if (rbFor !== rid || R.phase === 'recording') return;                      // never talk over a new recording
          stopSpeech(); if (speakCtx.state === 'suspended') await speakCtx.resume();
          speakSrc = speakCtx.createBufferSource(); speakSrc.buffer = buf; speakSrc.connect(speakCtx.destination); speakSrc.start();
        } catch (e) { /* the written question stays on screen */ }
        return;
      }
      if (a.state !== 'pending') return;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  // After the read-back the phone keeps listening for what the coordinator did with this report (asked to clarify, applied, kept):
  // one fixed sentence from the Mac, shown under the read-back and spoken once.
  let coordFor = null, coordSeen = '';
  async function watchCoordinator(rid) {
    if (coordFor === rid) return; coordFor = rid; coordSeen = '';
    for (let i = 0; i < 240 && coordFor === rid && rbFor === rid; i++) {
      await new Promise((r) => setTimeout(r, i < 40 ? 2500 : 6000));
      let m; try { m = await call('POST', 'api/field/mine', JSON.stringify({report_id: rid}), {'Content-Type': 'application/json'}); } catch (err) { if (err.status === 404 || err.status === 401) return; continue; }
      const c = m.coordinator; if (!c || coordFor !== rid || c.state === coordSeen) continue;
      coordSeen = c.state;
      let box = $('coordMsg'); if (!box) { box = document.createElement('div'); box.id = 'coordMsg'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'assertive'); $('rbBox').after(box); }
      box.className = 'coord-msg coord-' + c.state; box.hidden = false; box.textContent = c.text;
      if (navigator.vibrate) { try { navigator.vibrate(c.state === 'clarify' ? [120, 80, 120] : 80); } catch (e) { /* not supported */ } }
      speakReadback(rid, c.text, true, 'coordinator');
      if (c.state === 'applied') return;
    }
  }
  // Room photo for the coordinator: the picture is redrawn on a canvas (max 960 px, JPEG ≤ 600 KB), which also drops EXIF / GPS data.
  async function shrinkPhoto(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('not an image')); i.src = url; });
      const k = Math.min(1, 960 / Math.max(img.naturalWidth, img.naturalHeight)); const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k)); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      for (const q of [0.82, 0.7, 0.58, 0.45, 0.32]) { const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', q)); if (blob && blob.size <= 600000) return blob; }
      throw new Error('photo is too large');
    } finally { URL.revokeObjectURL(url); }
  }
  function sendRoomPhoto(rid, btn) {
    const pick = document.createElement('input'); pick.type = 'file'; pick.accept = 'image/*'; pick.setAttribute('capture', 'environment');
    pick.onchange = async () => { const f = pick.files && pick.files[0]; if (!f) return; const label = btn.textContent; btn.disabled = true; btn.textContent = tr('Sending photo…', 'Foto wird gesendet…');
      try { const jpeg = await shrinkPhoto(f); await attachRoomPhoto(rid, jpeg); btn.textContent = `✓ ${tr('Photo sent to the coordinator', 'Foto an die Zentrale gesendet')}`; watchCoordinator(rid); }
      catch (err) { btn.disabled = false; btn.textContent = label; const n = document.querySelector('#rbBox .rb-photo-note'); if (n) n.textContent = `${tr('Photo not sent', 'Foto nicht gesendet')}: ${err.message}`; } };
    pick.click();
  }
  async function attachRoomPhoto(reportId, jpeg) {
    const ack = await call('POST', 'api/field/photo', jpeg, {'Content-Type':'image/jpeg', 'X-Report-Id':reportId});
    if (ack.stored !== true || ack.report_id !== reportId) throw new Error('No photo receipt');
    return ack;
  }
  function renderPhoto() {
    const button = $('photoReport'), status = $('photoStatus');
    button.disabled = photoBusy;
    button.textContent = photoBusy ? tr('Sending photo…', 'Foto wird gesendet…') : photoPhase === 'failed' ? tr('Retry photo', 'Foto erneut senden') : tr('📷 Send photo', '📷 Foto senden');
    status.hidden = photoPhase === 'idle';
    status.dataset.state = photoPhase;
    status.textContent = photoPhase === 'sending' ? tr('Sending to the coordinator. Wait for the receipt.', 'Wird an die Zentrale gesendet. Auf Bestätigung warten.') : photoPhase === 'received' ? tr('Photo received by the Mac · awaiting coordinator review.', 'Foto vom Mac empfangen · Prüfung durch die Zentrale ausstehend.') : photoPhase === 'failed' ? tr('Photo not confirmed. Keep this page open and retry when connected.', 'Foto nicht bestätigt. Seite offen lassen und bei Verbindung erneut senden.') : '';
    $('photoDiscard').hidden = photoPhase !== 'failed';
  }
  async function submitPhoto() {
    if (!photoDraft || photoBusy || access !== 'ready') return;
    photoBusy = true; photoPhase = 'sending'; renderPhoto();
    const draft = photoDraft;
    try {
      if (!draft.jpeg) draft.jpeg = await shrinkPhoto(draft.file);
      if (!draft.reportId) {
        // The attachment belongs to a real, unlocated report. It never asserts a room is clear.
        const ack = await call('POST', 'api/field/upload', JSON.stringify({text:'I am sending a photo for coordinator review. My room is not confirmed.'}), {'Content-Type':'application/json', 'X-Idem-Key':draft.idem, 'X-Field-Observed-Ms':String(draft.at), 'X-Field-Lang':lang});
        if (ack.received !== true || !ack.report_id) throw new Error('No report receipt');
        draft.reportId = ack.report_id;
      }
      await attachRoomPhoto(draft.reportId, draft.jpeg);
      log.push({id:rid(), kind:'Photo report', at:draft.at, reportId:draft.reportId, status:'RECEIVED'});
      photoPhase = 'received'; photoDraft = null; render(); watchReadback(draft.reportId);
    } catch { photoPhase = 'failed'; }
    finally { photoBusy = false; renderPhoto(); }
  }
  $('photoReport').onclick = () => {
    if (photoDraft) { submitPhoto(); return; }
    if (access !== 'ready' || photoBusy) return;
    const pick = document.createElement('input'); pick.type = 'file'; pick.accept = 'image/*';
    // Without capture, iOS offers both Camera and Photo Library in its native picker.
    pick.onchange = () => { const file = pick.files && pick.files[0]; if (!file) return; photoDraft = {file, idem:rid(), at:Date.now()}; submitPhoto(); };
    pick.click();
  };
  $('photoDiscard').onclick = () => { if (photoBusy) return; photoDraft = null; photoPhase = 'idle'; renderPhoto(); };
  $('typeReport').onclick = () => { $('typedReport').scrollIntoView({block:'center', behavior:'auto'}); $('txt').focus({preventScroll:true}); };
  let rbFor = null;
  async function watchReadback(rid) {
    rbFor = rid; const box = $('rbBox');
    { const cm = $('coordMsg'); if (cm) cm.hidden = true; }
    box.hidden = false; box.className = 'rb';
    const en = 'The Mac is checking what it heard…', de = 'Der Mac prüft die erkannte Aussage…';
    safeFill(box, `<p class="rb-k" data-en="${esc(en)}" data-de="${esc(de)}">${esc(tr(en, de))}</p>`);
    for (let i = 0; i < 30 && rbFor === rid; i++) {
      await new Promise((r) => setTimeout(r, i < 12 ? 700 : 2000));
      let m; try { m = await call('POST', 'api/field/mine', JSON.stringify({report_id: rid}), {'Content-Type': 'application/json'}); } catch (err) { if (err.status === 404) break; continue; }
      if (rbFor !== rid) return;
      if (m.ready) { showReadback(rid, m); return; }
    }
    if (rbFor === rid) box.hidden = true;
  }
  function showReadback(rid, m) {
    watchCoordinator(rid);
    const box = $('rbBox'), rb = m.speaker.readback, st = m.speaker.state;
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const eng = m.engines || {};
    const parts = [];                                            // built with createElement/textContent: nothing from the Mac is parsed as HTML
    if (eng.stt || eng.slm) { const p = el('p', 'rb-engines'); [eng.stt, eng.slm].filter(Boolean).forEach((x) => p.append(el('span', 'eng-badge', x))); parts.push(p); }
    if (m.heard) parts.push(el('p', 'rb-heard', `${tr('Heard', 'Erkannt')}: “${m.heard}”`));
    if (st === 'confirmed' || st === 'rejected') {
      box.className = 'rb ' + (st === 'confirmed' ? 'rb-ok' : 'rb-no');
      const line = el('p'); line.append(el('b', '', st === 'confirmed' ? `✓ ${tr('Confirmed', 'Bestätigt')}` : tr('Marked as not right', 'Als falsch markiert')),
        ` · ${st === 'confirmed' ? tr('the coordinator sees your confirmation', 'die Zentrale sieht Ihre Bestätigung') : tr('hold the button and say it again', 'Taste gedrückt halten und erneut sprechen')}`);
      box.replaceChildren(line);
      return;
    }
    box.className = 'rb rb-' + rb.kind;
    const text = el('p', 'rb-text', rb.text); text.lang = 'en'; parts.push(text);
    if (rb.first_aid && Array.isArray(rb.first_aid.steps)) {                      // fixed offline reminder chosen from the speaker's own words
      const fa = el('div', 'rb-aid'); fa.append(el('b', '', `⛑ ${rb.first_aid.title}`)); const ol = el('ol'); rb.first_aid.steps.slice(0, 6).forEach((s) => ol.append(el('li', '', s))); fa.append(ol, el('p', 'rb-aid-note', rb.first_aid.note)); parts.push(fa);
    }
    if (rb.kind === 'clarify') { const ph = el('button', 'rb-door rb-photo', `📷 ${tr('Send room photo to coordinator', 'Raumfoto an die Zentrale senden')}`); ph.type = 'button'; ph.dataset.photo = '1'; parts.push(ph); parts.push(el('p', 'muted small rb-photo-note', tr('One photo of what is around you. It goes only to the coordinator on this building’s Mac.', 'Ein Foto Ihrer Umgebung. Nur die Zentrale auf dem Mac im Gebäude erhält es.'))); }
    { const again = el('button', 'rb-speak', `🔊 ${tr('Hear the question', 'Frage anhören')}`); again.type = 'button'; again.dataset.speak = '1'; parts.push(again); }
    speakReadback(rid, rb.text, false);
    const button = (label, data, cls) => { const b = el('button', cls || '', label); b.type = 'button'; Object.assign(b.dataset, data); return b; };
    if (rb.kind === 'confirm') {
      const row = el('div', 'rb-acts'); row.append(button(tr('Yes, correct', 'Ja, richtig'), { rb: 'yes' }, 'rb-yes'), button(tr('No — correct it', 'Nein – korrigieren'), { rb: 'no' }, 'rb-no-btn')); parts.push(row);
    } else if (rb.kind === 'clarify' && rb.options.length) {
      const row = el('div', 'rb-acts' + (rb.all_rooms ? ' rb-rooms' : '')); rb.options.forEach((o) => row.append(button(o.name, { slot: String(o.slot) }))); parts.push(row);
      if (rb.all_rooms && $('door-sign') && !$('door-sign').hidden) { const cam = el('button', 'rb-door', `📷 ${tr('Photograph the nearest door sign', 'Nächstes Türschild fotografieren')}`); cam.type = 'button'; cam.dataset.door = '1'; parts.splice(parts.length - 1, 0, cam); }
      parts.push(el('p', 'muted small', tr('Or hold the button and say the room.', 'Oder Taste gedrückt halten und den Raum nennen.')));
    } else parts.push(el('p', 'muted small', tr('Hold the button and say it again.', 'Taste gedrückt halten und erneut sprechen.')));
    box.replaceChildren(...parts);
    box.querySelectorAll('button').forEach((b) => { b.onclick = async () => {
      if (b.dataset.speak) { unlockSpeech(); speakReadback(rid, rb.text, true); return; }
      if (b.dataset.photo) { sendRoomPhoto(rid, b); return; }
      if (b.dataset.door) { const d = $('door-sign'); d.open = true; d.scrollIntoView({ block: 'center' }); $('door-photo').click(); return; }   // the Mac reads the sign locally; the speaker then picks the room
      stopSpeech();
      box.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      try {
        const body = b.dataset.slot != null ? {report_id: rid, slot: Number(b.dataset.slot)} : {report_id: rid, confirm: b.dataset.rb === 'yes', readback: rb.text};
        const r = await call('POST', 'api/field/answer', JSON.stringify(body), {'Content-Type': 'application/json'});
        if (b.dataset.slot != null) { if (r.ready) showReadback(rid, r); else watchReadback(rid); }
        else showReadback(rid, {...m, speaker: r.speaker});
      } catch (err) { box.append(Object.assign(document.createElement('p'), { className: 'muted small', textContent: err.message })); box.querySelectorAll('button').forEach((x) => { x.disabled = false; }); }
    }; });
  }
  function invalidLink() {
    access = 'invalid';
    setConn('bad', 'Link expired or invalid', 'Link abgelaufen oder ungültig');
    showAccess();
    stop();
  }
  async function refresh() {
    if (access === 'invalid' || joining) return;
    if (entrance) {
      joining = true;
      try {
        const entryId = entrance.split('.')[0];
        if (!/^[a-f0-9]{16}$/.test(entryId)) { invalidLink(); return; }
        const storageKey = 'sweep.visitor.browser.' + entryId;
        visitorNonce ||= saved('localStorage', storageKey) || saved('sessionStorage', storageKey) ||
          Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
        remember('localStorage', storageKey, visitorNonce);
        remember('sessionStorage', storageKey, visitorNonce);
        const r = await call('POST', 'api/field/visitor-join', JSON.stringify({entry_token: entrance, client_nonce: visitorNonce}), {'Content-Type':'application/json'});
        TOKEN = r.token;
        remember('sessionStorage', 'sweep-field-token', TOKEN);
        entrance = '';
        history.replaceState(null, '', location.pathname);
      } catch (err) {
        if (err.status === 401 || err.status === 403 || err.status === 422) { invalidLink(); return; }
        access = 'offline'; showAccess();
        if (err.status === 429) $('joinDetail').textContent = tr('Ask the coordinator for an individual field radio link, or try again shortly.','Bitten Sie die Zentrale um einen persönlichen Funklink oder versuchen Sie es später erneut.');
        return;
      } finally { joining = false; }
    }
    if (!TOKEN) return;
    try { const a = await call('GET', 'api/field/approved');
      if (access === 'invalid') return;
      access = 'ready'; showAccess();
      setConn('ok', 'Connected locally', 'Lokal verbunden');
      $('who').textContent = a.venue; const base = a.venue.split('—')[0].split('(')[0].trim(), fl = (a.venue.match(/\d+\.\s?OG/) || [])[0]; $('venue').textContent = base.length > 16 && fl ? `${base.split('·')[0].trim()} · ${fl}` : base;
      if (a.you && Array.isArray(a.you.applied)) {               // "Applied to map": a separate milestone after "Received by coordinator"
        const done = new Set(a.you.applied); let changed = false;
        for (const e of log) if (e.reportId && done.has(e.reportId) && e.status === 'RECEIVED') { e.status = 'APPLIED'; changed = true; }
        if (changed) render();
      }
      if (a.you) { participant = a.you; showParticipant(a.you);
        const mine = a.you.assignments || [];          // own checks first, before the (slower) saved-report restore
        $('mine').hidden = !mine.length; safeFill($('mineList'), mine.map((m) => `<li><b>${esc(m.room)}</b> · ${esc(m.task)} · ${esc(m.state)}</li>`).join(''));
        await restore(a.you.checkin_scope);
        const nextKey = 'sweep.field-radio.guide.v1.' + a.you.role;
        if (guideKey !== nextKey) { guideKey = nextKey; showGuide(saved('localStorage', guideKey) !== 'seen'); }
        }
      $('drillTag').hidden = !a.drill;
      if (knownRooms.length !== a.rooms.length || knownRooms.some((name, i) => name !== a.rooms[i].name)) {
        knownRooms = a.rooms.map(room => room.name);
        renderSignalPanel();
      }
      const codes = {
        REPORTED_CLEAR: tr('reported clear', 'als frei gemeldet'),
        UNCONFIRMED: tr('recheck', 'nachprüfen'),
        PERSON_INSIDE: tr('person reported', 'Person gemeldet'),
        NO_REPORT: tr('no report', 'keine Meldung')
      };
      $('sync').textContent = tr('Last approved map', 'Zuletzt freigegebene Karte') + ' · ' +
        tr('revision ', 'Revision ') + a.op_rev + ' · ' + new Date(a.as_of).toLocaleTimeString() + ' · ' +
        Object.entries(codes).map(([key, label]) => label + ' ' + a.counts[key]).join(', ');
      const reportRows = a.rooms.filter((r) => r.state !== 'NO_REPORT' || r.smoke || r.door_locked).map((r) =>
        esc(r.name) + ': ' + esc(codes[r.state] || r.state) + (r.smoke ? tr(' · smoke reported', ' · Rauch gemeldet') : '') +
        (r.door_locked ? tr(' · door reported locked', ' · Tür als verschlossen gemeldet') : '')).join('<br>') ||
        tr('No rooms reported yet.', 'Noch keine Raummeldungen.');
      const privacy = tr(a.note || '', 'Der letzte bestätigte Stand kann veraltet sein. Aufnahmen, Transkripte und Namen sind für die Zentrale sichtbar.');
      safeFill($('approved'), esc(privacy) + '<br>' + reportRows);
      doorManifest = {manifest_sha256:a.manifest_sha256, rooms:a.rooms};
      if (doorLabel) { doorHint = outbox.doorRoom(doorLabel, a); doorLabel = null; if (doorHint) setVoiceRoom(doorHint, 'door'); }
      fillRoomPick(); if (R.room) setVoiceRoom(R.room, R.room.via);
      window.dispatchEvent(new Event('sweep-field-ready'));
      drain();
    } catch (err) {
      if (err.status === 401 || err.status === 403) { invalidLink(); return; }
      setConn('wait', 'Mac not reachable', 'Mac nicht erreichbar');
      if (access !== 'ready' && access !== 'invalid') { access = 'offline'; showAccess(); }
    }
  }
  // ---- voice: hold → speak → release sends (no second tap). One finalisation per hold; cancel, interruption and backgrounding never upload.
  const MIMES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  function pickMime() { if (!window.MediaRecorder) return ''; return MIMES.find((m) => MediaRecorder.isTypeSupported(m)) || ''; }
  async function toWav(blob) {                              // decode on the phone, resample to 16 kHz mono, PCM16 WAV
    const buf = await blob.arrayBuffer(); const AC = window.AudioContext || window.webkitAudioContext; const ctx = new AC();
    const dec = await new Promise((res, rej) => ctx.decodeAudioData(buf, res, rej)); ctx.close();
    const len = Math.max(1, Math.ceil(dec.duration * 16000)); const oc = new OfflineAudioContext(1, len, 16000);
    const src = oc.createBufferSource(); src.buffer = dec; src.connect(oc.destination); src.start();
    const out = await oc.startRendering(); const f32 = out.getChannelData(0);
    const pcm = new DataView(new ArrayBuffer(44 + f32.length * 2)); const w = (o, s) => { for (let i = 0; i < s.length; i++) pcm.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); pcm.setUint32(4, 36 + f32.length * 2, true); w(8, 'WAVE'); w(12, 'fmt '); pcm.setUint32(16, 16, true); pcm.setUint16(20, 1, true); pcm.setUint16(22, 1, true);
    pcm.setUint32(24, 16000, true); pcm.setUint32(28, 32000, true); pcm.setUint16(32, 2, true); pcm.setUint16(34, 16, true); w(36, 'data'); pcm.setUint32(40, f32.length * 2, true);
    let peak = 0;
    for (let i = 0; i < f32.length; i++) { const v = Math.max(-1, Math.min(1, f32[i])); peak = Math.max(peak, Math.abs(v)); pcm.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
    const wav = new Blob([pcm.buffer], { type: 'audio/wav' }); wav.peak = peak; wav.seconds = f32.length / 16000;
    return wav;
  }
  // phase: idle | arming (asking for / opening the microphone) | recording | finishing
  const R = { phase: 'idle', hold: 0, pressing: false, stream: null, mr: null, chunks: [], t0: 0, timer: null, ending: null, ac: null, an: null, granted: false, tap: false, away: false, room: null };
  const holdBtn = $('hold');
  function holdUi() {
    holdBtn.className = 'hold' + (R.phase === 'arming' ? ' arming' : R.phase === 'recording' ? (R.away ? ' leaving recording' : ' recording') : '');
    holdBtn.setAttribute('aria-pressed', String(R.phase === 'recording'));
    $('holdLabel').textContent = R.phase === 'recording' ? (R.away ? tr('Release to cancel', 'Loslassen zum Abbrechen') : R.tap ? tr('Tap to send', 'Tippen zum Senden') : tr('Release to send', 'Loslassen zum Senden'))
      : R.phase === 'arming' ? tr('Opening the microphone…', 'Mikrofon wird geöffnet…') : R.tap ? tr('Tap to talk', 'Tippen und sprechen') : tr('Hold to talk', 'Halten und sprechen');
    $('holdSub').textContent = R.phase === 'recording' ? tr('to the coordinator', 'an die Zentrale') : R.tap ? tr('tap again to send', 'zum Senden erneut tippen') : tr('Release to send', 'Loslassen zum Senden');
    $('cancelRec').hidden = R.phase !== 'recording'; $('cancelRec').textContent = tr('Cancel — don’t send', 'Abbrechen – nicht senden');
    $('tapMode').setAttribute('aria-pressed', String(R.tap)); $('tapMode').textContent = R.tap ? tr('Hold mode: hold to talk', 'Haltemodus: halten und sprechen') : tr('Can’t hold? Tap to start, tap to send', 'Halten nicht möglich? Tippen – sprechen – tippen');
  }
  function releaseMic() {
    if (R.stream) { R.stream.getTracks().forEach((t) => t.stop()); R.stream = null; }
    if (R.ac) { R.ac.close().catch(() => {}); R.ac = null; R.an = null; }
    clearInterval(R.timer); R.timer = null;
  }
  async function begin() {
    if (access !== 'ready' || R.phase !== 'idle') return;
    const hold = ++R.hold; R.pressing = true; R.away = false; R.ending = null;
    R.phase = 'arming'; holdUi();
    if (!R.granted) $('rec').textContent = tr('Allow the microphone for this page.', 'Mikrofonzugriff für diese Seite erlauben.');
    let stream;
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.isSecureContext) throw Object.assign(new Error('insecure'), { name: 'Insecure' });
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false }, video: false });
    } catch (e) {
      R.phase = 'idle'; holdUi();
      $('rec').textContent = e.name === 'NotAllowedError' ? tr('Microphone not allowed — type your report below.', 'Mikrofon nicht erlaubt – Meldung unten eingeben.')
        : e.name === 'Insecure' ? tr('Voice needs the trusted radio link. Type below, or ask for a new radio QR.', 'Sprachmeldungen benötigen den sicheren Funklink. Text unten eingeben oder neuen QR-Code anfordern.')
        : tr('The microphone could not start — type your report below.', 'Mikrofon konnte nicht starten – Meldung unten eingeben.');
      return;
    }
    const firstGrant = !R.granted; R.granted = true;
    if (hold !== R.hold || (!R.pressing && !R.tap) || access !== 'ready' || document.hidden) {        // the permission prompt took the gesture: nothing is recorded
      stream.getTracks().forEach((t) => t.stop()); R.phase = 'idle'; holdUi();
      $('rec').textContent = firstGrant ? tr('Microphone ready. Hold and speak.', 'Mikrofon bereit. Halten und sprechen.') : tr('Hold the button while you speak.', 'Taste beim Sprechen gedrückt halten.');
      return;
    }
    R.stream = stream;
    try {
      const mime = pickMime(); R.mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      R.mime = R.mr.mimeType || mime; R.chunks = [];
      R.mr.ondataavailable = (ev) => { if (ev.data && ev.data.size) R.chunks.push(ev.data); };
      R.mr.onerror = () => end('error');
      R.mr.onstop = () => finalize(hold);
      try { const AC = window.AudioContext || window.webkitAudioContext; R.ac = new AC(); const an = R.ac.createAnalyser(); an.fftSize = 1024; R.ac.createMediaStreamSource(stream).connect(an); R.an = an; } catch { R.an = null; }
      R.mr.start(); R.t0 = performance.now(); R.phase = 'recording'; holdUi(); if (R.an) meter();
      R.timer = setInterval(() => { const sec = (performance.now() - R.t0) / 1000; $('rec').textContent = `${tr('Recording', 'Aufnahme')} · ${sec.toFixed(1)} / ${MAX_S} ${tr('s', 's')}`; if (sec >= MAX_S) end('limit'); }, 100);
    } catch { releaseMic(); R.phase = 'idle'; holdUi(); $('rec').textContent = tr('Recording failed on this phone — type your report below.', 'Aufnahme fehlgeschlagen – Meldung unten eingeben.'); }
  }
  function end(kind) {                                       // kind: send | limit | cancel | background | error — decided once per hold
    if (R.phase !== 'recording' || R.ending) return;
    R.ending = kind; R.phase = 'finishing'; holdUi();
    try { if (R.mr && R.mr.state !== 'inactive') R.mr.stop(); else finalize(R.hold); } catch { finalize(R.hold); }
  }
  async function finalize(hold) {
    if (hold !== R.hold || R.phase === 'idle') return;
    const kind = R.ending || 'error', secs = (performance.now() - R.t0) / 1000, blob = new Blob(R.chunks, { type: R.mime || 'audio/mp4' });
    releaseMic(); R.mr = null; R.chunks = []; R.phase = 'idle'; R.away = false; holdUi();
    const msg = { cancel: tr('Cancelled — nothing was sent.', 'Abgebrochen – nichts gesendet.'), background: tr('Recording stopped when the page was hidden — nothing was sent.', 'Aufnahme beim Verlassen der Seite gestoppt – nichts gesendet.'),
      error: tr('Recording failed — nothing was sent. Hold again or type below.', 'Aufnahme fehlgeschlagen – nichts gesendet. Erneut halten oder unten schreiben.') };
    if (msg[kind]) { $('rec').textContent = msg[kind]; return; }
    if (blob.size < 800 || secs < 0.4) { $('rec').textContent = tr('Too short — hold the button while you speak.', 'Zu kurz – Taste beim Sprechen gedrückt halten.'); return; }
    let wav;
    try { wav = await toWav(blob); } catch { $('rec').textContent = tr('Could not prepare the recording — type your report below.', 'Aufnahme konnte nicht vorbereitet werden – Meldung unten eingeben.'); return; }
    if (wav.peak < 0.01) { $('rec').textContent = tr('Only silence was recorded — speak closer to the phone.', 'Nur Stille aufgenommen – näher am Telefon sprechen.'); return; }
    if (wav.size > 1_500_000) { $('rec').textContent = tr('Too long to send — keep it under 30 seconds.', 'Zu lang – höchstens 30 Sekunden.'); return; }
    $('codec').textContent = `Recorded as ${R.mime || 'default'} (${(blob.size / 1024).toFixed(0)} KB) → converted on this phone to 16 kHz mono WAV (${(wav.size / 1024).toFixed(0)} KB, ${wav.seconds.toFixed(1)} s).`;
    $('rec').textContent = (kind === 'limit' ? tr('30-second limit reached — sending. ', '30 Sekunden erreicht – wird gesendet. ') : '') + `${wav.seconds.toFixed(1)} ${tr('s recorded', 'Sek. aufgenommen')}`;
    const e = { id: rid(), kind: 'Voice report', at: Date.now(), idem: rid(), blob: wav, status: 'SAVING', slot: R.room ? R.room.slot : undefined, room: R.room ? R.room.name : undefined, roomVia: R.room ? R.room.via : undefined };
    log.push(e); send(e);
  }
  function meter() {
    const c = $('lvl'), g = c.getContext('2d'), buf = new Float32Array(R.an.fftSize); const hist = []; c.hidden = false;
    const tick = () => { if (!R.an || R.phase !== 'recording') { c.hidden = true; return; } R.an.getFloatTimeDomainData(buf); let r = 0; for (const v of buf) r += v * v; r = Math.sqrt(r / buf.length);
      hist.push(Math.min(1, r * 6)); if (hist.length > 120) hist.shift(); g.clearRect(0, 0, c.width, c.height); g.fillStyle = '#c81231';
      hist.forEach((v, i) => { const h = Math.max(2, v * c.height); g.fillRect(i * 5, (c.height - h) / 2, 3, h); }); requestAnimationFrame(tick); };
    tick();
  }
  function stop() { if (R.phase === 'recording') end('cancel'); R.pressing = false; }      // link invalidated etc.: never upload
  function outside(ev) { const r = holdBtn.getBoundingClientRect(), m = 48; return ev.clientX < r.left - m || ev.clientX > r.right + m || ev.clientY < r.top - m || ev.clientY > r.bottom + m; }
  holdBtn.addEventListener('pointerdown', (ev) => {
    unlockSpeech(); stopSpeech();
    ev.preventDefault();
    if (R.tap) { if (R.phase === 'idle') { R.pressing = false; begin(); } else if (R.phase === 'recording') end('send'); return; }
    try { holdBtn.setPointerCapture(ev.pointerId); } catch { /* */ }
    begin();
  });
  holdBtn.addEventListener('pointermove', (ev) => { if (!R.tap && R.phase === 'recording') { const a = outside(ev); if (a !== R.away) { R.away = a; holdUi(); } } });
  holdBtn.addEventListener('pointerup', (ev) => { if (R.tap) return; R.pressing = false; if (R.phase === 'recording') end(outside(ev) || R.away ? 'cancel' : 'send'); });
  holdBtn.addEventListener('pointercancel', () => { if (R.tap) return; R.pressing = false; if (R.phase === 'recording') end('cancel'); });
  holdBtn.addEventListener('lostpointercapture', () => { if (R.tap) return; R.pressing = false; });   // pointerup already decided; never a second send
  holdBtn.addEventListener('contextmenu', (ev) => ev.preventDefault());
  holdBtn.addEventListener('keydown', (ev) => { if ((ev.key === ' ' || ev.key === 'Enter') && !ev.repeat) { ev.preventDefault(); if (R.tap) { if (R.phase === 'idle') begin(); else if (R.phase === 'recording') end('send'); } else begin(); } if (ev.key === 'Escape') end('cancel'); });
  holdBtn.addEventListener('keyup', (ev) => { if (!R.tap && (ev.key === ' ' || ev.key === 'Enter')) { R.pressing = false; if (R.phase === 'recording') end('send'); } });
  $('cancelRec').onclick = () => end('cancel');
  $('tapMode').onclick = () => { if (R.phase !== 'idle') return; R.tap = !R.tap; remember('localStorage', 'sweep.ptt.tap', R.tap ? '1' : '0'); holdUi(); };
  R.tap = saved('localStorage', 'sweep.ptt.tap') === '1';
  function setVoiceRoom(room, via) {
    R.room = room ? { ...room, via } : null;
    if (R.room && $('guideRoom') && !$('guideRoom').value) { fillGuideRooms(); $('guideRoom').value = String(R.room.slot); }
    const chip = $('roomChip'); chip.hidden = !R.room;
    safeFill(chip, R.room ? `${esc(tr('Room', 'Raum'))}: <b>${esc(R.room.name)}</b>${via === 'door' ? ' · ' + esc(tr('from the door', 'vom Türschild')) : ''} <button type="button" id="roomChange">${esc(tr('change', 'ändern'))}</button>` : '');
    if ($('roomChange')) $('roomChange').onclick = () => { const p = $('roomPick'); p.hidden = !p.hidden; if (!p.hidden) $('voiceRoom').focus(); };
  }
  // 🧭 "Where can I move right now?" — deterministic guidance from the coordinator-approved state for the chosen room
  function fillGuideRooms() {
    const sel = $('guideRoom'); if (!sel) return;
    const cur = sel.value || (R.room ? String(R.room.slot) : '');
    sel.replaceChildren(new Option(tr('Choose your room', 'Raum auswählen'), ''), ...knownRooms.map((name, i) => new Option(name, String(i))));
    sel.value = cur;
  }
  function guideEl(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function renderGuide(g, slot) {
    const out = $('guideOut'); out.hidden = false; out.className = 'guide-out g-' + g.status;
    const when = new Date(g.as_of).toLocaleTimeString(lang === 'de' ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
    const parts = [guideEl('p', 'g-stamp', `${tr('As of', 'Stand')} ${when} · ${tr('confirmed revision', 'bestätigte Revision')} #${g.op_rev}`),
      guideEl('p', 'g-head', g.headline)];
    if ((g.path_rooms || []).length > 1) { const ol = guideEl('ol', 'g-steps'); g.path_rooms.forEach((r) => ol.append(guideEl('li', '', r))); parts.push(ol); }
    const known = [];
    if ((g.smoke_rooms || []).length) known.push(`${tr('Smoke', 'Rauch')}: ${g.smoke_rooms.join(', ')}`);
    if ((g.locked_rooms || []).length) known.push(`${tr('Locked', 'Verschlossen')}: ${g.locked_rooms.join(', ')}`);
    if (known.length) parts.push(guideEl('p', 'g-known', known.join(' · ')));
    if (g.warning) parts.push(guideEl('p', 'g-warning', `⚠ ${g.warning}`));
    parts.push(guideEl('p', 'g-advice', g.advice), guideEl('p', 'g-basis', g.basis));
    if (g.status !== 'available') {
      const room = knownRooms[slot] || g.from_room;
      const b = guideEl('button', 'g-wait', tr(`Tell the coordinator: waiting for instructions in ${room}`, `Der Zentrale melden: warte auf Anweisungen in ${room}`)); b.type = 'button';
      b.onclick = () => {
        if (access !== 'ready') return;
        setVoiceRoom({ slot, name: room }, 'chosen');
        $('txt').value = `Waiting for instructions in ${room}.`; $('sendTxt').click();
        b.disabled = true; b.textContent = tr('Sent to the coordinator · see the log below', 'An die Zentrale gesendet · siehe Protokoll unten');
      };
      parts.push(b);
    }
    out.replaceChildren(...parts);
  }
  $('guideBtn').onclick = async () => {
    const sel = $('guideRoom'), out = $('guideOut');
    if (!sel.value && R.room) sel.value = String(R.room.slot);
    out.hidden = false;
    if (sel.value === '') { out.className = 'guide-out'; out.replaceChildren(guideEl('p', 'g-advice', tr('Choose your room first, then tap again.', 'Zuerst den Raum wählen, dann erneut tippen.'))); sel.focus(); return; }
    const slot = Number(sel.value);
    out.className = 'guide-out'; out.replaceChildren(guideEl('p', 'g-stamp', tr('Checking the confirmed situation…', 'Bestätigte Lage wird geprüft…')));
    try { renderGuide(await window.sweepField.guidance(slot), slot); }
    catch (err) { out.replaceChildren(guideEl('p', 'g-advice', `${tr('Not available right now', 'Derzeit nicht verfügbar')}: ${err.message}`)); }
  };
  function fillRoomPick() {
    fillGuideRooms();
    const sel = $('voiceRoom'); const cur = R.room ? String(R.room.slot) : '';
    sel.replaceChildren(new Option(tr('Say the room in your report', 'Raum in der Meldung nennen'), ''), ...knownRooms.map((name, i) => new Option(name, String(i))));
    sel.value = cur;
  }
  $('voiceRoom').onchange = (ev) => { const v = ev.target.value; setVoiceRoom(v === '' ? null : { slot: Number(v), name: knownRooms[Number(v)] }, 'chosen'); if (v === '') { $('roomChip').hidden = true; } $('roomPick').hidden = true; };
  holdUi();
  $('sendTxt').onclick = () => { const t = $('txt').value.trim(); if (!t || access !== 'ready') return; const e = { id: rid(), kind: 'Typed message', at: Date.now(), idem: rid(), text: t, status: 'SAVING', slot: R.room ? R.room.slot : undefined, room: R.room ? R.room.name : undefined, roomVia: R.room ? R.room.via : undefined }; log.push(e); $('txt').value = ''; send(e); };
  function signalNames() {
    return {help: tr('Request help', 'Hilfe anfordern'), person: tr('Person inside', 'Person im Raum'), smoke: tr('Smoke', 'Rauch'), locked: tr('Locked door', 'Tür verschlossen'), outside: tr('I’m outside', 'Ich bin draußen')};
  }
  function renderSignalPanel() {
    const visible = Boolean(pendingSignal);
    $('signalDetails').hidden = !visible;
    for (const b of document.querySelectorAll('[data-signal]')) b.setAttribute('aria-expanded', String(b.dataset.signal === pendingSignal));
    if (!visible) return;
    const outside = pendingSignal === 'outside';
    $('signalTitle').textContent = signalNames()[pendingSignal];
    $('signalRoomLabel').hidden = $('signalRoom').hidden = outside;
    const select = $('signalRoom'), previous = select.value;
    select.replaceChildren(new Option(tr('Room unknown', 'Raum unbekannt'), ''), ...knownRooms.map((name, index) => new Option(name, String(index))));
    if (previous && select.querySelector('option[value="' + Number(previous) + '"]')) select.value = previous;
    $('signalNote').textContent = outside ? tr('This updates your personal report only. The coordinator reviews room conditions separately.', 'Diese Meldung betrifft nur Sie. Die Zentrale prüft die Raumlage separat.') :
      tr('Choose the room if you know it. A report with an unknown location will be sent for clarification.', 'Raum auswählen, falls bekannt. Ein unbekannter Ort wird zur Klärung gemeldet.');
  }
  function queueSignal(signal, slot) {
    if (access !== 'ready') return;
    const e = {id: rid(), kind: 'Field signal', signal, slot, at: Date.now(), idem: rid(), status: 'SENDING'};
    log.push(e);
    lastSignalId = e.id;
    send(e);
  }
  for (const b of document.querySelectorAll('[data-signal]')) {
    b.onclick = () => {
      pendingSignal = b.dataset.signal;
      $('signalRoom').value = '';
      renderSignalPanel();
      (pendingSignal === 'outside' ? $('confirmSignal') : $('signalRoom')).focus({preventScroll:true});
    };
  }
  $('cancelSignal').onclick = () => {
    const trigger = document.querySelector('[data-signal="' + pendingSignal + '"]');
    pendingSignal = null;
    renderSignalPanel();
    if (trigger) trigger.focus({preventScroll:true});
  };
  $('confirmSignal').onclick = () => {
    if (!pendingSignal) return;
    const chosen = pendingSignal, value = $('signalRoom').value;
    pendingSignal = null;
    renderSignalPanel();
    queueSignal(chosen, chosen !== 'outside' && value !== '' ? Number(value) : null);
    document.querySelector('[data-signal="' + chosen + '"]').focus({preventScroll:true});
  };
  $('sos').onclick = () => queueSignal('help', null);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (R.phase === 'recording') end('background'); R.pressing = false; clearTimeout(retryTimer); }
    else { drain(); refresh(); }
  });
  setConn(TOKEN || entrance ? 'wait' : 'bad', TOKEN || entrance ? 'Connecting…' : 'Field link needed', TOKEN || entrance ? 'Verbindung wird hergestellt…' : 'Funklink erforderlich');
  labels();
  if (TOKEN || entrance) { refresh(); let tick = 0; setInterval(() => { tick++; if (!document.hidden && (tick % 3 === 0 || log.some((e) => e.status === 'RECEIVED'))) refresh(); }, 5000); window.addEventListener('online', () => { drain(); refresh(); }); }
  window.__ptt = { R, log, pickMime, toWav };
})();
