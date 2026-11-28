// SWEEP v4 (Round 11) · Warden & Building Command layer on top of the console (window.__sweep).
// Delta Campus 5-act dock + ▶ Next Step (Space), lifecycle phases, 3D escape ribbon for a previewed occupant,
// 🧠 AI Inspector & anti-panic filter, 🚨 rescue & triage queue, signed 0x03 beam and the spoof-attack test,
// 📱 iPhone | 🤖 Android Side 2 frame, and an acoustic listener for occupant chirps sent from Airplane-Mode phones.
const C = window.SweepCore;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = () => window.__sweep;
const S = () => W().S;
const DELTA = 'delta-campus-12';
const ACT2 = 'Kitchen blocked — correction, Elevator Lobby is filled with smoke! Assembly exit is open, and someone is injured in Mars Room!';
const PANIC = 'Someone said all exits are burning!';
const SLANG = "Lobby's totally smoked out, can't get through";

const V = { step: 0, previewSlot: 9, lastRoute: null, baseRoute: null, phase: 1, signedSeq: -1, timers: [], busy: false, inspectorOpen: false };
window.__v4 = V;

const ACTS = [
  { n: 1, label: 'Occupant rumour', short: '1 · Rumour', prompt: 'Step 1 of 5 · An occupant shouts “Someone said all exits are burning!”. The local AI recognises hearsay and does not broadcast it. Nothing on the map changes.', run: actPanic },
  { n: 2, label: 'Warden smoke report', short: '2 · Smoke report', prompt: 'Step 2 of 5 · The warden reports smoke at the Elevator Lobby and corrects himself. The lobby is marked blocked, the suggested access moves to The Assembly, and Mars Room opens as a rescue case.', run: actWarden },
  { n: 3, label: 'Test unsigned audio frame', short: '3 · Unsigned frame', prompt: 'Step 3 of 5 · Someone plays an unsigned audio frame that claims every exit is blocked. The offline phone checks the warden signature, rejects it and keeps the current map.', run: actSpoof },
  { n: 4, label: 'Send signed map by sound', short: '4 · Signed map', prompt: 'Step 4 of 5 · The console sends the signed, time-stamped map by sound. The offline phone verifies signature and age, shows the blocked lobby and the person in Mars Room, and reads the advice aloud.', run: actSigned },
  { n: 5, label: 'Sign off and cloud sync', short: '5 · Sign off', prompt: 'Step 5 of 5 · The coordinator tries to sign off. SWEEP lists what is still open — unchecked rooms, the blocked lobby, the person in Mars Room — and, once back online, the journal syncs to the cloud.', run: actSignoff },
];

// ------------------------------------------------------------------ helpers
async function api(path, opts = {}) {
  const r = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  let b = null; try { b = await r.json(); } catch { /* not json */ }
  if (!r.ok) { const e = new Error((b && b.error) || `HTTP ${r.status}`); e.status = r.status; e.body = b; throw e; }
  return b;
}
const isDelta = () => S().manifest && S().manifest.site_id === DELTA;
function codesRaw() { return S().manifest.zones.map((z) => { const st = S().states[z.slot]; return C.axesCode(st.inspection_status, st.door_access); }); }
/** routing view: protocol-blocked rooms count as blocked (code 4); a person inside (6) is never hidden */
function codesNow() { const pv = S().session && S().session.protocol; const c = codesRaw(); return pv ? c.map((x, i) => (pv.blocked.includes(i) && x !== 6 ? 4 : x)) : c; }
const zname = (s) => S().manifest.zones[s].name;
function prompt(text, cls = '') { const p = $('v4Prompt'); if (!text) { p.hidden = true; return; } p.className = cls; p.textContent = text; p.hidden = false; }

// ------------------------------------------------------------------ DOM scaffold
function buildUi() {
  const top = $('top');
  const lc = document.createElement('div'); lc.id = 'v4Phase'; lc.setAttribute('role', 'group'); lc.setAttribute('aria-label', 'Lifecycle');
  lc.innerHTML = '<button data-phase="0">Phase 0 · 📷 Wall-Plan Import</button><button data-phase="1" aria-pressed="true">🔴 Phase 1 · OFFLINE EMERGENCY</button><button data-phase="2">🟢 Phase 2 · CLOUD RECONNECT</button>';
  top.append(lc);
  lc.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setPhase(+b.dataset.phase, true)));
  const chips = $('helpChips');
  const ib = document.createElement('button'); ib.id = 'v4InspectorBtn'; ib.className = 'chip'; ib.textContent = '🧠 AI Inspector'; chips.prepend(ib);
  ib.addEventListener('click', () => openInspector(!V.inspectorOpen));
  const hud = $('hud');
  const pv = document.createElement('div'); pv.id = 'v4Preview';
  pv.innerHTML = '<label>📍 Preview Occupant in: <select id="v4PreviewSel" aria-label="Preview occupant room"></select></label><div id="v4Route" role="status"></div>';
  hud.append(pv);
  $('v4PreviewSel').addEventListener('change', (e) => { V.previewSlot = +e.target.value; V.lastRoute = null; updateRoute('select'); });
  const sw = $('sceneWrap');
  const insp = document.createElement('aside'); insp.id = 'v4Inspector'; insp.hidden = true; insp.setAttribute('aria-label', 'Live AI Inspector');
  insp.innerHTML = `<div class="v4h"><b>🧠 Live AI Inspector & Anti-Panic Filter</b><button id="v4InspClose" class="gClose" aria-label="Close">×</button></div>
    <div id="v4Pending"></div>
    <div class="v4row"><button id="v4Compare" class="pbtn">⚖ Compare Rules vs Qwen AI</button><button id="v4Listen" class="pbtn" aria-pressed="false">🎧 Listen for phone chirps</button></div>
    <div id="v4CompareBox" hidden></div>
    <ol id="v4Feed"></ol>`;
  sw.append(insp);
  $('v4InspClose').addEventListener('click', () => openInspector(false));
  $('v4Compare').addEventListener('click', () => compare().catch((e) => W().status(`Compare failed: ${e.message}`, 'err')));
  $('v4Listen').addEventListener('click', () => toggleListen().catch((e) => W().status(`Chirp listener: ${e.message}`, 'err')));
  const tri = document.createElement('aside'); tri.id = 'v4Triage'; tri.hidden = true; tri.setAttribute('aria-label', 'Rescue and triage queue');
  tri.innerHTML = '<div class="v4h"><b>🚨 Active Rescue & Triage Queue</b><span id="v4TriN"></span></div><ol id="v4TriList"></ol>';
  sw.append(tri);
  const pr = document.createElement('div'); pr.id = 'v4Prompt'; pr.hidden = true; pr.setAttribute('role', 'status'); sw.append(pr);
  const tag = document.querySelector('#phonePanel .phoneTag');
  const os = document.createElement('span'); os.id = 'v4Os'; os.className = 'seg';
  os.innerHTML = '<button data-os="ios" aria-pressed="true">📱 iPhone</button><button data-os="android" aria-pressed="false">🤖 Android</button>';
  tag.after(os);
  os.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setOs(b.dataset.os)));
  const modal = document.createElement('div'); modal.id = 'v4Modal'; modal.className = 'modal'; modal.hidden = true; modal.setAttribute('role', 'dialog');
  modal.innerHTML = '<div class="manBox v4Box"><div class="manHead"><h2 id="v4ModalTitle"></h2><button id="v4ModalClose" class="gClose" aria-label="Close">×</button></div><div id="v4ModalBody"></div></div>';
  document.body.append(modal);
  $('v4ModalClose').addEventListener('click', () => { modal.hidden = true; });
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' && e.key !== ' ') return;
    const t = e.target; if (t && (t.closest('input, textarea, select, [contenteditable="true"]'))) return;
    if (!isDelta()) return;
    if (!$('signoffModal').hidden || !$('v4Modal').hidden || !$('manualModal').hidden || !$('stackModal').hidden) return;
    e.preventDefault(); nextStep();
  });
}

// ------------------------------------------------------------------ dock (Delta Campus 5 acts + ▶ Next Step)
V.renderDemos = (m) => {
  if (!m || m.site_id !== DELTA) { document.body.classList.remove('v4delta'); return false; }
  document.body.classList.add('v4delta');
  const box = $('demoButtons'); box.innerHTML = '';
  if ($('guideCard') && !$('guideCard').hidden) W().setGuide && setTimeout(() => window.dispatchEvent(new Event('resize')), 0);
  const nx = document.createElement('button'); nx.id = 'v4Next'; nx.className = 'demo primary v4next'; nx.title = 'Advance the stage story one step (Space)';
  nx.innerHTML = '<span class="n">▶</span><span class="t">Next Step (Space) · Step 1 of 5</span><span class="s">Next (Space)</span>';
  nx.addEventListener('click', () => nextStep());
  box.append(nx);
  for (const a of ACTS) {
    const b = document.createElement('button'); b.className = 'demo'; b.dataset.demo = String(a.n - 1); b.dataset.act = String(a.n);
    b.title = `${a.n} · ${a.label}`; b.setAttribute('aria-label', `${a.n}. ${a.label}`);
    b.innerHTML = `<span class="n">${a.n}</span><span class="t">${esc(a.label)}</span><span class="s">${esc(a.short.replace(/^\d · /, ''))}</span>`;
    b.addEventListener('click', () => runAct(a.n).catch((e) => W().status(`Act ${a.n} failed: ${e.message}`, 'err')));
    box.append(b);
  }
  return true;
};
async function nextStep() {
  if (V.busy || W().busy()) return;
  const n = V.step >= ACTS.length ? 1 : V.step + 1;
  if (n === 1 && (V.step >= ACTS.length || S().session.revision > 0)) { await freshRehearsal(); }   // the story always starts from a clean building
  await runAct(n);
}
async function freshRehearsal() {
  $('newBtn').click(); for (let i = 0; i < 60 && S().session.revision !== 0; i++) await sleep(100);
  await sleep(300); V.lastRoute = null; V.signedSeq = -1;
}
async function runAct(n) {
  if (V.busy) return; V.busy = true;
  const a = ACTS[n - 1]; V.step = n;
  document.querySelectorAll('#demoButtons [data-act]').forEach((b) => b.classList.toggle('done', +b.dataset.act < n));
  prompt(a.prompt, 'act' + n);
  try { await a.run(); } finally { V.busy = false; const nx = $('v4Next'); if (nx) nx.querySelector('.t').textContent = n >= ACTS.length ? 'Restart story (Space)' : `Next Step (Space) · Step ${n + 1} of 5`; }
  return V.lastAct;
}

async function actPanic() {
  openInspector(true);
  W().subtitle(`Occupant #14: “${PANIC}”`, 'radio');
  const r = await api('/api/occupant-report', { method: 'POST', body: JSON.stringify({ session_uuid: S().session.session_uuid, role: 'occupant', device_id: 'stage-occupant-14', transcript: PANIC }) });
  await refreshInspector();
  W().subtitle(r.outcome === 'FILTERED_PANIC_OR_HEARSAY' ? `Hearsay not broadcast (${r.why}). The map is unchanged.` : `Occupant report: ${r.outcome}`, 'ok');
  V.lastAct = r; return r;
}
async function actWarden() {
  openInspector(true);
  const before = V.lastRoute ? V.lastRoute.slice() : null;
  await W().submitReport(ACT2, 'demo');
  for (let i = 0; i < 300 && W().busy(); i++) await sleep(100);
  await refreshTriage(); await refreshInspector();
  const route = updateRoute('report');
  const mars = S().states[10];
  if (mars && mars.inspection_status === 'PERSON_INSIDE') { await sleep(600); W().openZone(10); }
  V.lastAct = { before, route, result: S().lastResult }; return V.lastAct;
}
function spoofFrame() {
  const s = S().session; const codes = S().manifest.zones.map(() => 0);
  for (const e of C.exitSlots(S().manifest)) codes[e] = C.BLOCKED_CODE;            // claims every exit is blocked
  const frame = new Uint8Array(77); frame.set(C.signedBody(parseInt(s.site_hash, 16), s.session_id, (Math.max(V.signedSeq, s.revision_seq) + 1) & 255, codes));
  crypto.getRandomValues(frame.subarray(13));                                       // no warden key: random bytes instead of a signature
  return C.b64uEncode(frame);
}
async function beamToPhone(payload, label, cls) {
  if (!$('zonePanel').hidden) $('zoneClose').click();                    // show the 3D ribbon while the phone reacts
  await W().waitPhone();
  const pl = document.querySelector('#packetStrip .pk-label'); if (pl) pl.textContent = `${cls === 'spoof' ? 'UNSIGNED FRAME' : payload.length === 104 ? 'SIGNED 0x04 FRAME · TTL 15 MIN' : 'SIGNED 0x03 FRAME'} · ${payload.length === 104 ? 78 : 77} BYTES · ${payload.length} CHARS`;
  $('pkCode').textContent = payload;
  const beam = $('beam'); beam.hidden = false; beam.querySelector('span').textContent = `${label} · ${payload.length} chars · AUDIBLE_FAST`; beam.classList.toggle('spoof', cls === 'spoof');
  let sound = 'sound played';
  try { await W().audio.playPacket(payload, 'GGWAVE_PROTOCOL_AUDIBLE_FAST'); } catch (e) { sound = e.message === 'autoplay-blocked' ? 'audio blocked' : 'sound failed'; await sleep(900); }
  beam.hidden = true; beam.classList.remove('spoof');
  $('phoneIframe').contentWindow.postMessage({ type: 'sweep-payload', payload, source: `${label} (${sound})` }, location.origin);
  return sound;
}
async function actSpoof() {
  const p = spoofFrame();
  W().subtitle('Transmitting an unsigned audio frame that claims every exit is blocked …', 'warn');
  const sound = await beamToPhone(p, 'unsigned frame', 'spoof');
  const res = await waitPhoneVerdict();
  W().subtitle(res && res.rejected ? 'Phone rejected the unsigned frame (Ed25519 signature invalid). Its map is unchanged.' : 'Unsigned frame delivered — check the phone', res && res.rejected ? 'ok' : 'warn');
  V.lastAct = { payload: p, sound, phone: res }; return V.lastAct;
}
async function actSigned() {
  const snap = await api(`/api/signed-snapshot?frame=4&session_uuid=${encodeURIComponent(S().session.session_uuid)}`);
  V.signedSeq = snap.revision_seq;
  W().subtitle('Sending the signed map by sound (0x04 · 78 bytes · Ed25519 · valid 15 minutes) …', 'radio');
  const sound = await beamToPhone(snap.payload, 'signed map', 'signed');
  const res = await waitPhoneVerdict();
  W().subtitle(res && res.verified ? `Phone verified the warden signature. Suggested access: ${res.route || ''}` : 'Signed frame delivered — check the phone', res && res.verified ? 'ok' : 'warn');
  V.lastAct = { snap, sound, phone: res }; return V.lastAct;
}
async function actSignoff() {
  await W().signoff();
  const body = $('soBody'); if (!body) return null;
  const st = await api('/api/stack').catch(() => null);
  const div = document.createElement('div'); div.className = 'soCard v4cloud';
  div.innerHTML = cloudSummaryHtml(st);
  body.append(div); setPhase(2, false);
  V.lastAct = { signoff: S().lastSignoff, stack: st }; return V.lastAct;
}
function waitPhoneVerdict(ms = 15000) {
  return new Promise((res) => {
    const t = setTimeout(() => { window.removeEventListener('message', on); res(null); }, ms);
    function on(e) { if (e.origin === location.origin && e.data && e.data.type === 'sweep-phone-verdict') { clearTimeout(t); window.removeEventListener('message', on); res(e.data); } }
    window.addEventListener('message', on);
  });
}
function cloudSummaryHtml(st) {
  const p = (name) => (st && st.partners ? st.partners.find((x) => x.partner === name) : null);
  const row = (icon, name, x, fallback) => `<li>${icon} <b>${esc(name)}</b> — ${esc(x ? `${String(x.state).toUpperCase()} · ${x.detail}` : fallback)}</li>`;
  return `<h3>🟢 Phase 2 · Cloud reconnect</h3><ul>${row('🗄', 'ClickHouse', p('ClickHouse'), 'local chDB journal; cloud sync needs CLICKHOUSE_* keys')}
    ${row('🔊', 'Gradium', p('Gradium'), 'local Phonon 31M voice')}${row('🛡', 'Aikido Security', p('Aikido Security'), 'strict CSP, signed 0x03 frames, quote verifier')}
    ${row('📷', 'Google DeepMind', p('Google DeepMind'), 'Gemini plan import needs GEMINI_API_KEY')}</ul>
    <p class="soHint">Statuses are live from /api/stack — “off” means no cloud key on this Mac; the incident itself ran with 0 cloud calls.</p>
    <div class="soBtns"><button class="over" type="button" data-cloud="sync">☁ Sync journal to ClickHouse Cloud</button><button class="over" type="button" data-cloud="push">🔔 Send lock-screen alarm push</button></div><p id="v4CloudOut" class="soHint"></p>`;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-cloud]'); if (!b) return;
  const out = $('v4CloudOut');
  try {
    if (b.dataset.cloud === 'sync') { const r = await api('/api/cloud/clickhouse/sync', { method: 'POST', body: JSON.stringify({ session_uuid: S().session.session_uuid }) }); out.textContent = `ClickHouse: ${r.mode} · ${r.detail}`; }
    else { const r = await api('/api/push/fire-alarm', { method: 'POST', body: JSON.stringify({ session_uuid: S().session.session_uuid }) }); out.textContent = `Push: ${r.sent}/${r.subscriptions} delivered to push services${r.failed.length ? ` · ${r.failed.length} failed` : ''}${r.subscriptions ? '' : ' (no phone has enabled the lock-screen alarm yet)'}`; }
  } catch (err) { out.textContent = `Failed: ${err.message}`; }
});

// ------------------------------------------------------------------ lifecycle phases
async function setPhase(n, user) {
  V.phase = n;
  document.querySelectorAll('#v4Phase button').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.phase === n)));
  document.body.dataset.phase = String(n);
  if (!user) return;
  if (n === 0) {
    const r = await api('/api/manifests/from-image', { method: 'POST', body: JSON.stringify({ sample: DELTA }) });
    const exits = C.exitSlots({ ...r.manifest, site_id: 'imported' }).map((s) => r.manifest.zones[s].name);
    modal('Phase 0 · 📷 Wall-Plan Import', `<div class="v4import"><img src="/static/samples/delta-campus-12.svg" alt="Delta Campus Floor 1 wall plan"><div>
      <p><b>${r.zones} rooms recognised</b> on “${esc(r.manifest.name)}”.</p><p>Exits found by name: <b>${esc(exits.join(', '))}</b>.</p>
      <p>Parser: <code>${esc(r.source)}</code>. A photo of a real wall plan goes through Google Gemini when <code>GEMINI_API_KEY</code> is set; the bundled SVG is parsed offline.</p>
      <ol>${r.manifest.zones.map((z) => `<li>${esc(z.name)}</li>`).join('')}</ol></div></div>`);
  } else if (n === 2) {
    const st = await api('/api/stack').catch(() => null);
    modal('🟢 Phase 2 · Cloud reconnect', `<div class="soCard v4cloud">${cloudSummaryHtml(st)}</div>`);
  } else {
    W().subtitle('🔴 Phase 1 · Offline emergency: speech, AI, journal and phones run on this Mac — 0 cloud calls', 'warn');
  }
}
function modal(title, html) { $('v4ModalTitle').textContent = title; $('v4ModalBody').innerHTML = html; $('v4Modal').hidden = false; }

// ------------------------------------------------------------------ escape route (3D ribbon)
function fillPreview() {
  const sel = $('v4PreviewSel'); const m = S().manifest; const exits = new Set(C.exitSlots(m));
  sel.innerHTML = m.zones.map((z) => `<option value="${z.slot}">${esc(z.name)}${exits.has(z.slot) ? ' (exit)' : ''}</option>`).join('');
  if (!m.zones[V.previewSlot]) V.previewSlot = m.zones.find((z) => !exits.has(z.slot)).slot;
  if (m.site_id === DELTA && !V.userPicked) V.previewSlot = 9;
  sel.value = String(V.previewSlot);
}
function updateRoute(why) {
  if (!S().manifest) return null;
  const m = S().manifest; const codes = codesNow();
  const route = C.safeEscapeRoute(m, codes, V.previewSlot);
  const base = C.safeEscapeRoute(m, codes.map(() => 0), V.previewSlot);
  const prev = V.lastRoute; V.lastRoute = route;
  W().scene.setEscapeRoute(document.body.classList.contains('calm') && !V.accessOff ? route : []);   // suggested access ribbon on the emergency venues
  const el = $('v4Route');
  const blocked = m.zones.filter((z) => codes[z.slot] === C.BLOCKED_CODE).map((z) => z.name);
  if (!route.length) { el.className = 'none'; el.innerHTML = `<i class="dot danger"></i>No safe access from ${esc(zname(V.previewSlot))} — shelter in place, rescue requested`; }
  else {
    const rerouted = route.join() !== base.join();
    el.className = rerouted ? 'rerouted' : 'ok';
    el.innerHTML = `<i class="dot ${rerouted ? 'warn' : 'clear'}"></i><span class="lbl">Suggested access (unverified)</span> ${rerouted ? `REROUTED AROUND ${esc(blocked.join(', '))}: ` : ''}${esc(route.map(zname).join(' → '))}`;
  }
  if (prev && prev.join() !== route.join() && why !== 'select' && why !== 'protocol') W().subtitle(`Suggested access recalculated for ${zname(V.previewSlot)}: ${route.length ? route.map(zname).join(' → ') : 'no safe access'}`, 'ok');
  return route;
}
V.onState = (st, kind) => {
  if (!V.built) return;
  if (kind === 'load') { fillPreview(); V.lastRoute = null; applyCalm(CALM_SITES.has(S().manifest.site_id)); if (isDelta() || document.body.classList.contains('calm')) { openInspector(true); } else { prompt(null); openInspector(false); V.step = 0; } }
  renderProtocol(S().session.protocol || null, kind === 'load' ? 'select' : 'state');
  updateRoute(kind);
  refreshTriage().catch(() => {});
  if (V.inspectorOpen) refreshInspector().catch(() => {});
};
V.onResult = () => { setTimeout(() => { refreshInspector().catch(() => {}); refreshTriage().catch(() => {}); }, 50); };

// ------------------------------------------------------------------ inspector
function openInspector(open) {
  V.inspectorOpen = open; $('v4Inspector').hidden = !open; $('v4InspectorBtn').setAttribute('aria-pressed', String(open));
  if (open) refreshInspector().catch(() => {});
}
const VERDICT = {
  PUBLISHED: ['Published', 'ok'], FILTERED_PANIC_OR_HEARSAY: ['Not broadcast · hearsay / panic', 'bad'], PENDING_VERIFICATION: ['Pending quorum', 'warn'],
  CONFIRMED: ['Confirmed by quorum', 'ok'], RESCUE_QUEUED: ['Rescue queued', 'sos'], NOTED_NOT_PUBLISHED: ['Noted, not published', 'muted'],
  NEEDS_REVIEW: ['Needs clarification', 'warn'], NO_CHANGE: ['No change', 'muted'], EVACUATED: ['Evacuated', 'ok'],
  RESPONDER_REPORT_PENDING: ['Waiting for coordinator', 'warn'], RESPONDER_REPORT_CONFIRMED: ['Confirmed by coordinator', 'ok'], RESPONDER_REPORT_DISMISSED: ['Dismissed', 'muted'],
  PROTOCOL_SET: ['Protocol', 'muted'], PREVENTION_CHECK: ['Prevention task', 'muted'],
};
const plainCaller = (c) => String(c || '').replace(/\p{Extended_Pictographic}️?\s*/gu, '');
async function refreshInspector() {
  if (!S().session) return;
  const d = await api(`/api/sessions/${S().session.session_uuid}/inspector`);
  V.inspector = d;
  $('v4Pending').innerHTML = d.pending.length ? d.pending.map((p) => `<div class="pend ${p.status === 'CONFIRMED' ? 'ok' : 'warn'}"><i class="dot ${p.status === 'CONFIRMED' ? 'clear' : 'warn'}"></i>${p.status === 'CONFIRMED' ? 'CONFIRMED' : 'PENDING_VERIFICATION'} · ${esc(p.name)} · ${p.count}/${p.quorum} independent reports${p.confirmed_by ? ` · ${esc(p.confirmed_by)}` : ''}</div>`).join('') : '';
  $('v4Feed').innerHTML = d.feed.map((e) => {
    const [vt, vc] = VERDICT[e.outcome] || [e.outcome, 'muted'];
    const quorum = e.outcome === 'PENDING_VERIFICATION' && e.hazards ? ` ${e.hazards.map((h) => `${h.count}/2`).join(' ')}` : '';
    const tr = (e.phases && e.phases.length ? e.phases : [{ text: e.transcript, struck: false }]).map((p) => p.struck ? `<s>${esc(p.text)}</s>` : esc(p.text)).join(' ');
    const why = e.why || e.issue || (e.changes && e.changes.length ? e.changes.map((c) => `${c.name} → ${c.after.inspection_status === 'PERSON_INSIDE' ? 'PERSON INSIDE' : c.after.door_access === 'LOCKED' ? 'BLOCKED' : c.after.inspection_status}`).join(' · ') : '');
    return `<li class="${e.role}"><div class="who">${esc(plainCaller(e.caller))} <span class="ts">${esc(e.ts.slice(11, 19))}</span></div><div class="tr">“${tr}”</div><div class="vd ${vc}"><i class="dot ${vc === 'ok' ? 'clear' : vc === 'bad' || vc === 'sos' ? 'danger' : vc === 'warn' ? 'warn' : 'offline'}"></i>${vt}${quorum}</div>${why ? `<div class="why">${esc(why)}</div>` : ''}</li>`;
  }).join('') || '<li class="muted">No reports yet. Press Next Step (Space).</li>';
  renderResponders();
}
function renderResponders() {
  const box = $('v4Responders'); if (!box) return;
  const items = ((V.inspector && V.inspector.responders) || []).filter((x) => x.status === 'PENDING');
  box.hidden = !items.length;
  box.innerHTML = items.map((x) => `<div class="rsp" data-rsp="${esc(x.id)}"><div><i class="dot warn"></i><b>Field phone audio report:</b> ${esc(x.transcript)}</div>
    <div class="soHint">Unsigned sound from a responder phone — nothing changes until you confirm.</div>
    <div class="acts"><button class="pbtn ok" data-rsp-do="confirm">Confirm</button><button class="pbtn" data-rsp-do="dismiss">Dismiss</button></div></div>`).join('');
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-rsp-do]'); if (!b) return;
  const id = b.closest('[data-rsp]').dataset.rsp;
  try {
    const r = await api(`/api/sessions/${S().session.session_uuid}/responder-report/${id}/${b.dataset.rspDo}`, { method: 'POST' });
    if (r.result && r.result.frames) { await W().playFrames(r.result.frames); }
    await W().loadStateQuiet(); await refreshInspector(); await refreshTriage();
    W().subtitle(b.dataset.rspDo === 'confirm' ? `Coordinator confirmed: ${r.item.transcript}` : `Dismissed: ${r.item.transcript}`, 'ok');
    V.lastResponder = r;
  } catch (err) { W().status(`Responder report: ${err.message}`, 'err'); }
});
async function compare() {
  const box = $('v4CompareBox'); box.hidden = false; box.innerHTML = `<div class="muted">Comparing on “${esc(SLANG)}” (dry run, nothing published)…</div>`;
  const r = await api('/api/compare', { method: 'POST', body: JSON.stringify({ session_uuid: S().session.session_uuid, transcript: SLANG }) });
  const col = (k, label) => { const x = r[k]; const ch = (x.changes || []).map((c) => `${esc(c.name)} → ${c.after.door_access === 'LOCKED' ? '⛔ BLOCKED' : esc(c.after.inspection_status)}`).join('<br>');
    return `<div class="cmp"><b>${label}</b><div class="vd ${x.outcome === 'ACCEPTED' ? 'ok' : 'warn'}">${esc(x.outcome)}</div><div>${ch || esc(x.issue || '')}</div><div class="muted">${x.latency_s != null ? x.latency_s + ' s' : ''}</div></div>`; };
  box.innerHTML = `<div class="muted">“${esc(SLANG)}” · dry run</div><div class="cmpRow">${col('rules', 'Rules/Regex')}${col('qwen', 'Qwen3.5-4B')}</div>`;
  V.lastCompare = r; return r;
}

// ------------------------------------------------------------------ triage
async function refreshTriage() {
  if (!S().session) return;
  const d = await api(`/api/sessions/${S().session.session_uuid}/triage`);
  const open = d.items.filter((x) => x.status === 'WAITING');
  const card = $('v4Triage'); card.hidden = !d.items.length && !document.body.classList.contains('calm'); $('v4TriN').textContent = open.length ? `${open.length} waiting` : 'no open cases';
  V.triage = d.items;
  $('v4TriList').innerHTML = d.items.map((x) => {
    const since = x.since ? x.since : (x.since_iso ? Date.parse(x.since_iso.replace(' ', 'T') + (x.since_iso.endsWith('Z') ? '' : 'Z')) / 1000 : null);
    return `<li class="${x.status === 'WAITING' ? 'wait' : 'done'}" data-id="${esc(x.id)}"><div class="nm"><i class="dot ${x.status === 'WAITING' ? 'danger' : 'clear'}"></i><b>${esc(x.name)}</b> — ${esc((x.condition || []).join(', ') || 'condition not stated')}</div>
      <div class="meta">${x.kind === 'SOS' ? `occupant SOS · device ${esc(x.device_id.slice(-6))}` : `PERSON_INSIDE · door ${esc(x.door_access)}`} · waiting <span class="timer" data-since="${since || ''}">–</span></div>
      <div class="disp">“${esc(x.dispatch)}”</div>
      ${x.status === 'WAITING' ? `<div class="acts"><button class="pbtn" data-tri="speak">Dispatch (voice)</button><button class="pbtn" data-tri="evac">Mark Evacuated</button></div>` : '<div class="meta">evacuated</div>'}</li>`;
  }).join('');
  const n = open.length; const rc = $('openRescueNum'); if (rc) { rc.textContent = String(n); rc.closest('.ctr').classList.toggle('hot', n > 0); }
  tickTimers();
}
function tickTimers() {
  const now = Date.now() / 1000;
  document.querySelectorAll('#v4TriList .timer').forEach((t) => { const s = +t.dataset.since; if (!s) return; const d = Math.max(0, Math.round(now - s)); t.textContent = `${Math.floor(d / 60)}:${String(d % 60).padStart(2, '0')}`; });
}
setInterval(tickTimers, 1000);
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-tri]'); if (!b) return;
  const id = b.closest('li').dataset.id; const it = (V.triage || []).find((x) => x.id === id); if (!it) return;
  try {
    if (b.dataset.tri === 'speak') {
      const r = await api('/api/dispatch-tts', { method: 'POST', body: JSON.stringify({ text: it.dispatch }) });
      for (let i = 0; i < 80; i++) { const w = await fetch(r.tts_url); if (w.status === 200) { await W().audio.playWav(await w.arrayBuffer()); break; } if (w.status !== 202) { W().status('Dispatch voice unavailable', 'warn'); break; } await sleep(400); }
    } else {
      const r = await api(`/api/sessions/${S().session.session_uuid}/triage/${id}/evacuated`, { method: 'POST' });
      if (r.result && r.result.frames) { await W().playFrames(r.result.frames); await W().loadStateQuiet(); }
      await refreshTriage();
    }
  } catch (err) { W().status(`Triage: ${err.message}`, 'err'); }
});

// ------------------------------------------------------------------ Side 2 device frame
function setOs(os) {
  document.querySelectorAll('#v4Os button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.os === os)));
  $('phoneFrame').classList.toggle('android', os === 'android');
  const w = $('phoneIframe').contentWindow; if (w) w.postMessage({ type: 'sweep-platform', os }, location.origin);
  V.os = os;
}

// ------------------------------------------------------------------ acoustic listener for phone chirps (Airplane-Mode occupants)
async function toggleListen() {
  const b = $('v4Listen');
  if (V.listen) { V.listen.stream.getTracks().forEach((t) => t.stop()); await V.listen.ctx.close(); V.listen.gw.free(V.listen.h); V.listen = null; b.setAttribute('aria-pressed', 'false'); b.textContent = '🎧 Listen for phone chirps'; return; }
  const ctx = new AudioContext();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  await ctx.audioWorklet.addModule('/phone/r/worklet.js');
  const gw = await window.ggwave_factory(); const p = gw.getDefaultParameters(); p.sampleRateInp = ctx.sampleRate; const h = gw.init(p);
  const src = ctx.createMediaStreamSource(stream); const node = new AudioWorkletNode(ctx, 'sweep-frames'); const sink = ctx.createGain(); sink.gain.value = 0;
  src.connect(node); node.connect(sink); sink.connect(ctx.destination);
  node.port.onmessage = (e) => { const r = gw.decode(h, new Int8Array(e.data.buffer)); if (r && r.length) onChirp(new TextDecoder().decode(r)); };
  V.listen = { ctx, stream, gw, h }; b.setAttribute('aria-pressed', 'true'); b.textContent = '🎧 Listening for phone chirps…';
}
async function onChirp(text) {
  const e = /^SW1\|e\|([A-Za-z0-9_-]{1,16})\|(\d{1,2})\|?(.{0,80})$/s.exec(text);      // responder return report: never applied without the coordinator
  if (e) {
    const slot = +e[2]; if (!S().manifest.zones[slot]) return null;
    const r = await api(`/api/sessions/${S().session.session_uuid}/responder-report`, { method: 'POST', body: JSON.stringify({ device_id: 'chirp-' + e[1], slot, transcript: `${zname(slot)} — person evacuated` }) });
    W().subtitle(`Field phone audio report: ${zname(slot)} evacuated — waiting for coordinator confirmation`, 'warn'); await refreshInspector(); return r;
  }
  const m = /^SW1\|([ow])\|([A-Za-z0-9_-]{1,16})\|(.{1,120})$/s.exec(text);
  if (!m) return;
  const body = { session_uuid: S().session.session_uuid, role: m[1] === 'w' ? 'warden' : 'occupant', device_id: 'chirp-' + m[2], transcript: m[3] };
  if (body.role === 'warden') body.role = 'occupant';            // a chirp carries no PIN: it is always handled as an occupant report
  const r = await api('/api/occupant-report', { method: 'POST', body: JSON.stringify(body) });
  W().subtitle(`📡 Chirp from an Airplane-Mode phone: “${m[3]}” → ${r.outcome}`, 'radio'); refreshInspector();
}
V.onChirp = onChirp;

// ------------------------------------------------------------------ boot

// ================================================================== v4.2 · calm console (Delta Campus, Hotel)
const CALM_SITES = new Set([DELTA, 'hotel-12']);
const ICON = {
  mic: '<path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  next: '<path d="M7 5l10 7-10 7z"/>', phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  tools: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="8" cy="18" r="1.6"/>',
  fire: '<path d="M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .3 1.5 1.2 2.3 2 2.6C11 8 11 5 12 3z"/>',
  quake: '<path d="M2 12h4l2-5 3 10 3-8 2 3h6"/>', bolt: '<path d="M13 2L5 13h6l-1 9 8-11h-6z"/>',
  venue: '<path d="M4 20V8l8-5 8 5v12"/><path d="M9 20v-6h6v6"/>', sys: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
};
const svg = (k) => `<svg class="ic14" viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
const PROTO = [['fire', 'Fire & Smoke', 'fire'], ['earthquake', 'Earthquake', 'quake'], ['blackout', 'Power Blackout', 'bolt']];
const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]️?\s?/gu;
const stripped = new Map();          // text node -> original text, restored when leaving the calm venues
function stripEmoji(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const xs = []; while (w.nextNode()) { EMOJI_RE.lastIndex = 0; if (EMOJI_RE.test(w.currentNode.nodeValue)) xs.push(w.currentNode); }
  for (const n of xs) { EMOJI_RE.lastIndex = 0; if (!stripped.has(n)) stripped.set(n, n.nodeValue); n.nodeValue = n.nodeValue.replace(EMOJI_RE, ''); }
  EMOJI_RE.lastIndex = 0;
}
function restoreEmoji() { for (const [n, v] of stripped) if (n.isConnected) n.nodeValue = v; stripped.clear(); }
let emojiObs = null;
function buildCalm() {
  const top = $('top');
  const bar = document.createElement('div'); bar.id = 'calmBar';
  bar.innerHTML = `<div class="cz left"><span class="wm">SWEEP</span><span id="calmVenue" class="venue"></span>
      <div class="menuWrap"><button id="venuesBtn" class="qbtn" aria-haspopup="menu" aria-expanded="false">${svg('venue')}Venues ▾</button>
      <div id="venuesMenu" class="pop" role="menu" hidden>
        <button role="menuitem" data-go="delta-campus-12">The Delta Campus</button><button role="menuitem" data-go="hotel-12">Hotel · Floor 3</button>
        <button role="menuitem" data-go="campus-12">Building · Campus 12</button><button role="menuitem" data-go="a320-mro-12">Aviation · Airbus A320</button>
        <button role="menuitem" data-go="power-block-26">Energy · Power Block 26</button><button role="menuitem" data-go="import">Import floorplan image…</button></div></div></div>
    <div class="cz mid"><div id="protocolBar" role="group" aria-label="Disaster protocol">${PROTO.map(([id, lab, ic]) => `<button data-protocol="${id}" aria-pressed="false">${svg(ic)}${lab}</button>`).join('')}</div>
      <span class="pill"><i class="dot offline"></i>OFFLINE · LOCAL AI</span></div>
    <div class="cz right" id="calmRight"><div class="ctr rescue"><span id="openRescueNum">0</span><small>RESCUE</small></div>
      <div class="menuWrap"><button id="systemBtn" class="qbtn" aria-haspopup="menu" aria-expanded="false">${svg('sys')}System ▾</button>
      <div id="systemMenu" class="pop" role="menu" hidden>
        <button role="menuitem" data-sys="phase0">Phase 0 · Wall-plan import</button><button role="menuitem" data-sys="phase2">Phase 2 · Cloud reconnect</button>
        <button role="menuitem" data-sys="stack">Audit &amp; Stack</button><button role="menuitem" data-sys="manual">Manual · EN / RU</button><button role="menuitem" data-sys="how">How it works</button></div></div></div>`;
  top.append(bar);
  const toggle = (btn, menu) => { btn.addEventListener('click', (e) => { e.stopPropagation(); const o = menu.hidden; document.querySelectorAll('#calmBar .pop, #toolsMenu').forEach((m) => { m.hidden = true; }); menu.hidden = !o; btn.setAttribute('aria-expanded', String(o)); }); };
  toggle($('venuesBtn'), $('venuesMenu')); toggle($('systemBtn'), $('systemMenu'));
  document.addEventListener('click', () => { document.querySelectorAll('#calmBar .pop, #toolsMenu').forEach((m) => { m.hidden = true; }); });
  $('venuesMenu').addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (!b) return; if (b.dataset.go === 'import') $('importImage').click(); else W().switchPreset(b.dataset.go); });
  $('systemMenu').addEventListener('click', (e) => { const b = e.target.closest('[data-sys]'); if (!b) return; const k = b.dataset.sys;
    if (k === 'phase0') setPhase(0, true); else if (k === 'phase2') setPhase(2, true); else if (k === 'stack') $('stackBtn').click(); else if (k === 'manual') $('aboutBtn').click(); else W().setGuide(true); });
  $('protocolBar').addEventListener('click', (e) => { const b = e.target.closest('[data-protocol]'); if (b) setProtocol(b.dataset.protocol).catch((err) => W().status(`Protocol: ${err.message}`, 'err')); });
  // left rail: protocol + responder confirmations + rescue queue + voice & AI log (the existing panels move inside)
  const rail = document.createElement('aside'); rail.id = 'leftRail'; rail.setAttribute('aria-label', 'Protocol, rescue queue and voice log');
  rail.innerHTML = `<section id="railProtocol" class="rsec"><h3>${svg('shield')}<span id="protoTitle">Protocol</span></h3><p id="protoAdvisory" class="soHint"></p><ul id="protoChecklist"></ul></section>
    <section id="v4Responders" class="rsec rsp-sec" hidden></section>`;
  $('sceneWrap').append(rail);
  const tri = $('v4Triage'); const insp = $('v4Inspector');
  tri.classList.add('rsec'); insp.classList.add('rsec'); rail.append(tri, insp);
  $('protoChecklist').addEventListener('click', (e) => { const b = e.target.closest('[data-check]'); if (b) toggleCheck(b.dataset.check, b.getAttribute('aria-pressed') !== 'true'); });
  // dock: Hold to Speak · Next Step · Responder Phone · Tools ▾
  const tb = document.createElement('button'); tb.id = 'toolsBtn'; tb.className = 'dbtn calmOnly'; tb.setAttribute('aria-haspopup', 'menu'); tb.innerHTML = `${svg('tools')}<span class="lbl">Tools ▾</span>`;
  $('dock').append(tb);
  const tm = document.createElement('div'); tm.id = 'toolsMenu'; tm.className = 'pop'; tm.hidden = true; tm.setAttribute('role', 'menu');
  tm.innerHTML = `<div class="trow"><b>Story steps</b>${ACTS.map((a) => `<button data-tool="act" data-n="${a.n}">${a.n} · ${esc(a.label)}</button>`).join('')}</div>
    <div class="trow"><b>Engine</b><button data-tool="engine" data-e="qwen">Qwen 3.5-4B</button><button data-tool="engine" data-e="rules">Rules</button></div>
    <div class="trow"><b>Report</b><button data-tool="typed">Typed report…</button><button data-tool="vox">Auto-VOX</button><button data-tool="send">Send 33B snapshot</button></div>
    <div class="trow"><b>View</b><button data-tool="access">Suggested access on / off</button><button data-tool="camera">Camera · overview</button><button data-tool="director">Camera · director</button></div>`;
  $('sceneWrap').append(tm);
  tb.addEventListener('click', (e) => { e.stopPropagation(); const o = tm.hidden; document.querySelectorAll('#calmBar .pop').forEach((m) => { m.hidden = true; }); tm.hidden = !o; });
  tm.addEventListener('click', (e) => { e.stopPropagation(); const b = e.target.closest('[data-tool]'); if (!b) return; tm.hidden = true; const k = b.dataset.tool;
    if (k === 'act') runAct(+b.dataset.n); else if (k === 'engine') W().setEngine(b.dataset.e); else if (k === 'typed') { $('studioBtn').click(); setTimeout(() => $('typedInput').focus(), 50); }
    else if (k === 'vox') W().setVox(!W().S.vox); else if (k === 'send') W().sendSnapshot(); else if (k === 'camera') W().resetView(); else if (k === 'director') $('directorBtn').click();
    else if (k === 'access') { V.accessOff = !V.accessOff; updateRoute('select'); } });
  $('pttBtn').insertAdjacentHTML('afterbegin', `<span class="calmOnly ci">${svg('mic')}</span><span class="calmOnly cl">Hold to Speak</span>`);
  $('phoneBtn').insertAdjacentHTML('afterbegin', `<span class="calmOnly ci">${svg('phone')}</span><span class="calmOnly cl">Responder Phone</span>`);
  emojiObs = new MutationObserver(() => { if (document.body.classList.contains('calm')) { emojiObs.disconnect(); stripEmoji($('app')); emojiObs.observe($('app'), { subtree: true, childList: true, characterData: true }); } });
}
const homes = {};
function park(id, target) { const el = $(id); if (!el) return; if (!homes[id]) homes[id] = { parent: el.parentNode, next: el.nextSibling }; target.append(el); }
function unpark(id) { const h = homes[id]; const el = $(id); if (!h || !el || el.parentNode === h.parent) return; h.parent.insertBefore(el, h.next && h.next.parentNode === h.parent ? h.next : null); }
function applyCalm(on) {
  const was = document.body.classList.contains('calm');
  document.body.classList.toggle('calm', on);
  if (on) { const r = $('calmRight'); r.insertBefore($('counter'), r.firstChild); park('signoffBtn', r); r.append($('systemBtn').parentNode); homes.counter = homes.counter || { parent: $('top'), next: $('question') }; }
  else if (was) { unpark('signoffBtn'); const c = $('counter'); if (c.parentNode !== $('top')) $('top').insertBefore(c, $('question')); }
  $('calmVenue').textContent = S().manifest ? S().manifest.name.replace(' · Donaustrasse 44', '') : '';
  if (on) { stripEmoji($('app')); emojiObs.observe($('app'), { subtree: true, childList: true, characterData: true }); } else { emojiObs.disconnect(); if (was) restoreEmoji(); }
  W().scene.setInsetLeft && on && W().scene.setInsetLeft(336);
}
async function setProtocol(p) {
  const t0 = performance.now();
  const v = await api(`/api/sessions/${S().session.session_uuid}/protocol`, { method: 'POST', body: JSON.stringify({ protocol: p }) });
  S().session.protocol = v; renderProtocol(v, 'protocol');
  V.protocolMs = Math.round(performance.now() - t0);
  return v;
}
async function toggleCheck(item, done) {
  const v = await api(`/api/sessions/${S().session.session_uuid}/protocol/check`, { method: 'POST', body: JSON.stringify({ item, done }) });
  S().session.protocol = v; renderProtocol(v, 'check'); return v;
}
function renderProtocol(v, why) {
  const calm = document.body.classList.contains('calm');
  document.querySelectorAll('#protocolBar [data-protocol]').forEach((b) => b.setAttribute('aria-pressed', String(!!v && b.dataset.protocol === v.protocol)));
  W().scene.setProtocol(calm ? v : null, calm);
  const sec = $('railProtocol'); if (!sec) return;
  sec.hidden = !v;
  if (v) {
    $('protoTitle').textContent = `${v.label} protocol`;
    $('protoAdvisory').textContent = v.advisory;
    const reasons = Object.entries(v.reasons).map(([s, r]) => `<li class="reason"><i class="dot ${v.blocked.includes(+s) ? 'danger' : 'warn'}"></i><b>${esc(zname(+s))}</b> — ${esc(r)}</li>`).join('');
    $('protoChecklist').innerHTML = reasons + v.checklist.map((c) => `<li><button class="chk" data-check="${c.id}" aria-pressed="${c.done}">${c.done ? svg('check') : '<span class="box"></span>'}${esc(c.text)}${c.mandatory ? '<em>required for sign-off</em>' : ''}</button></li>`).join('');
  }
  const w = $('phoneIframe').contentWindow; if (w && S().session) try { w.postMessage({ type: 'sweep-protocol', manifest_sha256: S().session.manifest_sha256, view: v }, location.origin); } catch { /* not loaded */ }
  updateRoute(why || 'protocol');
}
V.renderProtocol = renderProtocol; V.setProtocol = setProtocol; V.toggleCheck = toggleCheck; V.applyCalm = applyCalm;

buildUi(); buildCalm(); V.built = true;                // DOM exists already (module scripts run after parsing); app.js boot is still running
(async function boot() {
  for (let i = 0; i < 400 && !(W() && W().ready); i++) await sleep(50);
  if (S().manifest) { V.renderDemos(S().manifest); fillPreview(); applyCalm(CALM_SITES.has(S().manifest.site_id)); renderProtocol(S().session.protocol || null, 'select'); refreshTriage().catch(() => {}); openInspector(document.body.classList.contains('calm')); }
  V.ready = true;
})();
Object.assign(V, { nextStep, runAct, updateRoute, refreshInspector, refreshTriage, compare, setOs, setPhase, spoofFrame, toggleListen });
