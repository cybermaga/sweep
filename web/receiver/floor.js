// SWEEP receiver · full-floor signed snapshot (SWEEP_FLOOR_SNAPSHOT v1, magic "SF") — an additive protocol for venues with > 16 zones.
// Pure verification core (UMD: runs in the browser AND in node tests) + a phone-first screen. It never touches the 0x05 path.
// Cryptography: strict canonical base64url, exact length for n zones, pinned coordinator key id, domain-separated Ed25519, binding to the
// phone's own manifest / profile / policy bytes, expiry + future checks, per-incident replay watermark and same-revision conflict detection.
(function (root, factory) {
  const api = factory(typeof window !== 'undefined' ? window : root);
  if (typeof module === 'object' && module.exports) module.exports = api; else root.SweepFloor = api;
})(typeof self !== 'undefined' ? self : this, function (W) {
  const MAX_CHARS = 460, MAX_ZONES = 64;
  const DOMAIN = new TextEncoder().encode('SWEEP_FLOOR_SNAPSHOT/v1\0');
  const MODES = ['none', 'fire', 'earthquake', 'shelter', 'blackout'], PHASES = [null, 'active_shaking', 'post_shaking'];
  const INSP = ['NO_REPORT', 'UNCONFIRMED', 'REPORTED_CLEAR', 'PERSON_INSIDE'];
  const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
  const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
  // same words as the coordinator's Mac (UNCONFIRMED is shown as “Recheck required”)
  const ST_LABEL = { NO_REPORT: 'No report', REPORTED_CLEAR: 'Reported clear', UNCONFIRMED: 'Recheck required', PERSON_INSIDE: 'Person reported' };
  const stLabel = (v) => ST_LABEL[v] || String(v || '').replace(/_/g, ' ');
  function b64uDecode(s) { const p = s.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(p + '='.repeat((4 - (p.length % 4)) % 4)); const o = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; }
  function b64uEncode(u8) { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  const sha = async (u8) => new Uint8Array(await crypto.subtle.digest('SHA-256', u8));

  function isFloor(p) {
    if (typeof p !== 'string' || p.length < 8 || p.length > MAX_CHARS || !/^[A-Za-z0-9_-]+$/.test(p)) return false;
    try { const b = b64uDecode(p.slice(0, 8)); return b[0] === 0x53 && b[1] === 0x46; } catch { return false; }          // "SF"
  }
  function parse(payload) {
    if (typeof payload !== 'string' || payload.length > MAX_CHARS || !/^[A-Za-z0-9_-]+$/.test(payload)) throw new Error('not a base64url floor snapshot');
    const raw = b64uDecode(payload);
    if (b64uEncode(raw) !== payload) throw new Error('non-canonical base64url');
    if (raw.length < 124 || raw[0] !== 0x53 || raw[1] !== 0x46) throw new Error('not a floor snapshot');
    if (raw[2] !== 1) throw new Error(`unknown floor snapshot version ${raw[2]}`);
    const n = raw[123];
    if (n < 1 || n > MAX_ZONES || raw.length !== 204 + 2 * n) throw new Error('floor snapshot length does not match its zone count');
    if (raw[121] > 4 || raw[122] > 2) throw new Error('unknown mode / phase code');
    const body = raw.slice(0, 140 + 2 * n), sig = raw.slice(140 + 2 * n), h = hex(body.slice(3, 19));
    return { raw, body, sig, n, incident: `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`, wire: u32(body, 19), op_rev: (body[23] << 8) | body[24],
      manifest_sha: hex(body.slice(25, 57)), profile_sha: hex(body.slice(57, 89)), policy_sha: hex(body.slice(89, 121)), mode: MODES[body[121]], phase: PHASES[body[122]],
      states: [...body.slice(124, 124 + n)], ages: [...body.slice(124 + n, 124 + 2 * n)], issued: u32(body, 124 + 2 * n), expires: u32(body, 128 + 2 * n), kid: hex(body.slice(132 + 2 * n, 140 + 2 * n)) };
  }
  /** Full verification. opts: { pub: Uint8Array(32) pinned key, manifests: [{sha, manifest}], fetchBytes(path), now (s) }. Throws Error(reason). */
  async function verify(payload, opts) {
    const f = parse(payload);
    if (!opts.pub) throw new Error('no pinned coordinator key on this phone (prepare it first)');
    if (hex((await sha(opts.pub)).slice(0, 8)) !== f.kid) throw new Error('signed by an unknown key');
    const key = await crypto.subtle.importKey('raw', opts.pub, { name: 'Ed25519' }, false, ['verify']);
    const msg = new Uint8Array(DOMAIN.length + f.body.length); msg.set(DOMAIN); msg.set(f.body, DOMAIN.length);
    if (!(await crypto.subtle.verify({ name: 'Ed25519' }, key, f.sig, msg))) throw new Error('floor snapshot signature invalid');
    const rec = (opts.manifests || []).find((r) => r.sha === f.manifest_sha);
    if (!rec) throw new Error('floor snapshot is for a venue plan this phone does not have');
    if (rec.manifest.zones.length !== f.n) throw new Error('floor snapshot is missing zones or carries extra zones for this plan');
    const pb = await opts.fetchBytes(`profiles/${rec.manifest.site_id}.json`);
    if (hex(await sha(pb)) !== f.profile_sha) throw new Error('floor snapshot is for another operational profile');
    const qb = await opts.fetchBytes('profiles/policy.json');
    if (hex(await sha(qb)) !== f.policy_sha) throw new Error('floor snapshot uses an unknown policy table');
    const now = opts.now ?? Math.floor(Date.now() / 1000);
    if (now > f.expires) throw new Error('floor snapshot expired');
    if (f.issued > now + 120) throw new Error('floor snapshot issued in the future');
    f.digest = hex(await sha(f.raw));
    return { f, rec, profile: JSON.parse(new TextDecoder().decode(pb)), policy: JSON.parse(new TextDecoder().decode(qb)) };
  }
  /** Replay / conflict watermark per incident. last = { incident, op_rev, digest } | null. */
  function classify(last, cur) {
    if (!last) return 'NEW';
    if (last.incident !== cur.incident) return 'NEW_INCIDENT';
    if (cur.op_rev < last.op_rev) return 'STALE';
    if (cur.op_rev === last.op_rev) return cur.digest === last.digest ? 'DUPLICATE' : 'CONFLICT';
    return 'NEWER';
  }
  const stateOf = (s) => ({ insp: INSP[s & 3], smoke: !!(s & 4), locked: !!(s & 8), excluded: !!(s & 16), exposed: !!(s & 32), target: !!(s & 64), blockedTarget: !!(s & 128) });
  const fmtAge = (b) => (b === 254 ? 'no observation' : b === 253 ? 'at least 253 min before issue' : `${b} min before issue`);
  // Place labels in their room, in nearby unused drawing space, or below the drawing.
  // Coordinates and slot always come from the verified manifest. Callout size is measured in plan units.
  function placeMapNames(zones, priorities, bounds, measure) {
    const [x0, y0, x1, y1] = bounds;
    const width = x1 - x0, font = width / 32, h = font * 1.65, gap = font * .4;
    const boxes = [];
    const intersects = (a, b) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
    const roomBoxes = zones.map(({slot, rect: [x, y, w, h]}) => ({slot, x, y, w, h}));
    for (const z of priorities) {
      const [x, y, w, d] = z.rect, cx = x + w / 2, cy = y + d / 2;
      const glyphs = Array.from(z.name);
      let title = z.name;
      // Extremely long imported names remain available in full on the detail button.
      while (glyphs.length && (measure(title) + 1.1) * font > width) { glyphs.pop(); title = glyphs.join('') + '…'; }
      const labelWidth = Math.min(width, (measure(title) + 1.1) * font);
      const clampX = value => Math.max(x0, Math.min(x1 - labelWidth, value));
      const make = (left, top) => ({x: clampX(left), y: top, w: labelWidth, h});
      const centered = make(cx - labelWidth / 2, cy - h / 2);
      const candidates = [];
      if (labelWidth + gap <= w && h + gap <= d) candidates.push(centered);
      candidates.push(make(cx - labelWidth / 2, y - gap - h), make(cx - labelWidth / 2, y + d + gap),
        make(x - gap - labelWidth, cy - h / 2), make(x + w + gap, cy - h / 2));
      let place = candidates.find(b => b.y >= y0 && b.y + h <= y1 && !boxes.some(p => intersects(b, p)) &&
        !roomBoxes.some(r => r.slot !== z.slot && intersects(b, r)));
      if (!place) {
        let row = 0;
        do { place = make(cx - labelWidth / 2, y1 + gap * 2 + row++ * (h + gap * 2)); }
        while (boxes.some(p => intersects(place, p)));
      }
      boxes.push({...place, slot:z.slot, title, cx, cy});
    }
    return {boxes, font, bottom:Math.max(y1, ...boxes.map(b => b.y + b.h))};
  }
  const api = { isFloor, parse, verify, classify, stateOf, fmtAge, b64uDecode, b64uEncode, MAX_CHARS, placeMapNames };

  // ------------------------------------------------------------------ phone-first screen (browser only)
  if (typeof document === 'undefined' || !W.__receiver || !W.SweepCore) return api;
  const R = W.__receiver, V = W.__rv4, C = W.SweepCore;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const S = { cur: null, sel: null, view: 'map', zoom: 1, panX: 0, panY: 0, q: '', received: 0, reason: null, last: null };
  const lastKey = (sha) => 'sweep-floor-last:' + sha;
  const el = document.createElement('section'); el.id = 'floorView'; el.className = 'fv'; el.hidden = true; el.setAttribute('aria-label', 'Full-floor snapshot'); document.body.append(el);
  // Inert parse + sanitize, then adopt: no innerHTML sink. Every interpolated value is already esc()-escaped; this also drops
  // scripts, embedded frames, on* handlers and javascript: URLs in case a future template forgets to escape.
  function safeFill(node, html) {
    if (W && W.SweepDOM) return W.SweepDOM.safeFill(node, html);       // shared allowlist builder when the page loads it
    const doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
    doc.querySelectorAll('script, iframe, object, embed, foreignObject').forEach((n) => n.remove());
    doc.querySelectorAll('*').forEach((n) => { for (const a of [...n.attributes]) if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) n.removeAttribute(a.name); });
    node.replaceChildren(...doc.body.childNodes);
  }
  async function fetchBytes(path) {                         // signed-profile bytes: same origin only, no redirects
    const target = new URL(path, location.href);
    if (target.origin !== location.origin) throw new Error(`${path} is not on this receiver`);
    const r = await fetch(target.href, { redirect: 'error', credentials: 'same-origin' });
    if (!r.ok) throw new Error(`${path} not cached`); return new Uint8Array(await r.arrayBuffer());
  }
  const pinned = () => (V && V.keys && V.keys['*']) ? C.b64uDecode(V.keys['*']) : null;

  api.handle = async function (payload, source) {
    S.reason = null;
    try {
      const v = await verify(payload, { pub: pinned(), manifests: R.manifests || [], fetchBytes });
      let last = null; try { last = JSON.parse(localStorage.getItem(lastKey(v.rec.sha)) || 'null'); } catch { last = null; }
      const k = classify(last, { incident: v.f.incident, op_rev: v.f.op_rev, digest: v.f.digest });
      if (k === 'DUPLICATE') { S.reason = null; open(v, source, 'Already showing this snapshot'); return { ok: true, kind: k }; }
      if (k === 'STALE') throw new Error(`older than the saved revision ${last.op_rev}; ignored`);
      if (k === 'CONFLICT') throw new Error(`conflicts with the saved revision ${last.op_rev}; saved snapshot kept`);
      localStorage.setItem(lastKey(v.rec.sha), JSON.stringify({ incident: v.f.incident, op_rev: v.f.op_rev, digest: v.f.digest, payload }));
      S.received = Math.floor(Date.now() / 1000); open(v, source, k === 'NEW_INCIDENT' ? 'New incident' : null);
      W.parent !== W && W.parent.postMessage({ type: 'sweep-floor-verdict', verified: true, op_rev: v.f.op_rev, n: v.f.n }, location.origin);
      return { ok: true, kind: k, op_rev: v.f.op_rev };
    } catch (e) {
      S.reason = e.message; if (!S.cur) { el.hidden = false; render(); } else render();
      W.parent !== W && W.parent.postMessage({ type: 'sweep-floor-verdict', verified: false, reason: e.message }, location.origin);
      return { ok: false, reason: e.message };
    }
  };
  function open(v, source, note) { S.cur = { ...v, source, note }; S.sel = null; el.hidden = false; render(); }
  async function restore() {                                    // after a reload: re-verify offline from storage, never trust it unsigned
    for (const r of R.manifests || []) { let raw; try { raw = JSON.parse(localStorage.getItem(lastKey(r.sha)) || 'null'); } catch { raw = null; }
      if (!raw || !raw.payload) continue;
      try { const v = await verify(raw.payload, { pub: pinned(), manifests: R.manifests, fetchBytes, now: 0 }); open(v, 'restored', null); S.received = 0; } catch { /* expired or unverifiable: not shown */ }
    }
  }
  setTimeout(() => { restore().catch(() => {}); }, 1500);
  setInterval(() => {                                           // never rebuild the DOM every second: it would wipe QR, focus and scroll
    if (!S.cur || el.hidden) return;
    const f = S.cur.f, now = Math.floor(Date.now() / 1000), left = f.expires - now, b = $('fvBanner'); if (!b) return;
    if ((left <= 0) !== (b.dataset.expired === 'true')) { render(); return; }
    const mm = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
    if (left > 0) b.textContent = `✓ Verified on this phone · revision ${f.op_rev} · valid ${mm(left)}`;
    const a = $('fvAge'); if (a) a.textContent = mm(Math.max(0, now - f.issued));
  }, 1000);

  // A responder may set a private, session-local orientation mark by reading a door sign.
  let myMark = null;
  const floorText = (en, ru) => document.getElementById('rxSteps')?.lang === 'de' ? ru : en;
  function floorPriority(roomState) {
    if (roomState.insp === 'PERSON_INSIDE') return 0;
    if (roomState.smoke || roomState.locked) return 1;
    if (roomState.insp === 'UNCONFIRMED') return 2;
    return 3;
  }
  function fill(st) { return st.insp === 'PERSON_INSIDE' ? 'sp' : st.insp === 'REPORTED_CLEAR' ? 'sc' : st.insp === 'UNCONFIRMED' ? 'sr' : 'su'; }
  const labelMeasure = document.createElement('canvas').getContext('2d');
  if (labelMeasure) labelMeasure.font = '600 100px system-ui, sans-serif';
  const measure = str => labelMeasure ? labelMeasure.measureText(str).width / 100 : Array.from(str).length * .65;
  function render() {
    const previousMap = $('fvMapScroll');
    const previousCenter = previousMap && previousMap.clientWidth && previousMap.clientHeight
      ? [(previousMap.scrollLeft + previousMap.clientWidth / 2) / previousMap.scrollWidth,
         (previousMap.scrollTop + previousMap.clientHeight / 2) / previousMap.scrollHeight] : null;
    const c = S.cur;
    if (!c) { safeFill(el, `<div class="fvBar"><b>Floor snapshot</b><button class="fvX" id="fvClose">Close</button></div><p class="fvErr" role="alert">${esc(S.reason || '')}</p>`); const x = $('fvClose'); if (x) x.onclick = () => { el.hidden = true; }; return; }
    const f = c.f, m = c.rec.manifest, now = Math.floor(Date.now() / 1000), left = f.expires - now, expired = left <= 0;
    const age = Math.max(0, now - f.issued), mm = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
    const sts = f.states.map(stateOf);
    const currentMark = myMark?.incident === f.incident && myMark?.manifest === f.manifest_sha ? myMark : null;
    const findings = m.zones.filter(z => floorPriority(sts[z.slot]) < 3)
      .sort((a, b) => floorPriority(sts[a.slot]) - floorPriority(sts[b.slot]) || a.slot - b.slot);
    function finding(z) {
      const st = sts[z.slot], facts = [];
      if (st.insp === 'PERSON_INSIDE') facts.push(floorText('Person reported', 'Person gemeldet'));
      if (st.smoke) facts.push(floorText('Smoke reported', 'Rauch gemeldet'));
      if (st.locked) facts.push(floorText('Door locked', 'Tür verschlossen'));
      if (st.insp === 'UNCONFIRMED') facts.push(floorText('Recheck required', 'Nachprüfung nötig'));
      return `<button type="button" class="fvFinding ${fill(st)}" data-slot="${z.slot}"><strong>${esc(z.name)}</strong><span>${facts.join(' · ')}</span></button>`;
    }
    const namedFindings = findings.length && !expired
      ? `<section class="fvFindings" aria-label="${floorText('Reported priorities','Zuletzt gemeldete Prioritäten')}">${finding(findings[0])}${findings.length > 1 ? `<details><summary>${floorText('More rooms with reports','Weitere Räume mit Meldungen')} (${findings.length - 1})</summary>${findings.slice(1).map(finding).join('')}</details>` : ''}</section>` : '';
    const q = S.q.trim().toLowerCase();
    const rows = m.zones.filter((z) => !q || String(z.slot + 1) === q || z.name.toLowerCase().includes(q));
    const counts = { NO_REPORT: 0, UNCONFIRMED: 0, REPORTED_CLEAR: 0, PERSON_INSIDE: 0 }; sts.forEach((s) => counts[s.insp]++);
    const xs = m.zones.map((z) => z.rect), x0 = Math.min(...xs.map((r) => r[0])), y0 = Math.min(...xs.map((r) => r[1])), x1 = Math.max(...xs.map((r) => r[0] + r[2])), y1 = Math.max(...xs.map((r) => r[1] + r[3]));
    const layout = placeMapNames(m.zones, expired ? [] : findings, [x0, y0, x1, y1], measure);
    const labeled = new Set(layout.boxes.map(label => label.slot));
    const rooms = m.zones.map(z => {
      const s = sts[z.slot], [x,y,w,d] = z.rect;
      const code = z.name.match(/(?:^|\s)([A-Z]\.?\d+(?:-[A-Z]\.?\d+)?)(?:\s|$)/i)?.[1];
      const font = layout.font * .82;
      const fits = t => Boolean(t) && measure(t) * font <= w - .8;
      let lines = [];
      if (d >= font * 1.4) {
        const shortName = code ? z.name.replace(code, '').trim() : '';
        if (fits(z.name)) lines = [z.name];
        else if (s.insp === 'REPORTED_CLEAR' && d >= font * 2.6 && fits(shortName) && fits(code)) {
          lines = z.name.startsWith(code) ? [code, shortName] : [shortName, code];
        } else if (fits(code)) lines = [code];
      }
      const label = lines.map((line,index) => `<text x="${x+w/2}" y="${y+d/2+(index-(lines.length-1)/2)*font*1.1}" dominant-baseline="central" text-anchor="middle" class="fvMapName" style="font-size:${font}px">${esc(line)}</text>`).join('');
      const st = `${z.name} · ${stLabel(s.insp)}${s.smoke ? ' · smoke reported' : ''}${s.locked ? ' · door locked' : ''}`;
      return `<g class="rm ${fill(s)}${s.smoke ? ' smoke' : ''}${S.sel === z.slot ? ' sel' : ''}${currentMark?.slot === z.slot ? ' mine' : ''}" data-slot="${z.slot}" role="button" tabindex="0" aria-label="${esc(st)}"><title>${esc(st)}</title>
        <rect x="${x}" y="${y}" width="${w}" height="${d}"/>${s.smoke ? `<rect class="hatch" x="${x}" y="${y}" width="${w}" height="${d}"/>` : ''}
        ${labeled.has(z.slot) ? '' : label}${s.locked ? `<text class="lk" x="${x+w-1}" y="${y+2.6}" text-anchor="end">⊘</text>` : ''}</g>`;
    }).join('');
    const leaders = [], captions = [];
    for (const b of layout.boxes) {
      const ex = Math.max(b.x,Math.min(b.cx,b.x+b.w)), ey = Math.max(b.y,Math.min(b.cy,b.y+b.h));
      const priority = floorPriority(sts[b.slot]);
      if (Math.hypot(ex-b.cx, ey-b.cy) > .1) leaders.push(`<g class="fvLeader rank-${priority}" aria-hidden="true"><path d="M${b.cx} ${b.cy} L${ex} ${ey}"/><circle cx="${b.cx}" cy="${b.cy}" r="${layout.font*.24}"/></g>`);
      captions.push(`<g class="fvMapCaption rank-${priority}" data-slot="${b.slot}" aria-hidden="true"><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${layout.font*.45}"/><text x="${b.x+b.w/2}" y="${b.y+b.h/2}" dominant-baseline="central" text-anchor="middle" font-size="${layout.font}">${esc(b.title)}</text></g>`);
    }

    const sel = S.sel != null ? m.zones[S.sel] : null, ss = sel ? sts[S.sel] : null;
    const isMarked = currentMark && currentMark.slot === sel?.slot;
    const detail = sel ? `<div class="fvSheet" role="dialog" aria-label="Room detail"><button class="fvBack" id="fvBack">← Back</button><h3>${sel.slot + 1} · ${esc(sel.name)}</h3>
      <p class="fvSt ${fill(ss)}">${esc(stLabel(ss.insp))}</p>
      <ul class="fvFacts"><li>Smoke: <b>${ss.smoke ? 'reported' : 'not reported'}</b></li><li>Door: <b>${ss.locked ? 'reported locked' : 'no locked-door report'}</b></li>
      ${f.mode !== 'none' ? `<li>Policy (${esc(f.mode)}${f.phase ? ' · ' + esc(f.phase) : ''}): <b>${ss.excluded ? 'excluded from paths' : 'not excluded'}${ss.target ? ' · eligible target (demo)' : ''}${ss.exposed ? ' · exposed' : ''}</b></li>` : '<li>Mode: <b>none selected</b></li>'}
      <li>Observed: <b>${esc(fmtAge(f.ages[sel.slot]))}</b></li></ul>
      <button type="button" id="fvMark" class="fvMark" aria-pressed="${!!isMarked}">${isMarked ? floorText('Remove my mark','Meine Markierung entfernen') : floorText('Mark myself here','Hier markieren')}</button><small class="fvPrivate">${floorText('Manual mark on this phone only','Manuelle Markierung nur auf diesem Telefon')}</small>
      <p class="fvNote">Last-known snapshot, not live. Who reported and the exact words are not carried by this snapshot.</p>
      ${ss.insp === 'PERSON_INSIDE' ? `<button class="fvBtn" id="fvEvac">Report person evacuated</button><div id="fvRet" hidden><canvas id="fvRetQr" width="260" height="260"></canvas><p class="small">Show this QR to the coordinator. Unsigned return: it becomes a pending review, never a clearance.</p></div>` : ''}</div>` : '';
    el.hidden = false;
    safeFill(el, `<div class="fvBar"><b>${esc(m.name)}</b><button class="fvX" id="fvClose">Close</button></div>
      <div class="fvBanner ${expired ? 'bad' : 'ok'}" id="fvBanner" data-expired="${expired}" role="status">${expired ? `Snapshot expired — observations are stale. Scan a newer update.` : `✓ Verified on this phone · revision ${f.op_rev} · valid ${mm(left)}`}</div>
      <div class="fvMeta">Floor snapshot · ${f.n} rooms · ${c.profile.provenance === 'DEMO_ASSUMPTION' ? 'simulated demo topology' : esc(c.profile.provenance)} · issued <span id="fvAge">${mm(age)}</span> ago${c.note ? ' · ' + esc(c.note) : ''}<br>
        Mode: <b>${esc(f.mode)}${f.phase ? ' · ' + esc(f.phase) : ''}</b> · last-known, not live · coordinator selection cannot change this phone until you scan again</div>
      ${S.reason ? `<p class="fvErr" role="alert">Last scan rejected: ${esc(S.reason)}. Previous valid snapshot kept.</p>` : ''}
      ${namedFindings}
      ${currentMark ? `<p class="fvMyPlace">${floorText('Your last mark','Ihre letzte Markierung')} · ${esc(m.zones[currentMark.slot].name)} · ${esc(new Date(currentMark.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}))}</p>` : ''}
      <div class="fvCounts"><span class="sp">${counts.PERSON_INSIDE}<small>Person</small></span><span class="sr">${counts.UNCONFIRMED}<small>Recheck</small></span><span class="sc">${counts.REPORTED_CLEAR}<small>Clear</small></span><span class="su">${counts.NO_REPORT}<small>No report</small></span></div>
      <div class="fvTabs" role="tablist"><button role="tab" id="fvTabMap" aria-selected="${S.view === 'map'}">Map</button><button role="tab" id="fvTabList" aria-selected="${S.view === 'list'}">Rooms</button></div>
      ${S.view === 'map' ? `<div class="fvMap"><div class="fvMapScroll" id="fvMapScroll"><svg id="fvSvg" style="width:${S.zoom*100}%" viewBox="${x0 - 1} ${y0 - 1} ${x1 - x0 + 2} ${layout.bottom - y0 + 2}" role="group" aria-label="Floor plan"><defs><pattern id="fvHatch" width="2" height="2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="2" stroke="#8A5800" stroke-width=".6"/></pattern></defs><g id="fvPan">${rooms}${leaders.join('')}${captions.join('')}</g></svg></div>
        <div class="fvZoom"><button id="fvZi" aria-label="Zoom in">+</button><button id="fvZo" aria-label="Zoom out">−</button><button id="fvZr">Reset</button></div></div>`
      : `<input type="search" id="fvQ" value="${esc(S.q)}" placeholder="Search rooms by name or number" aria-label="Search rooms"><ul class="fvList">${rows.map((z) => { const s = sts[z.slot]; return `<li><button class="fvRow ${fill(s)}" data-slot="${z.slot}"><span class="fvN">${z.slot + 1}</span><span>${esc(z.name)}</span><span class="fvS">${esc(stLabel(s.insp).toLowerCase())}${s.smoke ? ' · smoke' : ''}${s.locked ? ' · door locked' : ''}</span></button></li>`; }).join('')}</ul>`}
      ${detail}`);
    const scroll = $('fvMapScroll');
    if (scroll && previousCenter) {
      scroll.scrollLeft = previousCenter[0] * scroll.scrollWidth - scroll.clientWidth / 2;
      scroll.scrollTop = previousCenter[1] * scroll.scrollHeight - scroll.clientHeight / 2;
    }
    $('fvClose').onclick = () => { el.hidden = true; };
    $('fvTabMap').onclick = () => { S.view = 'map'; render(); }; $('fvTabList').onclick = () => { S.view = 'list'; render(); };
    el.querySelectorAll('[data-slot]').forEach((n) => { const go = () => { S.sel = +n.dataset.slot; render(); }; n.onclick = go; n.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; });
    const qi = $('fvQ'); if (qi) { qi.oninput = () => { S.q = qi.value; const p = qi.selectionStart; render(); const n = $('fvQ'); n.focus(); n.setSelectionRange(p, p); }; }
    const zb = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
    zb('fvZi', () => { S.zoom = Math.min(4, S.zoom * 1.4); render(); }); zb('fvZo', () => { S.zoom = Math.max(1, S.zoom / 1.4); if (S.zoom === 1) { S.panX = 0; S.panY = 0; } render(); }); zb('fvZr', () => { S.zoom = 1; S.panX = 0; S.panY = 0; render(); });
    zb('fvMark', () => {
      myMark = isMarked ? null : {incident:f.incident, manifest:f.manifest_sha, slot:sel.slot, at:Date.now()};
      render();
      $('fvMark')?.focus();
    });
    zb('fvBack', () => { S.sel = null; render(); });
    zb('fvEvac', () => showReturn(sel.slot));
  }
  function showReturn(slot) {
    const c = S.cur; if (!c || !W.qrcode) return; const f = c.f;
    const b = new Uint8Array(9); crypto.getRandomValues(b);
    const d = { a: 'PERSON_EVACUATED', c: 'Rescue1', d: f.digest, i: f.incident, m: f.manifest_sha, q: 'r' + hex(b), r: f.op_rev, t: 'SWEEP_RESPONDER_RETURN', v: 1, z: slot };
    const code = 'SRR1.' + b64uEncode(new TextEncoder().encode(JSON.stringify(d)));
    const cv = $('fvRetQr'), q = W.qrcode(0, 'M'); q.addData(code); q.make(); const n = q.getModuleCount();
    const g = cv.getContext('2d'), m = Math.floor(cv.width / (n + 8)), o = Math.floor((cv.width - m * n) / 2); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect(o + k * m, o + r * m, m, m);
    $('fvRet').hidden = false; S.lastReturn = code; $('fvRet').scrollIntoView({ block: 'center' });
  }
  // ------------------------------------------------------------------ 16 logical zones (compact 0x05 bound to the distinct group manifest): phone screen
  const G = { cur: null, sel: null, view: 'map' };
  const gel = document.createElement('section'); gel.id = 'groupView'; gel.className = 'fv'; gel.hidden = true; gel.setAttribute('aria-label', '16 logical zones'); document.body.append(gel);
  const CODE_TXT = { 0: 'Not fully checked / unknown', 1: 'Every member reported clear (when issued)', 3: 'Recheck required — which room and why is NOT transmitted', 6: 'Person reported somewhere in this zone — other restrictions may exist; detailed context needed' };
  const CODE_CLS = { 0: 'su', 1: 'sc', 3: 'sr', 6: 'sp' };
  W.SweepGroups = { async onSnapshot(rec, f, payload) {
    try {
      if (!rec || !rec.manifest || rec.manifest.site_id !== 'kalle-code-1og-groups-16') return;
      const prof = JSON.parse(new TextDecoder().decode(await fetchBytes(`profiles/${rec.manifest.site_id}.json`)));
      const full = (R.manifests || []).find((r) => r.sha === prof.source_manifest_sha256);
      if (!full) throw new Error('the 39-room plan this phone needs for the legend is not installed');
      G.cur = { rec, f, prof, full, payload }; G.sel = null; renderGroups();
    } catch (e) { gel.hidden = false; safeFill(gel, `<div class="fvBar"><b>16 logical zones</b><button class="fvX" id="gClose">Close</button></div><p class="fvErr" role="alert">Cannot show the grouped view: ${esc(e.message)}. The signed status was still verified; open the plain receiver view.</p>`); $('gClose').onclick = () => { gel.hidden = true; }; }
  } };
  function renderGroups() {
    const c = G.cur; if (!c) return; const { f, prof, full } = c;
    const now = Math.floor(Date.now() / 1000), exp = f.issued_ts + 900, left = exp - now, expired = left <= 0, mm = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
    const groups = prof.mapping.groups, byId = new Map(full.manifest.zones.map((z) => [z.id, z])), gOf = new Map();
    groups.forEach((g) => g.members.forEach((m) => gOf.set(m, g.index)));
    const xs = full.manifest.zones.map((z) => z.rect), x0 = Math.min(...xs.map((r) => r[0])), y0 = Math.min(...xs.map((r) => r[1])), x1 = Math.max(...xs.map((r) => r[0] + r[2])), y1 = Math.max(...xs.map((r) => r[1] + r[3]));
    const cnt = { 0: 0, 1: 0, 3: 0, 6: 0 }; f.codes.forEach((k) => { cnt[k] = (cnt[k] || 0) + 1; });
    const rooms = full.manifest.zones.map((z) => { const gi = gOf.get(z.id), k = f.codes[gi], [x, y, w, d] = z.rect;
      return `<g class="rm ${CODE_CLS[k] || 'su'}${G.sel === gi ? ' sel' : ''}" data-g="${gi}" role="button" tabindex="0" aria-label="${esc(`${z.name}, in zone ${gi + 1} ${groups[gi].name}: ${CODE_TXT[k]}`)}"><rect x="${x}" y="${y}" width="${w}" height="${d}"/></g>`; }).join('');
    const labels = groups.map((g) => { const rs = g.members.map((m) => byId.get(m).rect), gx0 = Math.min(...rs.map((r) => r[0])), gx1 = Math.max(...rs.map((r) => r[0] + r[2])), gy0 = Math.min(...rs.map((r) => r[1])), gy1 = Math.max(...rs.map((r) => r[1] + r[3]));
      return `<text class="gl" x="${(gx0 + gx1) / 2}" y="${(gy0 + gy1) / 2 + 1.2}" text-anchor="middle">${g.index + 1}</text>`; }).join('');
    const sel = G.sel != null ? groups[G.sel] : null;
    const detail = sel ? `<div class="fvSheet" role="dialog" aria-label="Zone detail"><button class="fvBack" id="gBack">← Back</button><h3>${sel.index + 1} · ${esc(sel.name)}</h3><p class="fvSt ${CODE_CLS[f.codes[sel.index]]}">${esc(CODE_TXT[f.codes[sel.index]])}</p>
      <p class="fvNote">Members in this zone (${sel.members.length}): ${sel.members.map((m) => esc(byId.get(m).name)).join(', ')}.<br>Which member the status refers to, smoke and door facts, and the mode are <b>not transmitted</b> in this compact status. A person in one room never means every room is occupied; one locked room never means the whole zone is locked.</p><p class="fvNote">Rehearsal abstraction · mapping not reviewed · last-known, not live.</p></div>` : '';
    gel.hidden = false;
    safeFill(gel, `<div class="fvBar"><b>16 logical zones · KALLE 1. OG</b><button class="fvX" id="gClose">Close</button></div>
      <div class="fvBanner ${expired ? 'bad' : 'ok'}" id="gBanner" data-expired="${expired}" role="status">${expired ? 'Snapshot expired — observations are stale. Scan a newer update.' : `✓ Verified on this phone · revision ${f.revision} · valid ${mm(left)}`}</div>
      <div class="fvMeta"><b>16 grouped zones — details may be incomplete.</b> Compact signed status (0x05). Mode: <b>not transmitted</b> · no routes · last-known, not live · issued <span id="gAge">${mm(Math.max(0, now - f.issued_ts))}</span> ago · mapping ${esc(prof.mapping_sha256.slice(0, 12))} (rehearsal abstraction of the 39 spaces)</div>
      <div class="fvCounts"><span class="sp">${cnt[6]}<small>Person zones</small></span><span class="sr">${cnt[3]}<small>Recheck</small></span><span class="sc">${cnt[1]}<small>Clear</small></span><span class="su">${cnt[0]}<small>Unknown</small></span></div>
      <div class="fvMeta">Counts are zones (of 16), not rooms (of 39).</div>
      <div class="fvTabs" role="tablist"><button role="tab" id="gTabMap" aria-selected="${G.view === 'map'}">Map</button><button role="tab" id="gTabList" aria-selected="${G.view === 'list'}">Zones</button></div>
      ${G.view === 'map' ? `<div class="fvMap"><svg id="gSvg" viewBox="${x0 - 1} ${y0 - 1} ${x1 - x0 + 2} ${y1 - y0 + 2}" role="group" aria-label="Floor plan coloured by zone">${rooms}${labels}</svg></div><p class="fvNote">Each room takes the colour of its zone. Numbers are zone numbers; tap a room for its zone.</p>`
      : `<ul class="fvList">${groups.map((g) => `<li><button class="fvRow ${CODE_CLS[f.codes[g.index]]}" data-g="${g.index}"><span class="fvN">${g.index + 1}</span><span>${esc(g.name)}</span><span class="fvS">${esc(CODE_TXT[f.codes[g.index]])}</span></button></li>`).join('')}</ul>`}${detail}`);
    $('gClose').onclick = () => { gel.hidden = true; };
    $('gTabMap').onclick = () => { G.view = 'map'; renderGroups(); }; $('gTabList').onclick = () => { G.view = 'list'; renderGroups(); };
    gel.querySelectorAll('[data-g]').forEach((n) => { const go = () => { G.sel = +n.dataset.g; renderGroups(); }; n.onclick = go; n.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; });
    const gb = $('gBack'); if (gb) gb.onclick = () => { G.sel = null; renderGroups(); };
  }
  setInterval(() => {
    if (!G.cur || gel.hidden) return; const f = G.cur.f, now = Math.floor(Date.now() / 1000), left = f.issued_ts + 900 - now, b = $('gBanner'); if (!b) return;
    if ((left <= 0) !== (b.dataset.expired === 'true')) { renderGroups(); return; }
    const mm = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; if (left > 0) b.textContent = `✓ Verified on this phone · revision ${f.revision} · valid ${mm(left)}`; const a = $('gAge'); if (a) a.textContent = mm(Math.max(0, now - f.issued_ts));
  }, 1000);
  W.__rvf = Object.assign(api, { state: S });
  return api;
});
