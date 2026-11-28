/* SWEEP receiver (iPhone Safari, airplane mode). No backend: packets arrive by sound, QR or paste. */
(function () {
  'use strict';
  const C = window.SweepCore;
  const $ = (id) => document.getElementById(id);
  const INSP = { 0: 'NO_REPORT', 1: 'REPORTED_CLEAR', 2: 'REPORTED_CLEAR', 3: 'UNCONFIRMED', 4: 'UNCONFIRMED', 5: 'UNCONFIRMED', 6: 'PERSON_INSIDE' };
  const LABEL = { 0: 'NO REPORT', 1: 'REPORTED CLEAR', 2: 'REPORTED CLEAR · DOOR OPEN', 3: 'UNCONFIRMED', 4: 'UNCONFIRMED · DOOR LOCKED', 5: 'UNCONFIRMED · DOOR OPEN', 6: '🚨 PERSON INSIDE · RESCUE' };
  const R = { manifests: [], current: null, last: {}, pending: null, diff: null, listening: false };
  window.__receiver = R;

  // ------------------------------------------------------------ IndexedDB
  const dbp = new Promise((res, rej) => {
    const q = indexedDB.open('sweep-receiver', 1);
    q.onupgradeneeded = () => { const d = q.result; d.createObjectStore('manifests', { keyPath: 'sha' }); d.createObjectStore('snapshots', { keyPath: 'sha' }); d.createObjectStore('meta'); };
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
  });
  async function tx(store, mode, fn) {
    const d = await dbp;
    return new Promise((res, rej) => { const t = d.transaction(store, mode); const s = t.objectStore(store); const r = fn(s); t.oncomplete = () => res(r && 'result' in r ? r.result : undefined); t.onerror = () => rej(t.error); });
  }
  const idbAll = (store) => tx(store, 'readonly', (s) => s.getAll());
  const idbGet = (store, key) => tx(store, 'readonly', (s) => s.get(key));
  const idbPut = (store, val, key) => tx(store, 'readwrite', (s) => (key === undefined ? s.put(val) : s.put(val, key)));

  // ------------------------------------------------------------ UI helpers
  function notice(text, kind = '', action) {
    const n = $('notice'); n.hidden = false; n.className = 'notice ' + kind; n.textContent = text;
    if (action) { const b = document.createElement('button'); b.className = 'btn small'; b.textContent = action.label; b.onclick = action.fn; n.append(b); }
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function addManifest(raw, origin) {
    const m = C.validateManifest(raw);
    const fp = await C.fingerprint(m);
    const rec = { sha: fp.manifest_sha256, site_hash: fp.site_hash, manifest: m, origin };
    await idbPut('manifests', rec);
    return rec;
  }

  let idx0 = 'delta-campus-12';
  async function loadManifests() {
    try {
      const idx = await (await fetch('manifests/index.json')).json(); idx0 = idx.presets[0];
      for (const id of idx.presets) { try { await addManifest(await (await fetch(`manifests/${id}.json`)).json(), 'preset'); } catch (e) { console.warn('manifest', id, e); } }
    } catch { /* offline and not cached: fall back to IndexedDB */ }
    R.manifests = await idbAll('manifests');
    const sel = $('venue'); sel.innerHTML = '';
    for (const r of R.manifests) { const o = document.createElement('option'); o.value = r.sha; o.textContent = `${r.manifest.name} · ${r.manifest.zones.length} zones · 0x${r.site_hash.toString(16).padStart(4, '0')}`; sel.append(o); }
    const cur = await idbGet('meta', 'current');
    const first = idx0 && R.manifests.find((r) => r.manifest.site_id === idx0);        // Round 11: first preset (Delta Campus) is the default venue
    selectVenue(R.manifests.find((r) => r.sha === cur) ? cur : ((first && first.sha) || (R.manifests[0] && R.manifests[0].sha)));
  }

  async function selectVenue(sha) {
    R.current = R.manifests.find((r) => r.sha === sha) || null; if (!R.current) return;
    $('venue').value = sha; await idbPut('meta', sha, 'current');
    R.last[sha] = (await idbGet('snapshots', sha)) || null; R.diff = null; render();
  }

  // ------------------------------------------------------------ offline readiness
  async function checkOffline() {
    const b = $('offline');
    try {
      if (!('serviceWorker' in navigator)) throw new Error('no service worker support');
      const reg = await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) { b.textContent = 'RELOAD ONCE FOR OFFLINE'; b.className = 'badge wait'; return false; }
      const st = await new Promise((res) => { const h = (e) => { if (e.data && e.data.type === 'precache-status') { navigator.serviceWorker.removeEventListener('message', h); res(e.data); } }; navigator.serviceWorker.addEventListener('message', h); reg.active.postMessage({ type: 'precache-status' }); setTimeout(() => res(null), 4000); });
      const stored = await idbAll('manifests');
      if (st && st.missing.length === 0 && stored.length >= 1) { b.textContent = 'OFFLINE READY'; b.className = 'badge ok'; b.dataset.ready = '1'; $('foot').textContent = `${st.total} files cached offline · ${stored.length} venue manifests · ${st.version}`; return true; }
      b.textContent = st ? `CACHE MISSING ${st.missing.length}` : 'SW NOT RESPONDING'; b.className = 'badge err'; return false;
    } catch (e) { b.textContent = 'OFFLINE UNAVAILABLE'; b.className = 'badge err'; $('foot').textContent = String(e.message || e); return false; }
  }

  // ------------------------------------------------------------ packets
  async function handlePayload(raw, source) {
    R.source = source || 'paste';
    const payload = String(raw || '').trim();
    if (window.SweepFloor && window.SweepFloor.isFloor(payload)) return window.SweepFloor.handle(payload, R.source);   // additive full-floor signed snapshot (SF, > 16 zones)
    if (window.__rv10 && window.__rv10.isContext(payload)) return window.__rv10.handleContext(payload, R.source);   // v10: signed operation context (separate from 0x05)
    if ((payload.length === 103 || payload.length === 104 || payload.length === 112) && window.__rv4) return window.__rv4.handleSigned(payload, R.source);   // signed 0x03 / 0x04 / incident 0x05
    let hdr;
    try { hdr = C.peekHeader(payload); } catch (e) { notice(`Rejected: ${e.message}. Last good snapshot kept.`, 'err'); return; }
    const hits = R.manifests.filter((r) => r.site_hash === hdr.site_hash);
    if (!hits.length) { notice(`Unknown venue · import manifest (site 0x${hdr.site_hash.toString(16).padStart(4, '0')})`, 'err'); return; }
    if (hits.length > 1) { notice('Venue fingerprint collision: several manifests share this site hash. Choose the venue and paste again.', 'err'); return; }
    const rec = hits[0];
    let pkt;
    try { pkt = C.decodePacket(payload, rec.manifest.zones.length); } catch (e) { notice(`Rejected: ${e.message}. Last good snapshot kept.`, 'err'); return; }
    if (!R.current || R.current.sha !== rec.sha) await selectVenue(rec.sha);
    const last = R.last[rec.sha];
    const incoming = { manifest_sha256: rec.sha, session_id: pkt.session_id, revision_seq: pkt.revision_seq, payload };
    const k = C.classifyIncoming(last ? { manifest_sha256: last.sha, session_id: last.session_id, revision_seq: last.revision_seq, payload: last.payload } : null, incoming);
    if (k.kind === 'DUPLICATE') { notice(`DUPLICATE · r${pkt.revision_seq} already shown`); return; }
    if (k.kind === 'CONFLICT') { notice(`CONFLICT · r${pkt.revision_seq} differs from the saved r${last.revision_seq}. Saved snapshot kept.`, 'err'); return; }
    if (k.kind === 'STALE') { notice(`STALE · r${pkt.revision_seq} is older than r${last.revision_seq}. Ignored.`); return; }
    if (k.kind === 'NEW_SESSION') {
      const rollover = last.revision_seq === 255 && pkt.session_id === (last.session_id + 1) % 256;
      R.pending = { rec, pkt, payload };
      notice(`${rollover ? 'Rollover after r255 → ' : ''}New session ${pkt.session_id} (was ${last.session_id})`, '', { label: 'Switch', fn: () => accept(R.pending.rec, R.pending.pkt, R.pending.payload, null, 'new session') });
      return;
    }
    accept(rec, pkt, payload, k.kind === 'NEW_SITE' ? null : last, k.kind === 'GAP' ? `Revision gap: ${k.missing} revision(s) missed` : null);
  }

  async function accept(rec, pkt, payload, prev, note) {
    const snap = { sha: rec.sha, payload, session_id: pkt.session_id, revision_seq: pkt.revision_seq, codes: pkt.codes, delta: pkt.delta, ts: Date.now() };
    await idbPut('snapshots', snap);
    R.last[rec.sha] = snap; R.pending = null;
    // first snapshot on this phone: compare with an empty plan (everything NO REPORT)
    const base = prev ? prev.codes : pkt.codes.map(() => 0);
    R.diff = { prev: base, first: !prev };
    render();
    const changed = pkt.codes.filter((c, i) => c !== base[i]).length;
    notice(`${note ? note + ' · ' : ''}r${pkt.revision_seq} received via ${R.source} · ${changed} zone(s) ${prev ? 'changed' : 'reported (first snapshot on this phone)'}`, note && note.startsWith('Revision gap') ? '' : 'ok');
    if (navigator.vibrate) navigator.vibrate(60);
  }

  // ------------------------------------------------------------ render
  function render() {
    const rec = R.current; if (!rec) return;
    if (window.__rv4 && window.__rv4.onRender) setTimeout(() => window.__rv4.onRender(), 0);
    const m = rec.manifest; const snap = R.last[rec.sha];
    const codes = snap ? snap.codes : m.zones.map(() => 0);
    $('noReport').textContent = String(codes.filter((c) => c === 0).length);
    $('rev').textContent = snap ? `session ${snap.session_id} · r${snap.revision_seq}` : 'no snapshot yet';
    $('waiting').hidden = !!snap;
    // code 6: emergency rescue banner on top of everything (one per casualty zone)
    const pins = m.zones.filter((z) => codes[z.slot] === 6);
    const rb = $('rescue'); rb.hidden = !pins.length;
    rb.innerHTML = pins.map((z) => { const fl = m.floors.find((f) => f.id === z.floor); return `<div class="rb">🚨 PERSON INSIDE: ${esc(z.name.toUpperCase())}<small>${esc(fl ? fl.name : z.floor)} · rescue needed · code 6</small></div>`; }).join('');
    // isometric mini map per floor (confirmed rooms extruded, locked rooms amber with a lock)
    const map = $('map'); map.innerHTML = '';
    const iso = (x, z, y = 0) => [((x - z) * 0.866).toFixed(2), ((x + z) * 0.5 - y).toFixed(2)];
    for (const f of m.floors.slice().sort((a, b) => b.level - a.level)) {
      const zs = m.zones.filter((z) => z.floor === f.id); if (!zs.length) continue;
      const pts = zs.flatMap((z) => { const [x, y, w, h] = z.rect; return [iso(x, y), iso(x + w, y), iso(x, y + h), iso(x + w, y + h), iso(x, y, 1.6)]; }).map(([a, b]) => [+a, +b]);
      const minX = Math.min(...pts.map((p) => p[0])) - 1, maxX = Math.max(...pts.map((p) => p[0])) + 1, minY = Math.min(...pts.map((p) => p[1])) - 1.6, maxY = Math.max(...pts.map((p) => p[1])) + 1;
      let s = `<svg viewBox="${minX} ${minY} ${maxX - minX} ${maxY - minY}" role="img" aria-label="${esc(f.name)}">`;
      const order = zs.slice().sort((a, b) => (a.rect[0] + a.rect[1]) - (b.rect[0] + b.rect[1]));
      for (const z of order) {
        const c = codes[z.slot]; const [x, y, w, h] = z.rect; const ins = 0.15;
        const X0 = x + ins, Y0 = y + ins, X1 = x + w - ins, Y1 = y + h - ins;
        const quad = (lift) => [iso(X0, Y0, lift), iso(X1, Y0, lift), iso(X1, Y1, lift), iso(X0, Y1, lift)].map((p) => p.join(',')).join(' ');
        const changed = R.diff && R.diff.prev[z.slot] !== c;
        if (c === 0) s += `<polygon points="${quad(0)}" fill="none" stroke="#6b7a8c" stroke-width="0.09" stroke-dasharray="0.3 0.22"/>`;
        else if (INSP[c] === 'REPORTED_CLEAR') {
          const H = 1.4;
          s += `<polygon points="${[iso(X1, Y0, 0), iso(X1, Y1, 0), iso(X1, Y1, H), iso(X1, Y0, H)].map((p) => p.join(',')).join(' ')}" fill="rgba(31,160,120,0.75)"/>`;
          s += `<polygon points="${[iso(X0, Y1, 0), iso(X1, Y1, 0), iso(X1, Y1, H), iso(X0, Y1, H)].map((p) => p.join(',')).join(' ')}" fill="rgba(52,230,163,0.55)"/>`;
          s += `<polygon points="${quad(H)}" fill="rgba(120,255,210,0.55)" stroke="#b8ffe8" stroke-width="${changed ? 0.16 : 0.08}"/>`;
        } else if (c === 6) {
          const H = 0.8;
          s += `<polygon points="${quad(0)}" fill="rgba(255,59,92,0.35)" stroke="#ff4d6d" stroke-width="0.18"><animate attributeName="fill-opacity" values="1;0.35;1" dur="0.9s" repeatCount="indefinite"/></polygon>`;
          s += `<polygon points="${quad(H)}" fill="rgba(255,77,109,0.28)" stroke="#ff8da1" stroke-width="0.1"/>`;
          const [lx, ly] = iso((X0 + X1) / 2, (Y0 + Y1) / 2, 1.3); s += `<text x="${lx}" y="${ly}" font-size="1.1" text-anchor="middle">🚨</text>`;
        } else {
          s += `<polygon points="${quad(0)}" fill="rgba(255,180,75,0.16)" stroke="#ffb44b" stroke-width="${changed ? 0.18 : 0.1}"/>`;
          if (c === 4) { const [lx, ly] = iso((X0 + X1) / 2, (Y0 + Y1) / 2, 0.9); s += `<text x="${lx}" y="${ly}" font-size="1.2" text-anchor="middle">🔒</text>`; }
        }
        const [tx, ty] = iso((X0 + X1) / 2, (Y0 + Y1) / 2, INSP[c] === 'REPORTED_CLEAR' ? 1.4 : 0);
        const fs = Math.min(0.5, (w * 0.95) / (z.name.length * 0.55));
        s += `<text x="${tx}" y="${(+ty + 0.2).toFixed(2)}" font-size="${fs.toFixed(3)}" text-anchor="middle" fill="${c === 0 ? '#56645E' : '#151C19'}" font-family="Menlo,monospace">${esc(z.name.toUpperCase())}</text>`;
      }
      map.insertAdjacentHTML('beforeend', `<figure><figcaption>${esc(f.name.toUpperCase())}</figcaption>${s}</svg></figure>`);
    }
    // Delta Diff summary right under the notice
    const dl = $('deltaList'); dl.innerHTML = '';
    const diffs = R.diff ? m.zones.filter((z) => R.diff.prev[z.slot] !== codes[z.slot]) : [];
    $('delta').hidden = !diffs.length;
    document.querySelector('#delta .dhead').textContent = R.diff && R.diff.first ? 'Δ FIRST SNAPSHOT ON THIS PHONE (vs empty plan)' : 'Δ CHANGES SINCE LAST SNAPSHOT';
    for (const z of diffs) {
      const li = document.createElement('li'); const c = codes[z.slot];
      li.innerHTML = '<b></b>: <span class="from"></span> → <span></span>';
      li.querySelector('b').textContent = z.name.toUpperCase(); li.querySelector('.from').textContent = LABEL[R.diff.prev[z.slot]];
      const to = li.lastElementChild; to.textContent = LABEL[c]; to.className = 'to-' + INSP[c]; dl.append(li);
    }
    // zone list (changed first)
    const ol = $('zones'); ol.innerHTML = '';
    const order = m.zones.slice().sort((a, b) => (R.diff ? (R.diff.prev[b.slot] !== codes[b.slot]) - (R.diff.prev[a.slot] !== codes[a.slot]) : 0) || a.slot - b.slot);
    for (const z of order) {
      const c = codes[z.slot]; const li = document.createElement('li');
      const changed = R.diff && R.diff.prev[z.slot] !== c;
      if (changed) li.className = 'changed' + (INSP[c] === 'REPORTED_CLEAR' ? ' toClear' : c === 6 ? ' toPerson' : '');
      const fl = m.floors.find((f) => f.id === z.floor);
      const star = snap && (snap.delta[0] === z.slot || snap.delta[1] === z.slot) ? ' ★' : '';
      li.innerHTML = `<span class="nm"></span><span class="st s-${INSP[c]}"></span><span class="fl"></span>`;
      li.querySelector('.nm').textContent = z.name + star; li.querySelector('.st').textContent = LABEL[c]; li.querySelector('.fl').textContent = fl ? fl.name : z.floor;
      if (changed) { const d = document.createElement('span'); d.className = 'df'; d.textContent = `Δ ${LABEL[R.diff.prev[z.slot]]} → ${LABEL[c]}`; li.append(d); }
      ol.append(li);
    }
  }

  // ------------------------------------------------------------ listen (ggwave, native sample rate)
  let L = null;
  async function startListen() {
    const btn = $('listen');
    try {
      const ctx = new AudioContext();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      await ctx.resume();
      await ctx.audioWorklet.addModule('r/worklet.js');
      const gw = R.gw || (R.gw = await window.ggwave_factory());
      const p = gw.getDefaultParameters(); p.sampleRateInp = ctx.sampleRate;
      const h = gw.init(p); if (h < 0) throw new Error('ggwave init failed');
      const src = ctx.createMediaStreamSource(stream); const node = new AudioWorkletNode(ctx, 'sweep-frames');
      const sink = ctx.createGain(); sink.gain.value = 0; src.connect(node); node.connect(sink); sink.connect(ctx.destination);
      let frames = 0, peak = 0;
      node.port.onmessage = (e) => {
        const f = e.data; frames++; for (let i = 0; i < f.length; i += 32) peak = Math.max(peak, Math.abs(f[i]));
        if (frames % 24 === 0) { $('listenState').textContent = `listening · ${ctx.sampleRate} Hz native · level ${(peak * 100).toFixed(0)}%`; peak = 0; }
        const r = gw.decode(h, new Int8Array(f.buffer));
        if (r && r.length) handlePayload(new TextDecoder().decode(r), 'sound');
      };
      L = { ctx, stream, h, gw, freed: false };
      R.listening = true; btn.setAttribute('aria-pressed', 'true'); btn.textContent = 'Stop listening';
    } catch (e) { notice(`Microphone: ${e.message || e}`, 'err'); stopListen(); }
  }
  function stopListen() {
    const btn = $('listen'); R.listening = false; btn.setAttribute('aria-pressed', 'false'); btn.textContent = 'Listen';
    if (!L) return;
    try { L.stream.getTracks().forEach((t) => t.stop()); L.ctx.close(); } finally { if (!L.freed) { L.gw.free(L.h); L.freed = true; } L = null; $('listenState').textContent = ''; }
  }

  // ------------------------------------------------------------ Data-QR
  let camStream = null;
  // Bounded recognition for the live camera: any base64url payload up to 460 chars is handed to handlePayload, which dispatches by magic bytes and
  // does ALL cryptographic checks. (The old filter only passed 44/103/104/112 chars, so the 347–358-char signed context and the full-floor
  // snapshot were silently dropped by the camera although paste / photo worked.) Setup URLs and other QR text are still ignored.
  const scanAccepts = (d) => typeof d === 'string' && d.length >= 44 && d.length <= 460 && /^[A-Za-z0-9_-]+$/.test(d);
  window.__scanAccepts = scanAccepts;
  async function scanQr() {
    const v = $('cam'), cv = $('camCanvas');
    if (camStream) return stopCam();
    try {
      camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      v.srcObject = camStream; v.hidden = false; await v.play(); $('scan').textContent = 'Stop camera';
      const tick = () => {
        if (!camStream) return;
        if (v.videoWidth) {
          cv.width = v.videoWidth; cv.height = v.videoHeight; const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(v, 0, 0);
          const code = window.jsQR(x.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'dontInvert' });
          if (code && scanAccepts(code.data)) { stopCam(); handlePayload(code.data, 'Data-QR'); return; }
        }
        requestAnimationFrame(tick);
      };
      tick();
    } catch (e) { notice(`Camera: ${e.message || e}. Use Photo or Paste code.`, 'err'); stopCam(); }
  }
  function stopCam() { if (camStream) camStream.getTracks().forEach((t) => t.stop()); camStream = null; $('cam').hidden = true; $('scan').textContent = 'Scan Data-QR'; }
  async function decodePhoto(file) {
    try {
      const bmp = await createImageBitmap(file); const cv = $('camCanvas'); cv.width = bmp.width; cv.height = bmp.height;
      const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0);
      const code = window.jsQR(x.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height);
      if (!code) return notice('No Data-QR found in the photo.', 'err');
      handlePayload(code.data, 'QR photo');
    } catch (e) { notice(`Photo: ${e.message || e}`, 'err'); }
  }

  // ------------------------------------------------------------ wiring
  $('venue').addEventListener('change', (e) => selectVenue(e.target.value));
  $('listen').addEventListener('click', () => (R.listening ? stopListen() : startListen()));
  $('scan').addEventListener('click', scanQr);
  $('photo').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) decodePhoto(f); });
  $('pasteToggle').addEventListener('click', () => { $('pasteRow').hidden = !$('pasteRow').hidden; if (!$('pasteRow').hidden) $('pasteInput').focus(); });
  $('pasteApply').addEventListener('click', () => handlePayload($('pasteInput').value, 'paste'));
  $('pasteInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') handlePayload($('pasteInput').value, 'paste'); });
  // split-screen demo on the coordinator Mac: same-origin parent may hand over the 44-char code (labelled 'local check')
  window.addEventListener('message', (e) => { if (e.origin === location.origin && e.data && e.data.type === 'sweep-venue' && R.manifests.some((r) => r.sha === e.data.manifest_sha256) && (!R.current || R.current.sha !== e.data.manifest_sha256)) selectVenue(e.data.manifest_sha256); });
  const PHYSICAL = new URLSearchParams(location.search).get('physical') === '1';   // v5.1: physical acceptance ignores the demo harness
  window.addEventListener('message', (e) => { if (!PHYSICAL && e.origin === location.origin && e.data && e.data.type === 'sweep-payload') handlePayload(e.data.payload, String(e.data.source || 'demo-harness').slice(0, 60)); });
  $('replay').addEventListener('click', () => { const s = R.current && R.last[R.current.sha]; if (!s) return notice('Nothing to replay yet.'); R.diff = { prev: s.codes.map(() => 0) }; render(); notice(`Replay as new view · r${s.revision_seq}`, 'ok'); });
  $('importFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { const rec = await addManifest(JSON.parse(await f.text()), 'import'); R.manifests = await idbAll('manifests'); await loadManifests(); await selectVenue(rec.sha); notice(`Imported ${rec.manifest.name} (offline)`, 'ok'); }
    catch (err) { notice(`Import rejected: ${err.message}`, 'err'); }
  });
  window.__receiver.handlePayload = handlePayload;
  window.__receiver.accept = accept; window.__receiver.notice = notice; window.__receiver.selectVenue = selectVenue; window.__receiver.render = () => render();

  if (window.parent !== window) document.body.classList.add('embedded');
  (async () => {
    if ('serviceWorker' in navigator) { try { await navigator.serviceWorker.register('sw.js', { scope: './' }); } catch (e) { console.warn('sw', e); } }
    await loadManifests();
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('controllerchange', checkOffline);
    R.offline = await checkOffline();
    window.__receiver.ready = true;
  })();
})();
