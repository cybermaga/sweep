// SWEEP console controller. Facts on screen come only from saved server results.
import { SweepScene, setTimeScale } from '/static/scene.js';
import { ConsoleAudio } from '/static/audio.js';
import qrcode from '/vendor/qrcode.mjs';
import { VoxGate } from '/static/vox.js';


const $ = (id) => document.getElementById(id);
const PRESET_DEMOS = {
  'campus-12': [
    ['Full radio exchange', 'B2 east and west restrooms checked. Both empty… Correction: east only. West was locked.'],
    ['Both restrooms empty', 'B2 east and west restrooms checked. Both empty.'],
    ['Correction · west locked', 'Correction: east only. West was locked.'],
    ['Casualty · laundry', "Someone's on the floor in the archive… Correction: not archive, next door in the laundry room, conscious and breathing!"],
  ],
  'a320-mro-12': [
    ['Full walkaround exchange', 'Left and right engine cowlings checked. Both clear… Correction: left only. Right cowling was locked.'],
    ['Both cowlings clear', 'Left and right engine cowlings checked. Both clear.'],
    ['Correction · right locked', 'Correction: left only. Right cowling was locked.'],
    ['Casualty · nose gear', "Technician down in the aft cargo hold… Correction: not aft cargo, it's the nose gear bay, injured but breathing!"],
  ],
  'power-block-26': [
    ['Full shift exchange', 'East and west transformer bays checked. Both clear… Correction: east only. West transformer was locked.'],
    ['Both transformers clear', 'East and west transformer bays checked. Both clear.'],
    ['Correction · west locked', 'Correction: east only. West transformer was locked.'],
    ['Casualty · cable vault', "Worker collapsed in the battery bank… Correction: not battery bank, the cable vault, unconscious but breathing!"],
  ],
};
const QUESTIONS = {
  'campus-12': 'After every evacuation, someone radios "All clear." Who checked the restrooms on B2?',
  'a320-mro-12': 'Before pushback, ground crew radios "Walkaround complete." Who checked the right engine cowling?',
  'power-block-26': 'Before energizing 110kV, shift crew radios "Vault clear." Who checked the west transformer bay?',
  'delta-campus-12': '300 people, smoke on Floor 1. Which exit is still safe for someone in the Earth Room?',
};
const GENERIC_QUESTION = 'Someone radios "All clear." Which zones did nobody actually report?';
const PAIRS = { east: 'west', west: 'east', left: 'right', right: 'left', port: 'starboard', starboard: 'port', north: 'south', south: 'north' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'r' + Date.now() + Math.random().toString(16).slice(2));
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } } };

const S = { session: null, manifest: null, states: {}, engine: 'qwen', busy: false, health: {}, frozen: null, selected: null, lastResult: null, director: true, conf: {}, lastChanged: null, topo: null };
window.__sweep = { ready: false, togglePhone: (f) => togglePhone(f), deliverToPhone: () => deliverToPhone(), beam: () => beamSnapshot(), sendSnapshot: () => sendSnapshot(), lockVisible: (s) => scene.lockVisible(s), unoccluded: (s) => scene.unoccluded(s), pipeline: () => scene.pipeline(), modelFill: () => scene.modelFill(), lockLabelClear: (x, d) => scene.lockLabelClear(x, d), focusZone: (slot, zoom = 3.6) => macro(slot, zoom), setTechHud: (on) => setTechHud(on), setLang: (l) => setLang(l), openManual: (o) => openManual(o), detailState: () => scene.detailState(), runStep: (n) => runStep(n), runGuidedDemo: () => runGuidedDemo(), setGuide: (o) => setGuide(o), resetView: (d) => scene.resetView(d ?? 700), cameraZoom: () => scene.camera.zoom, archStats: () => scene.archStats(), doorState: (x) => scene.doorState(x), topologyStats: () => scene.topologyStats(), fanAngle: (x) => scene.fanAngle(x), setCutaway: (d) => setCutaway(d), glowCount: () => scene.glowCount(), busy: () => S.busy, S, setTimeScale, zoneHeight: (s) => scene.zoneHeight(s), zoneScreen: (s) => scene.zoneScreen(s), zoneWallBounds: (s) => scene.zoneWallBounds(s), openZone: (s) => openZone(s), openStack: (o) => openStack(o), signoff: (reason) => declareAllClear(reason ?? null), switchPreset: (p) => switchPreset(p), setEngine: (e) => setEngine(e), sendSnapshot: () => sendSnapshot(), get scene() { return scene; }, get audio() { return audio; }, api: (...a) => api(...a), status: (...a) => status(...a), subtitle: (...a) => subtitle(...a), submitReport: (t, src) => submitReport(t, src || 'demo'), loadStateQuiet: () => loadStateQuiet(), waitPhone: () => waitPhone(), importSampleId: (id) => importSampleId(id), playFrames: (f) => playFrames(f), judgeTrap: () => judgeTrap(), rescueState: (x) => scene.rescueState(x), importSample: () => importSample(), setVox: (on) => setVox(on), attention: (x) => scene.attention(x), playbackDone: Promise.resolve() };

const vox = new VoxGate();
const audio = new ConsoleAudio({ onVu: (rms, dt) => {
  if (S.vox && dt) { const e = vox.feed(rms, dt); if (e === 'start' && !audio.recording && !S.busy) micStart({ vox: true }); else if (e === 'stop' && audio.recording) micStop(); }
  $('vu').firstElementChild.style.width = Math.min(100, rms * 400) + '%';
  const bars = $('eq').children; for (let i = 0; i < bars.length; i++) bars[i].style.height = Math.max(3, Math.min(16, rms * 220 * (0.6 + ((i * 37) % 5) / 5))) + 'px';
} });
const scene = new SweepScene($('scene'), $('overlay'), $('callouts'), { onZoneClick: (slot) => openZone(slot) });

// ------------------------------------------------------------ api
async function api(path, opts = {}) {
  const r = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  let body = null; try { body = await r.json(); } catch { /* non-json */ }
  if (!r.ok) { const e = new Error((body && body.error) || `HTTP ${r.status}`); e.status = r.status; throw e; }
  return body;
}
function status(msg, cls = '') { const el = $('statusLine'); el.textContent = msg; el.className = cls; if ((cls === 'err' || cls === 'warn') && !S.tech) subtitle(msg, 'warn'); }
/** Large plain-language subtitle above the dock (the human channel; #statusLine is the technical one). */
function subtitle(msg, cls = '') { const el = $('liveSubtitle'); el.textContent = msg; el.className = cls; el.hidden = !msg; }

// ------------------------------------------------------------ sessions / venues
async function loadState(uuidArg) {
  let st;
  try { st = await api('/api/state' + (uuidArg ? `?session_uuid=${encodeURIComponent(uuidArg)}` : '')); }
  catch (e) { if (e.status === 404) st = await api('/api/state'); else throw e; }
  S.session = st; S.manifest = st.manifest; S.states = Object.fromEntries(st.zones_state.map((z) => [z.slot, { inspection_status: z.inspection_status, door_access: z.door_access }]));
  store.set('sweep.session_uuid', st.session_uuid);
  const map = JSON.parse(store.get('sweep.venue_sessions') || '{}'); map[st.manifest.site_id] = st.session_uuid; store.set('sweep.venue_sessions', JSON.stringify(map));
  scene.load(st.manifest, S.states); scene.setCallout(null); hideZone();
  renderHeader(); renderDemos(); restoreCallout(st); applyTopo(st);
  if (window.__v4 && window.__v4.onState) window.__v4.onState(st, 'load');
}

function applyTopo(st) {
  S.conf = st.confidence || {}; S.topo = st.topology || null; scene.setTopology(S.topo); renderNext(S.topo);
}
function renderNext(topo) {
  const el = $('nextSweep'); const n = topo && topo.next_optimal_slot;
  if (n == null || !S.manifest.zones[n]) { el.hidden = true; return; }
  const sealed = topo.next_score != null ? Math.round(topo.next_score - 1) : 0;
  el.hidden = false; el.textContent = `NEXT OPTIMAL SWEEP · ${S.manifest.zones[n].name.toUpperCase()}${sealed ? ` · seals ${sealed} confirmed zone${sealed > 1 ? 's' : ''}` : ''}`;
}
function restoreCallout(st) {
  const fr = st.last_frame; if (!fr) return;
  const pin = fr.changes.find((c) => c.after.inspection_status === 'PERSON_INSIDE' && st.zones_state[c.slot].inspection_status === 'PERSON_INSIDE');
  const rev = fr.changes.find((c) => REVOKE_REASONS.includes(c.reason));
  if (pin) scene.setCallout(pin.slot, personHtml(pin)); else if (rev) scene.setCallout(rev.slot, revokeHtml(rev));
}

function renderHeader() {
  const n = Object.values(S.states).filter((s) => s.inspection_status === 'NO_REPORT').length;
  $('noReportNum').textContent = String(n);
  const ready = Object.values(S.states).every((x) => x.inspection_status === 'REPORTED_CLEAR' && x.door_access !== 'LOCKED');
  $('signoffBtn').dataset.ready = String(ready);
  document.querySelectorAll('.tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.preset === S.manifest.site_id)));
  safeFill($('venueName'), `${esc(S.manifest.name)} · ${S.manifest.zones.length} zones<span class="hash"> · ${esc(S.session.site_hash)}</span>`);
  renderGuideText();
  $('question').textContent = QUESTIONS[S.manifest.site_id] || GENERIC_QUESTION;
  $('revLine').textContent = `session ${S.session.session_id} · revision r${S.session.revision} · seq ${S.session.revision_seq}`;
}

async function switchPreset(preset) {
  resetGuide();
  if (S.busy) return status('Busy: wait for the current report to finish.', 'warn');
  const map = JSON.parse(store.get('sweep.venue_sessions') || '{}');
  if (map[preset]) { try { await loadState(map[preset]); syncPhoneVenue(); status(`Venue: ${S.manifest.name} (resumed session ${S.session.session_id}).`); return; } catch { /* create new */ } }
  const s = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ preset }) });
  await loadState(s.session_uuid); syncPhoneVenue(); status(`Venue: ${S.manifest.name} · new session ${s.session_id} · ${s.no_report} NO REPORT.`);
}

async function newRehearsal() {
  resetGuide();
  if (S.busy) return;
  const body = S.session.origin === 'preset' ? { preset: S.manifest.site_id } : { manifest: S.manifest };
  const s = await api('/api/sessions', { method: 'POST', body: JSON.stringify(body) });
  await loadState(s.session_uuid); status(`New rehearsal · session ${s.session_id} · ${s.no_report} NO REPORT. Previous history kept in chDB.`, 'ok');
}

async function loadVenueFile(file) {
  let raw; try { raw = JSON.parse(await file.text()); } catch { return status('Load venue JSON: not valid JSON. Active session kept.', 'err'); }
  try { const s = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ manifest: raw }) }); await loadState(s.session_uuid); status(`Imported ${S.manifest.name}: ${s.zones} zones, ${s.no_report} NO REPORT.`, 'ok'); }
  catch (e) { status(`Import rejected — ${e.message}. Active session kept.`, 'err'); }
}

// ------------------------------------------------------------ demos
function genericDemos(m) {
  const zs = m.zones; const words = (n) => n.toLowerCase().split(/\s+/);
  let pair = null;
  for (const a of zs) for (const b of zs) {
    if (pair || a.slot >= b.slot || a.floor !== b.floor) continue;
    const wa = words(a.name), wb = words(b.name);
    if (wa.length === wb.length && wa.length > 1 && PAIRS[wa[0]] === wb[0] && wa.slice(1).join(' ') === wb.slice(1).join(' ')) pair = [a, b, wa[0], wb[0], wa.slice(1).join(' ')];
  }
  const rest = zs.filter((z) => !pair || (z.slot !== pair[0].slot && z.slot !== pair[1].slot));
  const ref = (z) => (z.aliases[0] || z.name);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  let full, both, corr;
  if (pair) {
    const [, , da, db, head] = pair;
    const headPl = head.endsWith('s') ? head : head + 's';
    both = `${cap(da)} and ${db} ${headPl} checked. Both clear.`;
    corr = `Correction: ${da} only. ${cap(db)} ${head} was locked.`;
    full = `${cap(da)} and ${db} ${headPl} checked. Both clear… ${corr}`;
  } else {
    const [a, b] = zs; both = `${cap(ref(a))} and ${ref(b)} checked. Both clear.`;
    corr = `Correction: ${ref(a)} only. ${cap(ref(b))} was locked.`; full = `${both.slice(0, -1)}… ${corr}`;
  }
  const [x, y] = rest;
  return [['Full radio exchange', full], ['Both clear', both], ['Correction · locked', corr], [`${cap(ref(x))} & ${ref(y)}`, `${cap(ref(x))} checked and clear. ${cap(ref(y))} was locked.`]];
}

// short whole labels for the dock (full label + phrase stay in the tooltip)
const SHORT = {
  'campus-12': ['Full exchange', 'Both empty', 'West locked', '🚨 Casualty'],
  'a320-mro-12': ['Full walkaround', 'Both clear', 'Right locked', '🚨 Casualty'],
  'power-block-26': ['Full shift', 'Both clear', 'West locked', '🚨 Casualty'],
};
const shortLabel = (label, i) => (SHORT[S.manifest.site_id] || [])[i] || label.replace(/^Correction · /, '').split(/\s+/).slice(0, 2).join(' ');
function renderDemos() {
  if (window.__v4 && window.__v4.renderDemos && window.__v4.renderDemos(S.manifest)) return;   // Round 11: Delta Campus 5-act dock
  const demos = PRESET_DEMOS[S.manifest.site_id] || genericDemos(S.manifest);
  const box = $('demoButtons'); box.replaceChildren();
  demos.forEach(([label, text], i) => {
    const b = document.createElement('button'); b.className = 'demo' + (i === 0 ? ' primary' : ''); b.title = `${i + 1} · ${label} — “${text}”`;
    b.setAttribute('aria-label', `${i + 1}. ${label}`);
    const n = document.createElement('span'); n.className = 'n'; n.textContent = String(i + 1);
    const t = document.createElement('span'); t.className = 't'; t.textContent = label;
    const sh = document.createElement('span'); sh.className = 's'; sh.textContent = shortLabel(label, i);
    b.append(n, t, sh);
    b.dataset.demo = String(i);
    b.addEventListener('click', () => submitReport(text, 'demo')); box.appendChild(b);
  });
}

// ------------------------------------------------------------ reports
function revokeLabel(slot) {
  const z = S.manifest.zones[slot]; const fl = S.manifest.floors.find((f) => f.id === z.floor);
  const w = z.name.toLowerCase().split(/\s+/); const dir = w.find((x) => PAIRS[x]);
  const twin = dir && S.manifest.zones.some((o) => o.slot !== slot && o.floor === z.floor && o.name.toLowerCase().replace(PAIRS[dir], dir) === z.name.toLowerCase());
  if (twin && /\d/.test(fl.id) && fl.id.length <= 4) return `${fl.id} ${dir.toUpperCase()}`;
  return z.name.toUpperCase();
}
const REVOKE_REASONS = ['REVOKED_LOCKED', 'REVOKED', 'CROSS_STEWARD_CONFLICT'];
function personHtml(ch) { return `<span class="rescueCall">🚨 PERSON INSIDE · ${esc(S.manifest.zones[ch.slot].name.toUpperCase())}</span> <span class="cl2">“${esc(ch.quote)}”</span>`; }
const CONDITION_WORDS = ['unconscious', 'conscious', 'breathing', 'not breathing', 'trapped', 'injured', 'bleeding', 'smoke', 'collapsed', 'unresponsive', 'wounded', 'hurt'];
/** Condition words that literally appear in the verbatim quote (no inference). */
function conditionOf(quote) {
  const q = ' ' + quote.toLowerCase().replace(/[^a-z' ]/g, ' ') + ' ';
  const hits = CONDITION_WORDS.filter((w) => q.includes(' ' + w + ' '));
  return hits.filter((w) => !hits.some((o) => o !== w && o.includes(w)));
}
function revokeHtml(ch) {
  const locked = ch.after.door_access === 'LOCKED';
  const what = locked ? 'Door was locked' : 'Not confirmed';
  if (ch.conflict) return `${esc(revokeLabel(ch.slot))}: Clear from ${esc(ch.conflict.first)} → <b>${esc(ch.conflict.second)}: ${what}</b>`;
  return `${esc(revokeLabel(ch.slot))}: <span class="cl2">Reported clear first → <b>Corrected: ${what}</b></span>`;
}
/** Plain-language outcome of a saved report for the live subtitle. */
function humanOutcome(res) {
  const last = res.frames[res.frames.length - 1];
  const pin = last.zones.filter((z) => z.inspection_status === 'PERSON_INSIDE' && res.frames.some((f) => f.changes.some((c) => c.slot === z.slot && c.after.inspection_status === 'PERSON_INSIDE')));
  if (pin.length) return [`🚨 PERSON INSIDE: ${pin.map((z) => S.manifest.zones[z.slot].name.toUpperCase()).join(', ')} — rescue needed`, 'rescue'];
  const rev = []; let cleared = 0;
  for (const fr of res.frames) for (const c of fr.changes) {
    if (JSON.stringify(c.before) === JSON.stringify(c.after)) continue;
    if (REVOKE_REASONS.includes(c.reason)) rev.push(c);
    else if (c.after.inspection_status === 'REPORTED_CLEAR') cleared++;
  }
  const finalRev = rev.filter((c) => !res.frames[res.frames.length - 1].changes.some((x) => x.slot === c.slot && x.after.inspection_status === 'REPORTED_CLEAR'));
  if (finalRev.length) {
    const c = finalRev[0]; const n = S.manifest.zones[c.slot].name;
    return [`⚠ Correction caught: ${n} revoked → ${c.after.door_access === 'LOCKED' ? 'Door Locked (Not Entered)' : 'Not confirmed'}${c.conflict ? ' (' + c.conflict.label + ')' : ''}`, 'warn'];
  }
  const locked = res.frames.flatMap((f) => f.changes).filter((c) => c.after.door_access === 'LOCKED' && c.before.door_access !== 'LOCKED').length;
  const parts = [];
  if (cleared) parts.push(`✓ ${cleared} room${cleared > 1 ? 's' : ''} marked Clear`);
  if (locked) parts.push(`🔒 ${locked} locked`);
  return [`${parts.join(' · ') || '✓ Report saved'} (${res.no_report} blind spot${res.no_report === 1 ? '' : 's'} left)`, 'ok'];
}
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

async function submitReport(text, source, reportId = uuid(), sessionAtStart = null) {
  if (S.busy) return status('Busy: previous report still playing.', 'warn');
  const sess = sessionAtStart || S.session.session_uuid;
  if (sess !== S.session.session_uuid) return status('Venue changed during recording — report discarded, nothing published.', 'warn');
  S.busy = true; let done; window.__sweep.playbackDone = new Promise((r) => (done = r));
  const eng = S.engine;
  status(`${eng === 'qwen' ? 'Qwen3.5-4B' : 'Rules/Regex'} reading: “${text}”`);
  subtitle(`🎙 Radio: “${text}”`, 'radio');
  try {
    const res = await api('/api/reports', { method: 'POST', body: JSON.stringify({ session_uuid: sess, report_id: reportId, source, engine: eng, transcript: text }) });
    S.lastResult = res;
    if (window.__v4 && window.__v4.onResult) window.__v4.onResult(res, text);
    if (sess !== S.session.session_uuid) { status('Venue changed — result kept in its own session only.', 'warn'); return; }
    if (res.outcome === 'NEEDS_REVIEW') { status(`Needs clarification (${engineName(res.engine)}): ${res.issue}. Map unchanged.`, 'warn'); subtitle('? Unclear report — asking the guard to repeat. Map unchanged.', 'warn'); return res; }
    if (res.outcome === 'NO_CHANGE') { status(`No change (${engineName(res.engine)}): ${res.issue}. Map unchanged.`, 'warn'); subtitle(/^general/.test(res.issue || '') ? 'No change: general “all clear” is not accepted — name the rooms checked' : '– No specific room named — map unchanged.', 'warn'); return res; }
    await playFrames(res.frames);
    await loadStateQuiet();
    status(`${res.duplicate ? 'Duplicate (already saved) · ' : ''}Saved r${res.latest_revision} · ${engineName(res.engine)} · ${res.summary_text}`, 'ok');
    subtitle(...humanOutcome(res));
    if (res.tts_url && !res.duplicate) briefing(res);
    return res;
  } catch (e) {
    status(`Report failed: ${e.message}`, 'err');
  } finally { S.busy = false; done(); }
}
const engineName = (e) => (e === 'qwen' ? 'Qwen3.5-4B' : 'Rules/Regex');

async function loadStateQuiet() {
  const st = await api(`/api/state?session_uuid=${encodeURIComponent(S.session.session_uuid)}`);
  S.session = st; S.states = Object.fromEntries(st.zones_state.map((z) => [z.slot, { inspection_status: z.inspection_status, door_access: z.door_access }]));
  renderHeader(); applyTopo(st); if (S.selected != null) openZone(S.selected);
  if (window.__v4 && window.__v4.onState) window.__v4.onState(st, 'update');
}

async function playFrames(frames) {
  const last = frames[frames.length - 1];
  let directed = false;
  for (let i = 0; i < frames.length; i++) {
    const fr = frames[i];
    if (frames.length > 1) { $('playback').hidden = false; $('playback').textContent = `Report playback · r${fr.revision} of r${last.revision}`; }
    const pin = fr.changes.find((c) => c.after.inspection_status === 'PERSON_INSIDE' && c.before.inspection_status !== 'PERSON_INSIDE');
    const rev = pin || fr.changes.find((c) => REVOKE_REASONS.includes(c.reason) && JSON.stringify(c.before) !== JSON.stringify(c.after));
    const moved = fr.changes.filter((c) => JSON.stringify(c.before) !== JSON.stringify(c.after)).map((c) => c.slot);
    if (moved.length) S.lastChanged = (rev ? rev.slot : moved[moved.length - 1]);
    for (const c of fr.changes) if (c.confidence) S.conf[String(c.slot)] = c.confidence;
    if (!rev) scene.setCallout(null);
    if (S.director && moved.length) {      // Director: dolly in on confirmation, whip-pan + macro on revocation
      directed = true;
      if (rev) await scene.focusZone(rev.slot, 3.6, 420, { whip: true });
      else await scene.focusZone(moved, 2.75, 900);
    }
    await scene.applyFrame(fr, { animate: true });
    if (fr.topology) { S.topo = fr.topology; scene.setTopology(fr.topology); renderNext(fr.topology); }
    for (const z of fr.zones) S.states[z.slot] = { inspection_status: z.inspection_status, door_access: z.door_access };
    $('revLine').textContent = `session ${fr.session_id} · revision r${fr.revision} · seq ${fr.revision_seq}`;
    $('noReportNum').textContent = String(fr.no_report); $('noReportNum').classList.add('tick'); setTimeout(() => $('noReportNum').classList.remove('tick'), 700);
    if (rev) scene.setCallout(rev.slot, pin ? personHtml(pin) : revokeHtml(rev));   // one label: the 45° callout at the room
    if (i < frames.length - 1) await sleep(1300);   // hold intermediate frame ≥1.2 s after growth
  }
  if (directed) { await sleep(900); await scene.resetView(900); }   // back to the 1.0× reference frame before idle
  setTimeout(() => { $('playback').hidden = true; }, 1500);
}

// ------------------------------------------------------------ cinema: macro lock, cutaway, viewfinder
async function macro(slot, zoom = 3.6) {
  if (slot == null) slot = S.selected ?? S.lastChanged ?? 0;
  await scene.focusZone(slot, zoom, 900);
  return scene.camera.zoom;
}
const CUTS = [1, 0.55, 0];
function setCutaway(d) { scene.setCutaway(d); $('cutawayBtn').textContent = `✂ Cutaway ${Math.round(d * 100)}%`; return d; }
scene.onView = ({ zoom, slot }) => {
  const on = zoom > 1.25 && S.tech; const hud = $('cinemaHud');
  if (hud.hidden === on) hud.hidden = !on;
  if (!on) return;
  const c = slot != null ? S.conf[String(slot)] : null;
  const lp = c && c.min_prob != null ? c.min_prob.toFixed(3) : (S.engine === 'rules' ? 'n/a · Rules' : '—');
  const name = slot != null && S.manifest.zones[slot] ? ' · ' + S.manifest.zones[slot].name.toUpperCase() : '';
  const txt = `CAM 02 · MACRO LOCK · ${zoom.toFixed(1)}× DOLLY · LOGPROB ${lp}${name}`;
  if ($('cinemaLine').textContent !== txt) $('cinemaLine').textContent = txt;
};

async function briefing(res) {
  for (let i = 0; i < 60; i++) {
    const r = await fetch(SweepDOM.apiPath(res.tts_url), { redirect: 'error', credentials: 'same-origin' });   // this Mac's own /api/ only
    if (r.status === 202) { await sleep(Number(r.headers.get('Retry-After') || 1) * 500); continue; }
    if (r.status !== 200) { const b = await r.json().catch(() => ({})); status(`Briefing unavailable: ${b.error || r.status} (journal unaffected).`, 'warn'); return; }
    const buf = await r.arrayBuffer();
    while (S.busy || audio.recording) await sleep(150);
    try { await audio.playWav(buf); } catch { offerReplay(buf); }
    return;
  }
}
function offerReplay(buf) {
  let b = document.querySelector('.enableAudio');
  if (!b) { b = document.createElement('button'); b.className = 'pbtn enableAudio'; $('statusLine').after(b); }
  b.textContent = 'Enable audio / Replay briefing';
  b.onclick = async () => { b.remove(); await audio.playWav(buf); };
}

// ------------------------------------------------------------ zone panel
async function openZone(slot) {
  S.selected = slot; scene.select(slot);
  const panel = $('zonePanel'); panel.hidden = false;
  const sp = scene.zoneScreen(slot); const W = $('sceneWrap').clientWidth;
  panel.classList.toggle('left', sp && sp.x > W * 0.55);
  updateGuide();
  let h; try { h = await api(`/api/zones/${slot}/history?session_uuid=${encodeURIComponent(S.session.session_uuid)}`); }
  catch (e) { $('zoneBody').textContent = `History unavailable: ${e.message}`; return; }
  const last = h.entries[h.entries.length - 1];
  const body = $('zoneBody'); body.replaceChildren();
  const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; };
  body.append(el('div', 'zpName', h.name), el('div', 'zpFloor', `${h.floor} · slot ${h.slot} · revision r${h.revision}`));
  const ax = el('div', 'axes');
  ax.append(el('span', 'k', 'inspection_status'), el('span', 'v ' + h.inspection_status, h.inspection_status), el('span', 'k', 'door_access'), el('span', 'v ' + h.door_access, h.door_access));
  body.append(ax);
  const extra = el('div', 'axes');
  if (h.confidence && h.confidence.min_prob != null) extra.append(el('span', 'k', 'logprob (Qwen)'), el('span', 'v', `min ${h.confidence.min_prob.toFixed(3)} · mean ${h.confidence.mean_prob.toFixed(3)} · margin ${h.confidence.min_margin ?? '—'}`));
  if (h.clearance_stability != null) extra.append(el('span', 'k', 'clearance stability'), el('span', 'v', `${Math.round(h.clearance_stability * 100)}%${h.clearance_stability < 1 ? ' · open contour' : ' · sealed'}`));
  if (h.next_optimal_slot != null && S.manifest.zones[h.next_optimal_slot]) extra.append(el('span', 'k', 'next optimal sweep'), el('span', 'v', S.manifest.zones[h.next_optimal_slot].name));
  if (extra.childNodes.length) body.append(extra);
  if (h.inspection_status === 'PERSON_INSIDE') {
    const found = h.entries.slice().reverse().find((e) => e.after.inspection_status === 'PERSON_INSIDE' && e.before.inspection_status !== 'PERSON_INSIDE') || last;
    const card = el('div', 'casCard'); card.id = 'casualtyCard';
    card.append(el('h4', null, '🚨 CASUALTY / RESCUE CARD'));
    const dl = el('dl');
    const row = (k, v) => dl.append(el('dt', null, k), el('dd', null, v));
    const cond = conditionOf(last.quote);
    row('Location', `${h.name} · ${h.floor}`); row('Door', h.door_access === 'UNKNOWN' ? 'UNKNOWN (not stated)' : h.door_access);
    row('Condition', cond.length ? cond.join(' · ') : 'not stated in the quote'); row('Detected', `${found.created_at.slice(11, 19)} UTC · r${found.revision}`);
    row('Callsign', found.callsign || '— (no callsign on this report)');
    card.append(dl, el('div', 'q', `“${last.quote}” — verbatim, ClickHouse chDB`));
    body.insertBefore(card, body.children[2] || null);
  }
  if (!h.entries.length) { body.append(el('div', 'empty', 'No report received')); return; }
  body.append(el('div', 'muted', 'Latest verbatim quote'), el('div', 'quote', `“${last.quote}”`));
  const ul = el('ul', 'hist');
  for (const e of h.entries.slice().reverse()) {
    const li = el('li');
    li.append(el('div', 'meta', `r${e.revision} · ${e.reason}${e.conflict ? ' · ' + e.conflict.label : ''}${e.callsign ? ' · ' + e.callsign : ''} · ${e.source} · ${engineName(e.engine)} · ${e.created_at.slice(11, 19)} UTC · [${e.start_cp}:${e.end_cp}]`));
    li.append(el('div', null, `${e.before.inspection_status}/${e.before.door_access} → ${e.after.inspection_status}/${e.after.door_access}`));
    li.append(el('div', 'quote', `“${e.quote}”`));
    ul.append(li);
  }
  body.append(el('div', 'muted', `History (${h.entries.length} accepted records, read from chDB)`), ul);
}
function hideZone() { $('zonePanel').hidden = true; S.selected = null; scene.select(null); updateGuide(); }

// ------------------------------------------------------------ snapshot send (Side 1 -> 33 bytes -> Side 2)
async function sendSnapshot() {
  const snap = await api(`/api/snapshot?session_uuid=${encodeURIComponent(S.session.session_uuid)}`);
  S.frozen = snap;  // frozen at the moment of Send
  window.__sweep.lastPayload = snap.payload;
  const qr = qrcode(0, 'M'); qr.addData(snap.payload, 'Byte'); qr.make();
  safeFill($('qrBox'), qr.createSvgTag({ cellSize: 6, margin: 24, scalable: true, alt: 'SWEEP snapshot ' + snap.payload }));
  $('payloadText').textContent = snap.payload;
  $('pkCode').textContent = snap.payload; const pkl = document.querySelector('#packetStrip .pk-label'); if (pkl) pkl.textContent = 'PACKET · 33 BYTES · 44 CHARS';
  for (const id of ['beamBtn', 'deliverBtn', 'qrToggle']) $(id).disabled = false;
  $('sendMeta').textContent = `r${snap.revision} · session ${snap.session_id} · seq ${snap.revision_seq} · ${snap.no_report} NO REPORT`;
  const url = S.health.receiver_url;
  safeFill($('receiverLink'), url ? `Physical iPhone: <span>${esc(url)}</span> · trust run/tls/sweep-ca.cer first (AirDrop → Settings → Profile Downloaded → Install → General → About → Certificate Trust Settings).` : 'iPhone pairing needs Wi-Fi (no en0 IPv4).');
  togglePhone(true);
  status(`Snapshot r${snap.revision} frozen · 33 bytes · 44 chars — press 🔊 Beam Sound Snapshot.`, 'ok');
}
async function playPacket() {
  if (!S.frozen) return;
  $('playPacket').disabled = true; $('sendStatus').textContent = 'Transmitting AUDIBLE_FAST…';
  try { const r = await audio.playPacket(S.frozen.payload); $('sendStatus').textContent = `Sent ${r.samples} samples · ${r.seconds.toFixed(2)} s · 48 kHz`; }
  catch (e) { $('sendStatus').textContent = e.message === 'autoplay-blocked' ? 'Audio blocked by browser: press Play packet.' : `Sound failed: ${e.message}`; }
  finally { $('playPacket').disabled = false; }
}

// ------------------------------------------------------------ Side 2 phone (split-screen demo)
function fitPhone() {
  const scr = $('phoneScreen'); const ifr = $('phoneIframe'); if ($('phonePanel').hidden) return;
  const W = scr.clientWidth, H = scr.clientHeight - 34; const logical = 375; const k = W / logical;   // 34 px status-bar safe area
  ifr.style.width = logical + 'px'; ifr.style.height = Math.ceil(H / k) + 'px'; ifr.style.transform = `scale(${k})`;
}
function togglePhone(force) {
  const open = force ?? $('phonePanel').hidden;
  $('phonePanel').hidden = !open; $('phoneBtn').setAttribute('aria-pressed', String(open));
  if (open && !$('phoneIframe').src) { $('phoneIframe').src = '/phone/receive?ui=legacy'; $('phoneIframe').addEventListener('load', () => setTimeout(syncPhoneVenue, 400), { once: true }); }
  if (open) (async () => { for (let i = 0; i < 100 && !phoneReady(); i++) await sleep(100); syncPhoneVenue(); })();
  requestAnimationFrame(() => { fitPhone(); scene.resize(); });
}
// Side 2 opens on the same venue plan (no snapshot yet): the field phone knows the plan, not the state
function syncPhoneVenue() {
  const w = $('phoneIframe').contentWindow; if (!w || !S.session) return;
  try { w.postMessage({ type: 'sweep-venue', manifest_sha256: S.session.manifest_sha256 }, location.origin); } catch { /* not loaded yet */ }
}
function phoneReady() { const w = $('phoneIframe').contentWindow; return !!(w && w.__receiver && w.__receiver.ready); }
async function waitPhone() { togglePhone(true); for (let i = 0; i < 100 && !phoneReady(); i++) await sleep(100); return phoneReady(); }
async function deliverToPhone(source = 'local check') {
  if (!S.frozen) return;
  await waitPhone();
  $('phoneIframe').contentWindow.postMessage({ type: 'sweep-payload', payload: S.frozen.payload, source }, location.origin);
  if (source === 'local check') status(`Delivered r${S.frozen.revision} (44 chars) to Side 2 silently — local check, not an acoustic transfer.`, 'ok');
}
function beamPath(phase) {
  let d = ''; for (let x = 0; x <= 200; x += 4) { const y = 20 + Math.sin(x / 9 + phase) * 11 * Math.sin((x / 200) * Math.PI); d += (x ? 'L' : 'M') + x + ' ' + y.toFixed(1); }
  return d;
}
async function beamSnapshot() {
  if (!S.frozen) await sendSnapshot();
  await waitPhone();
  const beam = $('beam'); beam.hidden = false; $('beamBtn').disabled = true;
  let ph = 0; const iv = setInterval(() => { ph += 0.5; $('beamWave').setAttribute('d', beamPath(ph)); }, 60);
  status(`Beaming r${S.frozen.revision} · 44 chars · AUDIBLE_FAST 3.37 s from the Mac speaker…`);
  subtitle('📡 Beaming 44 characters as a 3.4 s sound → offline phone (Airplane Mode)', 'radio'); $('beam').querySelector('span').textContent = '44 chars · 3.37 s';
  let sound = 'sound played';
  try { await audio.playPacket(S.frozen.payload); } catch (e) { sound = e.message === 'autoplay-blocked' ? 'audio blocked' : 'sound failed'; await sleep(1200); }
  clearInterval(iv); beam.hidden = true; $('beamBtn').disabled = false;
  await deliverToPhone(`on-screen beam (${sound})`);
  status(`Side 2 synced r${S.frozen.revision}: ${sound}; on one screen the code is handed over directly — a physical iPhone decodes the same sound or Data-QR.`, sound === 'sound played' ? 'ok' : 'warn');
  const pins = Object.entries(S.states).filter(([, x]) => x.inspection_status === 'PERSON_INSIDE').map(([k]) => S.manifest.zones[k].name.toUpperCase());
  if (pins.length) subtitle(`🚨 Offline phone updated: PERSON INSIDE · ${pins.join(', ')} · ${S.frozen.no_report} blind spot${S.frozen.no_report === 1 ? '' : 's'} left`, 'rescue');
  else subtitle(`✓ Offline phone updated: ${S.frozen.no_report} blind spot${S.frozen.no_report === 1 ? '' : 's'} left, locked rooms flagged`, 'ok');
}

// ------------------------------------------------------------ microphone (PTT)
let recSession = null, recId = null;
async function micStart({ vox: viaVox = false } = {}) {
  if (S.busy) return status('Busy: wait for playback.', 'warn');
  try {
    if (!audio.stream) { const r = await audio.openMic($('micSelect').value || null); fillMics(r.usable, r.device); }
    recSession = S.session.session_uuid; recId = uuid(); audio.start({ preroll: viaVox });
    $('pttBtn').setAttribute('aria-pressed', 'true'); status(viaVox ? `📻 Auto-VOX: speech detected on ${audio.deviceLabel} — recording until 1.15 s of silence…` : `Recording from ${audio.deviceLabel}…`);
  } catch (e) { status(`Microphone unavailable: ${e.message}. Typed text and demo buttons still work.`, 'err'); }
}
async function micStop() {
  if (!audio.recording) return;
  const r = audio.stop(); $('pttBtn').setAttribute('aria-pressed', 'false');
  if (r.dur < 0.4 || r.rms < 0.002) return status(`No speech captured (${r.dur.toFixed(1)} s, rms ${r.rms.toFixed(4)}). Nothing sent.`, 'warn');
  status(`Transcribing ${r.dur.toFixed(1)} s with local Whisper…`);
  try {
    const t = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: r.wav });
    const j = await t.json(); if (!t.ok) throw new Error(j.error || t.status);
    if (j.silence || !j.transcript) return status('Silence — no recognised guess published.', 'warn');
    $('typedInput').value = j.transcript;
    await submitReport(j.transcript, 'mic', recId, recSession);
  } catch (e) { status(`Transcription failed: ${e.message}`, 'err'); }
}
function fillMics(usable, current) {
  const sel = $('micSelect'); sel.replaceChildren();
  for (const d of usable) { const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || 'microphone'; if (current && d.deviceId === current.deviceId) o.selected = true; sel.append(o); }
}

// ------------------------------------------------------------ health
async function pollHealth() {
  try {
    const h = await api('/api/health'); S.health = h;
    const box = $('health'); box.replaceChildren();
    for (const k of ['app', 'chDB', 'Qwen', 'Whisper', 'Phonon']) { const s = document.createElement('span'); s.className = h[k].state; s.textContent = k; s.title = h[k].detail; box.append(s); }
    if (S.engine === 'qwen' && h.Qwen.state !== 'ready' && !S.autoSwitched) {
      S.autoSwitched = true; setEngine('rules');
      status(`Qwen ${h.Qwen.state} (${h.Qwen.detail}) → switched to Rules/Regex. Visible to operator.`, 'warn');
    }
  } catch { $('health').textContent = 'console API unreachable'; }
}
function setEngine(e) { S.engine = e; store.set('sweep.engine.v3', e); document.querySelectorAll('#engineSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.engine === e))); if (S.session) renderHeader(); }


// ------------------------------------------------------------ partner stack: ClickHouse analytics, signed audit, ALL CLEAR interlock
const PT = {
  en: { anHead: 'Live incident analytics · ClickHouse chDB (embedded MergeTree, typed SQL)', partnerHead: 'Partner Architecture & Benchmark', benchHead: '📊 Benchmarks · Rules vs Base Qwen vs Distil Specialist',
    tiles: ['Coverage', 'Verified clear', 'Accepted reports', 'False clears prevented', 'Unsafe reports blocked', 'Qwen reports'], export: '⬇ Export Signed Audit JSON', sync: '☁ Sync to ClickHouse Cloud',
    cols: ['Partner', 'Node in SWEEP', 'Technology', 'Mode on this Mac'], bcols: ['Engine', 'Set', 'Dangerous false clears', 'Binding F1', 'Outcome acc.', 'Latency'],
    blocked: '⚠ Incomplete Sweep Warning', certified: 'CLEARANCE CERTIFIED', override: 'SIGNED OFF WITH EXCEPTIONS', unchecked: 'unchecked rooms (blind spots)', lockedL: 'Locked doors', unconfL: 'Unconfirmed', personL: 'PERSON INSIDE', next: 'Sweep next', noTl: 'No accepted reports yet in this session.',
    keep: 'Keep Sweep Open', overBtn: 'Override & Sign Off with Reason', reasonL: 'Reason for signing off with exceptions (required, at least 6 characters)', reasonPh: 'e.g. B2 West sealed for renovation, keyholder confirmed', warnIntro: 'The commander decides. SWEEP only makes the remaining risk visible:', overNote: 'Recorded as a separate signed OVERRIDE_WITH_EXCEPTIONS row in ClickHouse chDB — never as a clean clearance.' },
  ru: { anHead: 'Живая аналитика инцидента · ClickHouse chDB (встроенный MergeTree, типизированный SQL)', partnerHead: 'Архитектура партнёров и бенчмарк', benchHead: '📊 Бенчмарки · Rules vs базовая Qwen vs Distil Specialist',
    tiles: ['Покрытие', 'Проверено чисто', 'Принято докладов', 'Ложных «чисто» перехвачено', 'Опасных докладов заблокировано', 'Докладов Qwen'], export: '⬇ Скачать подписанный аудит JSON', sync: '☁ Синхронизировать в ClickHouse Cloud',
    cols: ['Партнёр', 'Узел SWEEP', 'Технология', 'Режим на этом Mac'], bcols: ['Движок', 'Набор', 'Опасные ложные «чисто»', 'Binding F1', 'Точность исхода', 'Задержка'],
    blocked: '⚠ Обход не завершён', certified: 'ОТБОЙ ПОДТВЕРЖДЁН', override: 'ОТБОЙ С ИСКЛЮЧЕНИЯМИ', unchecked: 'непроверенных комнат (слепых зон)', lockedL: 'Запертые двери', unconfL: 'Не подтверждено', personL: 'ЧЕЛОВЕК ВНУТРИ', next: 'Следующей проверить', noTl: 'В этой сессии ещё нет принятых докладов.',
    keep: 'Оставить обход открытым', overBtn: 'Подписать отбой с причиной', reasonL: 'Причина отбоя с исключениями (обязательно, не менее 6 символов)', reasonPh: 'например: B2 West опечатан на ремонт, ключник подтвердил', warnIntro: 'Решение принимает командир. SWEEP только делает оставшийся риск видимым:', overNote: 'Записывается отдельной подписанной строкой OVERRIDE_WITH_EXCEPTIONS в ClickHouse chDB — никогда как чистый отбой.' },
};
const pt = () => PT[S.lang] || PT.en;
const pct = (x) => `${(100 * x).toFixed(1)}%`;
async function openStack(open = true) {
  $('stackModal').hidden = !open; if (!open) return;
  const t = pt(); $('anHead').textContent = t.anHead; $('partnerHead').textContent = t.partnerHead; $('benchHead').textContent = t.benchHead;
  $('exportAudit').textContent = t.export; $('chSync').textContent = t.sync;
  const [a, st] = await Promise.all([api(`/api/analytics?session_uuid=${encodeURIComponent(S.session.session_uuid)}`), api('/api/stack')]);
  S.analytics = a; S.stack = st;
  const vals = [[`${a.coverage_pct}%`, ''], [`${a.verified_clear_pct}%`, 'g'], [a.accepted_reports, ''], [a.false_clears_prevented, 'a'], [a.unsafe_reports_blocked, 'r'], [a.qwen_reports, '']];
  safeFill($('anTiles'), vals.map(([v, c], i) => `<div class="tile ${c}"><b>${esc(v)}</b><span>${esc(t.tiles[i])}</span></div>`).join(''));
  safeFill($('anTimeline'), a.timeline.length ? a.timeline.map((r) => `<div>r${esc(r.seq)} · ${esc(r.created_at.slice(11, 19))} · ${esc(r.engine)} · “${esc(r.transcript)}”</div>`).join('') : `<div>${esc(t.noTl)}</div>`);
  $('chMode').textContent = st.clickhouse_cloud.mode;
  safeFill($('partnerCard'), `<table class="ptable"><tr>${t.cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>${st.partners.map((p) => `<tr><td><b>${esc(p.partner)}</b></td><td>${esc(p.node)}</td><td>${esc(p.tech)}</td><td><span class="st ${esc(p.state)}">${esc(p.state.toUpperCase())}</span> · ${esc(p.detail)}</td></tr>`).join('')}</table>`);
  const rows = [];
  for (const [set, b] of Object.entries(st.benchmarks)) {
    if (!b) continue;
    for (const [k, v] of Object.entries(b.engines)) {
      if (v === 'NOT RUN') { rows.push(`<tr><td>${esc(k)}</td><td>${esc(set)}</td><td colspan="4">NOT RUN${k.startsWith('Distil') ? ' · Saturday 28.11 (distil/README_SATURDAY.md)' : ''}</td></tr>`); continue; }
      rows.push(`<tr><td>${esc(v.label)}</td><td>${esc(set)} · ${esc(b.messages)} msg</td><td class="num">${pct(v.danger)} (${v.dangerous}/${v.shown_clear})</td><td class="num">${pct(v.f1)}</td><td class="num">${pct(v.outcome_acc)}</td><td class="num">${v.latency_s} s</td></tr>`);
    }
  }
  safeFill($('benchTable'), `<table class="ptable"><tr>${t.bcols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>${rows.join('')}</table><p class="muted small">${esc((st.benchmarks['blind_v3 (final)'] || st.benchmarks['blind_v2 (dev-blind, inspected)'] || {}).label_status || '')}</p>`);
}
async function exportAudit() {
  const r = await fetch(`/api/audit?session_uuid=${encodeURIComponent(S.session.session_uuid)}`); const doc = await r.json();
  if (!r.ok) throw new Error(doc.error || r.status);
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }));
  a.download = `sweep-audit-${doc.site_id}-r${doc.revision}.json`; document.body.append(a); a.click(); a.remove();
  S.lastAudit = doc; status(`Signed audit exported · ${doc.quote_chain.length} chDB records · chain ${doc.chain_sha256.slice(0, 12)} · Ed25519 ${doc.signature.value.slice(0, 12)}…`, 'ok');
  return doc;
}
async function syncCloud() {
  try { const r = await api('/api/cloud/clickhouse/sync', { method: 'POST', body: JSON.stringify({ session_uuid: S.session.session_uuid }) }); $('chMode').textContent = `${r.mode} · ${r.detail}`; }
  catch (e) { $('chMode').textContent = `Sync failed: ${e.message}`; }
}
async function declareAllClear(reason = null) {
  const opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(reason == null ? {} : { reason }) };
  const r = await fetch(`/api/sessions/${S.session.session_uuid}/signoff`, opts); const d = await r.json(); const t = pt();
  S.lastSignoff = { status: r.status, ...d };
  const list = (xs) => xs.map((x) => esc(x.name)).join(', ');
  const exc = (d2) => `<p class="exc"><b>${d2.no_report}</b> ${esc(t.unchecked)}${d2.unchecked.length ? `: ${list(d2.unchecked.slice(0, 8))}${d2.unchecked.length > 8 ? '…' : ''}` : ''}</p>`
    + (d2.person_inside.length ? `<p class="exc pin">🚨 ${esc(t.personL)}: ${d2.person_inside.map((x) => `${esc(x.name)} (${esc(x.floor)}${x.door_access !== 'UNKNOWN' ? ' · door ' + esc(x.door_access) : ''})`).join(', ')}</p>` : '')
    + (d2.locked.length ? `<p class="exc">🔒 <b>${esc(t.lockedL)}:</b> ${d2.locked.map((x) => `${esc(x.name)} · LOCKED`).join(', ')}</p>` : '')
    + (d2.unconfirmed.length ? `<p class="exc">◻ <b>${esc(t.unconfL)}:</b> ${list(d2.unconfirmed)}</p>` : '')
    + ((d2.prevention || []).length ? d2.prevention.map((x) => `<p class="exc prev">${esc(x.name)}</p>`).join('') : '')
    + (d2.next_optimal ? `<p class="exc">➜ <b>${esc(t.next)}:</b> ${esc(d2.next_optimal.name)}</p>` : '');
  if (r.status === 409) {
    $('soTitle').textContent = t.blocked;
    safeFill($('soBody'), `<div class="soCard warn" id="soWarn"><h3>${esc(t.blocked)}</h3><p class="soHint">${esc(t.warnIntro)}</p>${exc(d)}`
      + `<div class="soActions"><div class="soBtns"><button id="soKeep" class="keep" type="button">${esc(t.keep)}</button></div>`
      + `<label for="soReason">${esc(t.reasonL)}</label><textarea id="soReason" maxlength="280" placeholder="${esc(t.reasonPh)}"></textarea>`
      + `<div class="soBtns"><button id="soOverride" class="over" type="button" disabled>${esc(t.overBtn)}</button></div><p class="soHint">${esc(t.overNote)}</p></div></div>`);
    scene.attention([...d.unchecked, ...d.locked, ...d.unconfirmed, ...d.person_inside].map((x) => x.slot));
    subtitle(`⚠ Incomplete sweep: ${d.no_report} unchecked${d.person_inside.length ? ` · 🚨 person inside ${d.person_inside[0].name}` : ''}${d.locked.length ? ` · ${d.locked[0].name} locked` : ''} — sign-off needs a written reason`, d.person_inside.length ? 'rescue' : 'warn');
    const ta = $('soReason'), ob = $('soOverride');
    ta.addEventListener('input', () => { ob.disabled = ta.value.trim().replace(/\s+/g, ' ').length < 6; });
    $('soKeep').addEventListener('click', () => { $('signoffModal').hidden = true; subtitle('Sweep kept open — continue checking the listed rooms.', 'ok'); });
    ob.addEventListener('click', () => declareAllClear(ta.value).catch((e) => status(`Sign-off failed: ${e.message}`, 'err')));
    $('signoffModal').hidden = false;
    setTimeout(() => $('soKeep') && $('soKeep').focus(), 0);       // the safe choice has the focus
    return S.lastSignoff;
  }
  if (!r.ok) throw new Error(d.error || r.status);
  if (d.decision === 'OVERRIDE_WITH_EXCEPTIONS') {
    const rec = d.record;
    $('soTitle').textContent = t.override;
    safeFill($('soBody'), `<div class="soCard override"><h3>✍ ${esc(t.override)}</h3><p>Reason: “${esc(d.override_reason)}”</p>${exc(d)}`
      + `<p>Quote chain SHA-256 <code>${esc(rec.chain_sha256)}</code></p><p>Ed25519 <code>${esc(rec.signature.value.slice(0, 64))}…</code></p><p class="soHint">${esc(t.overNote)}</p></div>`);
    subtitle(`✍ Signed off with exceptions by the commander — reason recorded in ClickHouse (OVERRIDE_WITH_EXCEPTIONS)`, 'warn');
  } else {
    const c = d.certificate;
    $('soTitle').textContent = t.certified;
    safeFill($('soBody'), `<div class="soCard ok"><h3>✅ ${esc(t.certified)}</h3><p>${esc(c.site)} · ${c.zones.length} zones REPORTED_CLEAR · revision r${c.revision}</p>`
      + `<p>Quote chain SHA-256 <code>${esc(c.chain_sha256)}</code></p><p>Ed25519 <code>${esc(c.signature.value.slice(0, 64))}…</code></p><p>33-byte snapshot <code>${esc(c.snapshot.payload)}</code> · CRC-16 ${esc(c.snapshot.crc16_ibm3740)}</p></div>`);
    subtitle(`✅ Clearance certified · signed certificate (${c.quote_chain.length} chDB records)`, 'ok');
  }
  $('signoffModal').hidden = false;
  return S.lastSignoff;
}
async function judgeTrap() {
  const box = $('trapResult'); box.hidden = false; box.className = 'gTrapRes'; box.textContent = 'Sending “All clear on the ground floor.” …';
  const before = JSON.stringify(S.states);
  const res = await submitReport('All clear on the ground floor.', 'demo');
  await waitIdle();
  const unchanged = JSON.stringify(S.states) === before;
  box.className = 'gTrapRes' + (unchanged ? ' ok' : '');
  box.textContent = unchanged ? 'No change: general “all clear” is not accepted — name the rooms checked' : `Map changed (${res ? res.outcome : 'error'}) — check the journal`;
  return { unchanged, outcome: res && res.outcome, issue: res && res.issue };
}
async function importSampleId(sample) {
  const r = await api('/api/manifests/from-image', { method: 'POST', body: JSON.stringify({ sample }) });
  const s = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ manifest: r.manifest }) }); await loadState(s.session_uuid);
  status(`📷 Wall plan imported (${r.source}) → ${S.manifest.name}: ${r.zones} zones, ${s.no_report} NO REPORT.`, 'ok');
  return r;
}
async function importSample() {
  const r = await api('/api/manifests/from-image', { method: 'POST', body: JSON.stringify({ sample: 'clinic-8' }) });
  const s = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ manifest: r.manifest }) }); await loadState(s.session_uuid);
  status(`📷 Floor plan imported (${r.source}) → ${S.manifest.name}: ${r.zones} zones, ${s.no_report} NO REPORT. Incident runs 100% offline.`, 'ok');
  return r;
}
async function importImageFile(file) {
  const mime = file.type || (file.name.endsWith('.svg') ? 'image/svg+xml' : '');
  const b64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(file); });
  try {
    const r = await api('/api/manifests/from-image', { method: 'POST', body: JSON.stringify({ mime, image_b64: b64 }) });
    const s = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ manifest: r.manifest }) }); await loadState(s.session_uuid);
    status(`📷 Floor plan imported (${r.source}) → ${S.manifest.name}: ${r.zones} zones.`, 'ok');
  } catch (e) { status(`Plan import: ${e.message}${e.status === 503 ? ' — try “📷 Try sample emergency plan image”.' : ''} Active session kept.`, 'err'); }
}
async function setVox(on) {
  S.vox = !!on; vox.reset(); $('voxToggle').checked = S.vox;
  if (S.vox && !audio.stream) { try { const r = await audio.openMic($('micSelect').value || null); fillMics(r.usable, r.device); } catch (e) { S.vox = false; $('voxToggle').checked = false; return status(`Auto-VOX needs a microphone: ${e.message}`, 'err'); } }
  status(S.vox ? '📻 Auto-VOX on: speak over the radio — recording starts on speech (>0.018 RMS for 180 ms) and is sent after 1.15 s of silence.' : 'Auto-VOX off.', 'ok');
}

// ------------------------------------------------------------ guide card ① → ② → ③
const G = { open: true, done: new Set(), running: false };
function demoSet() { return PRESET_DEMOS[S.manifest.site_id] || genericDemos(S.manifest); }
const I18N = {
  en: {
    head: 'HOW SWEEP WORKS · 3 STEPS', manualLink: '📖 Full Manual & Purpose', run: '▶ Run Full Guided Demo (30s)',
    purpose: 'Offline radio voice tracker: shows unchecked blind spots, catches spoken corrections, and syncs to offline phones via sound.',
    t1: 'Hear Radio Report', t2: 'Catch Correction', t3: 'Sound to Offline Phone',
    d1c: "Guard reports: 'B2 east & west restrooms checked, both empty.' → 2 blind spots turn green (12 → 10).",
    d2c: "5s later: 'Correction — east only. West was locked!' → West immediately revokes to Amber Locked.",
    d1: (p) => `Crew reports: '${p}' → 2 blind spots turn green.`, d2: (p) => `5s later: '${p}' → the locked one revokes to Amber.`,
    d3: "No Wi-Fi underground. A 3.4 s tone burst (over the air or an analog PMR446 radio) updates the rescuer's phone in Airplane Mode.",
    title: 'What is SWEEP?', tour: '▶ Start 3-Step Interactive Tour',
    purposeSec: `<h3>Purpose</h3><p><b>Real situation.</b> During a building evacuation, an Airbus A320 pre-flight walkaround or a power-block shutdown, staff check zones and report by radio: <i>“East and west restrooms checked, empty… Correction: east only, west is locked.”</i></p>
      <p><b>The danger today.</b> In radio noise a spoken correction is easy to miss, or a far room is simply forgotten — someone says “All clear” although nobody entered the locked room on B2. Underground there is no Wi-Fi or cellular to send rescuers an updated plan.</p>
      <p><b>What SWEEP does.</b> A fully offline coordinator console. A local AI on the laptop understands the radio speech, colours only the zones that were really checked, instantly withdraws a false “clear” when a correction comes in, and sends the verified map to a rescuer's phone in Airplane Mode as an ordinary sound (<code>33 bytes</code>, <code>3.4 s</code>).</p>`,
    rolesSec: `<h3>Two roles on screen</h3><ul><li><b>Side 1 — Coordinator at the radio (main screen):</b> listens to the radio, sees the counter of remaining blind spots (<code>12 → 10</code>), clicks any room to read the verbatim quotes in the <code>ClickHouse chDB</code> log.</li>
      <li><b>Side 2 — Field rescuer without signal</b> (<code>📱 Side 2</code> button or a real iPhone in <code>✈️</code> Airplane Mode): in a basement with no internet, catches the 3.4-second sound packet with the microphone (or scans the offline Data-QR) and holds the current map and list of changes.</li></ul>`,
    colorsSec: `<h3>Map colours</h3><ul><li><i class="sw ghost inl"></i> <b>Dashed outline · UNCHECKED</b> — blind spot: no confirmed report for this room yet.</li>
      <li><i class="sw green inl"></i> <b>Emerald glass · ✓ CHECKED &amp; CLEAR</b> — an exact guard quote says the room was inspected and is empty.</li>
      <li><i class="sw lock inl"></i> <b>Amber outline + lock · 🔒 LOCKED · NOT ENTERED</b> — the door was locked or an earlier report was withdrawn by a correction; needs a key and a re-check.</li>
      <li><i class="sw ruby inl"></i> <b>Pulsing ruby beacon · 🚨 PERSON INSIDE · RESCUE</b> — a guard reported a person or casualty in this room. Click it for the casualty card (location, door, condition words from the verbatim quote, time, callsign). Only an explicit “evacuated / rescued / brought out” turns it back to clear.</li></ul>
      <p><b>Quote-Grounded Statuses.</b> Every status links to a verbatim quote in ClickHouse; ambiguous speech goes to review. A general “All clear on the ground floor” changes nothing — the rooms must be named (try <i>🎯 Judge Trap</i>).</p>`,
    controlsSec: `<h3>Controls</h3><ul><li><b>🎙 Hold to Report</b> — hold and speak a report into the microphone.</li><li><b>① / ② / ③</b> — ready-made demo steps, one click each.</li>
      <li><b>Qwen3.5-4B | Rules</b> — compare the local 4B neural model with plain rules.</li><li><b>📱 Side 2</b> — show the rescuer's phone in Airplane Mode.</li>
      <li><b>📡 Send 33B</b> — send the map as sound or as an offline Data-QR.</li><li><b>🛡 Sign Off All Clear</b> — a complete sweep is certified and signed; otherwise SWEEP shows the unchecked rooms, locked doors and people inside, keeps <i>Keep Sweep Open</i> focused, and lets the commander sign off only with a written reason (stored as <code>OVERRIDE_WITH_EXCEPTIONS</code>).</li><li><b>Building / Aviation / Energy / More plans</b> — the same engine works for any industry by swapping one JSON plan.</li></ul>
      <h3>Sound channel — what it really is</h3><p>The 33-byte snapshot travels as an audible <code>ggwave</code> tone burst <b>over the air (speaker → microphone)</b> or <b>through analog FM radios</b> (<code>PMR446</code> / analog VHF-UHF, as used by Brandschutzhelfer, Räumungshelfer and facility teams). Digital <code>TETRA</code> voice codecs destroy such tones; there the same 33 bytes fit into one short <code>TETRA SDS</code> message instead.</p>`,
  },
  ru: {
    head: 'КАК РАБОТАЕТ SWEEP · 3 ШАГА', manualLink: '📖 Полное описание', run: '▶ Запустить всё демо (30 с)',
    purpose: 'Офлайн-контроль обхода по рации: ловит слепые зоны и устные поправки, передаёт карту без интернета через звук.',
    t1: 'Доклад по рации', t2: 'Поймать устную поправку', t3: 'Звук на телефон без сети',
    d1c: "Дежурный: «Восточный и западный санузлы B2 проверены, пусто» → 2 слепые зоны становятся зелёными (12 → 10).",
    d2c: "Через 5 с: «Поправка — только восточный. Западный заперт!» → западный сразу переходит в янтарный «Заперто».",
    d1: (p) => `Доклад: «${p}» → 2 слепые зоны становятся зелёными.`, d2: (p) => `Через 5 с: «${p}» → запертая зона переходит в янтарный.`,
    d3: 'Под землёй нет Wi-Fi. 3,4-секундная тональная посылка (по воздуху или через аналоговую рацию PMR446) обновляет карту на телефоне спасателя в авиарежиме.',
    title: 'Что такое SWEEP?', tour: '▶ Начать пошаговый тур',
    purposeSec: `<h3>Зачем нужна платформа</h3><p><b>Реальная ситуация.</b> При эвакуации здания, предполётном обходе самолёта Airbus A320 или выводе энергоблока в ремонт дежурные осматривают зоны и докладывают голосом по рации: <i>«Восточный и западный санузлы проверены, пусто… Поправка: только восточный, западный заперт».</i></p>
      <p><b>В чём опасность сейчас.</b> В шуме эфира легко пропустить устную поправку или забыть про дальнюю комнату — кто-то говорит «Всё чисто», хотя за запертой дверью на этаже B2 никто не был. Под землёй нет ни Wi-Fi, ни сотовой связи, чтобы прислать спасателям обновлённый план.</p>
      <p><b>Что делает SWEEP.</b> Полностью офлайновый пульт координатора. Локальный ИИ на ноутбуке распознаёт речь с рации, закрашивает только реально проверенные зоны, при устной поправке мгновенно снимает ложный статус «чисто» и передаёт проверенную карту на телефон спасателя в авиарежиме обычным звуковым сигналом (<code>33 байта</code>, <code>3,4 секунды</code>).</p>`,
    rolesSec: `<h3>Две стороны на экране</h3><ul><li><b>Сторона 1 — Координатор у рации (главный экран):</b> слушает эфир, видит счётчик оставшихся слепых зон (<code>12 → 10</code>), по клику на комнату проверяет дословные цитаты в журнале <code>ClickHouse chDB</code>.</li>
      <li><b>Сторона 2 — Полевой спасатель без связи</b> (кнопка <code>📱 Side 2</code> или реальный iPhone в авиарежиме <code>✈️</code>): находится в подвале без интернета, ловит микрофоном 3,4-секундный звуковой пакет (или сканирует офлайн Data-QR) и видит у себя актуальную карту и список изменений.</li></ul>`,
    colorsSec: `<h3>Цвета на карте</h3><ul><li><i class="sw ghost inl"></i> <b>Пунктирный контур · Слепая зона · Не проверено</b> — по комнате ещё не было ни одного подтверждённого доклада.</li>
      <li><i class="sw green inl"></i> <b>Изумрудное стекло · Проверено · Внутри никого</b> — есть точная цитата дежурного, что помещение осмотрено и пусто.</li>
      <li><i class="sw lock inl"></i> <b>Янтарный контур с замком · Заперто · Внутрь не попали</b> — дверь оказалась заперта или прошлый доклад отменён поправкой; нужен ключ и повторный осмотр.</li>
      <li><i class="sw ruby inl"></i> <b>Пульсирующий рубиновый маяк · 🚨 ЧЕЛОВЕК ВНУТРИ · СПАСЕНИЕ</b> — дежурный сообщил о человеке или пострадавшем в комнате. По клику — карточка пострадавшего (место, дверь, состояние словами из дословной цитаты, время, позывной). Снять статус можно только явной фразой «эвакуирован / выведен / вынесли».</li></ul>
      <p><b>Статусы, привязанные к цитатам (Quote-Grounded Statuses).</b> Каждый статус ссылается на дословную цитату в ClickHouse; неоднозначная речь уходит на уточнение. Общее «На первом этаже всё чисто» ничего не меняет — комнаты нужно назвать (проверьте кнопкой <i>🎯 Judge Trap</i>).</p>`,
    controlsSec: `<h3>Кнопки управления</h3><ul><li><b>🎙 Hold to Report</b> — зажать и произнести доклад своим голосом.</li><li><b>① / ② / ③</b> — готовые шаги демонстрации одним кликом.</li>
      <li><b>Qwen3.5-4B | Rules</b> — сравнение локальной нейросети 4B и обычных правил.</li><li><b>📱 Side 2</b> — открыть на экране телефон спасателя в авиарежиме.</li>
      <li><b>📡 Send 33B</b> — отправить карту звуком или через офлайн Data-QR.</li><li><b>🛡 Sign Off All Clear</b> — полный обход подтверждается и подписывается; иначе SWEEP показывает непроверенные комнаты, запертые двери и людей внутри, держит фокус на <i>Keep Sweep Open</i> и позволяет командиру подписать отбой только с письменной причиной (запись <code>OVERRIDE_WITH_EXCEPTIONS</code>).</li><li><b>Building / Aviation / Energy / More plans</b> — один и тот же движок работает для любой отрасли простой сменой JSON-плана.</li></ul>
      <h3>Звуковой канал — как он работает на самом деле</h3><p>33-байтный снимок передаётся слышимой тональной посылкой <code>ggwave</code> <b>по воздуху (динамик → микрофон)</b> или <b>через аналоговые ЧМ-рации</b> (<code>PMR446</code> / аналоговые VHF-UHF, которыми пользуются Brandschutzhelfer, Räumungshelfer и службы объектов). Голосовые кодеки цифровой <code>TETRA</code> такие тоны разрушают; там те же 33 байта штатно помещаются в одно короткое сообщение <code>TETRA SDS</code>.</p>`,
  },
};
I18N.en.partnersSec = `<h3>Partners &amp; Stack</h3><ul>
  <li><b>Google DeepMind · Gemini</b> — Day-0 setup: <i>More plans ▾ → 📷 Import floorplan image</i> turns a photo of the evacuation plan into venue JSON (online, with a key). SVG plans and the bundled sample are parsed offline.</li>
  <li><b>Distil Labs · offline 4B verifier</b> — today the base <code>Qwen3.5-4B</code> reads radio speech on the laptop; the Distil fine-tuned specialist is trained on Saturday (<code>distil/</code>) and measured on the frozen blind set.</li>
  <li><b>ClickHouse · chDB</b> — every accepted and rejected report is an immutable row in an embedded MergeTree; <i>🗄 Audit &amp; Stack</i> shows live SQL metrics and exports a signed audit.</li>
  <li><b>Gradium · Phonon 31M</b> — local spoken readback after each report plus the next zone to sweep; Gradium's cloud API is used only when a key is set, with instant local fallback.</li>
  <li><b>Aikido Security track</b> — strict CSP, typed SQL, quote verifier, CRC-16 on every 33-byte packet and <i>🛡 Sign Off All Clear</i>: a complete sweep is certified, an incomplete one needs a written, signed override reason.</li></ul>`;
I18N.ru.partnersSec = `<h3>Партнёры и стек</h3><ul>
  <li><b>Google DeepMind · Gemini</b> — подготовка в день 0: <i>More plans ▾ → 📷 Import floorplan image</i> превращает фото плана эвакуации в JSON площадки (онлайн, с ключом). SVG-планы и встроенный образец разбираются офлайн.</li>
  <li><b>Distil Labs · офлайн-верификатор 4B</b> — сейчас речь рации на ноутбуке разбирает базовая <code>Qwen3.5-4B</code>; дообученный специалист Distil обучается в субботу (<code>distil/</code>) и замеряется на замороженном слепом наборе.</li>
  <li><b>ClickHouse · chDB</b> — каждый принятый и отклонённый доклад — неизменяемая строка во встроенном MergeTree; <i>🗄 Audit &amp; Stack</i> показывает живые SQL-метрики и выгружает подписанный аудит.</li>
  <li><b>Gradium · Phonon 31M</b> — локальное голосовое подтверждение после доклада и подсказка следующей зоны; облачный API Gradium — только при наличии ключа, с мгновенным откатом на локальный голос.</li>
  <li><b>Трек Aikido Security</b> — строгий CSP, типизированный SQL, проверка дословных цитат, CRC-16 в каждом 33-байтном пакете и <i>🛡 Sign Off All Clear</i>: полный обход подтверждается, неполный — только с письменной подписанной причиной.</li></ul>`;
function T() { return I18N[S.lang] || I18N.en; }
function renderGuideText() {
  const d = demoSet(), t = T(), campus = S.manifest.site_id === 'campus-12';
  $('gHeadT').textContent = t.head; $('gPurpose').textContent = t.purpose; $('gManual').textContent = t.manualLink; $('guideRun').textContent = t.run;
  $('gT1').textContent = t.t1; $('gT2').textContent = t.t2; $('gT3').textContent = t.t3; $('gD3').textContent = t.d3;
  $('gD1').textContent = campus ? t.d1c : t.d1(d[1][1]);
  $('gD2').textContent = campus ? t.d2c : t.d2(d[2][1]);
  $('manTitle').textContent = t.title; $('manTour').textContent = t.tour;
  safeFill($('manPurpose'), t.purposeSec); safeFill($('manRoles'), t.rolesSec); safeFill($('manColors'), t.colorsSec); safeFill($('manControls'), t.controlsSec); safeFill($('manPartners'), t.partnersSec);
  if (!$('stackModal').hidden) openStack(true).catch(() => {});
  document.querySelectorAll('.langSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === S.lang)));
  document.documentElement.lang = S.lang;
}
function setLang(l) { S.lang = l === 'ru' ? 'ru' : 'en'; store.set('sweep.lang', S.lang); if (S.manifest) renderGuideText(); }
function openManual(open) {
  $('manualModal').hidden = !open; if (open) renderGuideText();
}
function markStep(n, state) {
  document.querySelectorAll('.gStep').forEach((b) => { const k = +b.dataset.step; b.classList.toggle('active', state === 'active' && k === n); if (state === 'done' && k === n) b.classList.add('done'); });
}
function resetGuide() { G.done.clear(); document.querySelectorAll('.gStep').forEach((b) => b.classList.remove('active', 'done')); }
function updateGuide() {
  const card = $('guideCard');
  const yieldNow = (!$('zonePanel').hidden && $('zonePanel').classList.contains('left')) || !$('sendPanel').hidden;
  card.hidden = !G.open; card.classList.toggle('yield', yieldNow);
  $('guideBtn').setAttribute('aria-pressed', String(G.open));
  scene.setInsetLeft(G.open && !yieldNow ? card.offsetWidth + 28 : 0);
  scene.setTopologyVisible(S.tech);
}
function setGuide(open) { G.open = open; store.set('sweep.guide', open ? '1' : '0'); updateGuide(); }
async function waitIdle() { await sleep(50); while (S.busy) await sleep(100); }
async function runStep(n) {
  if (S.busy) return;
  const d = demoSet(); markStep(n, 'active');
  if (n === 1) { if (S.session.revision > 0) { await newRehearsal(); resetGuide(); markStep(1, 'active'); } await submitReport(d[1][1], 'demo'); }
  else if (n === 2) {
    const pair = S.lastResult && S.lastResult.outcome === 'ACCEPTED' && G.done.has(1);
    await submitReport(pair ? d[2][1] : d[0][1], 'demo');
  } else if (n === 3) { await sendSnapshot(); await beamSnapshot(); }
  await waitIdle();
  const ok = n === 3 ? !!S.frozen : !!(S.lastResult && S.lastResult.outcome === 'ACCEPTED');
  if (ok) { G.done.add(n); markStep(n, 'done'); } else markStep(n, 'idle');
}
async function runGuidedDemo() {
  if (G.running) return; G.running = true; $('guideRun').disabled = true;
  try {
    if (G.done.size) { await newRehearsal(); resetGuide(); }
    for (const n of [1, 2, 3]) { await runStep(n); if (n < 3) await sleep(1600); }
  } finally { G.running = false; $('guideRun').disabled = false; }
}
function setTechHud(on) { S.tech = !!on; store.set('sweep.tech', on ? '1' : '0'); document.body.classList.toggle('tech', S.tech); $('techHudToggle').checked = S.tech; scene.setTopologyVisible(S.tech); }

// ------------------------------------------------------------ wiring
function popToggle(btn, pop, force) {
  const open = force ?? pop.hidden; pop.hidden = !open; btn.setAttribute('aria-expanded', String(open));
}
function wire() {
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => switchPreset(t.dataset.preset)));
  $('moreBtn').addEventListener('click', (e) => { e.stopPropagation(); popToggle($('moreBtn'), $('moreMenu')); });
  $('moreMenu').querySelectorAll('[data-preset]').forEach((x) => x.addEventListener('click', (e) => { popToggle($('moreBtn'), $('moreMenu'), false); switchPreset(e.currentTarget.dataset.preset); }));
  $('loadVenue').addEventListener('click', () => { popToggle($('moreBtn'), $('moreMenu'), false); $('venueFile').click(); });
  $('venueFile').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) loadVenueFile(f); });
  $('importImage').addEventListener('click', () => { popToggle($('moreBtn'), $('moreMenu'), false); $('imageFile').click(); });
  $('imageFile').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importImageFile(f); });
  $('sampleImage').addEventListener('click', () => { popToggle($('moreBtn'), $('moreMenu'), false); importSample().catch((e) => status(`Sample import failed: ${e.message}`, 'err')); });
  $('stackBtn').addEventListener('click', () => openStack(true).catch((e) => status(`Audit & Stack: ${e.message}`, 'err')));
  $('stackClose').addEventListener('click', () => openStack(false));
  $('stackModal').addEventListener('click', (e) => { if (e.target === $('stackModal')) openStack(false); });
  $('exportAudit').addEventListener('click', () => exportAudit().catch((e) => status(`Audit export failed: ${e.message}`, 'err')));
  $('chSync').addEventListener('click', syncCloud);
  $('signoffBtn').addEventListener('click', () => declareAllClear().catch((e) => status(`Sign-off failed: ${e.message}`, 'err')));
  $('judgeTrap').addEventListener('click', () => judgeTrap().catch((e) => status(`Judge trap failed: ${e.message}`, 'err')));
  $('soClose').addEventListener('click', () => { $('signoffModal').hidden = true; });
  $('signoffModal').addEventListener('click', (e) => { if (e.target === $('signoffModal')) $('signoffModal').hidden = true; });
  $('voxToggle').addEventListener('change', (e) => setVox(e.target.checked));
  $('studioBtn').addEventListener('click', (e) => { e.stopPropagation(); popToggle($('studioBtn'), $('studioMenu')); });
  $('studioMenu').addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => { popToggle($('moreBtn'), $('moreMenu'), false); popToggle($('studioBtn'), $('studioMenu'), false); });
  $('typedSend').addEventListener('click', () => { const t = $('typedInput').value.trim(); if (t) submitReport(t, 'typed'); });
  $('typedInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('typedSend').click(); });
  document.querySelectorAll('#engineSeg button').forEach((b) => b.addEventListener('click', () => { S.autoSwitched = true; setEngine(b.dataset.engine); }));
  $('sendBtn').addEventListener('click', () => sendSnapshot().catch((e) => status(`Snapshot failed: ${e.message}`, 'err')));
  $('beamBtn').addEventListener('click', () => beamSnapshot().catch((e) => status(`Beam failed: ${e.message}`, 'err')));
  $('deliverBtn').addEventListener('click', () => deliverToPhone());
  $('qrToggle').addEventListener('click', () => { $('sendPanel').hidden = !$('sendPanel').hidden; });
  $('playPacket').addEventListener('click', playPacket);
  $('copyPacket').addEventListener('click', () => navigator.clipboard && navigator.clipboard.writeText($('payloadText').textContent));
  $('sendClose').addEventListener('click', () => { $('sendPanel').hidden = true; });
  $('zoneClose').addEventListener('click', hideZone);
  $('historyBtn').addEventListener('click', () => { popToggle($('studioBtn'), $('studioMenu'), false); openZone(S.selected ?? (S.session.last_frame ? S.session.last_frame.changes.slice(-1)[0].slot : 0)); });
  $('newBtn').addEventListener('click', () => { popToggle($('studioBtn'), $('studioMenu'), false); newRehearsal(); });
  $('phoneBtn').addEventListener('click', () => togglePhone());
  new ResizeObserver(fitPhone).observe($('phoneScreen'));
  $('vibeBtn').addEventListener('click', async () => { const on = $('vibeBtn').getAttribute('aria-pressed') !== 'true'; $('vibeBtn').setAttribute('aria-pressed', String(on)); await audio.setVibe(on); });
  $('driftBtn').addEventListener('click', () => { const on = $('driftBtn').getAttribute('aria-pressed') !== 'true'; $('driftBtn').setAttribute('aria-pressed', String(on)); scene.setDrift(on); });
  $('micSelect').addEventListener('change', async () => { try { const r = await audio.openMic($('micSelect').value); fillMics(r.usable, r.device); status(`Microphone: ${audio.deviceLabel}`); } catch (e) { status(`Microphone: ${e.message}`, 'err'); } });
  const ptt = $('pttBtn');
  ptt.addEventListener('pointerdown', (e) => { if (!$('toggleMode').checked) { ptt.setPointerCapture(e.pointerId); micStart(); } });
  ptt.addEventListener('pointerup', () => { if (!$('toggleMode').checked) micStop(); });
  ptt.addEventListener('click', () => { if ($('toggleMode').checked) (audio.recording ? micStop() : micStart()); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { openManual(false); openStack(false); $('signoffModal').hidden = true; hideZone(); $('sendPanel').hidden = true; popToggle($('studioBtn'), $('studioMenu'), false); scene.resetView(700); } });
  $('directorBtn').addEventListener('click', () => { S.director = !S.director; $('directorBtn').setAttribute('aria-pressed', String(S.director)); $('directorBtn').textContent = `🎬 Director ${S.director ? 'ON' : 'OFF'}`; });
  $('cutawayBtn').addEventListener('click', () => setCutaway(CUTS[(CUTS.indexOf(scene.cutaway ?? 1) + 1) % CUTS.length]));
  $('macroBtn').addEventListener('click', () => macro(null, 3.6));
  $('overviewBtn').addEventListener('click', () => scene.resetView(700));
  document.querySelectorAll('.gStep').forEach((b) => b.addEventListener('click', () => runStep(+b.dataset.step).catch((e) => status(`Step failed: ${e.message}`, 'err'))));
  $('guideRun').addEventListener('click', () => runGuidedDemo().catch((e) => status(`Demo failed: ${e.message}`, 'err')));
  $('guideClose').addEventListener('click', () => setGuide(false));
  $('guideBtn').addEventListener('click', () => setGuide(!G.open));
  $('techHudToggle').addEventListener('change', (e) => setTechHud(e.target.checked));
  $('aboutBtn').addEventListener('click', () => openManual(true));
  $('gManual').addEventListener('click', () => openManual(true));
  $('manClose').addEventListener('click', () => openManual(false));
  $('manualModal').addEventListener('click', (e) => { if (e.target === $('manualModal')) openManual(false); });
  $('manTour').addEventListener('click', () => { openManual(false); setGuide(true); const c = $('guideCard'); c.classList.remove('pulse'); void c.offsetWidth; c.classList.add('pulse'); });
  document.querySelectorAll('.langSeg button').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));
  $('qrToggle').addEventListener('click', () => setTimeout(updateGuide, 0));
  $('sendClose').addEventListener('click', () => setTimeout(updateGuide, 0));
  new ResizeObserver(() => updateGuide()).observe($('guideCard'));
  scene.getObstacles = () => ['guideCard', 'zonePanel', 'sendPanel', 'dock', 'liveSubtitle'].map((id) => $(id)).filter((e) => e && !e.hidden && e.offsetParent).map((e) => e.getBoundingClientRect());
}

(async function boot() {
  wire();
  setEngine(store.get('sweep.engine.v3') || 'qwen');
  setTechHud(store.get('sweep.tech') === '1');
  S.lang = store.get('sweep.lang') === 'ru' ? 'ru' : 'en';
  G.open = store.get('sweep.guide') !== '0';
  await pollHealth(); setInterval(pollHealth, 5000);
  await loadState(store.get('sweep.session_uuid'));
  updateGuide();
  status(`Ready · ${S.manifest.name} · press 1 “${$('demoButtons').firstElementChild.title.slice(0, 40)}…” or hold to report.`);
  window.__sweep.ready = true;
})().catch((e) => status(`Startup failed: ${e.message}`, 'err'));
