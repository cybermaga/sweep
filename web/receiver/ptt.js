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
  let lang = saved('localStorage', 'sweep.atlas.lang') === 'ru' ? 'ru' : 'en';
  const tr = (en, ru) => lang === 'ru' ? ru : en;
  let access = TOKEN || entrance ? 'checking' : 'missing';
  let joining = false, visitorNonce = '';
  let pendingSignal, knownRooms = [], lastSignalId;
  let participant, connection, guideKey, guideOpen = false, pressing = false;
  function labels() {
    document.documentElement.lang = lang;
    for (const el of document.querySelectorAll('[data-ru]')) {
      if (!el.dataset.en) el.dataset.en = el.textContent;
      el.textContent = tr(el.dataset.en, el.dataset.ru);
    }
    const language = $('language');
    language.textContent = tr('RU', 'EN'); language.lang = tr('ru', 'en');
    language.setAttribute('aria-label', tr('Русский', 'English'));
    $('txt').placeholder = tr('Smoke in Garden Main Entrance', 'Дым у входа Garden');
    if (typeof holdUi === 'function' && R) holdUi();
    if (connection) setConn(...connection);
    if (participant) showParticipant(participant);
    showAccess();
    renderSignalPanel();
    render();
  }
  function showGuide(open) {
    guideOpen = open;
    $('quickGuide').hidden = !open;
    $('guideHelp').setAttribute('aria-expanded', String(open));
  }
  function showAccess() {
    const ready = access === 'ready';
    $('radioRoom').hidden = !ready; $('guideHelp').hidden = !ready;
    $('joinState').hidden = ready; $('checkLink').hidden = access !== 'offline';
    if (ready) return;
    const invalid = access === 'invalid' || access === 'missing';
    $('joinTitle').textContent = invalid ? tr('Request a field radio link', 'Получите ссылку на рацию') :
      access === 'offline' ? tr('Waiting for the local network', 'Ожидание локальной сети') : tr('Checking your field link…','Проверяем ссылку…');
    $('joinDetail').textContent = invalid ? tr('Ask the coordinator to show a new Field radio QR for this incident, then scan it.','Попросите координатора открыть новый QR «Полевая рация» для этого инцидента и отсканируйте его.') :
      tr('Join the same Wi-Fi as the coordinator’s Mac. Internet access is optional.', 'Подключитесь к одной сети Wi-Fi с Mac координатора. Интернет не нужен.');
  }
  function showParticipant(you) {
    const warden = you.role === 'warden';
    $('me').textContent = you.label + ' · ' + (warden ? tr('warden','дежурный') : tr('occupant','участник'));
  }
  $('guideDone').onclick = () => {
    showGuide(false);
    remember('localStorage', guideKey, 'seen');
    $('hold').focus({preventScroll:true});
  };
  $('guideHelp').onclick = () => {
    showGuide(!guideOpen);
    if (guideOpen) $('guideDone').focus({preventScroll:true});
  };
  $('language').onclick = () => {
    lang = lang === 'en' ? 'ru' : 'en';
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
  function setConn(kind, en, ru) { connection = [kind, en, ru]; const c = $('conn'); c.className = 'pill ' + kind; c.textContent = tr(en, ru); }
  function render() {
    const labels = {
      RECEIVED: ['ok', tr('Received by coordinator', 'Получено координатором')],
      APPLIED: ['ok', tr('Applied to map', 'Применено к карте')],
      NOT_SENT: ['wait', tr('Saved on this phone · waiting for connection', 'Сохранено в телефоне · ждёт связи')],
      UNSAVED: ['bad', tr('Not saved on this phone · keep this page open', 'Не сохранено в телефоне · не закрывайте страницу')],
      SAVING: ['wait', tr('Saving on this phone…', 'Сохраняю в телефоне…')],
      SENDING: ['wait', tr('Sending…', 'Отправка…')]
    };
    const latest = log.find(entry => entry.id === lastSignalId);
    $('signalReceipt').hidden = !latest;
    if (latest) {
      const name = signalNames()[latest.signal];
      const result = latest.status === 'APPLIED' ? tr('Applied to the map by the coordinator', 'Координатор применил к карте') : latest.status === 'RECEIVED' ? tr('Stored by the coordinator’s Mac · awaiting review', 'Сохранено на Mac · ожидает проверки') :
        latest.status === 'SENDING' ? tr('Sending…', 'Отправка…') : latest.terminal ?
          tr('Rejected · see details below', 'Отклонено · подробности ниже') :
          tr('Delivery unconfirmed · retry below', 'Доставка не подтверждена · можно повторить ниже');
      $('signalReceipt').textContent = name + ' · ' + result;
      $('signalReceipt').dataset.status = latest.status;
    }
    const kinds = {'Voice report': 'Запись', 'Typed message': 'Текст', 'REQUEST HELP': 'Запрос помощи'};
    const rows = log.slice().reverse().map((entry) => {
      const [kind, status] = entry.terminal ? ['bad', tr('Rejected', 'Отклонено')] : labels[entry.status === 'NOT_SENT' && entry.saved === false ? 'UNSAVED' : entry.status] || labels.SENDING;
      const label = entry.signal ? signalNames()[entry.signal] : tr(entry.kind, kinds[entry.kind] || entry.kind);
      const retry = entry.status === 'NOT_SENT' && !entry.terminal ? ` <button data-retry="${entry.id}">${tr('Retry', 'Повторить')}</button>` : '';
      const remove = entry.status === 'NOT_SENT' ? ` <button data-discard="${entry.id}">${tr('Discard', 'Удалить')}</button>` : '';
      const receipt = entry.status === 'RECEIVED' ? '<br><span class="muted small">' +
        tr('Stored, not yet reviewed. Nobody is dispatched by this message.', 'Сохранено. Проверка и решение о помощи — у координатора.') + '</span>' : '';
      return `<li><span class="tag ${kind}">${status}</span>${esc(label)} · ${esc(new Date(entry.at).toLocaleTimeString())}` +
        (entry.room ? ' · ' + esc(entry.room) : '') + (entry.note ? ' · ' + esc(entry.note) : '') + retry + remove + receipt + '</li>';
    });
    safeFill($('log'), rows.join('') || '<li class="muted">' + tr('Nothing sent yet.', 'Пока ничего не отправлено.') + '</li>');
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
      if (document.hidden) throw new Error(tr('Waiting for this page to reopen', 'Откройте страницу для отправки'));
      const hdrs = {'X-Idem-Key':e.idem, 'X-Field-Observed-Ms':String(e.at), 'X-Field-Lang': lang, ...(!e.signal && Number.isInteger(e.slot) ? {'X-Field-Room-Slot': String(e.slot), ...(e.roomVia ? {'X-Field-Room-Source': e.roomVia === 'door' ? 'door' : 'list'} : {})} : {})};
      const ack = e.blob ? await call('POST', 'api/field/upload', e.blob, {...hdrs, 'Content-Type': 'audio/wav'})
        : await call('POST', 'api/field/upload', JSON.stringify(e.signal ? {signal: e.signal, room_slot: e.slot} : {text: e.text}), {...hdrs, 'Content-Type':'application/json'});
      if (!ack || ack.received !== true || !ack.report_id) throw new Error('no acknowledgement');
      e.status = 'RECEIVED'; e.note = ack.duplicate ? 'duplicate ignored' : ''; e.reportId = ack.report_id; setConn('ok', 'Connected locally', 'Локальная связь');
      if (!e.signal && !ack.duplicate) watchReadback(e.reportId);
      await outbox.remove(scope,e.idem).catch(() => {});
      delete e.blob; delete e.text;
    } catch (err) {
      e.status = 'NOT_SENT'; e.attempts = (e.attempts || 0) + 1;
      e.terminal = !outbox.retryable(err.status);
      e.due = Date.now() + outbox.nextDelay(e.attempts);
      e.note = e.terminal ? (err.message || tr('Rejected by coordinator', 'Штаб отклонил сообщение')) :
        tr('Receipt pending · retry when this page is open', 'Ждём квитанцию · повтор при открытой странице');
      try { await outbox.put(scope,e); } catch { e.note += tr(' · keep this tab open', ' · оставьте вкладку открытой'); }
      if (err.status === 401 || err.status === 403) invalidLink();
      else if (!err.status) setConn('wait', 'Waiting for local connection', 'Ожидание локальной связи');
    } finally { e.busy = false; }
    render();
    drain();
  }
  // ---- read-back: the Mac says back, in one template sentence, what it understood — or asks one question (which room?)
  // The speaker's answer is recorded for the coordinator; it never changes the map by itself.
  let rbFor = null;
  async function watchReadback(rid) {
    rbFor = rid; const box = $('rbBox');
    box.hidden = false; box.className = 'rb'; safeFill(box, `<p class="rb-k">${tr('The Mac is checking what it heard…', 'Mac проверяет, что услышал…')}</p>`);
    for (let i = 0; i < 30 && rbFor === rid; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      let m; try { m = await call('POST', 'api/field/mine', JSON.stringify({report_id: rid}), {'Content-Type': 'application/json'}); } catch (err) { if (err.status === 404) break; continue; }
      if (rbFor !== rid) return;
      if (m.ready) { showReadback(rid, m); return; }
    }
    if (rbFor === rid) box.hidden = true;
  }
  function showReadback(rid, m) {
    const box = $('rbBox'), rb = m.speaker.readback, st = m.speaker.state;
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const eng = m.engines || {};
    const parts = [];                                            // built with createElement/textContent: nothing from the Mac is parsed as HTML
    if (eng.stt || eng.slm) { const p = el('p', 'rb-engines'); [eng.stt, eng.slm].filter(Boolean).forEach((x) => p.append(el('span', 'eng-badge', x))); parts.push(p); }
    if (m.heard) parts.push(el('p', 'rb-heard', `${tr('Heard', 'Услышано')}: “${m.heard}”`));
    if (st === 'confirmed' || st === 'rejected') {
      box.className = 'rb ' + (st === 'confirmed' ? 'rb-ok' : 'rb-no');
      const line = el('p'); line.append(el('b', '', st === 'confirmed' ? `✓ ${tr('Confirmed', 'Подтверждено')}` : tr('Marked as not right', 'Отмечено как неверное')),
        ` · ${st === 'confirmed' ? tr('the coordinator sees your confirmation', 'координатор видит ваше подтверждение') : tr('hold the button and say it again', 'зажмите кнопку и скажите ещё раз')}`);
      box.replaceChildren(line);
      return;
    }
    box.className = 'rb rb-' + rb.kind;
    const text = el('p', 'rb-text', rb.text); text.lang = 'en'; parts.push(text);
    const button = (label, data, cls) => { const b = el('button', cls || '', label); b.type = 'button'; Object.assign(b.dataset, data); return b; };
    if (rb.kind === 'confirm') {
      const row = el('div', 'rb-acts'); row.append(button(tr('Yes, correct', 'Да, верно'), { rb: 'yes' }, 'rb-yes'), button(tr('No — correct it', 'Нет — исправить'), { rb: 'no' }, 'rb-no-btn')); parts.push(row);
    } else if (rb.kind === 'clarify' && rb.options.length) {
      const row = el('div', 'rb-acts' + (rb.all_rooms ? ' rb-rooms' : '')); rb.options.forEach((o) => row.append(button(o.name, { slot: String(o.slot) }))); parts.push(row);
      parts.push(el('p', 'muted small', tr('Or hold the button and say the room.', 'Или зажмите кнопку и назовите комнату.')));
    } else parts.push(el('p', 'muted small', tr('Hold the button and say it again.', 'Зажмите кнопку и скажите ещё раз.')));
    box.replaceChildren(...parts);
    box.querySelectorAll('button').forEach((b) => { b.onclick = async () => {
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
    setConn('bad', 'Link expired or invalid', 'Ссылка недействительна');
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
        if (err.status === 429) $('joinDetail').textContent = tr('Ask the coordinator for an individual field radio link, or try again shortly.','Попросите у координатора индивидуальный QR рации или повторите попытку позже.');
        return;
      } finally { joining = false; }
    }
    if (!TOKEN) return;
    try { const a = await call('GET', 'api/field/approved');
      if (access === 'invalid') return;
      access = 'ready'; showAccess();
      setConn('ok', 'Connected locally', 'Локальная связь');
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
        REPORTED_CLEAR: tr('reported clear', 'проверено'),
        UNCONFIRMED: tr('recheck', 'перепроверить'),
        PERSON_INSIDE: tr('person reported', 'человек внутри'),
        NO_REPORT: tr('no report', 'нет доклада')
      };
      $('sync').textContent = tr('Last approved map', 'Подтверждённая карта') + ' · ' +
        tr('revision ', 'версия ') + a.op_rev + ' · ' + new Date(a.as_of).toLocaleTimeString() + ' · ' +
        Object.entries(codes).map(([key, label]) => label + ' ' + a.counts[key]).join(', ');
      const reportRows = a.rooms.filter((r) => r.state !== 'NO_REPORT' || r.smoke || r.door_locked).map((r) =>
        esc(r.name) + ': ' + esc(codes[r.state] || r.state) + (r.smoke ? tr(' · smoke reported', ' · дым') : '') +
        (r.door_locked ? tr(' · door reported locked', ' · дверь заперта') : '')).join('<br>') ||
        tr('No rooms reported yet.', 'Докладов по комнатам ещё нет.');
      const privacy = tr(a.note || '', 'Последнее подтверждённое состояние может устареть. Записи, расшифровки и имена источников доступны координатору.');
      safeFill($('approved'), esc(privacy) + '<br>' + reportRows);
      doorManifest = {manifest_sha256:a.manifest_sha256, rooms:a.rooms};
      if (doorLabel) { doorHint = outbox.doorRoom(doorLabel, a); doorLabel = null; if (doorHint) setVoiceRoom(doorHint, 'door'); }
      fillRoomPick(); if (R.room) setVoiceRoom(R.room, R.room.via);
      window.dispatchEvent(new Event('sweep-field-ready'));
      drain();
    } catch (err) {
      if (err.status === 401 || err.status === 403) { invalidLink(); return; }
      setConn('wait', 'Mac not reachable', 'Нет связи с Mac');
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
    $('holdLabel').textContent = R.phase === 'recording' ? (R.away ? tr('Release to cancel', 'Отпустите — отмена') : R.tap ? tr('Tap to send', 'Нажмите — отправить') : tr('Release to send', 'Отпустите, чтобы отправить'))
      : R.phase === 'arming' ? tr('Opening the microphone…', 'Включаю микрофон…') : R.tap ? tr('Tap to talk', 'Нажмите и говорите') : tr('Hold to talk', 'Зажмите и говорите');
    $('holdSub').textContent = R.phase === 'recording' ? tr('to the coordinator', 'координатору') : R.tap ? tr('tap again to send', 'второе нажатие отправит') : tr('Release to send', 'Отпустите, чтобы отправить');
    $('cancelRec').hidden = R.phase !== 'recording'; $('cancelRec').textContent = tr('Cancel — don’t send', 'Отмена — не отправлять');
    $('tapMode').setAttribute('aria-pressed', String(R.tap)); $('tapMode').textContent = R.tap ? tr('Hold mode: hold to talk', 'Режим удержания: зажмите и говорите') : tr('Can’t hold? Tap to start, tap to send', 'Не можете удерживать? Нажмите — говорите — нажмите');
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
    if (!R.granted) $('rec').textContent = tr('Allow the microphone for this page.', 'Разрешите этой странице микрофон.');
    let stream;
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.isSecureContext) throw Object.assign(new Error('insecure'), { name: 'Insecure' });
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false }, video: false });
    } catch (e) {
      R.phase = 'idle'; holdUi();
      $('rec').textContent = e.name === 'NotAllowedError' ? tr('Microphone not allowed — type your report below.', 'Нет доступа к микрофону. Напишите доклад ниже.')
        : e.name === 'Insecure' ? tr('Voice needs the trusted radio link. Type below, or ask for a new radio QR.', 'Для голоса нужна защищённая ссылка рации. Напишите ниже или попросите новый QR.')
        : tr('The microphone could not start — type your report below.', 'Микрофон не включился. Напишите доклад ниже.');
      return;
    }
    const firstGrant = !R.granted; R.granted = true;
    if (hold !== R.hold || (!R.pressing && !R.tap) || access !== 'ready' || document.hidden) {        // the permission prompt took the gesture: nothing is recorded
      stream.getTracks().forEach((t) => t.stop()); R.phase = 'idle'; holdUi();
      $('rec').textContent = firstGrant ? tr('Microphone ready. Hold and speak.', 'Микрофон готов. Зажмите и говорите.') : tr('Hold the button while you speak.', 'Удерживайте кнопку, пока говорите.');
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
      R.timer = setInterval(() => { const sec = (performance.now() - R.t0) / 1000; $('rec').textContent = `${tr('Recording', 'Запись')} · ${sec.toFixed(1)} / ${MAX_S} ${tr('s', 'с')}`; if (sec >= MAX_S) end('limit'); }, 100);
    } catch { releaseMic(); R.phase = 'idle'; holdUi(); $('rec').textContent = tr('Recording failed on this phone — type your report below.', 'Запись на этом телефоне не удалась. Напишите доклад ниже.'); }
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
    const msg = { cancel: tr('Cancelled — nothing was sent.', 'Отменено — ничего не отправлено.'), background: tr('Recording stopped when the page was hidden — nothing was sent.', 'Запись прервалась, когда страница ушла в фон, — ничего не отправлено.'),
      error: tr('Recording failed — nothing was sent. Hold again or type below.', 'Запись не удалась — ничего не отправлено. Зажмите снова или напишите ниже.') };
    if (msg[kind]) { $('rec').textContent = msg[kind]; return; }
    if (blob.size < 800 || secs < 0.4) { $('rec').textContent = tr('Too short — hold the button while you speak.', 'Слишком коротко. Удерживайте кнопку, пока говорите.'); return; }
    let wav;
    try { wav = await toWav(blob); } catch { $('rec').textContent = tr('Could not prepare the recording — type your report below.', 'Не удалось подготовить запись. Напишите доклад ниже.'); return; }
    if (wav.peak < 0.01) { $('rec').textContent = tr('Only silence was recorded — speak closer to the phone.', 'Записалась тишина — говорите ближе к телефону.'); return; }
    if (wav.size > 1_500_000) { $('rec').textContent = tr('Too long to send — keep it under 30 seconds.', 'Слишком длинно — до 30 секунд.'); return; }
    $('codec').textContent = `Recorded as ${R.mime || 'default'} (${(blob.size / 1024).toFixed(0)} KB) → converted on this phone to 16 kHz mono WAV (${(wav.size / 1024).toFixed(0)} KB, ${wav.seconds.toFixed(1)} s).`;
    $('rec').textContent = (kind === 'limit' ? tr('30-second limit reached — sending. ', 'Лимит 30 секунд — отправляю. ') : '') + `${wav.seconds.toFixed(1)} ${tr('s recorded', 'с записано')}`;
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
    safeFill(chip, R.room ? `${esc(tr('Room', 'Комната'))}: <b>${esc(R.room.name)}</b>${via === 'door' ? ' · ' + esc(tr('from the door', 'с двери')) : ''} <button type="button" id="roomChange">${esc(tr('change', 'изменить'))}</button>` : '');
    if ($('roomChange')) $('roomChange').onclick = () => { const p = $('roomPick'); p.hidden = !p.hidden; if (!p.hidden) $('voiceRoom').focus(); };
  }
  // 🧭 "Where can I move right now?" — deterministic guidance from the coordinator-approved state for the chosen room
  function fillGuideRooms() {
    const sel = $('guideRoom'); if (!sel) return;
    const cur = sel.value || (R.room ? String(R.room.slot) : '');
    sel.replaceChildren(new Option(tr('Choose your room', 'Выберите комнату'), ''), ...knownRooms.map((name, i) => new Option(name, String(i))));
    sel.value = cur;
  }
  function guideEl(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function renderGuide(g, slot) {
    const out = $('guideOut'); out.hidden = false; out.className = 'guide-out g-' + g.status;
    const when = new Date(g.as_of).toLocaleTimeString(lang === 'ru' ? 'ru-RU' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
    const parts = [guideEl('p', 'g-stamp', `${tr('As of', 'На')} ${when} · ${tr('confirmed revision', 'подтверждённая сводка')} #${g.op_rev}`),
      guideEl('p', 'g-head', g.headline)];
    if ((g.path_rooms || []).length > 1) { const ol = guideEl('ol', 'g-steps'); g.path_rooms.forEach((r) => ol.append(guideEl('li', '', r))); parts.push(ol); }
    const known = [];
    if ((g.smoke_rooms || []).length) known.push(`${tr('Smoke', 'Дым')}: ${g.smoke_rooms.join(', ')}`);
    if ((g.locked_rooms || []).length) known.push(`${tr('Locked', 'Заперто')}: ${g.locked_rooms.join(', ')}`);
    if (known.length) parts.push(guideEl('p', 'g-known', known.join(' · ')));
    parts.push(guideEl('p', 'g-advice', g.advice), guideEl('p', 'g-basis', g.basis));
    if (g.status !== 'available') {
      const room = knownRooms[slot] || g.from_room;
      const b = guideEl('button', 'g-wait', tr(`Tell the coordinator: waiting for instructions in ${room}`, `Сообщить координатору: жду указаний в ${room}`)); b.type = 'button';
      b.onclick = () => {
        if (access !== 'ready') return;
        setVoiceRoom({ slot, name: room }, 'chosen');
        $('txt').value = `Waiting for instructions in ${room}.`; $('sendTxt').click();
        b.disabled = true; b.textContent = tr('Sent to the coordinator · see the log below', 'Отправлено координатору · см. журнал ниже');
      };
      parts.push(b);
    }
    out.replaceChildren(...parts);
  }
  $('guideBtn').onclick = async () => {
    const sel = $('guideRoom'), out = $('guideOut');
    if (!sel.value && R.room) sel.value = String(R.room.slot);
    out.hidden = false;
    if (sel.value === '') { out.className = 'guide-out'; out.replaceChildren(guideEl('p', 'g-advice', tr('Choose your room first, then tap again.', 'Сначала выберите комнату, затем нажмите ещё раз.'))); sel.focus(); return; }
    const slot = Number(sel.value);
    out.className = 'guide-out'; out.replaceChildren(guideEl('p', 'g-stamp', tr('Checking the confirmed situation…', 'Проверяю подтверждённую обстановку…')));
    try { renderGuide(await window.sweepField.guidance(slot), slot); }
    catch (err) { out.replaceChildren(guideEl('p', 'g-advice', `${tr('Not available right now', 'Сейчас недоступно')}: ${err.message}`)); }
  };
  function fillRoomPick() {
    fillGuideRooms();
    const sel = $('voiceRoom'); const cur = R.room ? String(R.room.slot) : '';
    sel.replaceChildren(new Option(tr('Say the room in your report', 'Назову комнату голосом'), ''), ...knownRooms.map((name, i) => new Option(name, String(i))));
    sel.value = cur;
  }
  $('voiceRoom').onchange = (ev) => { const v = ev.target.value; setVoiceRoom(v === '' ? null : { slot: Number(v), name: knownRooms[Number(v)] }, 'chosen'); if (v === '') { $('roomChip').hidden = true; } $('roomPick').hidden = true; };
  holdUi();
  $('sendTxt').onclick = () => { const t = $('txt').value.trim(); if (!t || access !== 'ready') return; const e = { id: rid(), kind: 'Typed message', at: Date.now(), idem: rid(), text: t, status: 'SAVING', slot: R.room ? R.room.slot : undefined, room: R.room ? R.room.name : undefined, roomVia: R.room ? R.room.via : undefined }; log.push(e); $('txt').value = ''; send(e); };
  function signalNames() {
    return {help: tr('Request help', 'Нужна помощь'), person: tr('Person inside', 'Человек внутри'), smoke: tr('Smoke', 'Дым'), locked: tr('Locked door', 'Дверь заперта'), outside: tr('I’m outside', 'Я снаружи')};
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
    select.replaceChildren(new Option(tr('Room unknown', 'Комната неизвестна'), ''), ...knownRooms.map((name, index) => new Option(name, String(index))));
    if (previous && select.querySelector('option[value="' + Number(previous) + '"]')) select.value = previous;
    $('signalNote').textContent = outside ? tr('This updates your personal report only. The coordinator reviews room conditions separately.', 'Это сообщение только о вас. Обстановку в комнатах проверяет координатор.') :
      tr('Choose the room if you know it. A report with an unknown location will be sent for clarification.', 'Если знаете комнату, выберите её. Если место неизвестно, штаб получит сигнал для уточнения.');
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
  setConn(TOKEN || entrance ? 'wait' : 'bad', TOKEN || entrance ? 'Connecting…' : 'Field link needed', TOKEN || entrance ? 'Подключение…' : 'Нужна ссылка');
  labels();
  if (TOKEN || entrance) { refresh(); let tick = 0; setInterval(() => { tick++; if (!document.hidden && (tick % 3 === 0 || log.some((e) => e.status === 'RECEIVED'))) refresh(); }, 5000); window.addEventListener('online', () => { drain(); refresh(); }); }
  window.__ptt = { R, log, pickMime, toWav };
})();
