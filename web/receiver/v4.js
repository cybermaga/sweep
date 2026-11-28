/* SWEEP receiver · Round 11 (v4): signed 0x03 warden frames verified offline with WebCrypto Ed25519, "I am in" escape route
 * with an animated 2D plan + turn-by-turn banner + spoken reroute, lock-screen alarm (preview, Apple Wallet geo-pass, VAPID push),
 * and the walkie-talkie drawer for occupants / wardens (LAN API, or an acoustic chirp back to the console in Airplane Mode). */
(function () {
  'use strict';
  const C = window.SweepCore; const R = window.__receiver;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Public DEMO key (seed = sha256 of a published string): used only when no venue key was cached online. Never trusted for real venues.
  const DEMO_PUB = 'nYIWycTDMlWakXb1xi1Fw9bCU6Bw5thTi1-VCecDKck';
  const V = { keys: {}, signedSeq: {}, iamin: {}, lastRoute: null, voice: true, os: /android/i.test(navigator.userAgent) ? 'android' : 'ios', role: 'occupant', wallet: null };
  window.__rv4 = V;
  // v5: the clean responder phone is the default; ?ui=legacy keeps the v4 phone for the regression suite
  V.v5 = new URLSearchParams(location.search).get('ui') !== 'legacy';
  V.physical = new URLSearchParams(location.search).get('physical') === '1';   // v5.1: physical acceptance — sound/QR only, no postMessage shortcuts
  if (V.v5) document.documentElement.classList.add('v5');
  if (window.parent !== window) document.addEventListener('DOMContentLoaded', () => document.body.classList.add('embedded'));
  const parentPost = (msg) => { try { if (window.parent !== window) window.parent.postMessage(msg, location.origin); } catch { /* ignore */ } };

  // ------------------------------------------------------------ IndexedDB meta helpers (store 'meta' from app.js)
  function meta(mode, key, val) {
    return new Promise((res) => {
      const q = indexedDB.open('sweep-receiver', 1);
      q.onsuccess = () => { const t = q.result.transaction('meta', mode); const s = t.objectStore('meta'); const r = mode === 'readonly' ? s.get(key) : s.put(val, key); t.oncomplete = () => res(r.result); t.onerror = () => res(null); };
      q.onerror = () => res(null);
    });
  }
  const metaGet = (k) => meta('readonly', k); const metaPut = (k, v) => meta('readwrite', k, v);
  let deviceId = null;
  async function device() {
    if (deviceId) return deviceId;
    deviceId = await metaGet('deviceId');
    if (!deviceId) { const b = new Uint8Array(6); crypto.getRandomValues(b); deviceId = 'ph' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''); await metaPut('deviceId', deviceId); }
    return deviceId;
  }

  // ------------------------------------------------------------ UI scaffold
  function build() {
    const top = document.querySelector('section.big');
    const wrap = document.createElement('section'); wrap.id = 'v4'; wrap.innerHTML = `
      <div id="sigBadge" hidden></div>
      <div id="aikido" role="alert" hidden></div>
      <div class="iamin"><label>I am in: <select id="iamIn" aria-label="Your room"></select></label><button id="voiceBtn" class="btn small" aria-pressed="true">Voice on</button></div>
      <div id="advisory" role="note" hidden></div>
      <div id="v5Person" hidden></div>
      <div id="turn" role="status"></div>
      <div id="plan2d" aria-label="Floor plan with escape route"></div>
      <div class="v4btns">
        <button id="walletBtn" class="btn wallet">Add Building Pass to Apple Wallet</button>
        <button id="lockBtn" class="btn">Preview Lock-Screen Alarm</button>
        <button id="pushBtn" class="btn" hidden>Enable Lock-Screen Alarm Push</button>
        <button id="pttOpen" class="btn primary">Report Hazard / SOS</button>
        <button id="evacBtn" class="btn evac" hidden></button>
      </div>
      <p id="pushHelp" class="small" hidden></p>`;
    top.after(wrap);
    const lock = document.createElement('div'); lock.id = 'lockScreen'; lock.hidden = true; lock.setAttribute('role', 'dialog'); lock.setAttribute('aria-label', 'Lock screen alarm preview');
    document.body.append(lock);
    const drawer = document.createElement('div'); drawer.id = 'ptt'; drawer.hidden = true; drawer.setAttribute('role', 'dialog'); drawer.setAttribute('aria-label', 'Walkie-talkie report');
    drawer.innerHTML = `<div class="pttBox"><div class="pttHead"><b>🎙 Walkie-Talkie · Report Hazard or SOS</b><button id="pttClose" class="btn small" aria-label="Close">×</button></div>
      <div class="seg" id="roleSeg"><button data-role="occupant" aria-pressed="true">👤 Occupant</button><button data-role="warden" aria-pressed="false">🔑 Warden PIN</button></div>
      <input id="pinIn" type="password" inputmode="numeric" maxlength="8" placeholder="Warden PIN" hidden>
      <div class="chips"><button data-q="Smoke in Elevator Lobby">Smoke in Elevator Lobby</button><button data-q="I'm trapped in Mars Room, injured leg">I'm trapped in Mars Room</button><button data-q="Someone said all exits are burning!">“All exits burning”</button></div>
      <textarea id="pttText" maxlength="120" rows="2" placeholder="Say or type what you see…"></textarea>
      <div class="row"><button id="pttMic" class="btn small">🎙 Dictate</button><button id="pttSend" class="btn primary">Send (building Wi-Fi)</button><button id="pttChirp" class="btn">📡 Send by sound (Airplane Mode)</button></div>
      <p id="pttOut" class="small" role="status"></p></div>`;
    document.body.append(drawer);
    $('iamIn').addEventListener('change', async (e) => { const r = R.current; if (!r) return; V.iamin[r.sha] = +e.target.value; await metaPut('iamin:' + r.sha, V.iamin[r.sha]); V.lastRoute = null; updateRoute('select'); });
    $('voiceBtn').addEventListener('click', () => { V.voice = !V.voice; $('voiceBtn').setAttribute('aria-pressed', String(V.voice)); $('voiceBtn').textContent = V.voice ? 'Voice on' : 'Voice off'; if (V.voice) speak('Voice guidance on.'); });
    $('lockBtn').addEventListener('click', () => showLock('alarm'));
    $('walletBtn').addEventListener('click', () => walletFlow());
    $('pushBtn').addEventListener('click', () => enablePush().catch((e) => out('pushHelp', `Push: ${e.message}`)));
    $('pttOpen').addEventListener('click', () => { $('ptt').hidden = false; });
    $('pttClose').addEventListener('click', () => { $('ptt').hidden = true; });
    $('roleSeg').addEventListener('click', (e) => { const b = e.target.closest('[data-role]'); if (!b) return; V.role = b.dataset.role; document.querySelectorAll('#roleSeg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); $('pinIn').hidden = V.role !== 'warden'; });
    drawer.querySelector('.chips').addEventListener('click', (e) => { const b = e.target.closest('[data-q]'); if (b) $('pttText').value = b.dataset.q; });
    $('pttSend').addEventListener('click', () => sendReport().catch((e) => out('pttOut', e.message)));
    $('pttChirp').addEventListener('click', () => sendChirp().catch((e) => out('pttOut', `Sound: ${e.message}`)));
    $('pttMic').addEventListener('click', dictate);
    $('evacBtn').addEventListener('click', () => sendEvacChirp(+$('evacBtn').dataset.slot).catch((e) => out('pushHelp', `Sound: ${e.message}`)));
    window.addEventListener('message', (e) => {
      if (e.origin !== location.origin || !e.data) return;
      if (e.data.type === 'sweep-platform') setOs(e.data.os);
      if (e.data.type === 'sweep-press-evac' && !V.physical) { const b = $('evacBtn'); if (b && !b.hidden) b.click(); }
      if (e.data.type === 'sweep-v5-reset') { V.signedSeq = {}; V.sig = null; V.expired = false; if (R.current) metaPut('sig:' + R.current.sha, null); if (R.current) { R.last[R.current.sha] = null; R.render(); } const sb = $('sigBadge'); sb.hidden = true; }
      if (e.data.type === 'sweep-protocol') { V.advisory = { manifest_sha256: e.data.manifest_sha256, view: e.data.view }; metaPut('advisory', V.advisory); V.lastRoute = null; updateRoute('protocol'); }
    });
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'sweep-alarm-open') openFromAlarm(); });
    if (/[?&]alarm=1/.test(location.search)) setTimeout(openFromAlarm, 600);
    setOs(V.os);
    pushUi();
  }
  function setOs(os) { V.os = os === 'android' ? 'android' : 'ios'; document.body.dataset.os = V.os; }
  function out(id, t) { const el = $(id); el.hidden = false; el.textContent = t; }

  // ------------------------------------------------------------ venue key (Ed25519) cache
  async function loadKey() {
    try {
      const r = await fetch('api/venue-key', { cache: 'no-store' });
      // one Ed25519 warden key per building console (it signs every venue it runs) -> cached once, used for all its venues
      if (r.ok) { const k = await r.json(); if (k && k.public_key_b64) { V.keys['*'] = k.public_key_b64; await metaPut('venueKey', k); } }
    } catch { /* offline: use the cached key */ }
    if (!V.keys['*']) { const k = await metaGet('venueKey'); if (k && k.public_key_b64) V.keys['*'] = k.public_key_b64; }
  }

  // ------------------------------------------------------------ signed 0x03 frames
  const viaOf = (src) => (/demo-harness|local check|signed map/i.test(src || '') ? 'demo harness' : /QR/i.test(src || '') ? 'camera QR' : /sound|listen|micro/i.test(src || '') ? 'microphone audio' : String(src || 'paste'));
  V.handleSigned = async function (payload, source, nowS) {
    const v5f = payload.length === 112, v4 = payload.length === 104;
    let f;
    try { f = v5f ? C.parseInc(payload, peekZones(payload, 2)) : v4 ? C.parseTs(payload, peekZones(payload, 2)) : C.parseSigned(payload, peekZones(payload, 2)); } catch (e) { return reject(`malformed frame (${e.message})`); }
    const recs = (R.manifests || []).filter((r) => r.site_hash === f.site_hash);
    let rec = recs[0];
    if (recs.length > 1) { rec = R.current && recs.find((r) => r.sha === R.current.sha); if (!rec) return reject('ambiguous site_hash: pin the venue first'); }
    if (!rec) return reject(`unknown venue 0x${f.site_hash.toString(16)}`);
    const keyB64 = V.keys['*'] || null; const demo = !keyB64; const pub = C.b64uDecode(keyB64 || DEMO_PUB);
    try { f = v5f ? await C.verifyInc(payload, rec.manifest.zones.length, pub, undefined, nowS) : v4 ? await C.verifyTs(payload, rec.manifest.zones.length, pub, undefined, nowS) : await C.verifySigned(payload, rec.manifest.zones.length, pub); }
    catch (e) { return e.expired ? reject(e.message, 'expired') : reject(/signature/.test(e.message) ? 'Ed25519 signature invalid' : e.message); }
    const last = V.signedSeq[rec.sha];
    if (v5f) {        // 0x05: persistent watermark per manifest (survives restarts); a new incident never inherits old greens
      const d = C.incWatermark(await metaGet('wm:' + rec.sha), f);
      if (!d.accept) return reject(d.reason);
      await metaPut('wm:' + rec.sha, d.wm);
      if (!R.current || R.current.sha !== rec.sha) await R.selectVenue(rec.sha);
      if (d.reset) R.last[rec.sha] = null;
      const prev = R.last[rec.sha] || null;
      const via = viaOf(source);
      V.sig = { sha: rec.sha, issued_ts: f.issued_ts, obs_age_s: f.obs_age_s, rev: f.revision, via, unchanged: d.unchanged, demo };
      await metaPut('sig:' + rec.sha, V.sig);
      await R.accept(rec, { session_id: 0, revision_seq: f.revision, codes: f.codes, delta: [255, 255] }, payload, prev, `SIGNED SNAPSHOT${demo ? ' (DEMO KEY)' : ''}`);
      $('aikido').hidden = true; tickSig();
      if (window.SweepGroups) window.SweepGroups.onSnapshot(rec, f, payload);       // 16-zone compact status: show the grouped screen
      parentPost({ type: 'sweep-phone-verdict', verified: true, demo, frame: 5, unchanged: d.unchanged, via, reset: d.reset });
      return { verified: true, frame: 5, unchanged: d.unchanged, reset: d.reset, via };
    }
    if (v4) {          // 0x04: newer issue time wins; same second needs a higher revision
      if (last && last.issued_ts != null && (f.issued_ts < last.issued_ts || (f.issued_ts === last.issued_ts && f.revision_seq <= last.revision_seq))) return reject(`replayed frame r${f.revision_seq} (issued ${f.issued_ts})`);
      V.signedSeq[rec.sha] = { issued_ts: f.issued_ts, revision_seq: f.revision_seq, session_id: last ? last.session_id : null };
    } else {
      if (last && last.session_id === f.session_id && f.revision_seq <= last.revision_seq) return reject(`replayed frame r${f.revision_seq} (already have r${last.revision_seq})`);
      V.signedSeq[rec.sha] = { session_id: f.session_id, revision_seq: f.revision_seq, issued_ts: last ? last.issued_ts : null };
    }
    if (!R.current || R.current.sha !== rec.sha) await R.selectVenue(rec.sha);
    const prev = R.last[rec.sha] || null;
    await R.accept(rec, { session_id: v4 ? (prev ? prev.session_id : 0) : f.session_id, revision_seq: f.revision_seq, codes: f.codes, delta: [255, 255] }, payload, prev, `VERIFIED WARDEN SIGNATURE${demo ? ' (DEMO KEY)' : ''}`);
    const b = $('sigBadge'); b.hidden = false; b.className = demo ? 'demo' : 'ok';
    b.innerHTML = `${SVG_KEY}VERIFIED WARDEN SIGNATURE · Ed25519 · r${f.revision_seq}${v4 ? ` · ${Math.max(0, f.age_s)} s old · valid 15 min` : ''}${demo ? ' · DEMO KEY' : ''}`;
    $('aikido').hidden = true;
    if (V.v5) { const t = new Date((v4 ? f.issued_ts : Date.now() / 1000) * 1000); b.className = 'ok'; b.textContent = `✓ Signed by coordinator · sent ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}${v4 ? ' · valid 15 min' : ''}${demo ? ' · demo key' : ''}`; }
    const route = updateRoute('signed');
    parentPost({ type: 'sweep-phone-verdict', verified: true, demo, frame: v4 ? 4 : 3, route: route ? route.map((s) => rec.manifest.zones[s].name).join(' → ') : '' });
    return { verified: true, route, frame: v4 ? 4 : 3 };
  };
  function peekZones(payload) { let h = -1; try { const raw = C.b64uDecode(payload); h = (raw[1] << 8) | raw[2]; } catch { /* malformed */ } const r = (R.manifests || []).find((m) => m.site_hash === h); return r ? r.manifest.zones.length : 12; }
  const SVG_SHIELD = '<svg class="ic14" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/></svg>';
  const SVG_KEY = '<svg class="ic14" viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/></svg>';
  function reject(why, kind) {
    if (V.v5) {
      const b = $('sigBadge'); b.hidden = false; b.className = 'bad';
      b.textContent = kind === 'expired' ? '✕ Rejected — older than 15 minutes · map unchanged' : '✕ Rejected — not signed by this building · map unchanged';
      parentPost({ type: 'sweep-phone-verdict', rejected: true, why, kind: kind || 'unsigned' });
      return { rejected: true, why, kind: kind || 'unsigned' };
    }
    const a = $('aikido'); a.hidden = false;
    a.innerHTML = `<b>${SVG_SHIELD}${kind === 'expired' ? 'AIKIDO GUARD: Expired Audio Frame Rejected (TTL > 15m).' : 'AIKIDO GUARD: Unsigned Audio Frame Rejected! Safe Route Preserved.'}</b><small>${esc(why)} · map and suggested access unchanged</small>`;
    a.classList.remove('flash'); void a.offsetWidth; a.classList.add('flash');
    if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
    parentPost({ type: 'sweep-phone-verdict', rejected: true, why, kind: kind || 'unsigned' });
    return { rejected: true, why, kind: kind || 'unsigned' };
  }

  // ------------------------------------------------------------ escape route + 2D plan
  function codesRaw() { const rec = R.current; const s = rec && R.last[rec.sha]; return s ? s.codes.slice() : rec.manifest.zones.map(() => 0); }
  function advisory() { const a = V.advisory; return a && R.current && a.manifest_sha256 === R.current.sha ? a.view : null; }
  function codesNow() { const c = codesRaw(); const v = advisory(); return v ? c.map((x, i) => (v.blocked.includes(i) && x !== 6 ? 4 : x)) : c; }
  function fillIamIn() {
    const rec = R.current; if (!rec) return; const sel = $('iamIn'); const exits = new Set(C.exitSlots(rec.manifest));
    if (sel.dataset.sha !== rec.sha) {
      sel.innerHTML = rec.manifest.zones.map((z) => `<option value="${z.slot}">${esc(z.name)}${exits.has(z.slot) ? ' (exit)' : ''}</option>`).join(''); sel.dataset.sha = rec.sha;
      const def = rec.manifest.site_id === 'delta-campus-12' ? 9 : (rec.manifest.zones.find((z) => !exits.has(z.slot)) || rec.manifest.zones[0]).slot;
      if (V.iamin[rec.sha] == null) V.iamin[rec.sha] = def;
      metaGet('iamin:' + rec.sha).then((v) => { if (v != null && rec.manifest.zones[v]) { V.iamin[rec.sha] = v; sel.value = String(v); updateRoute('restore'); } });
    }
    sel.value = String(V.iamin[rec.sha]);
  }
  const short = (n) => n.replace(/^The /, '').replace(/ (Room|Studio|Stage|Lobby)$/, (m) => (/(Lobby)/.test(m) ? m : '')).trim();
  function updateRoute(why) {
    const rec = R.current; if (!rec) return null; fillIamIn();
    const m = rec.manifest; const codes = codesNow(); const start = V.iamin[rec.sha];
    const route = C.safeEscapeRoute(m, codes, start); const base = C.safeEscapeRoute(m, codes.map(() => 0), start);
    const prev = V.lastRoute; V.lastRoute = route;
    const t = $('turn'); const nm = (s) => m.zones[s].name;
    let say;
    const v = advisory(); const protoBlocked = v ? v.blocked : [];
    if (!route.length) { t.className = 'none'; t.textContent = 'NO SAFE ACCESS · stay put, close the door, send SOS'; say = 'No safe route. Stay where you are, close the door and send an S O S.'; }
    else if (route.length === 1) { t.className = 'ok'; t.textContent = `You are at the ${nm(route[0])} exit — leave the building`; say = 'You are at the exit. Leave the building.'; }
    else {
      const via = route.slice(1, -1).map((s) => short(nm(s))); const exit = short(nm(route[route.length - 1]));
      const rerouted = route.join() !== base.join();
      const blocked = m.zones.filter((z) => codes[z.slot] === C.BLOCKED_CODE).map((z) => z.name);
      const reported = m.zones.filter((z) => codesRaw()[z.slot] === C.BLOCKED_CODE && !protoBlocked.includes(z.slot)).length > 0;
      t.className = rerouted ? 'rerouted' : 'ok';
      t.textContent = `${rerouted ? `REROUTED AROUND ${reported ? 'BLOCKED AREA' : `${v.label.toUpperCase()} PROTOCOL`}: ` : ''}Go via ${via.join(' → ') || 'the next room'} to ${exit} Exit`;
      say = `${rerouted ? `Avoid ${blocked.join(' and ')}. ` : ''}Go via ${via.join(', then ')} to the ${exit} exit.`;
    }
    const ev = $('evacBtn'); if (ev) { const pins = m.zones.filter((z) => codesRaw()[z.slot] === 6); ev.hidden = !pins.length; ev.dataset.slot = pins.length ? String(pins[0].slot) : ''; ev.textContent = pins.length ? `Report Evacuated by Sound · ${pins[0].name}` : ''; }
    const adv = $('advisory'); if (adv) { adv.hidden = !v; if (v) adv.innerHTML = `<b>${esc(v.label)} protocol</b>${esc(v.advisory)}`; }
    drawPlan(m, codes, route, start);
    if (prev && prev.join() !== route.join() && why !== 'select' && why !== 'restore') speak(say);
    V.lastSay = say;
    return route;
  }
  const CALM = new Set(['delta-campus-12', 'hotel-12']);
  const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]\uFE0F?\s?/gu;
  const stripped = new Map();
  function stripEmoji() { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); const xs = []; while (w.nextNode()) { EMOJI_RE.lastIndex = 0; if (EMOJI_RE.test(w.currentNode.nodeValue)) xs.push(w.currentNode); } for (const n of xs) { EMOJI_RE.lastIndex = 0; if (!stripped.has(n)) stripped.set(n, n.nodeValue); n.nodeValue = n.nodeValue.replace(EMOJI_RE, ''); } }
  function restoreEmoji() { for (const [n, v] of stripped) if (n.isConnected) n.nodeValue = v; stripped.clear(); }
  V.onRender = () => { if (V.v5 && R.current && (!V.sig || V.sig.sha !== R.current.sha) && !V._restoring) { V._restoring = true; V.restoreSig().finally(() => { V._restoring = false; }); }
    if (R.current && $('iamIn')) { updateRoute('render'); const calm = CALM.has(R.current.manifest.site_id); const was = document.body.classList.contains('calm'); document.body.classList.toggle('calm', calm); if (calm) stripEmoji(); else if (was) restoreEmoji(); } };
  // live 1-second age / expiry of the signed snapshot (v5.1): expired greens never look currently safe
  function sigAge(nowS = Date.now() / 1000) { const s = V.sig; return s ? Math.floor(nowS - s.issued_ts) : null; }
  function tickSig() {
    const s = V.sig; const b = $('sigBadge'); if (!V.v5 || !s || !b || (R.current && R.current.sha !== s.sha)) return;
    const age = sigAge(); const expired = age > 900; const fmt = (x) => (x < 90 ? `${Math.max(0, x)}s` : `${Math.floor(x / 60)}m`);
    b.hidden = false; b.className = expired ? 'bad' : 'ok';
    b.textContent = expired ? '⚠ Snapshot expired (>15m ago) — do not rely on green rooms'
      : `✓ Signed snapshot · ${s.unchanged ? 'unchanged ' : ''}r${s.rev} · via ${s.via} · issued ${fmt(age)} ago · oldest report ${fmt(s.obs_age_s + age)} ago · valid 15m${s.demo ? ' · demo key' : ''}`;
    if (expired !== V.expired) { V.expired = expired; if (R.current) R.render(); }
  }
  setInterval(tickSig, 1000);
  V.restoreSig = async () => { if (R.current) { const s = await metaGet('sig:' + R.current.sha); if (s) { V.sig = s; tickSig(); } } };
  function drawPlanV5(m, codes) {
    const xs = m.zones.map((z) => [z.rect[0], z.rect[1], z.rect[0] + z.rect[2], z.rect[1] + z.rect[3]]);
    const pad = 1, x0 = Math.min(...xs.map((r) => r[0])) - pad, y0 = Math.min(...xs.map((r) => r[1])) - pad, x1 = Math.max(...xs.map((r) => r[2])) + pad, y1 = Math.max(...xs.map((r) => r[3])) + pad;
    const col = (c) => (c === 6 ? '#FF453A' : c === 1 || c === 2 ? (V.expired ? '#8E98A8' : '#30D158') : c === 3 || c === 4 || c === 5 ? '#FF9F0A' : '#8E98A8');
    const exp = !!V.expired;                      // only what the signed frame authenticates; expired greens are muted
    const word = (c) => (c === 6 ? 'PERSON REPORTED' : c === 1 || c === 2 ? (exp ? 'EXPIRED' : 'REPORTED CLEAR') : c === 4 ? 'NO ACCESS' : c === 3 || c === 5 ? 'RECHECK' : 'NOT CHECKED');
    let s = `<svg viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" role="img" aria-label="Floor plan"><defs><pattern id="hatch" width="1.2" height="1.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="0.45" height="1.2" fill="rgba(255,159,10,.55)"/></pattern></defs>`;
    s += `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="1.2" fill="#E9ECE9"/>`;
    for (const z of m.zones) {
      const [x, y, w, h] = z.rect; const c = codes[z.slot]; const k = col(c);
      const op = c === 6 ? 0.32 : c === 0 ? 0.06 : 0.22;
      s += `<rect class="${c === 6 ? 'pulse' : ''}" x="${x + 0.2}" y="${y + 0.2}" width="${w - 0.4}" height="${h - 0.4}" rx="0.7" fill="${k}" fill-opacity="${op}" stroke="${k}" stroke-width="0.18" ${c === 3 || c === 4 || c === 5 ? 'stroke-dasharray="0.6 0.4"' : ''}/>`;
      const fs = Math.max(0.95, Math.min(1.45, (w - 1) / Math.max(5, z.name.length) * 1.7));
      s += `<text x="${x + w / 2}" y="${y + h / 2 - 0.3}" font-size="${fs.toFixed(2)}" font-weight="600" text-anchor="middle" fill="#151C19">${esc(z.name)}</text>`;
      const statusLabel = word(c); const sfs = Math.max(0.58, Math.min(0.9, (w - 0.6) / Math.max(5, statusLabel.length) * 1.5));   // v5.2: fits small rooms
      s += `<text x="${x + w / 2}" y="${y + h / 2 + 1.3}" font-size="${sfs.toFixed(2)}" text-anchor="middle" fill="${k}">${statusLabel}</text>`;
    }
    $('plan2d').innerHTML = s + '</svg>';
    $('plan2d').dataset.codes = codes.join(',');
    const pins = m.zones.filter((z) => codes[z.slot] === 6);
    const pc = $('v5Person'); if (pc) { pc.hidden = !pins.length; pc.innerHTML = pins.map((z) => `<b>PERSON REPORTED · ${esc(z.name)}</b><small>Signed snapshot carries room status only — spoken detail stays on the coordinator console.</small>`).join(''); }
    const ev = $('evacBtn'); if (ev) { ev.hidden = !pins.length; ev.dataset.slot = pins.length ? String(pins[0].slot) : ''; ev.textContent = 'Person evacuated'; }
  }
  function drawPlan(m, codes, route, start) {
    if (V.v5) return drawPlanV5(m, codes);
    const xs = m.zones.map((z) => [z.rect[0], z.rect[1], z.rect[0] + z.rect[2], z.rect[1] + z.rect[3]]);
    const pad = 1.5, x0 = Math.min(...xs.map((r) => r[0])) - pad, y0 = Math.min(...xs.map((r) => r[1])) - pad, x1 = Math.max(...xs.map((r) => r[2])) + pad, y1 = Math.max(...xs.map((r) => r[3])) + pad;
    const exits = new Set(C.exitSlots(m)); const ctr = (s) => { const r = m.zones[s].rect; return [r[0] + r[2] / 2, r[1] + r[3] / 2]; };
    const fill = { 0: '#F6F8F5', 1: '#CFEBDC', 2: '#CFEBDC', 3: '#FFE7B0', 4: '#F6C7CA', 5: '#FFE7B0', 6: '#F6C7CA' };   // light skin: same state semantics
    let s = `<svg viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" role="img" aria-label="Escape route plan"><defs><marker id="ah" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#34e6a3"/></marker></defs>`;
    for (const z of m.zones) {
      const [x, y, w, h] = z.rect; const c = codes[z.slot];
      s += `<rect x="${x + 0.15}" y="${y + 0.15}" width="${w - 0.3}" height="${h - 0.3}" rx="0.6" fill="${fill[c] || '#F6F8F5'}" stroke="${exits.has(z.slot) ? '#126B49' : c === 4 ? '#C82F38' : '#53665B'}" stroke-width="${exits.has(z.slot) || c === 4 ? 0.35 : 0.18}"/>`;
      const fs = Math.max(0.9, Math.min(1.5, w / Math.max(6, z.name.length) * 1.5));
      s += `<text x="${x + w / 2}" y="${y + h / 2}" font-size="${fs.toFixed(2)}" text-anchor="middle" dominant-baseline="middle" fill="${c === 0 ? '#9aa6b2' : '#fff'}">${esc(z.name)}</text>`;
      if (c === 4) s += `<text x="${x + w / 2}" y="${y + h / 2 + 1.8}" font-size="1.3" text-anchor="middle" fill="#ff8080">⛔ BLOCKED</text>`;
      if (c === 6) s += `<text x="${x + w / 2}" y="${y + h / 2 + 1.8}" font-size="1.3" text-anchor="middle" fill="#ffb3c0">🚨 PERSON</text>`;
      if (exits.has(z.slot) && c !== 4) s += `<text x="${x + w / 2}" y="${y + 1.8}" font-size="1.3" text-anchor="middle" fill="#34e6a3">🟢 EXIT</text>`;
    }
    if (route.length > 1) {
      const pts = route.map(ctr).map((p) => p.join(',')).join(' ');
      s += `<polyline class="route" points="${pts}" fill="none" stroke="#34e6a3" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round" marker-end="url(#ah)"/>`;
      s += `<polyline class="routeDash" points="${pts}" fill="none" stroke="#e9fff6" stroke-width="0.35" stroke-dasharray="1.2 2.2" stroke-linecap="round"/>`;
    }
    const [sx, sy] = ctr(start); s += `<circle class="me" cx="${sx}" cy="${sy}" r="1.1" fill="#4da3ff" stroke="#fff" stroke-width="0.3"/><text x="${sx}" y="${sy - 1.7}" font-size="1.2" text-anchor="middle" fill="#9fd0ff">YOU</text>`;
    $('plan2d').innerHTML = s + '</svg>';
    $('plan2d').dataset.route = route.join('>');
  }
  function speak(text) {
    V.spoken = (V.spoken || []).concat(text).slice(-5);
    if (V.v5 || !V.voice || !('speechSynthesis' in window)) return;   // v5 phone: no voice readout
    try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = 1.02; u.lang = 'en-GB'; speechSynthesis.speak(u); } catch { /* not allowed before a user gesture */ }
  }

  // ------------------------------------------------------------ lock-screen preview + Apple Wallet geo-pass + push
  function lockHtml(kind) {
    const now = new Date(); const time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    const date = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    const wallet = kind === 'wallet';
    const card = wallet
      ? `<button class="notif wallet" id="lockTap"><span class="app">WALLET · 📍 Near Donaustraße 44</span><b>🚨 Delta Campus Safety Pass</b><span>Tap for Offline Escape Route</span></button>`
      : `<button class="notif" id="lockTap"><span class="app">SWEEP · now</span><b>🚨 DELTA CAMPUS ALARM</b><span>Tap to open your offline escape route</span></button>`;
    return `<div class="lsBg ${V.os}"><div class="lsTop">${V.os === 'ios' ? '🔒' : ''}</div><div class="lsTime">${time}</div><div class="lsDate">${date}</div>${card}
      <p class="lsNote">${wallet ? 'Preview of an Apple Wallet geo-pass: iOS shows it on the lock screen near the building (relevantText, 150 m).' : 'Preview of the lock-screen alarm. Real alarms arrive as Web Push (Home-Screen app on iPhone, Chrome on Android).'}</p>
      <button class="lsClose" id="lockClose">Close preview</button></div>`;
  }
  function showLock(kind) {
    const l = $('lockScreen'); l.innerHTML = lockHtml(kind); l.hidden = false; V.lockShown = kind;
    $('lockTap').addEventListener('click', () => { l.hidden = true; openFromAlarm(); });
    $('lockClose').addEventListener('click', () => { l.hidden = true; });
  }
  function openFromAlarm() {
    V.openedFromAlarm = (V.openedFromAlarm || 0) + 1;
    const p = $('plan2d'); if (p) p.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const t = $('turn'); if (t) { t.classList.remove('pulse'); void t.offsetWidth; t.classList.add('pulse'); }
    if (V.lastSay) speak(V.lastSay);
  }
  async function walletStatus() {
    if (V.wallet) return V.wallet;
    try { const r = await fetch('api/wallet-pass/status', { cache: 'no-store' }); if (r.ok) V.wallet = await r.json(); } catch { /* offline */ }
    return V.wallet || { apple_signed_ready: false };
  }
  async function walletFlow() {
    const st = await walletStatus();
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS/.test(navigator.userAgent);
    const rec = R.current; const zone = rec ? rec.manifest.zones[V.iamin[rec.sha] ?? 0].id : 'earth_room';
    if (ios && st.apple_signed_ready) { location.href = `api/wallet-pass?zone=${encodeURIComponent(zone)}`; return 'native'; }
    showLock('wallet'); return 'preview';
  }
  function standalone() { return window.matchMedia && window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
  function pushUi() {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const can = 'PushManager' in window && 'serviceWorker' in navigator && 'Notification' in window;
    if (ios && !standalone()) { out('pushHelp', 'iPhone Lock-Screen Push: tap Share → Add to Home Screen → open SWEEP from the Home Screen → Enable Building Alarm.'); return; }
    if (can) $('pushBtn').hidden = false;
  }
  async function enablePush() {
    const perm = await Notification.requestPermission(); if (perm !== 'granted') throw new Error('notifications not allowed');
    const reg = await navigator.serviceWorker.ready;
    const k = await (await fetch('api/vapid-public-key', { cache: 'no-store' })).json();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: C.b64uDecode(k.public_key) });
    const r = await fetch('api/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub.toJSON()) });
    const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status);
    out('pushHelp', `✓ Building alarm enabled on this phone (${d.subscriptions} phone${d.subscriptions === 1 ? '' : 's'} subscribed).`);
  }

  // ------------------------------------------------------------ walkie-talkie drawer
  async function reportBody() {
    const text = $('pttText').value.trim(); if (!text) throw new Error('Say or type a report first.');
    const rec = R.current; if (!rec) throw new Error('No venue selected.');
    const b = { manifest_sha256: rec.sha, role: V.role, device_id: await device(), transcript: text };
    if (V.role === 'warden') b.pin = $('pinIn').value;
    return b;
  }
  const OUTCOME = { FILTERED_PANIC_OR_HEARSAY: '🛡 Not broadcast: rumours and panic are filtered. Report only what you see.', PENDING_VERIFICATION: '⚠️ Received. Waiting for a second report or a warden before the building map changes.',
    CONFIRMED: '✓ Confirmed by a second report — the building map was updated.', RESCUE_QUEUED: '🚨 Help request received. You are at the top of the rescue queue — stay where you are if it is safe.',
    NOTED_NOT_PUBLISHED: '• Noted. Only wardens can mark rooms clear.', ACCEPTED: '✓ Published by the warden console.', NEEDS_REVIEW: '? The console needs a clearer report (say the room name).', NO_CHANGE: '– No room named — nothing changed.' };
  async function sendReport() {
    const b = await reportBody();
    let r; try { r = await fetch('api/occupant-report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); }
    catch { out('pttOut', 'No building Wi-Fi: use 📡 Send by sound.'); return null; }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { out('pttOut', r.status === 403 ? 'Wrong warden PIN.' : `Not sent: ${d.error || r.status}`); return d; }
    out('pttOut', OUTCOME[d.outcome] || d.outcome); V.lastReport = d; return d;
  }
  async function sendChirp() {
    const b = await reportBody();
    const text = `SW1|${b.role === 'warden' ? 'w' : 'o'}|${b.device_id.slice(-12)}|${b.transcript.slice(0, 100)}`;
    const gw = R.gw || (R.gw = await window.ggwave_factory()); const p = gw.getDefaultParameters(); p.sampleRateOut = 48000; const h = gw.init(p);
    let wave; try { wave = new Float32Array(gw.encode(h, text, gw.ProtocolId.GGWAVE_PROTOCOL_AUDIBLE_FAST, 25).slice().buffer); } finally { gw.free(h); }
    const ctx = new AudioContext({ sampleRate: 48000 }); const buf = ctx.createBuffer(1, wave.length, 48000); buf.copyToChannel(wave, 0);
    const s = ctx.createBufferSource(); s.buffer = buf; s.connect(ctx.destination);
    out('pttOut', `📡 Sending ${text.length} chars by sound (${(wave.length / 48000).toFixed(1)} s) — hold the phone near the warden console…`);
    await new Promise((res) => { s.onended = res; s.start(); }); await ctx.close();
    out('pttOut', '📡 Sent by sound. The console logs it when its 🎧 listener hears it (chirp reports are always treated as occupant reports).');
    V.lastChirp = text; return text;
  }
  // v4.2 · responder return report by sound: an unsigned REQUEST the coordinator must confirm on the console
  V.evacChirpText = async (slot) => `SW1|e|${(await device()).slice(-8)}|${slot}`;
  async function playChirp(text) {
    const gw = R.gw || (R.gw = await window.ggwave_factory()); const p = gw.getDefaultParameters(); p.sampleRateOut = 48000; const h = gw.init(p);
    let wave; try { wave = new Float32Array(gw.encode(h, text, gw.ProtocolId.GGWAVE_PROTOCOL_AUDIBLE_FAST, 25).slice().buffer); } finally { gw.free(h); }
    const ctx = new AudioContext({ sampleRate: 48000 }); const buf = ctx.createBuffer(1, wave.length, 48000); buf.copyToChannel(wave, 0);
    const s = ctx.createBufferSource(); s.buffer = buf; s.connect(ctx.destination);
    await new Promise((res) => { s.onended = res; s.start(); }); await ctx.close(); return wave.length / 48000;
  }
  async function sendEvacChirp(slot) {
    const text = await V.evacChirpText(slot); const rec = R.current;
    out('pushHelp', `Sending “${rec.manifest.zones[slot].name} — person evacuated” by sound… the coordinator must confirm it.`);
    if (!V.physical) parentPost({ type: 'sweep-chirp', text, source: 'demo-harness' });   // demo harness only; physical mode = sound only
    const secs = await playChirp(text).catch(() => 0); V.lastChirp = text;
    out('pushHelp', `Sent by sound (${secs.toFixed(1)} s). Waiting for coordinator confirmation — the map does not change until then.`);
    return text;
  }
  function dictate() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { out('pttOut', 'Dictation is not available in this browser — type instead.'); return; }
    const r = new SR(); r.lang = 'en-GB'; r.interimResults = false; r.maxAlternatives = 1;
    r.onresult = (e) => { $('pttText').value = e.results[0][0].transcript; }; r.onerror = (e) => out('pttOut', `Dictation: ${e.error}`);
    out('pttOut', '🎙 Listening…'); r.start();
  }

  // ------------------------------------------------------------ boot
  (async () => {
    for (let i = 0; i < 200 && !(R && R.ready); i++) await new Promise((r) => setTimeout(r, 50));
    build(); await loadKey(); await device();
    try { const r = await fetch('api/protocol', { cache: 'no-store' }); if (r.ok) { const d = await r.json(); if (d.view) { V.advisory = { manifest_sha256: d.manifest_sha256, view: d.view }; await metaPut('advisory', V.advisory); } } } catch { /* offline */ }
    if (!V.advisory) V.advisory = await metaGet('advisory');
    updateRoute('boot'); V.ready = true;
  })();
  Object.assign(V, { sendEvacChirp, stripEmoji, updateRoute, showLock, walletFlow, sendReport, sendChirp, speak, reject, openFromAlarm, setOs, loadKey });
})();
