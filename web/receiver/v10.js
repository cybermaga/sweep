// SWEEP receiver v10 · offline readiness checklist · signed SWEEP_OPERATION_CONTEXT verification (bound to the exact accepted
// 0x05 frame, venue manifest, preloaded profile and policy bytes) · context-dependent guidance only after full verification ·
// automatic withdrawal at expiry · bounded, unsigned SWEEP_RESPONDER_RETURN QR. Never reconstructs facts missing from 0x05.

(function () {
  const R = window.__receiver, V = window.__rv4, C = window.SweepCore, RT = window.SweepRoute;
  if (!R || !C) return;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const physical = new URLSearchParams(location.search).get('physical') === '1';
  const DOMAIN = new TextEncoder().encode('SWEEP_OPERATION_CONTEXT/v1\0');
  const MODES = ['none', 'fire', 'earthquake', 'shelter', 'blackout'], PHASES = [null, 'active_shaking', 'post_shaking'];
  const X = { ctx: null, verified: false, reason: null, sel: null, profile: null, policy: null, checks: null };
  // persisted verified context (re-verified offline after a reload; never trusted from storage without the signature check)
  function meta(mode, key, val) {
    return new Promise((res) => { const q = indexedDB.open('sweep-receiver', 1);
      q.onsuccess = () => { try { const t = q.result.transaction('meta', mode); const s = t.objectStore('meta'); const r = mode === 'readonly' ? s.get(key) : s.put(val, key); t.oncomplete = () => res(r.result); t.onerror = () => res(null); } catch { res(null); } };
      q.onerror = () => res(null); });
  }
  window.__rv10 = X;

  // ------------------------------------------------------------ UI block (below the existing receiver)
  const box = document.createElement('section'); box.id = 'v10'; box.className = 'v10';
  safeFill(box, `<div id="v10ctx" class="v10ctx" role="status"></div><div id="v10guide" class="v10guide"></div>
    <details id="v10ready"><summary>Offline readiness (measured on this phone)</summary><ul id="v10checks"></ul></details>
    <div id="v10ret" hidden><canvas id="v10retQr" width="260" height="260"></canvas><p class="small" id="v10retNote"></p></div>`);
  const host = $('v4'); if (host) host.append(box); else { const anchor = $('map') || document.body.lastElementChild; anchor.parentNode.insertBefore(box, anchor); }

  const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
  const sha = async (u8) => new Uint8Array(await crypto.subtle.digest('SHA-256', u8));
  const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
  async function fetchBytes(path) {                         // signed-profile bytes: same origin only, no redirects
    const target = new URL(path, location.href);
    if (target.origin !== location.origin) throw new Error(`${path} is not on this receiver`);
    const r = await fetch(target.href, { redirect: 'error', credentials: 'same-origin' });
    if (!r.ok) throw new Error(`${path} not cached`); return new Uint8Array(await r.arrayBuffer());
  }

  X.isContext = (p) => typeof p === 'string' && p.length > 112 && p.length <= 360 && /^[A-Za-z0-9_-]+$/.test(p) && (() => { try { const b = C.b64uDecode(p); return b[0] === 0x53 && b[1] === 0x43; } catch { return false; } })();

  function parse(raw) {
    if (raw[2] !== 1) throw new Error(`unknown context version ${raw[2]}`);
    if (raw.length < 156) throw new Error('truncated context');
    const n = raw[155]; if (n < 1 || n > 16 || raw.length !== 236 + 2 * n) throw new Error('context length does not match its zone count');
    const body = raw.slice(0, 172 + 2 * n), sig = raw.slice(172 + 2 * n);
    if (raw[153] > 4 || raw[154] > 2) throw new Error('unknown mode / phase code');
    const uuidHex = hex(body.slice(3, 19));
    return { body, sig, n, incident: `${uuidHex.slice(0, 8)}-${uuidHex.slice(8, 12)}-${uuidHex.slice(12, 16)}-${uuidHex.slice(16, 20)}-${uuidHex.slice(20)}`,
      wire: u32(body, 19), op_rev: (body[23] << 8) | body[24], frame_sha: hex(body.slice(25, 57)), manifest_sha: hex(body.slice(57, 89)), profile_sha: hex(body.slice(89, 121)),
      policy_sha: hex(body.slice(121, 153)), mode: MODES[body[153]], phase: PHASES[body[154]], flags: [...body.slice(156, 156 + n)], ages: [...body.slice(156 + n, 156 + 2 * n)],
      issued: u32(body, 156 + 2 * n), expires: u32(body, 160 + 2 * n), kid: hex(body.slice(164 + 2 * n, 172 + 2 * n)) };
  }

  X.handleContext = async function (payload, source) {
    let c;
    try {
      const raw = C.b64uDecode(payload);
      if (C.b64uEncode(raw) !== payload) throw new Error('non-canonical base64url');
      c = parse(raw);
      const keyB64 = V && V.keys['*']; if (!keyB64) throw new Error('no pinned coordinator key on this phone (prepare it first)');
      const pub = C.b64uDecode(keyB64);
      if (hex((await sha(pub)).slice(0, 8)) !== c.kid) throw new Error('signed by an unknown key');
      const k = await crypto.subtle.importKey('raw', pub, { name: 'Ed25519' }, false, ['verify']);
      const msg = new Uint8Array(DOMAIN.length + c.body.length); msg.set(DOMAIN); msg.set(c.body, DOMAIN.length);
      if (!(await crypto.subtle.verify({ name: 'Ed25519' }, k, c.sig, msg))) throw new Error('context signature invalid');
      const rec = (R.manifests || []).find((r) => r.sha === c.manifest_sha); if (!rec) throw new Error('context is for a venue plan this phone does not have');
      const snap = R.last[rec.sha]; if (!snap || !snap.payload || snap.payload.length !== 112) throw new Error('scan the signed status (0x05) first');
      const fr = C.b64uDecode(snap.payload);
      if (hex(await sha(fr)) !== c.frame_sha) throw new Error('context belongs to a different status frame');
      if (u32(fr, 3) !== c.wire) throw new Error('context belongs to a different incident');
      if (((fr[7] << 8) | fr[8]) !== c.op_rev) throw new Error('context revision does not match the status frame');
      const pb = await fetchBytes(`profiles/${rec.manifest.site_id}.json`);
      if (hex(await sha(pb)) !== c.profile_sha) throw new Error('context is for another operational profile');
      const qb = await fetchBytes('profiles/policy.json');
      if (hex(await sha(qb)) !== c.policy_sha) throw new Error('context uses an unknown policy table');
      const now = Math.floor(Date.now() / 1000);
      if (now > c.expires) throw new Error('context expired');
      if (c.issued > now + 120) throw new Error('context issued in the future');
      X.profile = JSON.parse(new TextDecoder().decode(pb)); X.policy = JSON.parse(new TextDecoder().decode(qb));
      c._frame = snap.payload;
      Object.assign(X, { ctx: c, verified: true, reason: null, rec, source });
      if (source !== 'restore') meta('readwrite', 'ctx:' + rec.sha, payload);
      render(); parentPost({ type: 'sweep-context-verdict', verified: true, mode: c.mode, op_rev: c.op_rev });
      return { verified: true, mode: c.mode, phase: c.phase, op_rev: c.op_rev };
    } catch (e) {
      X.reason = e.message; render(); parentPost({ type: 'sweep-context-verdict', verified: false, reason: e.message });
      return { verified: false, reason: e.message };
    }
  };
  const parentPost = (msg) => { try { if (window.parent !== window) window.parent.postMessage(msg, location.origin); } catch { /* ignore */ } };

  // ------------------------------------------------------------ guidance (only after status + context + profile verification)
  function fmtAge(b) { return b === 254 ? 'no observation' : b === 253 ? 'at least 253 min ago' : `${b} min ago`; }
  function render() {
    const rec = R.current; const snap = rec && R.last[rec.sha];
    const ctxEl = $('v10ctx'), g = $('v10guide');
    if (!snap) { ctxEl.replaceChildren(); g.replaceChildren(); return; }
    const c = X.ctx && X.rec && rec && X.rec.sha === rec.sha && snap.payload ? X.ctx : null;
    const now = Math.floor(Date.now() / 1000);
    const fresh = c && now <= c.expires && X.frameOk(snap);
    if (!c || !fresh) {
      ctxEl.className = 'v10ctx warn';
      ctxEl.textContent = X.reason ? `Context rejected: ${X.reason} · Signed status received; route context unavailable`
        : c && now > c.expires ? 'Context expired — guidance withdrawn. Last-known facts below are stale; recheck before acting.'
          : 'Signed status received; route context unavailable';
      safeFill(g, c && now > c.expires ? staleFacts(c, rec) : '');
      $('v10ret').hidden = true;
      return;
    }
    const left = c.expires - now;
    ctxEl.className = 'v10ctx ok';
    ctxEl.textContent = `✓ Context verified on this receiver · ${c.mode}${c.phase ? ' · ' + c.phase : ''} · op ${c.op_rev} · valid ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} · ${X.profile.provenance === 'DEMO_ASSUMPTION' ? 'SIMULATED demo topology' : X.profile.provenance}`;
    const m = rec.manifest; const persons = c.flags.map((f, i) => (f & 64 ? i : -1)).filter((i) => i >= 0);
    const src = X.sel ?? persons[0] ?? null;
    let path = '';
    if (src != null && RT) {
      const r = RT.routeFor(m, X.profile, X.policy, c, src);
      const end = typeof r.end === 'string' ? (X.profile.exits.find((x) => x.id === r.end) || {}).label : r.end != null ? m.zones[r.end].name : '';
      path = `<p class="v10path"><b>${esc(m.zones[src].name)}</b> · ${esc(r.status)}${r.zones ? ` · ${esc(r.zones.map((z) => m.zones[z].name).join(' → '))}${end ? ' → ' + esc(end) : ''}` : ` · ${esc(r.reason || '')}`}<br><span class="small">Simulated path from the signed context and the preloaded demo profile — not a certified safe route.</span></p>`;
      X.lastRoute = r;
    }
    const facts = c.flags.map((f, i) => [i, f]).filter(([, f]) => f & (1 | 2 | 64)).map(([i, f]) => `<li><b>${esc(m.zones[i].name)}</b> · ${[f & 64 ? 'person reported' : '', f & 1 ? 'smoke reported' : '', f & 2 ? 'door reported locked' : ''].filter(Boolean).join(' · ')} · observed ${fmtAge(c.ages[i])}</li>`).join('');
    safeFill(g, `${path}${facts ? `<ul class="v10facts">${facts}</ul>` : ''}<label class="small">Room: <select id="v10sel">${m.zones.map((z, i) => `<option value="${i}"${i === src ? ' selected' : ''}>${esc(z.name)}</option>`).join('')}</select></label>
      ${src != null && persons.includes(src) ? `<button class="btn" id="v10evac">Report person evacuated (${esc(m.zones[src].name)})</button>` : ''}`);
    $('v10sel').addEventListener('change', (e) => { X.sel = +e.target.value; render(); });
    const ev = $('v10evac'); if (ev) ev.addEventListener('click', () => showReturn(src));
  }
  function staleFacts(c, rec) {
    const m = rec.manifest;
    return `<ul class="v10facts stale">${c.flags.map((f, i) => [i, f]).filter(([, f]) => f & (1 | 2 | 64)).map(([i, f]) => `<li>${esc(m.zones[i].name)} · ${[f & 64 ? 'person reported' : '', f & 1 ? 'smoke' : '', f & 2 ? 'door locked' : ''].filter(Boolean).join(' · ')} · STALE — recheck</li>`).join('')}</ul>`;
  }
  X.frameOk = (snap) => !!(X.ctx && snap && snap.payload && X.ctx._frame === snap.payload);   // a newer status frame needs a matching new context

  // ------------------------------------------------------------ responder return QR (unsigned, bounded; needs the verified context for incident binding)
  function showReturn(slot) {
    const c = X.ctx; if (!c || !window.qrcode) return;
    const b = new Uint8Array(9); crypto.getRandomValues(b);
    const d = { a: 'PERSON_EVACUATED', c: 'Rescue1', d: c.frame_sha, i: c.incident, m: c.manifest_sha, q: 'r' + hex(b), r: c.op_rev, t: 'SWEEP_RESPONDER_RETURN', v: 1, z: slot };
    const json = JSON.stringify(d);
    const code = 'SRR1.' + C.b64uEncode(new TextEncoder().encode(json));
    X.lastReturn = code;
    const cv = $('v10retQr'); const q = window.qrcode(0, 'M'); q.addData(code); q.make(); const n = q.getModuleCount();
    const g = cv.getContext('2d'); const m = Math.floor(cv.width / (n + 8)), o = Math.floor((cv.width - m * n) / 2);
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect(o + k * m, o + r * m, m, m);
    $('v10ret').hidden = false;
    $('v10retNote').textContent = 'Show this QR to the coordinator. Unsigned return: it becomes a pending review, never a clearance.';
  }

  // ------------------------------------------------------------ offline readiness (measured here; Airplane Mode itself cannot be certified by a web page)
  async function checks() {
    const out = [];
    out.push(['Secure context (HTTPS / localhost)', window.isSecureContext]);
    out.push(['Service worker controls this page', !!(navigator.serviceWorker && navigator.serviceWorker.controller)]);
    let missing = null;
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        missing = await new Promise((res) => { const t = setTimeout(() => res(null), 3000); navigator.serviceWorker.addEventListener('message', function on(e) { if (e.data && e.data.type === 'precache-status') { clearTimeout(t); navigator.serviceWorker.removeEventListener('message', on); res(e.data.missing); } }); navigator.serviceWorker.controller.postMessage({ type: 'precache-status' }); });
      }
    } catch { missing = null; }
    out.push(['Receiver assets, decoder, manifests, profiles cached', Array.isArray(missing) && missing.length === 0, Array.isArray(missing) && missing.length ? `missing: ${missing.join(', ')}` : '']);
    out.push(['Pinned coordinator key stored', !!(V && V.keys['*'])]);
    let est = null; try { est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; } catch { est = null; }
    out.push(['Storage available', !!est, est ? `${Math.round((est.quota - est.usage) / 1e6)} MB free` : '']);
    for (const [nm, label] of [['camera', 'Camera permission (Data-QR scan)'], ['microphone', 'Microphone permission (sound receive)']]) {
      let st = 'unknown'; try { st = (await navigator.permissions.query({ name: nm })).state; } catch { st = 'unknown (ask on first use)'; }
      out.push([label, st === 'granted', st]);
    }
    X.checks = out;
    safeFill($('v10checks'), out.map(([l, ok, d]) => `<li class="${ok ? 'ok' : 'warn'}">${ok ? '✓' : '✗'} ${esc(l)}${d ? ` — ${esc(d)}` : ''}</li>`).join('')
      + '<li class="small">Disable Wi-Fi and cellular yourself and reload: a web page cannot certify Airplane Mode.</li>');
    return out;
  }
  X.checks = null; X.runChecks = checks;

  // ------------------------------------------------------------ hooks: re-render on receiver render; demo-harness context (simulation only)
  const prevOnRender = V && V.onRender;
  if (V) V.onRender = () => { if (prevOnRender) prevOnRender(); render(); };
  if (!physical) window.addEventListener('message', (e) => { if (e.origin === location.origin && e.data && e.data.type === 'sweep-context' && typeof e.data.payload === 'string') X.handleContext(e.data.payload, 'demo-harness'); });
  setInterval(() => { if (X.ctx) render(); }, 1000);                 // live age / expiry without a new scan or a network request
  setTimeout(() => checks().catch(() => {}), 1500);
  async function restore() {
    const rec = R.current; if (!rec || X.ctx || X._restoring) return;
    X._restoring = true;
    try { const p = await meta('readonly', 'ctx:' + rec.sha); if (p && R.last[rec.sha]) { const r = await X.handleContext(p, 'restore'); if (!r.verified) X.reason = null; } }
    finally { X._restoring = false; }
  }
  setTimeout(restore, 600); setTimeout(restore, 2000);
  X.render = render;
}());
