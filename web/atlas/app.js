// SWEEP atlas console · one committed snapshot drives every surface; proposals are a separate dashed layer until Apply.
import { refreshCheckins, drawCheckins } from '/atlas/checkins.js';
import { createCutaway, webglAvailable } from '/atlas/cutaway3d.js';
import { renderPlan2d, setPlanScale } from '/atlas/plan2d.js';
import { roomIdentity, labelWidth, overlaps, filterRoomIndex } from '/atlas/room-labels.js';
import { t, esc, lang, setLang, localTime as fmtTime } from '/atlas/i18n.js';
import * as SH from '/atlas/sheets.js';
import { buildRadioQueue, radioFacts, renderRadioQueue, reportReviewState } from '/atlas/radio-queue.js';
import { openPrepare } from '/atlas/importer.js';
import { initInfoTips } from '/atlas/info-tips.js';


const $ = (id) => document.getElementById(id);
export async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { ...(opts.body && !(opts.body instanceof Blob) && !(opts.body instanceof ArrayBuffer) ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) } });
  let j = null; try { j = await r.json(); } catch { /* non-JSON */ }
  if (!r.ok) { const e = new Error((j && j.error) || `HTTP ${r.status}`); e.status = r.status; e.body = j; throw e; }
  return j;
}
const S = { u: null, sess: null, manifest: null, geo: null, v: null, live: null, inbox: [], radio: buildRadioQueue([]), queueOpen: new Set(), detailOpen: new Set(), inboxUpdated: null, inboxStale: false, tl: [], replay: null, view: 'building', tab: 'queue',
  selRoom: null, selReport: null, scene: null, preview: null, expanded: false, firstHint: true, poll: null, busy: false, gen: 0 };
let resumeSession = null;
const local = (en, ru) => lang() === 'de' ? ru : en;
window.__atlas = { S, api, ready: false, selectRoom, ctx_render: () => renderAll() };
try { history.scrollRestoration = 'manual'; } catch { /* the console always opens at the top */ }
try { document.body.dataset.world = localStorage.getItem('sweep.atlas.world') || 'hologram'; } catch { document.body.dataset.world = 'hologram'; }
const ctx = { S, api, $, toast, refresh: () => refresh(true), openIncident, render: () => renderAll(), selectRoom, startScreen: () => showStart() };

// ------------------------------------------------------------------ toast
let toastT = null;
function toast(msg, kind = '') { const el = $('toast'); el.textContent = msg; el.className = 'show ' + kind; clearTimeout(toastT); toastT = setTimeout(() => { el.className = ''; }, 4200); }

// ------------------------------------------------------------------ static chrome (language-dependent)
function chrome() {
  document.documentElement.lang = lang();
  safeFill($('railText'), t('railText'));
  $('railTeam').textContent = t('team'); $('railTech').textContent = t('tech');
  $('langEn').setAttribute('aria-pressed', String(lang() === 'en')); $('langRu').textContent = 'DE'; $('langRu').setAttribute('aria-pressed', String(lang() === 'de'));
  safeFill($('recordBtn'), `<span aria-hidden="true">✎</span> ${esc(t('record'))}`); safeFill($('shareBtn'), `<span aria-hidden="true">✈</span> ${esc(local('Share the map', 'Karte teilen'))}`);
  safeFill($('radioBtn'), `<span aria-hidden="true">((·))</span> ${esc(local('Connect a field radio', 'Funkgerät verbinden'))}`);
  $('demoLaunch').textContent = local('▶ Product demo', '▶ Produktdemo');
  $('toolRadio').textContent = local('📱 iPhone radio · scan QR', '📱 iPhone-Funk · QR scannen'); $('toolRadio').title = 'Shows the one QR code a phone scans to become a field radio';
  $('toolInstr').textContent = local('Instructions', 'Anleitung');
  $('toolAI').textContent = `✦ ${local('Offline AI', 'Offline-KI')}`;
  $('moreLabel').textContent = local('More ▾', 'Mehr ▾');
  { const cm = $('camMore'); cm.title = local('Rotate, tilt, focus (or drag the model)', 'Drehen, neigen, fokussieren (oder Modell ziehen)'); cm.setAttribute('aria-label', cm.title); }
  { const nb = $('navBack'); nb.title = ''; }
  $('incMenuLabel').textContent = local('Incidents', 'Vorfälle');
  $('toolHome').textContent = local('All incidents', 'Alle Vorfälle');
  $('floorUse').textContent = local('Select a room to see its reports. Check the quoted words and press Apply to update the map.', 'Raum auswählen, Meldung und Zitat prüfen. „Übernehmen“ aktualisiert die Karte.');
  $('floorHelp').textContent = local('Map guide', 'Kartenhilfe');
  $('floorTech').textContent = local('How it works · technologies', 'So funktioniert es');
  const atFloor = !S.expanded && S.replay == null && (S.view === 'building' || (!S.scene && S.view === 'rooms')) && S.selRoom == null && S.selReport == null;
  $('navBack').textContent = atFloor ? local('← Back to start', '← Zum Start') : local('← Back to floor', '← Zur Etage');
  $('navBack').setAttribute('aria-label', $('navBack').textContent.replace(/^← /, ''));
  $('routeLanguage').textContent = lang() === 'de' ? 'EN' : 'DE';
  $('routeLanguage').ariaLabel = local('Switch to German', 'Zu Englisch wechseln');
  $('toolFinish').textContent = lang() === 'de' ? 'Prüfen & abschließen' : 'Review & finish';
  $('toolCompliance').textContent = local('🛡 Audit & Legal Pack', '🛡 Prüf- & Rechtspaket');
  $('toolPrepare').textContent = t('prepare'); $('toolDrill').textContent = t('drill');
  $('vBuilding').textContent = t('building'); $('vRooms').textContent = t('roomsView'); $('vSource').textContent = t('source'); $('vReplay').textContent = t('replay');
  $('tQueue').textContent = t('queue'); $('tRooms').textContent = t('roomIndex'); $('tAct').textContent = t('activity');
  $('ledgerTag').textContent = t('reportTimeline'); $('bldTag').textContent = t('building'); $('ruleL').textContent = t('drag');
  $('histLive').textContent = t('live'); $('histLbl').textContent = t('historical');
  safeFill($('expandBtn'), S.expanded ? `← ${esc(t('back'))}` : `⤢ ${esc(t('expand'))}`);
  const tips = { out: 'zoomOut', in: 'zoomIn', fit: 'fit', rotL: 'rotL', rotR: 'rotR', tiltU: 'tiltU', tiltD: 'tiltD', focus: 'focus' };
  document.querySelectorAll('[data-cam]').forEach((b) => { b.title = t(tips[b.dataset.cam]); b.setAttribute('aria-label', t(tips[b.dataset.cam])); });
  $('fitBtn').textContent = t('fit');
  const ms = $('modeSel'); const cur = ms.value || 'none';
  safeFill(ms, Object.entries(t('modes')).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')); ms.value = S.live ? S.live.mode : cur;
  // a static print waveform (decoration of the masthead, not a signal display)
  if (!$('wave').childElementCount) { let d = ''; for (let k = 0; k < 26; k++) { let p = `M0 ${59 + k * 0.6}`; for (let x = 0; x <= 421; x += 7) { const y = 59 + Math.sin(x / 31 + k * 0.23) * (8 + k * 0.9) * Math.sin(x / 421 * Math.PI) + Math.cos(x / 13 + k) * 1.4; p += ` L${x} ${y.toFixed(1)}`; } d += `<path d="${p}"/>`; } safeFill($('wave'), d); }
}

// ------------------------------------------------------------------ session lifecycle
async function openIncident(u, { quiet = false, navigation = 'push' } = {}) {
  const gen = ++S.gen;
  let st, initial;
  const session = encodeURIComponent(u);
  try {
    const options = {signal: AbortSignal.timeout(12000)};
    [st, initial] = await Promise.all([
      api(`/api/state?session_uuid=${session}`, options),
      api(`/api/v10/state?session_uuid=${session}`, options)
    ]);
  } catch (error) {
    if (gen === S.gen) await recoverIncident(u, error);
    return false;
  }
  if (gen !== S.gen) return;
  S.u = u; S.sess = { origin: st.origin, created_at: st.created_at, sha: st.manifest_sha256 }; { const c = $('toolCompliance'); if (c) c.href = `/atlas/evidence.html?session=${encodeURIComponent(u)}&lang=${lang()}#compliance`; } S.manifest = st.manifest;
  S.live = null; S.inbox = []; S.radio = buildRadioQueue([]); S.queueOpen.clear(); S.detailOpen.clear();
  S.ibSig = null; S.inboxUpdated = null; S.inboxStale = false; S.tl = [];
  S.replay = null; S.v = null; S.view = 'building'; S.selRoom = null; S.selReport = null; S.preview = null;
  try { localStorage.setItem('sweep.atlas.session', u); } catch { /* private */ }
  S.geo = await api(`/api/geometry/${st.manifest_sha256}`, {signal: AbortSignal.timeout(10000)}).catch(() => null);
  if (gen !== S.gen) return;
  $('start').hidden = true; resumeSession = u;
  saveRoute(navigation);
  await refresh(true, initial);
  if (gen !== S.gen || S.u !== u || !S.live) return false;
  buildScene();
  renderAll();
  if (!quiet) toast(S.sess.origin === 'simulation' ? 'Drill opened — rehearsal records, isolated session' : 'Incident opened');
  return true;
}
let refreshSequence = 0, latestRefresh = 0;
async function refresh(force = false, initial = null) {
  if (S.u) void refreshCheckins(S, api);
  if (!S.u) return;
  const u = S.u, gen = S.gen, id = ++refreshSequence;
  const current = () => gen === S.gen && u === S.u && id >= latestRefresh;
  const previous = S.live;
  const prevRev = previous?.op_rev ?? -1;
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 10000);
  const read = path => api(path, {signal: controller.signal});
  try {
    const full = force || !previous || (S.tick = (S.tick || 0) + 1) % 3 === 0;
    const [v, ib] = await Promise.all([
      initial || read(`/api/v10/state?session_uuid=${u}${!full ? '&if_op_rev=' + prevRev : ''}`),
      read(`/api/inbox?session_uuid=${u}&filter=all`).catch(() => null)
    ]);
    if (!current()) return;
    const next = v.unchanged ? previous : v;
    const revisionChanged = next.op_rev !== prevRev;
    let timeline, preview;
    if (revisionChanged || force) [timeline, preview] = await Promise.all([
      read(`/api/v10/timeline?session_uuid=${u}`).catch(() => null),
      read(`/api/sessions/${u}/handoff-preview`).catch(() => null)
    ]);
    if (!current()) return;
    latestRefresh = id;
    const pendingIds = state => JSON.stringify((state?.pending || []).map(item => item.id));
    const pendingChanged = pendingIds(next) !== pendingIds(S.live);
    S.live = next;
    if (timeline) S.tl = timeline.events;
    if (revisionChanged || force) S.preview = preview;
    const wasStale = S.inboxStale;
    S.inboxStale = !Array.isArray(ib?.items);
    let inboxChanged = false;
    if (!S.inboxStale) {
      S.inboxUpdated = new Date().toISOString();
      const sig = JSON.stringify(ib.items);
      inboxChanged = sig !== S.ibSig;
      if (inboxChanged) {
        S.ibSig = sig; S.inbox = ib.items; S.radio = buildRadioQueue(S.inbox);
      }
    }
    if (revisionChanged || inboxChanged || pendingChanged || wasStale !== S.inboxStale || force) renderAll();
  } catch (e) {
    if (!current()) return;
    latestRefresh = id;
    if (e.status === 404) await recoverIncident(u, e);
    else if (!S.inboxStale) { S.inboxStale = true; renderAll(); }
  } finally { clearTimeout(deadline); }
}
function startPolling() {
  clearInterval(S.poll);
  let polling = false;
  S.poll = setInterval(async () => {
    if (polling || document.hidden || !S.u || S.busy) return;
    polling = true;
    try { await refresh(false); } finally { polling = false; }
  }, 1500);
}

// ------------------------------------------------------------------ the building
function buildScene() {
  if (S.scene) { S.scene.destroy(); S.scene = null; }
  const host = $('stage');
  if (webglAvailable()) {
    S.scene = createCutaway(host, S.manifest, S.geo, { onRoom: (slot) => selectRoom(slot, true), onFrame: placeOverlay, onOrbit: () => hideHint(), onContextLost: useRoomPlan,
      isVisible: () => $('start').hidden && !document.body.classList.contains('demo-open') && S.view === 'building' });
  }
  $('glNote').hidden = !!S.scene;
  if (!S.scene) showPlanNotice();
  const seen = (() => { try { return localStorage.getItem('sweep.atlas.hint') === '1'; } catch { return false; } })();
  $('hint').hidden = seen || !S.scene; $('hint').textContent = t('drag');
  stageInsets();
  window.__atlas.scene = S.scene; window.__atlas.ready = true;
}
function showPlanNotice() {
  if (S.view === 'building') S.view = 'rooms';
  const note = $('glNote');
  note.hidden = false;
  note.setAttribute('role', 'status');
  note.textContent = local('Showing the room plan. Choose Building to retry 3D.', 'Raumplan aktiv. Gebäude wählen, um 3D erneut zu laden.');
}
function useRoomPlan(scene) {
  if (S.scene !== scene) return;
  S.scene = null;
  window.__atlas.scene = null;
  scene.destroy();
  showPlanNotice();
  $('hint').hidden = true;
  renderAll();
}
// The shell is a CSS grid (header · stage + report desk · footer); nothing is re-parented. The camera keeps the building clear of
// the overlays that really cover the stage (info line, camera rail, legend/radio bar), measured against the stage rectangle itself.
function stageInsets() {
  if (!S.scene) return;
  const st = $('stage').getBoundingClientRect(); if (st.width < 2 || st.height < 2) return;
  const over = (id) => { const e = $(id); if (!e || e.hidden) return null; const q = e.getBoundingClientRect();
    return q.width > 1 && q.height > 1 && q.left < st.right && q.right > st.left && q.top < st.bottom && q.bottom > st.top ? q : null; };
  const info = over('stageInfo'), tools = over('mapTools'), tac = over('tacBar'), strip = over('techStrip');
  const ins = { t: 12, r: 12, b: 16, l: 12 };
  if (info) ins.t = Math.max(ins.t, Math.round(info.bottom - st.top) + 8);
  if (tools && tools.height > tools.width) ins.l = Math.max(ins.l, Math.round(tools.right - st.left) + 8);
  if (tac) ins.b = Math.max(ins.b, Math.round(st.bottom - tac.top) + 8);
  if (strip) ins.b = Math.max(ins.b, Math.round(st.bottom - strip.top) + 8);
  if (ins.t + ins.b > st.height * 0.6) { ins.t = 12; ins.b = 16; }             // a very short stage: fit the whole canvas instead
  S.scene.insets = ins;
  S.scene.resize();
}
let stageSync = 0;
function syncStage() { cancelAnimationFrame(stageSync); stageSync = requestAnimationFrame(() => { stageInsets(); placeOverlay(); }); }
function hideHint() { if (!$('hint').hidden) { $('hint').hidden = true; try { localStorage.setItem('sweep.atlas.hint', '1'); } catch { /* */ } } }
const zname = (slot) => (S.manifest && S.manifest.zones[slot] ? S.manifest.zones[slot].name : `#${slot}`);
const shown = () => S.v || S.live;

function pendingItems() { return (S.inbox || []).filter((x) => x.requires_help_resolution || !['APPLIED', 'DISMISSED', 'KEPT_UNVERIFIED', 'CLARIFICATION_REQUESTED'].includes(x.status)); }
function proposalMap(items) {
  const m = {};
  for (const it of items) for (const p of ((it.proposal || {}).items || [])) if (typeof p.slot === 'number') m[p.slot] = { after: p.after, report: it.id };
  return m;
}
function currentReport() {
  const pend = pendingItems();
  if (S.selReport) { const x = (S.inbox || []).find((i) => i.id === S.selReport); if (x) return x; }
  if (S.selRoom != null) { const x = pend.find((i) => radioFacts(i).slot === S.selRoom || ((i.proposal || {}).items || []).some((p) => p.slot === S.selRoom)); if (x) return x; return null; }
  return S.radio.next;
}

function paintScene() {
  const v = shown(); if (!v) return;
  let props = {};
  if (S.replay != null) {                     // replay: what was awaiting review at op N (it is visibly different from a later approval)
    props = proposalMap((S.inbox || []).filter((i) => (i.base_op_rev ?? 0) <= S.replay && (i.applied_op_rev == null || i.applied_op_rev > S.replay) && i.proposal && (i.proposal.items || []).length));
  } else {
    const cr = currentReport(); props = cr && !['APPLIED'].includes(cr.status) ? proposalMap([cr]) : {};
  }
  S.props = props;
  if (S.scene) S.scene.paint(v.zones, { proposed: props, selected: S.selRoom });
  if (S.view === 'rooms' || !S.scene) renderPlan2d($('plan2d'), S.manifest, S.geo, v.zones, { proposed: props, selected: S.selRoom, onRoom: (s) => selectRoom(s, true) });
}

// ------------------------------------------------------------------ HTML labels over the model + one leader line to the report card
function placeOverlay() {
  drawCheckins(S); drawReportPins();
  const sc = S.scene, box = $('labels'); if (!sc || S.view !== 'building') { box.replaceChildren(); drawLeader(); return; }
  const v = shown(); if (!v) return;
  const zs = v.zones; const placed = []; const out = [];
  const pri = (z) => z.slot === S.selRoom ? 0 : S.props?.[z.slot] ? 1 : z.inspection === 'PERSON_INSIDE' ? 2 : z.inspection !== 'NO_REPORT' || z.smoke || z.door === 'LOCKED' ? 3 : 4;
  const order = [...zs].sort((a,b) => pri(a)-pri(b) || sc.rooms.get(b.slot).area-sc.rooms.get(a.slot).area);
  const W = sc.size.w, H = sc.size.h, zoom = sc.camera.zoom;
  const neutralLimit = zoom < 1.25 ? (W < 520 ? 4 : 8) : zoom < 2 ? (W < 520 ? 8 : 16) : zs.length;
  let neutralCount = 0;
  for (const z of order) {
    const a = sc.anchor(z.slot, 0.2), rs = sc.roomScreen(z.slot);
    if (!a || !rs) continue;
    const rank = pri(z), notice = rank < 4, identity = roomIdentity(zname(z.slot));
    const nameW = labelWidth(identity.name, '14px Georgia');
    if (!notice && (neutralCount >= neutralLimit || rs.w < nameW + 4 || rs.h < 20)) continue;
    const code = identity.code && (notice || zoom >= 1.3 || rs.h > 39);
    const status = notice && z.inspection !== 'PERSON_INSIDE' ? t('states')[z.inspection] : '';
    const flags = [];
    if (z.inspection === 'PERSON_INSIDE') flags.push(['person', t('states').PERSON_INSIDE]);
    if (z.door === 'LOCKED') flags.push(['lock', t('locked')]);
    if (z.smoke) flags.push(['smoke', t('smoke')]);
    if (S.props?.[z.slot]) flags.push(['prop', t('awaiting')]);
    const flagsW = flags.reduce((w, [,s]) => w + labelWidth(s,'600 10px Arial') + 10, 0);
    const w = Math.max(nameW, code ? labelWidth(identity.code,'9px monospace') : 0, labelWidth(status,'10px Arial'), flagsW) + (notice ? 18 : 12);
    const h = 20 + (code ? 12 : 0) + (status ? 13 : 0) + (flags.length ? 16 : 0) + (notice ? 6 : 0);
    const bx = { x0:a.x-w/2, y0:a.y-h/2, x1:a.x+w/2, y1:a.y+h/2 };
    if (bx.x0 < 0 || bx.y0 < 0 || bx.x1 > W || bx.y1 > H || placed.some(p => overlaps(bx,p))) continue;
    placed.push(bx);
    if (!notice) neutralCount++;
    const flagsHtml = flags.map(([kind, val]) => `<i class="f ${kind}">${esc(val)}</i>`).join('');
    out.push(`<div class="lbl s-${z.inspection}${notice ? ' notice' : ''}${z.slot === S.selRoom ? ' sel' : ''}${S.props?.[z.slot] ? ' has-prop' : ''}" style="left:${a.x.toFixed(1)}px;top:${a.y.toFixed(1)}px" data-slot="${z.slot}"><b class="map-name">${esc(identity.name)}</b>${code ? `<span class="map-code">${esc(identity.code)}</span>` : ''}${status ? `<small>${esc(status)}</small>` : ''}${flagsHtml}</div>`);
  }
  for (const f of sc.features) {
    if (f.kind !== 'courtyard' && (!['lift','stair'].includes(f.kind) || zoom < 1.4)) continue;
    const q = sc.project(f.c[0], f.c[1], f.kind === 'lift' ? 2.2 : 0);
    const bx = { x0:q.x-32, y0:q.y-9, x1:q.x+32, y1:q.y+9 };
    if (bx.x0 < 0 || bx.y0 < 0 || bx.x1 > W || bx.y1 > H || placed.some(p => overlaps(bx,p))) continue;
    const txt = f.kind === 'courtyard' ? (lang() === 'de' ? 'Innenhof' : 'Courtyard') : f.kind === 'lift' ? (lang() === 'de' ? 'Aufzüge' : 'Lifts') : (lang() === 'de' ? 'Treppe' : 'Stairs');
    placed.push(bx);
    out.push(`<div class="lbl arch k-${f.kind}" style="left:${q.x.toFixed(1)}px;top:${q.y.toFixed(1)}px">${esc(txt)}</div>`);
  }
  safeFill(box, out.join(''));
  drawLeader();
}
// Live phone pins: every report still waiting for the coordinator blinks on its room with the sender's short tag ("V1" = Visitor 1)
// until it is reviewed; reports without a known room stack in the stage corner. A tap opens the report card.
function phoneNo(it) {
  if (!S.phoneMap || S.phoneMapFor !== S.inbox) { const first = new Map(); for (const x of (S.inbox || [])) { const k = x.device_id || x.callsign || '?'; const t0 = Date.parse(x.received_at || 0); if (!first.has(k) || t0 < first.get(k)) first.set(k, t0); }
    S.phoneMap = new Map([...first].sort((p, q) => p[1] - q[1]).map(([k], n) => [k, n + 1])); S.phoneMapFor = S.inbox; }
  return S.phoneMap.get(it.device_id || it.callsign || '?') || 0;
}
const senderKey = (it) => it.device_id || it.callsign || '?';
const senderName = (it) => `Phone ${phoneNo(it)}` + (it.callsign && !/^visitor\b/i.test(it.callsign) ? ` · ${it.callsign}` : it.role === 'warden' ? ' · warden' : '');
const senderTag = (it) => `P${phoneNo(it)}`;
function reportSlot(it) { const f = radioFacts(it).slot; if (Number.isInteger(f)) return f; const hint = it.room_hint && it.room_hint.slot; return Number.isInteger(hint) ? hint : null; }
function revealInspectorSelection() {
  const card = $('card'); if (!card || !card.firstElementChild) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  card.tabIndex = -1; card.focus({ preventScroll: true });
  card.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  if (!reduced && card.animate) card.animate([
    { boxShadow: '0 0 0 2px rgba(255,255,255,.3)' },
    { boxShadow: '0 0 0 2px rgba(255,255,255,0)' }
  ], { duration: 420, easing: 'ease-out' });
}
function openReport(id) { const it = (S.inbox || []).find((x) => x.id === id); if (!it) return; S.selReport = it.id; const s0 = reportSlot(it); S.selRoom = Number.isInteger(s0) ? s0 : null; S.leaderSlot = S.selRoom; renderAll(); revealInspectorSelection(); }
// Live phone pins: one blinking pin per phone on the room of its latest open report ("P2" = Phone 2) until the coordinator has dealt
// with it; phones without a known room stack in the stage corner. The DOM is rebuilt only when the set changes, so pins stay clickable.
function drawReportPins() {
  const box = $('reportPins'); if (!box) return;
  if (!box.dataset.wired) { box.dataset.wired = '1'; box.addEventListener('click', (e) => { const b = e.target.closest('[data-rep]'); if (b) openReport(b.dataset.rep); }); }
  const sc = S.scene; const pend = S.replay == null ? pendingItems() : [];
  const latest = new Map(); for (const it of pend) { const k = senderKey(it); const cur = latest.get(k); if (!cur || Date.parse(it.received_at || 0) > Date.parse(cur.received_at || 0)) latest.set(k, it); }
  const count = (it) => pend.filter((x) => senderKey(x) === senderKey(it)).length;
  const urgent = (it) => pend.some((x) => senderKey(x) === senderKey(it) && (x.priority === 'P1' || x.requires_help_resolution));
  const onMap = [], lost = [];
  for (const it of latest.values()) { const s = reportSlot(it); if (s == null || !sc || S.view !== 'building') lost.push(it); else onMap.push([it, s]); }
  const sig = JSON.stringify([onMap.map(([it, s]) => [it.id, s, count(it), urgent(it)]), lost.map((it) => [it.id, count(it), urgent(it)]), S.selReport]);
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    const pin = ([it, s]) => `<button type="button" class="rpin${urgent(it) ? ' p1' : ''}${S.selReport === it.id ? ' on' : ''}" data-rep="${esc(it.id)}" data-slot="${s}" title="${esc(`${senderName(it)} · ${zname(s)} · ${count(it)} open`)}"><i></i><span>📱 ${esc(senderTag(it))}${count(it) > 1 ? ` · ${count(it)}` : ''}</span></button>`;
    safeFill(box, onMap.map(pin).join('') + (lost.length ? `<div class="rpin-lost"><b>Room not known yet</b>${lost.slice(0, 6).map((it) => `<button type="button" class="${urgent(it) ? 'p1' : ''}" data-rep="${esc(it.id)}">📱 ${esc(senderName(it))}${count(it) > 1 ? ` · ${count(it)} messages` : ''}</button>`).join('')}${lost.length > 6 ? `<span>+${lost.length - 6} more in the queue</span>` : ''}</div>` : ''));
  }
  if (sc) for (const b of box.querySelectorAll('.rpin')) { const q = sc.anchor(Number(b.dataset.slot), 3.4); const ok = q && q.x >= 0 && q.y >= 0 && q.x <= sc.size.w && q.y <= sc.size.h; b.hidden = !ok; if (ok) { b.style.left = `${q.x.toFixed(1)}px`; b.style.top = `${q.y.toFixed(1)}px`; } }
}
function messageRows(list, currentId) {
  return list.map((x) => { const s = reportSlot(x);
    return `<article class="th-row${x.id === currentId ? ' on' : ''}${x.priority === 'P1' ? ' p1' : ''}"><button type="button" class="th-open" data-rep="${esc(x.id)}"><b>${esc(fmtTime(x.received_at))} · ${esc(senderName(x))} · ${esc(s == null ? 'room not known' : zname(s))}</b><span>${esc(x.transcript || (x.signal ? x.signal.kind : 'voice message'))}</span><em>${esc(reportStatus(x))}</em></button>`
      + `<div class="th-media">${x.has_audio ? `<button type="button" class="small-action" data-play="${esc(x.id)}">▶ Voice</button>` : ''}${x.has_photo ? `<button type="button" class="th-photo" data-rep="${esc(x.id)}"><img src="/api/inbox/${esc(x.id)}/photo" alt="Room photo" loading="lazy"></button>` : ''}</div></article>`; }).join('');
}
// Play a report's original audio. Phones often record very quietly, so the same gain the recogniser used (capped) is applied on playback.
let playCtx = null, playSrc = null;
async function playReport(id) {
  const it = (S.inbox || []).find((x) => x.id === id); const gain = Math.min(16, Math.max(1, Number(it && it.transcription && it.transcription.gain) || 1));
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!playCtx) playCtx = new AC(); if (playCtx.state === 'suspended') await playCtx.resume();
    const res = await fetch(`/api/inbox/${id}/audio`, { cache: 'no-store' }); if (!res.ok) throw new Error(`audio ${res.status}`);
    const buf = await playCtx.decodeAudioData(await res.arrayBuffer());
    try { if (playSrc) playSrc.stop(); } catch { /* already ended */ }
    const g = playCtx.createGain(); g.gain.value = gain; playSrc = playCtx.createBufferSource(); playSrc.buffer = buf; playSrc.connect(g).connect(playCtx.destination); playSrc.start();
    toast(gain > 1.5 ? `Playing the original · quiet recording, volume ×${Math.round(gain)}` : 'Playing the original');
  } catch (er) { toast(`Audio could not play: ${er.message}`, 'err'); }
}
function wireMessageRows(box) {
  box.querySelectorAll('[data-rep]').forEach((b) => { b.onclick = () => openReport(b.dataset.rep); });
  box.querySelectorAll('[data-play]').forEach((b) => { b.onclick = () => { playReport(b.dataset.play); }; });
}
// Mode card: when the incident type changes, the coordinator sees at once what changes and what to do — fixed, reviewed reminders.
const MODE_STEPS = {
  none: ['Routine sweep', 'Every room must be checked and named. Nothing counts as clear by default.', ['Give each warden a zone: “iPhone radio · scan QR”.', 'A room turns green only after a named, read-back report and your Apply.', 'Work the “Situation now” list from the top.', 'Close with “Review & finish” for the signed record.']],
  fire: ['Fire & smoke', 'Smoke and locked doors are separate facts. People reported inside come first.', ['Make sure the alarm is on and 112 is called.', 'No lifts. Never send anyone through a room with reported smoke.', 'Person reported inside → tell the fire brigade the room at once.', 'Unchecked rooms stay unknown — they are not empty.', 'When the brigade arrives: “Share the map” gives them the signed floor.']],
  earthquake: ['Earthquake', 'While it shakes nobody moves. After the shaking, check before anyone walks.', ['During shaking: tell everyone “Drop, cover, hold on”. Do not evacuate.', 'After shaking: switch the phase to “Post-shaking”.', 'Ask for injuries, gas smell and blocked doors room by room.', 'Leave only through checked rooms; no lifts; meet away from the building.']],
  shelter: ['Air alert / shelter', 'Everyone goes to the shelter now. Missing people come first.', ['Send everyone to the shelter room — do not send anyone outside.', 'Count who is in the shelter; ask phones “Are you in the shelter?”.', 'Rooms with a person reported are the priority list.', 'Stay until the official all-clear.']],
  blackout: ['Blackout', 'Phones keep working on battery; this Mac needs power.', ['Keep the Mac on battery or a UPS; the building Wi-Fi needs power too.', 'Check lifts for trapped people first.', 'Torches, no candles. Watch the age of the last map.', 'Reports queued on phones are sent when the link returns.']],
};
const MODE_STEPS_DE = {
  none: ['Kontrollgang', 'Jeden Raum einzeln prüfen. Ohne Meldung gilt kein Raum als frei.', ['Helfern Bereiche zuweisen: „iPhone-Funk · QR scannen“.', 'Ein Raum wird erst nach benannter, rückbestätigter Meldung und Ihrer Übernahme grün.', 'Die Liste „Aktuelle Lage“ von oben abarbeiten.', 'Mit „Prüfen und abschließen“ das signierte Protokoll erstellen.']],
  fire: ['Feuer und Rauch', 'Rauch und verschlossene Türen getrennt erfassen. Gemeldete Personen haben Vorrang.', ['Alarmierung und Notruf 112 sicherstellen.', 'Keine Aufzüge. Niemanden durch einen Raum mit gemeldetem Rauch schicken.', 'Gemeldete Person im Raum: Feuerwehr sofort über den Raum informieren.', 'Ungeprüfte Räume bleiben unbekannt, nicht leer.', 'Bei Ankunft der Feuerwehr den signierten Plan mit „Karte teilen“ übergeben.']],
  earthquake: ['Erdbeben', 'Während der Erschütterung Schutz suchen. Danach vor jeder Bewegung prüfen.', ['Während der Erschütterung: hinunter, Schutz suchen, festhalten. Nicht evakuieren.', 'Danach ausdrücklich zur Phase „Nach der Erschütterung“ wechseln.', 'Raumweise Verletzungen, Gasgeruch und versperrte Türen abfragen.', 'Nur über geprüfte Räume hinausgehen, keine Aufzüge, Treffpunkt abseits des Gebäudes.']],
  shelter: ['Luftalarm / Schutzraum', 'Schutzraum aufsuchen. Vermisste Personen haben Vorrang.', ['Alle in den vorgesehenen Schutzraum schicken, nicht nach draußen.', 'Personen im Schutzraum zählen und ihren Standort abfragen.', 'Räume mit gemeldeten Personen zuerst bearbeiten.', 'Bis zur offiziellen Entwarnung bleiben.']],
  blackout: ['Stromausfall', 'Telefone laufen mit Akku. Dieser Mac braucht Strom.', ['Mac mit Akku oder USV versorgen. Auch das Gebäude-WLAN braucht Strom.', 'Zuerst Aufzüge auf eingeschlossene Personen prüfen.', 'Taschenlampen statt Kerzen. Alter des letzten Kartenstands beachten.', 'Gespeicherte Telefonmeldungen werden bei erneuter Verbindung gesendet.']],
};
function renderModeCard() {
  const box = $('modeCard'); if (!box || !S.live) return;
  const mode = S.live.mode || 'none', modes = lang() === 'de' ? MODE_STEPS_DE : MODE_STEPS, m = modes[mode] || modes.none, phase = S.live.phase;
  const changed = S.cardMode !== undefined && S.cardMode !== mode; S.cardMode = mode;
  document.body.dataset.mode = mode;
  const steps = mode === 'earthquake' && phase === 'post_shaking' ? m[2].slice(1) : m[2];
  safeFill(box, `<details class="mode-card m-${esc(mode)}"${changed || S.modeOpen ? ' open' : ''}><summary><span class="mc-ico" aria-hidden="true">${esc((REGIME[mode] || REGIME.none)[0])}</span><span><b>${esc(m[0])}${mode === 'earthquake' && phase ? ' · ' + esc(phase === 'post_shaking' ? local('post-shaking', 'nach der Erschütterung') : local('shaking now', 'Erschütterung läuft')) : ''}</b><em>${esc(m[1])}</em></span><i>${esc(local('What to do', 'Vorgehen'))}</i></summary>
    <ol>${steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol><p class="mc-note">${esc(local('Reminder for the coordinator. Your building’s emergency plan and the emergency services come first.', 'Erinnerung für die Zentrale. Der Notfallplan des Gebäudes und die Anweisungen der Einsatzkräfte haben Vorrang.'))}</p></details>`);
  const d = box.querySelector('details'); d.ontoggle = () => { S.modeOpen = d.open; };
  if (changed) { box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash'); toast(`${m[0]}: ${m[1]}`); }
}
// Situation now: the open reports sorted by fixed rules on this Mac (no model, no cloud) — who needs help, where, and what to do next.
function renderSituation() {
  const box = $('situation'); if (!box) return; const v = shown();
  if (!v || S.replay != null) { box.hidden = true; return; }
  const pend = pendingItems(); const urgent = pend.filter((x) => x.priority === 'P1' || x.requires_help_resolution);
  const phones = new Set(pend.map(senderKey)); const noRoom = [...new Map(urgent.filter((x) => reportSlot(x) == null).map((x) => [senderKey(x), x])).values()];
  const helpRooms = [...new Map(urgent.filter((x) => reportSlot(x) != null).map((x) => [reportSlot(x), x])).values()];
  const ready = pend.filter((x) => reportReviewState(x) === 'ready' && !S.radio.blockedClear.has(x.id));
  const speakerPending = pend.filter((x) => ['correct', 'waiting'].includes(reportReviewState(x)));
  const smoke = [...new Set(pend.flatMap((x) => ((x.proposal || {}).items || []).filter((p) => (p.after || {}).smoke).map((p) => p.slot)))];
  const asked = pend.filter((x) => x.status === 'CLARIFICATION_REQUESTED');
  const todo = [];
  for (const x of helpRooms.slice(0, 3)) todo.push([x.id, 'p1', local(`Help needed in ${zname(reportSlot(x))} — ${senderName(x)}`, `Hilfe benötigt in ${zname(reportSlot(x))} — ${senderName(x)}`)]);
  for (const x of noRoom.slice(0, 3)) todo.push([x.id, 'p1', local(`${senderName(x)} needs help, room not known — ask for a photo or pick the room`, `${senderName(x)} braucht Hilfe, Raum unbekannt – Foto anfordern oder Raum wählen`)]);
  for (const s of smoke.slice(0, 2)) { const x = pend.find((q) => ((q.proposal || {}).items || []).some((p) => p.slot === s && (p.after || {}).smoke)); todo.push([x.id, 'am', local(`Unconfirmed smoke report: ${zname(s)} — review it`, `Unbestätigte Rauchmeldung: ${zname(s)} – prüfen`)]); }
  for (const x of ready.slice(0, 2)) todo.push([x.id, '', `${local('Ready to apply', 'Bereit zur Übernahme')}: ${reportSlot(x) != null ? zname(reportSlot(x)) : local('report', 'Meldung')} — ${senderName(x)}`]);
  for (const x of speakerPending.slice(0, 2)) todo.push([x.id, 'am', `${reportReviewState(x) === 'correct' ? local('Needs a corrected report', 'Korrigierte Meldung nötig') : local('Waiting for speaker confirmation', 'Bestätigung der meldenden Person ausstehend')}: ${reportSlot(x) != null ? zname(reportSlot(x)) : local('report', 'Meldung')} — ${senderName(x)}`]);
  const c = v.counts;
  const stat = (n, label, cls) => `<div class="sit-n ${cls || ''}"><b>${n}</b><span>${esc(label)}</span></div>`;
  safeFill(box, `<header><h3>${esc(local('Situation now', 'Aktuelle Lage'))}</h3><span>${esc(local('sorted on this Mac by fixed rules · no cloud', 'feste Regeln auf diesem Mac · keine Cloud'))}</span></header>
    <div class="sit-stats">${stat(urgent.length, local('help requests', 'Hilferufe'), urgent.length ? 'p1' : '')}${stat(phones.size, local('phones waiting', 'Telefone warten'))}${stat(noRoom.length, local('room not known', 'Raum unbekannt'), noRoom.length ? 'am' : '')}${stat(c.NO_REPORT, local('rooms unchecked', 'Räume ungeprüft'))}${stat(c.PERSON_INSIDE, local('person inside', 'Person im Raum'), c.PERSON_INSIDE ? 'p1' : '')}${stat(asked.length, local('asked to clarify', 'Rückfragen'))}</div>
    ${todo.length ? `<ol class="sit-todo">${todo.slice(0, 3).map(([id, cls, text]) => `<li><button type="button" class="${cls}" data-rep="${esc(id)}">${esc(text)}</button></li>`).join('')}</ol>` : `<p class="sit-calm">${esc(local(`No open reports. ${c.NO_REPORT} rooms are still unchecked.`, `Keine offenen Meldungen. ${c.NO_REPORT} Räume sind noch ungeprüft.`))}</p>`}`);
  box.hidden = false; box.querySelectorAll('[data-rep]').forEach((b) => { b.onclick = () => openReport(b.dataset.rep); });
}
// Everything one phone has sent, under the open report: voice (play), words, photo — newest first. A click opens that message.
function renderThread(it) {
  const box = $('threadBox'); if (!box) return;
  const all = it ? (S.inbox || []).filter((x) => senderKey(x) === senderKey(it)).sort((p, q) => Date.parse(q.received_at || 0) - Date.parse(p.received_at || 0)) : [];
  if (!it || all.length < 2 && !it.has_photo) { box.hidden = true; box.replaceChildren(); return; }
  box.hidden = false;
  safeFill(box, `<h3>📱 ${esc(senderName(it))} <span>${all.length} message${all.length === 1 ? '' : 's'} from this phone</span></h3>` + messageRows(all, it.id));
  wireMessageRows(box);
}
function drawLeader() {
  const svg = $('leader'); const card = document.querySelector('#card .report-card, #card .room-card');
  const slot = S.leaderSlot;
  if (!card || slot == null || S.view === 'source' || window.innerWidth < 1100) { svg.replaceChildren(); return; }
  const desk = $('desk').getBoundingClientRect(); const st = $('stage').getBoundingClientRect(); const cb = card.getBoundingClientRect();
  let a = null;
  const lab = S.view === 'building' ? document.querySelector(`#labels .lbl[data-slot="${slot}"]`) : null;
  if (lab) { const r = lab.getBoundingClientRect(); a = { x: r.right + 3, y: r.top + r.height / 2 }; }
  else if (S.view === 'building' && S.scene) { const q = S.scene.anchor(slot, 0.6); if (q) a = { x: st.left + q.x, y: st.top + q.y }; }
  else { const el = document.querySelector(`#plan2d [data-slot="${slot}"]`); if (el) { const r = el.getBoundingClientRect(); a = { x: r.left + r.width / 2, y: r.top + r.height / 2 }; } }
  if (!a || a.x < st.left || a.x > st.right || a.y < st.top || a.y > st.bottom) { svg.replaceChildren(); return; }
  const b = { x: cb.left - 2, y: cb.top + Math.min(64, cb.height / 2) };
  const x1 = a.x - desk.left, y1 = a.y - desk.top, x2 = b.x - desk.left, y2 = b.y - desk.top, mx = x1 + (x2 - x1) * 0.55;
  svg.setAttribute('viewBox', `0 0 ${desk.width} ${desk.height}`);
  safeFill(svg, `<path d="M${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="#a57a45" stroke-width="1"/><circle cx="${x1}" cy="${y1}" r="3" fill="#fff8ee" stroke="#a57a45" stroke-width="1.2"/><circle cx="${x2}" cy="${y2}" r="2.5" fill="#a57a45"/>`);
}

// ------------------------------------------------------------------ colour legend + last radio words under the scene
function renderTac() {
  const bar = $('tacBar');
  const words = (S.inbox || []).filter((x) => x.transcript).sort((a, b) => Date.parse(b.received_at || 0) - Date.parse(a.received_at || 0))[0];
  const key = [['tac-no', local('UNCHECKED', 'UNGEPRÜFT')], ['tac-clear', local('CHECKED & CLEAR', 'GEPRÜFT · FREI')], ['tac-lock', local('RECHECK / LOCKED', 'NACHPRÜFEN / VERSCHLOSSEN')], ['tac-person', local('PERSON INSIDE', 'PERSON IM RAUM')]];
  safeFill(bar, `<div class="tac-legend">${key.map(([c, l]) => `<span class="${c}"><i></i>${esc(l)}</span>`).join('')}</div>`
    + `<div class="tac-radio" title="${esc(words ? words.transcript : '')}"><b>🎙 ${esc(local('Radio', 'Funk'))}${words && words.callsign ? ' · ' + esc(words.callsign) : ''}:</b> `
    + (words ? `<q>${esc(words.transcript)}</q>` : `<span>${esc(local('waiting for the first report', 'Warten auf erste Meldung'))}</span>`) + '</div>');
}

// ------------------------------------------------------------------ header, counts, context
function renderHeader() {
  const v = shown(); if (!v) return;
  const c = v.counts, n = v.n;
  // the main board: rooms nobody has checked yet (blind spots), then compact clear / recheck / person
  safeFill($('metrics'), `<div class="metric m-NO_REPORT m-board" data-k="NO_REPORT"><b>${c.NO_REPORT}</b><span><em>${esc(local('UNCHECKED', 'UNGEPRÜFT'))}</em><i>${esc(local('BLIND SPOTS LEFT', 'OFFENE BEREICHE'))}</i></span></div>`
    + [['REPORTED_CLEAR', 'clear'], ['UNCONFIRMED', 'recheck'], ['PERSON_INSIDE', 'person']]
      .map(([k, l]) => `<div class="metric m-${k}" data-k="${k}"><b>${c[k]}</b><span>${esc(t(l))}</span></div>`).join('') + `<div class="metric-of">${esc(t('ofRooms', n))}</div>`);
  renderTac();
  const drill = S.sess.origin === 'simulation';
  $('kindTag').textContent = drill ? (lang() === 'de' ? 'ÜBUNG /' : 'DRILL /') : (lang() === 'de' ? 'EINSATZ /' : 'LIVE /');
  $('railKind').textContent = drill ? t('drillTag') : t('liveTag'); $('mobKind').textContent = drill ? (lang() === 'de' ? 'Übung' : 'Drill') : (lang() === 'de' ? 'Vorfall' : 'Live');
  $('modeSel').value = S.live.mode; $('phaseSel').hidden = S.live.mode !== 'earthquake'; if (S.live.phase) $('phaseSel').value = S.live.phase;
  $('title').textContent = t('modes')[S.live.mode] || 'SWEEP';
  const site = S.manifest.name.split('—')[0].trim();
  $('railVenue').textContent = `${site} · ${S.manifest.zones.length} ${local('rooms', 'Räume')}`; $('railVenue').title = site;
  $('venueName').textContent = site.split(' · ')[0];
  const levels = (S.manifest.floors || []).map((floor) => floor.name.split(' · ')[0]);
  const floorMeta = [levels.join(' / '), local(`${n} rooms`, `${n} Räume`), `op ${v.op_rev}`].filter(Boolean);
  $('floorCtx').textContent = S.geo && S.geo.template ? t('schematic') : (S.geo ? local('Approved photo model · uncalibrated', 'Fotomodell · nicht kalibriert') : t('schematic'));
  $('plate').textContent = floorMeta.join('  ·  ');
  $('ruleR').textContent = `${S.geo && S.geo.calibrated ? '' : (lang() === 'de' ? 'nicht maßstabsgetreu · Wandhöhe schematisch' : 'not to scale · wall height illustrative')}`;
  const pol = S.live.policy || {};
  const modeLine = {
    none: lang() === 'de' ? 'Rundgang: offene Raumprüfungen, Aufträge und letzte bestätigte Meldung.' : 'Routine sweep: open room checks, assignments and the latest accepted report.',
    fire: lang() === 'de' ? 'Brand: bestätigte Rauch- und Türmeldungen. Wege nicht vor Ort geprüft; Routen fehlen oder sind als Simulation markiert.' : 'Fire & smoke: accepted smoke and locked-door overlays with report times. Topology is not venue-reviewed — routes are unavailable or marked simulation.',
    earthquake: S.live.phase === 'active_shaking' ? (lang() === 'de' ? 'Erdbeben · aktive Erschütterung: Bewegungslinien ausgeblendet.' : 'Earthquake · active shaking: movement lines suppressed. Change phase explicitly before any route.') : (lang() === 'de' ? 'Erdbeben · danach: neue Schäden und blockierte Wege prüfen.' : 'Earthquake · post-shaking: review newly reported damage and blocked passages.'),
    shelter: (pol.targets || []).length ? (lang() === 'de' ? 'Schutzraum: Ziel aus geprüftem Standortprofil.' : 'Shelter: target from the reviewed profile.') : (lang() === 'de' ? 'Kein geprüftes Schutzziel im Standortprofil. Ein Raumname allein bestimmt kein Ziel.' : 'Shelter target unavailable — no reviewed shelter in this venue profile. A room is never chosen because its name sounds suitable.'),
    blackout: lang() === 'de' ? 'Stromausfall: belegt weder einen blockierten Weg noch einen leeren Bereich. Meldungen über lokales WLAN bleiben möglich.' : 'Blackout: an outage alone proves neither a blocked passage nor an empty area. Phones on the local Wi-Fi can still report.',
  }[S.live.mode];
  safeFill($('ctxLine'), `<span>${esc(t('modes')[S.live.mode])}</span>${esc(modeLine)} <em>${esc(lang() === 'de' ? 'Regelquelle' : 'Policy source')}: ${esc(pol.provenance || '—')} · ${esc(pol.review || '—')}</em>`);
  document.body.classList.toggle('is-drill', drill);
}

// ------------------------------------------------------------------ right column: report card, responder preview, rows
function stateTxt(a) { if (!a) return '—'; return [t('states')[a.inspection] || a.inspection, a.door === 'LOCKED' ? t('locked') : '', a.smoke ? t('smoke') : ''].filter(Boolean).join(' + '); }
function reportSources(item, proposal) {
  const sources = [];
  if (item.signal) sources.push(local('One-tap field signal', 'Direktmeldung vom Telefon'));
  if (item.transcription?.status === 'DONE' && item.transcription.engine) {
    const engine = item.transcription.engine;
    sources.push(local('Transcript · ', 'Transkript · ') + (engine === 'mlx_whisper' ? 'Whisper' : engine));
  }
  if (proposal.engine && !(proposal.engine === 'qwen' && healthCache?.st?.distil?.state === 'ready')) {
    const name = {qwen: 'Qwen', rules: local('local rules', 'lokale Regeln')}[proposal.engine] || proposal.engine;
    sources.push(local('Analysis · ', 'Auswertung · ') + name);
  }
  return sources.join('  /  ');
}
function proposalPartners(item, proposal) {
  const h = healthCache?.h || {}, ds = healthCache?.st?.distil;
  const labels = [];
  if (proposal.engine === 'qwen' && ds?.state === 'ready') {
    const f1 = Number.isFinite(ds.measured?.f1) ? ` · ${(ds.measured.f1 * 100).toFixed(1)}% F1` : '';
    labels.push(`⚡ Distil Labs · ${(ds.model || 'Qwen').replace('-Distil-LoRA-', ' ')}${f1}`);
  }
  if (item.speaker?.readback && h.Phonon?.state === 'ready') labels.push(local('🔊 Gradium · Local read-back', '🔊 Gradium · Lokale Rückfrage'));
  return labels.length ? `<div class="report-partners">${labels.map(label => `<span>${esc(label)}</span>`).join('')}</div>` : '';
}
function reportStatus(item) {
  if (item.status === 'APPLIED') return `${t('applied')} · ${local('revision', 'Revision')} ${item.applied_op_rev}`;
  if (reportReviewState(item) === 'correct') return local('Needs a corrected report', 'Korrigierte Meldung nötig');
  if (reportReviewState(item) === 'waiting') return local('Waiting for speaker confirmation', 'Bestätigung der meldenden Person ausstehend');
  return {
    RECEIVED: local('Received', 'Empfangen'),
    PROPOSAL_READY: local('Ready to review', 'Zur Prüfung bereit'),
    NEEDS_REVIEW: local('Needs review', 'Prüfung nötig'),
    CLARIFICATION_REQUESTED: local('Clarification requested', 'Rückfrage offen'),
    KEPT_UNVERIFIED: local('Unverified', 'Unbestätigt'),
    DISMISSED: local('Dismissed', 'Verworfen'),
  }[item.status] || local('Review status', 'Prüfstatus');
}
function renderCard() {
  const el = $('card'); const v = shown();
  const it = S.replay == null ? currentReport() : null;
  renderThread(it); if (!it && $('replyBox')) { $('replyBox').hidden = true; $('replyBox').replaceChildren(); }
  if (it) {
    const previousCard = el.querySelector('[data-report]');
    const active = el.contains(document.activeElement) && previousCard?.dataset.report === it.id ? document.activeElement : null;
    const pr = it.proposal || {}; const items = pr.items || [];
    const slot = items.length ? items[0].slot : (it.rooms_named || [])[0];
    S.leaderSlot = typeof slot === 'number' ? slot : null;
    const blocked = S.radio.blockedClear.has(it.id);
    const ready = reportReviewState(it) === 'ready' && !blocked;
    const pending = it.transcription && it.transcription.status === 'PENDING';
    const quoteSpans = items.flatMap((p) => p.quotes || (p.quote ? [p.quote] : []));
    const tr = it.transcript ? esc(it.transcript) : `<span class="muted">${pending ? (lang() === 'de' ? 'Transkription auf diesem Mac…' : 'Transcribing on this Mac…') : (lang() === 'de' ? 'Kein Transkript – Aufnahme anhören' : 'No transcript — listen to the recording')}</span>`;
    let marked = tr;
    // highlight by the verified offsets: the final quote is marked, a statement the speaker corrected is struck through
    const raw = it.transcript || ''; const spans = [];
    for (const p of items) {
      if (Number.isInteger(p.start_cp) && Number.isInteger(p.end_cp) && raw.slice(p.start_cp, p.end_cp) === p.quote) spans.push([p.start_cp, p.end_cp, 'final']);
      for (const q of (p.quotes || []).slice(0, -1)) { const i = q && q !== p.quote ? raw.indexOf(q) : -1; if (i >= 0) spans.push([i, i + q.length, 'retracted']); }
    }
    spans.sort((a, b) => a[0] - b[0]);
    const clean = spans.filter((s, i) => i === 0 || s[0] >= spans[i - 1][1]);
    if (raw && clean.length) {
      let at = 0; marked = '';
      for (const [a, b, k] of clean) { marked += esc(raw.slice(at, a)) + (k === 'final' ? `<mark>${esc(raw.slice(a, b))}</mark>` : `<s class="retracted" title="${esc(lang() === 'de' ? 'von der meldenden Person korrigiert' : 'corrected by the speaker')}">${esc(raw.slice(a, b))}</s>`); at = b; }
      marked += esc(raw.slice(at));
    } else for (const q of quoteSpans) { const qq = esc(q).replace(/[—\s]+$/, ''); if (qq.length > 3) marked = marked.replace(qq, `<mark>${qq}</mark>`); }
    const rows = items.map((p) => `<div class="pc-row">${items.length > 1 ? `<b>${esc(zname(p.slot))}</b>` : ''}<span class="was">${esc(t('before'))}: ${esc(stateTxt(p.before))}</span><span class="arrow">→</span><span class="now">${esc(stateTxt(p.after))}</span></div>`).join('');
    const why = items.map((p) => p.correction ? (lang() === 'de' ? `Die Person hat sich korrigiert: Es zählt die spätere Aussage („${p.quote}“). Ein verschlossener Raum gilt nicht als frei.` : `The speaker corrected themselves; the later statement counts (“${p.quote}”). A room behind a locked door cannot be reported clear.`) : (lang() === 'de' ? `Belegt durch das Zitat „${p.quote}“.` : `Grounded in the quote “${p.quote}”.`)).join(' ');
    const unc = [pr.issue, it.corroboration, it.identity, (it.priority_reasons || []).join('; ')].filter(Boolean).map(esc).join(' · ');
    const reportedAt = Date.parse(it.reported_on_phone_at);
    const receivedAt = Date.parse(it.received_at);
    const delayed = Number.isFinite(reportedAt) && receivedAt - reportedAt > 30000;
    const conflict = S.radio.conflicts.has(it.id);
    const resolutionNote = it.resolution_note || [...(it.audit || [])].reverse().find(entry => entry.stage === 'coordinator_dismiss')?.detail;
    const tag = it.priority === 'P1' ? 'P1 · URGENT' : it.priority || '';
    safeFill(el, `<article class="report-card ${ready ? 'is-pending' : 'is-review'} pri-${it.priority || 'P3'}" data-report="${esc(it.id)}">
      <header><span class="card-code">${esc(lang() === 'de' ? 'Meldung vor Ort' : 'Field report')} · ${esc(it.callsign || '?')} · ${esc(fmtTime(it.received_at))}</span><span class="phase">${esc(tag)} · ${esc(({ APPLIED: t('applied'), DISMISSED: local('Dismissed', 'Verworfen'), CLARIFICATION_REQUESTED: local('Clarification requested', 'Rückfrage gestellt'), KEPT_UNVERIFIED: local('Unverified', 'Unbestätigt') })[it.status] || (ready ? t('awaiting') : local('Needs review', 'Prüfung nötig')))}</span></header>
      <h2>${esc(typeof slot === 'number' ? zname(slot) : (lang() === 'de' ? 'Ort nicht genannt' : 'Location not named'))}</h2>
      ${delayed ? '<p class="small">' + esc(local('Recorded on the phone', 'Auf dem Telefon erfasst')) + ' · ' + esc(fmtTime(it.reported_on_phone_at)) + ' / ' + esc(local('Received by the Mac', 'Am Mac empfangen')) + ' · ' + esc(fmtTime(it.received_at)) + '</p>' : ''}
      <p class="report-quote">${it.signal ? marked : '“' + marked + '”'}</p>
      ${it.speaker && it.speaker.readback && ['confirmed', 'rejected'].includes(it.speaker.state) ? `<p class="report-speaker sp-${esc(it.speaker.state)}">${it.speaker.state === 'confirmed' ? '✓ ' + esc(lang() === 'de' ? `${it.callsign} bestätigt am Telefon: „${it.speaker.confirmed_text}“` : `${it.callsign} confirmed on the phone: “${it.speaker.confirmed_text}”`) : esc(lang() === 'de' ? `${it.callsign} hat „${it.speaker.confirmed_text}“ als falsch zurückgewiesen. Diese Version ist gesperrt. Korrigierte Meldung anfordern.` : `${it.callsign} answered “No — not right” to “${it.speaker.confirmed_text}”. This version cannot be applied — ask for a corrected report.`)}</p>` : ''}
      ${conflict ? '<p class="rq-conflict">' + esc(blocked ? local('Clear is blocked while help is outstanding in this room.', '„Frei“ bleibt gesperrt, solange ein Hilferuf für diesen Raum offen ist.') :
        local('Conflicting reports for this room. Review the individual accounts.', 'Widersprüchliche Raummeldungen. Einzelne Aussagen prüfen.')) + '</p>' : ''}
      ${resolutionNote ? '<p class="small">' + esc(local('Coordinator’s reason', 'Begründung der Koordination')) + ' · ' + esc(resolutionNote) + '</p>' : ''}
      <div class="card-meta"><button class="small-action" id="playBtn" type="button" ${it.has_audio ? '' : 'disabled'}>▶ ${esc(t('play'))}</button><span class="mono">${esc(it.has_audio ? `${(it.transcription || {}).engine || ''} ${(it.transcription || {}).latency_s ? '· ' + it.transcription.latency_s + ' s' : ''}` : (it.signal ? local('Field button', 'Telefontaste') : local('Typed', 'Textmeldung')))}</span></div>
      ${it.signal || it.transcription?.status === 'DONE' || pr.engine ? `<p class="evidence-source">${esc(reportSources(it, pr))}</p>` : ''}
      ${proposalPartners(it, pr)}
      ${it.has_photo ? `<figure class="report-photo"><img src="/api/inbox/${esc(it.id)}/photo" alt="Room photo sent from the speaker's phone" loading="lazy"><figcaption>${esc('Room photo from the phone · stays on this Mac · not part of any export')}</figcaption></figure>` : ''}
      ${S.replay == null && (it.has_photo || radioFacts(it).slot == null) && !['APPLIED', 'DISMISSED'].includes(it.status) ? `<div class="locate"><label for="locSel">${esc(it.coordinator_room ? `Room confirmed: ${it.coordinator_room.name}` : 'Which room is this? The speaker is told your choice.')}</label><div><select id="locSel"><option value="">Choose the room…</option>${S.manifest.zones.map((z) => `<option value="${z.slot}"${it.coordinator_room && it.coordinator_room.slot === z.slot ? ' selected' : ''}>${esc(z.name)}</option>`).join('')}</select><button class="small-action" id="locBtn" type="button">Confirm room</button></div></div>` : ''}
      ${rows ? `<div class="proposal"><div class="pl-h">${esc(t('proposed'))} </div>${rows}</div>` : `<div class="proposal empty" title="${esc(pr.issue || '')}">${esc(it.priority === 'P1' || it.requires_help_resolution ? 'Urgent help request — needs your action: confirm the room or reply to the phone.' : 'No map change proposed — ask to clarify, reply to the phone, or keep unverified.')}</div>`}
      ${(why && rows) || unc ? `<details class="whyd"${S.detailOpen.has(it.id) ? ' open' : ''}><summary>${esc(t('why'))} · ${esc(t('uncertain'))}</summary>${why && rows ? `<p class="why">${esc(why)}</p>` : ''}${unc ? `<p class="unc"><b>${esc(t('uncertain'))}:</b> ${unc}</p>` : ''}</details>` : ''}
      ${it.optical ? '<p class="small"><b>' + esc(local('Unsigned portable report','Unsignierte QR-Meldung')) + '</b> · ' + esc(it.optical.room_slot == null ? local('room unknown','Raum nicht angegeben') : zname(it.optical.room_slot)) + (it.optical.note && it.optical.kind !== 'text' ? ' · ' + esc(it.optical.note) : '') + '</p>' : ''}
      <footer>${it.requires_help_resolution ? '<button class="ask-clarify" id="resolveHelpBtn" type="button">' + esc(local('Resolve help request', 'Hilferuf abschließen')) + '</button>' : ''}<button class="ask-clarify" id="clarBtn" type="button" ${['APPLIED','DISMISSED'].includes(it.status) ? 'disabled' : ''}>${esc(t('clarify'))}</button><button class="ask-clarify" id="keepBtn" type="button" ${['APPLIED','DISMISSED'].includes(it.status) ? 'disabled' : ''}>${esc(t('keep'))}</button><button class="apply-report" id="applyBtn" type="button" ${ready && !it.apply_blocked ? '' : 'disabled'} ${it.apply_blocked ? `title="${esc(local('The speaker said this reading is not right', 'Die meldende Person hat die Rückmeldung zurückgewiesen'))}"` : ''}>${esc(t('apply'))} →</button></footer>
    </article>`);
    const whyDetail = el.querySelector('.whyd');
    if (whyDetail) whyDetail.ontoggle = () => {
      if (!whyDetail.isConnected) return;
      if (whyDetail.open) S.detailOpen.add(it.id); else S.detailOpen.delete(it.id);
    };
    if (active?.id) document.getElementById(active.id)?.focus({preventScroll:true});
    else if (active?.tagName === 'SUMMARY') whyDetail?.querySelector('summary').focus({preventScroll:true});
    $('playBtn').onclick = () => { playReport(it.id); };
    { const rb = $('replyBox'); const can = S.replay == null && !['DISMISSED'].includes(it.status); rb.hidden = !can; if (can) safeFill(rb, `<details class="reply"><summary>💬 Reply to this phone · shown and spoken there</summary><div class="reply-quick">${['Help is on the way. Stay where you are.', 'Which room are you in? Read the sign on the nearest door.', 'Send a photo of what is around you.'].map((q) => `<button type="button" class="small-action" data-msg="${esc(q)}">${esc(q)}</button>`).join('')}</div><div><input id="msgIn" type="text" maxlength="200" placeholder="Type a short message or question…" autocomplete="off"><button class="small-action" id="msgSend" type="button">Send</button></div></details>`); else rb.replaceChildren(); }
    { const sendMsg = async (text) => { if (!text.trim()) return; try { await api(`/api/inbox/${it.id}/message`, { method: 'POST', body: JSON.stringify({ text }) }); toast('Sent to the phone'); if ($('msgIn')) $('msgIn').value = ''; } catch (er) { toast(er.message, 'err'); } };
      if ($('msgSend')) { $('msgSend').onclick = () => sendMsg($('msgIn').value); $('msgIn').onkeydown = (e) => { if (e.key === 'Enter') sendMsg($('msgIn').value); }; }
      $('replyBox').querySelectorAll('[data-msg]').forEach((b) => { b.onclick = () => sendMsg(b.dataset.msg); }); }
    if ($('locBtn')) $('locBtn').onclick = async () => { const v = $('locSel').value; if (v === '') { toast('Choose the room first', 'err'); return; }
      try { const r = await api(`/api/inbox/${it.id}/locate`, { method: 'POST', body: JSON.stringify({ slot: Number(v) }) }); toast(`Room confirmed: ${r.room.name} — sent to the phone`); S.selRoom = r.room.slot; S.leaderSlot = r.room.slot; await refresh(true); } catch (er) { toast(er.message, 'err'); } };
    $('applyBtn').onclick = () => applyReport(it);
    if ($('resolveHelpBtn')) $('resolveHelpBtn').onclick = async () => {
      const note = window.prompt(local('What resolved this individual request? Record the reason.', 'Was hat diesen Hilferuf erledigt? Begründung dokumentieren.'));
      if (!note?.trim()) return;
      try {
        await api(`/api/inbox/${it.id}/dismiss`, { method: 'POST', body: JSON.stringify({note: note.trim()}) });
        await refresh(true);
      } catch (error) { toast(error.message, 'err'); }
    };
    $('clarBtn').onclick = () => decide(it, 'clarify'); $('keepBtn').onclick = () => decide(it, 'keep');
    return;
  }
  // an unsigned responder return waits for the coordinator: confirm → recheck required (never clear), or dismiss
  const ret = S.replay == null && S.selRoom == null ? ((S.live?.pending || [])[0] || null) : null;
  if (ret) {
    S.leaderSlot = ret.slot;
    safeFill(el, `<article class="report-card is-review" data-return="${esc(ret.id)}"><header><span class="card-code">${esc(lang() === 'de' ? 'Rückmeldung der Einsatzkraft · unsigniert' : 'Responder return · unsigned')} · ${esc(fmtTime(ret.since_iso))}</span><span class="phase">${esc(t('awaiting'))}</span></header>
      <h2>${esc(ret.name)}</h2><p class="report-quote">“${esc(ret.transcript)}”</p>
      <div class="proposal"><div class="pl-h">${esc(t('proposed'))}</div><div class="pc-row"><b>${esc(ret.name)}</b><span class="arrow">→</span><span class="now">${esc(t('states').UNCONFIRMED)}</span></div></div>
      <p class="why small">${esc(lang() === 'de' ? 'Eine Rückmeldung setzt den Raum nicht auf „frei“. Bestätigung fordert eine Nachprüfung; Rauch- und Türmerkmale bleiben erhalten.' : 'A return never clears a room: confirming requests a recheck; smoke and lock flags stay.')}</p>
      <footer><button class="ask-clarify" id="retDis" type="button">${esc(lang() === 'de' ? 'Verwerfen' : 'Dismiss')}</button><button class="apply-report" id="retOk" type="button">${esc(lang() === 'de' ? 'Bestätigen → nachprüfen' : 'Confirm → recheck')}</button></footer></article>`);
    const go = async (act) => { try { await api(`/api/sessions/${S.u}/responder-report/${ret.id}/${act}`, { method: 'POST', body: JSON.stringify({ reviewed_op_rev: S.live.op_rev }) }); await refresh(true); } catch (e) { toast(e.message, 'err'); } };
    $('retOk').onclick = () => go('confirm'); $('retDis').onclick = () => go('dismiss');
    return;
  }
  // a room card (selection without a pending report, or replay)
  const slot = S.selRoom;
  if (slot == null || !v) { S.leaderSlot = null; safeFill(el, `<article class="room-card empty-card"><p>${esc(S.inboxStale ? local('Radio inbox unavailable', 'Meldungseingang nicht erreichbar') : local('No field reports yet. Nothing on the map changes until you apply a report.', 'Noch keine Meldungen. Die Karte ändert sich erst nach Ihrer Freigabe.'))}</p><div class="empty-acts"><button class="action-red" id="emptyPhone" type="button">${esc(local('Connect a phone', 'Telefon verbinden'))}</button><button class="action-paper" id="emptyDemo" type="button">▶ ${esc(local('Watch product demo', 'Produktdemo'))}</button></div></article>`);
  if ($('emptyPhone')) $('emptyPhone').onclick = () => SH.open(ctx, 'radio');
  if ($('emptyDemo')) $('emptyDemo').onclick = async () => { const m = await import('/atlas/demo.js?v=20261129mac4'); m.openDemo(ctx); }; return; }
  S.leaderSlot = slot;
  const z = v.zones[slot]; const ev = (z.evidence || []).slice(0, 3);
  safeFill(el, `<article class="room-card s-${z.inspection}"><header><span class="card-code">${esc(lang() === 'de' ? 'Raum' : 'Room')} · ${esc(S.manifest.zones[slot].id)}</span><span class="phase">${S.replay != null ? esc(t('historical')) + ' · op ' + S.replay : 'op ' + v.op_rev}</span></header>
    <h2>${esc(zname(slot))}</h2><div class="state-line"><span class="dot"></span><b>${esc(stateTxt(z))}</b></div>
    ${ev.length ? ev.map((e) => e.role === 'superseded' ? `<p class="report-quote small superseded"><s>“${esc(e.quote)}”</s> <span class="muted mono">${esc(lang() === 'de' ? 'von der meldenden Person zurückgezogen → „' + (e.superseded_by || '') + '»' : 'retracted by the speaker → “' + (e.superseded_by || '') + '”')}</span></p>` : `<p class="report-quote small">“${esc(e.quote)}” <span class="muted mono">${esc(e.callsign || '')} · ${esc(fmtTime(e.at))}</span></p>`).join('') : `<p class="muted">${esc(lang() === 'de' ? 'Keine bestätigte Meldung. Zustand unbekannt, nicht als sicher bewertet.' : 'No accepted report. Unknown — not safe.')}</p>`}
    ${(z.assigned || []).length ? `<p class="small">${esc(lang() === 'de' ? 'Zugewiesen' : 'Assigned')}: ${z.assigned.map((a) => esc(`${a.assignee} · ${a.task} · ${a.state}`)).join(', ')}</p>` : ''}
    ${S.replay == null ? `<footer><button class="small-action" id="assignBtn" type="button">${esc(lang() === 'de' ? 'Prüfung zuweisen' : 'Assign a check')}</button><button class="small-action" id="recRoom" type="button">${esc(t('record'))}</button><button class="small-action" id="routeNow" type="button">🧭 ${esc(local('Route now', 'Aktuelle Weghinweise'))}</button></footer><div id="routeOut" class="route-out" hidden aria-live="polite"></div>
    <section class="room-hist" id="roomHist"></section>
    <details class="landmarks" id="lmBox"><summary>Landmarks · how people describe this room</summary><p class="small" id="lmAuto"></p><label for="lmIn" class="small">Up to three short phrases, comma-separated (for example: red sofa, piano, big window)</label><div><input id="lmIn" type="text" maxlength="130" autocomplete="off"><button class="small-action" id="lmSave" type="button">Save</button></div></details>` : ''}</article>`);
  if ($('roomHist')) { const hist = (S.inbox || []).filter((x) => reportSlot(x) === slot || ((x.proposal || {}).items || []).some((p) => p.slot === slot)).sort((p, q) => Date.parse(q.received_at || 0) - Date.parse(p.received_at || 0));
    safeFill($('roomHist'), `<h3>History of this room <span>${hist.length} report${hist.length === 1 ? '' : 's'}</span></h3>` + (hist.length ? messageRows(hist, null) : '<p class="small">No report has named this room yet.</p>')); wireMessageRows($('roomHist')); }
  if ($('lmBox')) { $('lmBox').ontoggle = async () => { if (!$('lmBox').open) return; try { const d = await api(`/api/landmarks?session_uuid=${S.u}`); const z = d.zones.find((x) => x.slot === slot) || { auto: [], custom: [] };
      $('lmAuto').textContent = z.auto.length ? `From the plan: ${z.auto.join(', ')}` : 'Nothing derived from the plan for this room.'; $('lmIn').value = z.custom.join(', '); } catch (er) { $('lmAuto').textContent = er.message; } };
    $('lmSave').onclick = async () => { try { const r = await api('/api/landmarks', { method: 'POST', body: JSON.stringify({ session_uuid: S.u, slot, words: $('lmIn').value.split(',').map((x) => x.trim()).filter(Boolean) }) }); $('lmIn').value = r.custom.join(', '); toast('Landmarks saved'); } catch (er) { toast(er.message, 'err'); } }; }
  if ($('routeNow')) $('routeNow').onclick = () => routeNow(slot);
  if ($('assignBtn')) $('assignBtn').onclick = () => SH.open(ctx, 'team', { slot });
  if ($('recRoom')) $('recRoom').onclick = () => SH.open(ctx, 'record', { slot });
}
// 🧭 the same deterministic guidance a phone gets, for any room (coordinator view = full picture), with local Phonon voice
async function routeNow(slot) {
  const out = $('routeOut'); if (!out) return;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  out.hidden = false; out.replaceChildren(el('p', 'small', local('Checking…', 'Wird geprüft…')));
  try {
    const g = await api(`/api/sessions/${encodeURIComponent(S.u)}/guidance?slot=${slot}&lang=${lang()}`);
    const parts = [el('p', 'small muted', `${local('Confirmed revision', 'Bestätigte Revision')} #${g.op_rev} · ${g.status}`), el('p', 'route-head', g.headline)];
    if ((g.path_rooms || []).length > 1) parts.push(el('p', 'small', g.path_rooms.join(' → ')));
    parts.push(el('p', 'small', g.advice));
    const say = el('button', 'small-action', `🔊 ${local('Speak (local voice)', 'Vorlesen (lokale Stimme)')}`); say.type = 'button';
    say.onclick = async () => {
      say.disabled = true;
      try {
        const r = await api('/api/dispatch-tts', { method: 'POST', body: JSON.stringify({ text: String(g.headline).slice(0, 200) }) });
        const path = SweepDOM.apiPath(r.tts_url);
        for (let i = 0; i < 30; i++) {
          const a = await fetch(path, { cache: 'no-store', redirect: 'error', credentials: 'same-origin' });
          if (a.ok) { await new Audio(URL.createObjectURL(await a.blob())).play().catch(() => {}); break; }
          await new Promise((res) => setTimeout(res, 400));
        }
      } catch (e) { say.textContent = `🔊 ${local('voice unavailable', 'Sprachausgabe nicht verfügbar')}: ${e.message}`; }
      finally { say.disabled = false; }
    };
    parts.push(say);
    out.replaceChildren(...parts);
  } catch (e) { out.replaceChildren(el('p', 'small', `${local('Route summary unavailable', 'Weghinweise nicht verfügbar')}: ${e.message}`)); }
}
function renderHandoff() {
  const el = $('handoff'); const p = S.preview;
  if (!p || S.replay != null) { el.replaceChildren(); return; }
  const slot = S.leaderSlot;
  let focus = '';
  if (p.kind === 'groups') {
    const gi = slot != null ? p.slot_group[String(slot)] : null; const g = gi != null ? p.groups[gi] : null;
    const codeTxt = { 0: lang() === 'de' ? 'nicht vollständig geprüft' : 'not all checked', 1: lang() === 'de' ? 'frei' : 'clear', 3: lang() === 'de' ? 'nachprüfen' : 'recheck', 6: lang() === 'de' ? 'Person im Sektor gemeldet' : 'person somewhere in this sector' };
    focus = g ? `<div class="ho-focus"><b>${esc(lang() === 'de' ? 'Sektor' : 'Sector')} ${g.index + 1} · ${esc(g.name)}</b> — ${esc(codeTxt[g.code])} · ${g.checked}/${g.members} ${esc(lang() === 'de' ? 'geprüft' : 'checked')}</div>` : '';
    const gc = p.group_counts;
    safeFill(el, `<section class="handoff-mini"><div class="hm-h"><span class="section-tag"><i>/</i> ${esc(t('respWould'))}</span><span class="mono">op ${p.op_rev} · 16 ${esc(lang() === 'de' ? 'Sektoren' : 'sectors')}</span></div>
      <div class="hm-grid">${p.groups.map((g) => `<span class="sq c${g.code}${g.index === (slot != null ? p.slot_group[String(slot)] : -1) ? ' on' : ''}" title="${esc(g.name)}">${g.index + 1}</span>`).join('')}</div>
      ${focus}<p class="small muted">${esc(lang() === 'de' ? `Sektoren: frei ${gc.clear} · nachprüfen ${gc.recheck} · Person ${gc.person} · ungeklärt ${gc.unknown} (von 16). Räume auf diesem Mac: ${p.n}.` : `Sectors: clear ${gc.clear} · recheck ${gc.recheck} · person ${gc.person} · unresolved ${gc.unknown} (of 16). Rooms on this Mac: ${p.n}.`)} ${esc(t('respNote'))}.</p>
      <button class="small-action" id="hoOpen" type="button">${esc(t('share'))} →</button></section>`);
  } else {
    safeFill(el, `<section class="handoff-mini"><div class="hm-h"><span class="section-tag"><i>/</i> ${esc(t('respWould'))}</span><span class="mono">op ${p.op_rev}</span></div><p class="small">${esc(p.label)}</p><button class="small-action" id="hoOpen" type="button">${esc(t('share'))} →</button></section>`);
  }
  const previewBody = el.firstElementChild;
  const summary = el.querySelector('.hm-h');
  const disclosure = document.createElement('details');
  disclosure.className = 'preview-fold'; disclosure.open = !!S.previewExpanded;
  const label = document.createElement('summary');
  label.replaceChildren(...summary.childNodes); summary.remove();
  // Keep the actual compact sector map visible while its explanation stays collapsible.
  const grid = previewBody.querySelector('.hm-grid');
  if (grid) grid.remove();
  const explanation = document.createElement('div');
  explanation.className = 'preview-explanation';
  explanation.append(...previewBody.childNodes);
  disclosure.append(label, explanation);
  previewBody.append(disclosure);
  if (grid) previewBody.append(grid);
  disclosure.ontoggle = () => { if (disclosure.isConnected) S.previewExpanded = disclosure.open; };
  $('hoOpen').onclick = () => SH.open(ctx, 'share');
}
function renderRows() {
  const el = $('rows'); const v = shown(); if (!v) return;
  ['tQueue', 'tRooms', 'tAct'].forEach((id, i) => $(id).setAttribute('aria-pressed', String(['queue', 'rooms', 'activity'][i] === S.tab)));
  const pend = pendingItems();
  $('ledgerCount').textContent = local(`Awaiting review · ${pend.length} / Total · ${(S.inbox || []).length}`, `Zur Prüfung · ${pend.length} / Gesamt · ${(S.inbox || []).length}`);
  if (S.inboxStale && !S.inboxUpdated) $('ledgerCount').textContent = '—';
  if (S.tab === 'queue') {
    renderRadioQueue(el, S.radio, {
      text: local, esc, roomName: zname, time: fmtTime, status: reportStatus,
      selected: currentReport()?.id, opened: S.queueOpen, stale: S.inboxStale, sender: senderName, senderKey,
      updated: S.inboxUpdated, empty: t('noPending')
    });
  } else if (S.tab === 'rooms') {
    safeFill(el, v.zones.map((z) => `<button class="room-row${z.slot === S.selRoom ? ' on' : ''}" data-slot="${z.slot}" type="button"><span class="row-code">${esc((S.manifest.zones[z.slot].aliases.find((a) => /^[ab]\.?\d/.test(a)) || String(z.slot + 1)).toUpperCase())}</span><span class="row-body"><b>${esc(zname(z.slot))}</b><small class="s-${z.inspection}"><i></i>${esc(stateTxt(z))}</small></span></button>`).join(''));
  } else {
    safeFill(el, [...S.tl].reverse().map((e) => `<button class="event-row" data-op="${e.op_rev}" type="button"><span class="pri mono">op ${e.op_rev}</span><div><b>${esc(e.label)}</b><small>${esc(e.kind)} · ${esc(fmtTime(e.at))}</small></div></button>`).join(''));
  }
  filterRoomIndex(el, S.manifest.zones, S.tab === 'rooms', lang() === 'de', S.u);
  el.querySelectorAll('[data-rep]').forEach((b) => { b.onclick = () => openReport(b.dataset.rep); });
  el.querySelectorAll('[data-slot]').forEach((b) => { b.onclick = () => selectRoom(+b.dataset.slot, true); });
  el.querySelectorAll('[data-op]').forEach((b) => { b.onclick = () => setReplay(+b.dataset.op); });
}

function renderAll() {
  if (!S.u || !S.live) return;
  chrome(); renderHeader(); renderModeCard(); renderSituation(); renderCard(); spatialChrome().then(syncStage).catch(() => {});
  const detail = $('card').querySelector('.report-card,.room-card:not(.empty-card)');
  const jump = $('readRoom');
  jump.hidden = !detail;
  if (detail) {
    const title = detail.querySelector('h2')?.textContent;
    const action = detail.matches('.report-card') ? local('View report', 'Zur Meldung') : local('Room details', 'Raumdetails');
    jump.textContent = [action, title].filter(Boolean).join(' · ') + ' →';
  }
  renderHandoff(); renderRows(); renderView(); paintScene(); placeOverlay();
}

// ------------------------------------------------------------------ selection, decisions
function selectRoom(slot, user = false) {
  if (slot == null) { S.selRoom = null; S.selReport = null; renderAll(); return; }
  S.selRoom = slot; S.selReport = null; if (user && S.scene) S.scene.select(slot); renderAll(); if (user) revealInspectorSelection();
}
async function applyReport(it) {
  if (S.busy) return; S.busy = true;
  const b = $('applyBtn'); if (b) { b.disabled = true; b.textContent = lang() === 'de' ? 'Wird übernommen…' : 'Applying…'; }
  try {
    const r = await api(`/api/inbox/${it.id}/apply`, { method: 'POST', body: JSON.stringify({ expected_op_rev: S.live.op_rev, request_id: 'ap' + it.id.slice(-10) }) });
    const slot = (((it.proposal || {}).items || [])[0] || {}).slot;
    S.selReport = null; S.selRoom = typeof slot === 'number' ? slot : null;
    await refresh(true);
    toast(`${t('applied')} · op ${r.op_rev ?? S.live.op_rev} · ${typeof slot === 'number' ? zname(slot) : ''}`, 'ok');
  } catch (e) {
    toast((lang() === 'de' ? 'Nicht übernommen: ' : 'Not applied: ') + e.message, 'err'); await refresh(true);
  } finally { S.busy = false; }
}
async function decide(it, act) {
  try { await api(`/api/inbox/${it.id}/${act}`, { method: 'POST', body: JSON.stringify({ note: act === 'clarify' ? 'Coordinator asked for the room and observation again' : 'Kept as unverified by the coordinator' }) }); S.selReport = null; await refresh(true); }
  catch (e) { toast(e.message, 'err'); }
}

// ------------------------------------------------------------------ views: Building / Rooms / Source drawing / Replay
function renderView() {
  const v = S.view;
  ['vBuilding', 'vRooms', 'vSource', 'vReplay'].forEach((id, i) => $(id).setAttribute('aria-selected', String(['building', 'rooms', 'source', 'replay'][i] === v || (i === 3 && S.replay != null))));
  const geoOn = v === 'building' && !!S.scene;
  if (S.scene) S.scene.renderer.domElement.style.visibility = (v === 'building') ? 'visible' : 'hidden';
  $('labels').hidden = v !== 'building';
  $('plan2d').hidden = !(v === 'rooms' || (!S.scene && v !== 'source'));
  $('sourceView').hidden = v !== 'source';
  document.querySelectorAll('#mapTools [data-cam]').forEach((b) => { b.disabled = !geoOn && ($('plan2d').hidden || !['in','out','fit'].includes(b.dataset.cam)); });
  $('hist').hidden = S.replay == null;
  document.body.classList.toggle('historical', S.replay != null);
  if (v === 'source') renderSource();
}
// ------------------------------------------------------------------ spatial chrome: world switch, offline proof, incident-type pills, technology strip
const REGIME = {
  none: ['🏢', 'Routine sweep: rooms are checked one by one; nothing is assumed clear.', 'Rundgang: Räume einzeln prüfen; kein Raum gilt vorab als frei.'],
  fire: ['🔥', 'Fire & smoke: smoke and locked doors are separate facts; any route stays guidance from a reviewed site profile.', 'Brand und Rauch: Rauch und verschlossene Türen getrennt erfassen. Weghinweise stammen aus dem geprüften Standortprofil.'],
  earthquake: ['🌍', 'Earthquake: active shaking and post-shaking are separate phases; rechecks queue after shaking, no structural verdict from a voice report.', 'Erdbeben: Erschütterung und Nachphase trennen. Danach nachprüfen; Sprachmeldungen belegen keine Gebäudestatik.'],
  shelter: ['🚀', 'Air alert / shelter: shelter status and missing people come first; a shelter target needs site approval.', 'Luftalarm / Schutzraum: Schutzstatus und vermisste Personen zuerst. Schutzziele benötigen eine Standortfreigabe.'],
  blackout: ['⚡', 'Blackout: shows who still reaches this Mac, queued drafts and the age of the last map.', 'Stromausfall: Verbindung zum Mac, wartende Entwürfe und Alter der letzten Karte anzeigen.'],
};
let healthCache = null;
async function spatialChrome() {
  const world = (S.scene && S.scene.getWorld && S.scene.getWorld()) || (() => { try { return localStorage.getItem('sweep.atlas.world') || 'hologram'; } catch { return 'hologram'; } })();
  document.body.dataset.world = world;
  const wname = { hologram: local('4D Hologram', '4D-Hologramm'), apple: local('Apple 3D', 'Apple 3D'), twilight: local('Evening', 'Abend') };
  document.querySelectorAll('.world-switch [data-world]').forEach((b) => { b.textContent = ({ hologram: '✦', apple: '☀', twilight: '◐' })[b.dataset.world]; b.setAttribute('aria-label', wname[b.dataset.world]); b.setAttribute('aria-pressed', String(b.dataset.world === world)); b.title = { apple: local('Daylight model', 'Tagesansicht'), hologram: local('4D hologram', '4D-Hologramm'), twilight: local('Evening model', 'Abendansicht') }[b.dataset.world]; b.onclick = () => { if (S.scene && S.scene.setWorld) S.scene.setWorld(b.dataset.world); else { try { localStorage.setItem('sweep.atlas.world', b.dataset.world); } catch { /* */ } } spatialChrome().then(syncStage).catch(() => {}); }; });
  const mode = S.live ? S.live.mode : 'none', names = t('modes');
  const cur = REGIME[mode] || REGIME.none, locked = S.replay != null || !S.live;
  safeFill($('regimes'), `<button type="button" class="regime-cur" aria-haspopup="true" aria-expanded="false" ${locked ? 'disabled' : ''}><span aria-hidden="true">${cur[0]}</span> ${esc(names[mode] || mode)} ▾</button><div class="regime-menu" role="menu" hidden>`
    + Object.keys(REGIME).map((k) => `<button type="button" role="menuitemradio" data-mode="${k}" aria-pressed="${k === mode}" aria-checked="${k === mode}" ${locked ? 'disabled' : ''}><span aria-hidden="true">${REGIME[k][0]}</span> ${esc(names[k] || k)}</button>`).join('') + '</div>');
  const rCur = $('regimes').querySelector('.regime-cur'), rMenu = $('regimes').querySelector('.regime-menu');
  rCur.onclick = () => { rMenu.hidden = !rMenu.hidden; rCur.setAttribute('aria-expanded', String(!rMenu.hidden)); };
  if (!$('regimes').dataset.outside) { $('regimes').dataset.outside = '1'; document.addEventListener('pointerdown', (e) => { const m = $('regimes').querySelector('.regime-menu'); if (m && !m.hidden && !$('regimes').contains(e.target)) { m.hidden = true; $('regimes').querySelector('.regime-cur')?.setAttribute('aria-expanded', 'false'); } }, true); }
  $('regimes').querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { rMenu.hidden = true; if (b.dataset.mode === mode) return; const ms = $('modeSel'); ms.value = b.dataset.mode; ms.dispatchEvent(new Event('change')); }; });
  $('regimeLine').textContent = (REGIME[mode] || REGIME.none)[lang() === 'de' ? 2 : 1];
  if (!healthCache || Date.now() - healthCache.t > 30000) {
    const [h, st] = await Promise.all([api('/api/health').catch(() => null), api('/api/stack').catch(() => null)]); healthCache = { t: Date.now(), h, st };
    if (S.u && S.live && $('start').hidden) renderCard();
  }
  const h = healthCache.h || {};
  const local0 = h.egress_policy === 'LOCAL_ONLY';
  const bridge = h.public_bridge === true;          // phones reach this Mac through a public HTTPS tunnel: processing stays local, transport does not
  $('netBadge').className = 'net-badge ' + (local0 && !bridge ? 'ok' : 'warn');
  safeFill($('netBadge'), bridge ? `● ${esc(local('Local AI', 'KI auf dem Mac'))}<span class="nb-more"> · ${esc(local('HTTPS bridge', 'HTTPS-Tunnel'))}</span> <small>${esc(local('cloud AI calls', 'Cloud-KI-Aufrufe'))} ${esc(String(h.incident_cloud_calls ?? 0))}</small>` : local0 ? `● ${esc(local('Offline', 'Offline'))}<span class="nb-more"> · ${esc(local('0 cloud', '0 Cloud-Aufrufe'))}</span> <small>LOCAL_ONLY · ${esc(local('cloud calls', 'Cloud-Aufrufe'))} ${esc(String(h.incident_cloud_calls ?? 0))}</small>` : `● ${esc(local('Network policy unknown', 'Netzwerkregeln unbekannt'))}`);
  const stOf = (x) => (x && x.state) || 'off';
  const pill = (icon, name, status, lvl) => `<span class="tp tp-${lvl}" title="${esc(status)}"><b>${icon} ${esc(name)}</b><small>${esc(status)}</small></span>`;
  const qw = ((h.Qwen || {}).detail || '').replace(/^model /, '').replace(/-Q4_K_M\.gguf$|\.gguf$/, '') || 'Qwen';
  // the six partners in one line, each with its measured state (green = in use now, amber = available / pending, grey = off)
  const st2 = healthCache.st || {};
  const chip = (key, icon, name, status, lvl) => `<span class="tp tp-${lvl}" data-partner="${key}" tabindex="0" aria-label="${esc(name + ' — ' + status)}"><b>${icon} ${esc(name)}</b><small>${esc(status)}</small></span>`;
  const distilOn = /distil/i.test((h.Qwen || {}).detail || '');
  const aik = h.Aikido || {};
  safeFill($('techStrip'), [
    chip('distil', '🧪', 'Distil Labs', distilOn ? local('4B LoRA · local', '4B LoRA · lokal') : (st2.distil || {}).state === 'measured' ? local('measured · idle', 'gemessen · inaktiv') : local('student pending', 'Modell ausstehend'), distilOn ? 'on' : 'plan'),
    chip('gemini', '✦', 'Gemini', (st2.gemini || {}).state === 'ready' ? local('plan & review', 'Plan & Auswertung') : local('not configured', 'nicht eingerichtet'), (st2.gemini || {}).state === 'ready' ? 'on' : 'off'),
    chip('clickhouse', '🗄', 'ClickHouse', stOf(h.chDB) === 'ready' ? local('chDB journal', 'chDB-Protokoll') : local('off', 'aus'), stOf(h.chDB) === 'ready' ? 'on' : 'off'),
    chip('gradium', '🔊', 'Gradium', stOf(h.Phonon) === 'ready' ? local('Phonon voice', 'Phonon-Stimme') : local('captions only', 'nur Untertitel'), stOf(h.Phonon) === 'ready' ? 'on' : 'off'),
    chip('aikido', '🛡', 'Aikido', aik.state === 'verified' ? `${local('archived scan', 'Archivscan')}: ${aik.open_issues} ${local('open', 'offen')}` : local('scan pending', 'Scan ausstehend'), aik.state === 'verified' && aik.open_issues === 0 ? 'on' : 'plan'),
  ].join(''));
  $('techStrip').removeAttribute('title');
}
function renderSource() {
  const el = $('sourceView'); if (el.dataset.for === S.sess.sha) return; el.dataset.for = S.sess.sha;
  const g = S.geo || {};
  if (g.template === 'kalle-code-1og-full') {
    safeFill(el, `<div class="src-pick"><button type="button" data-src="code" aria-pressed="true">${lang() === 'de' ? 'Raumnamen (CODE-Plan)' : 'Room names (CODE plan)'}</button><button type="button" data-src="escape" aria-pressed="false">${lang() === 'de' ? 'Fluchtplan' : 'Posted escape plan'}</button></div><img id="srcImg" src="/atlas/source/code-room-plan.jpg" alt="Photograph of the CODE floor plan with room names"><p class="small muted">${esc(lang() === 'de' ? 'Quellfotos. Modellgeometrie anhand der Bilder nachgezeichnet, nicht vermessen.' : 'Source photographs. The model geometry was traced from them; not surveyed.')}</p>`);
    el.querySelectorAll('[data-src]').forEach((b) => { b.onclick = () => { el.querySelectorAll('[data-src]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); $('srcImg').src = b.dataset.src === 'code' ? '/atlas/source/code-room-plan.jpg' : '/atlas/source/kalle-escape-plan.jpg'; $('srcImg').classList.toggle('rot-ccw', b.dataset.src === 'escape'); }; });
  } else if (g.source && g.source.draft) {
    safeFill(el, `<img src="/api/plan/drafts/${esc(g.source.draft)}/image/rectified" alt="Rectified photograph of the imported plan"><p class="small muted">${esc(lang() === 'de' ? 'Entzerrtes Quellfoto des freigegebenen Modells.' : 'Rectified photograph the approved model was traced from.')}</p>`);
  } else safeFill(el, `<p class="pad">${esc(lang() === 'de' ? 'Kein Quellfoto für dieses Gebäude gespeichert.' : 'No source photograph is stored for this building.')}</p>`);
}
async function setReplay(op) {
  if (op == null || op >= S.live.op_rev) { S.replay = null; S.v = null; renderAll(); return; }
  S.v = await api(`/api/v10/state?session_uuid=${S.u}&at=${op}`); S.replay = S.v.op_rev;      // a gap in op numbers lands on the snapshot actually in force
  $('histRange').max = String(S.live.op_rev); $('histRange').value = String(S.v.op_rev);
  const ev = S.tl.find((e) => e.op_rev === op) || {};
  $('histInfo').textContent = `op ${S.v.op_rev} · ${fmtTime(S.v.at)} · ${ev.label || ''} · ${lang() === 'de' ? 'schreibgeschützt' : 'read-only'}`;
  if (S.view !== 'building' && S.view !== 'rooms') S.view = 'building';
  renderAll();
}

// ------------------------------------------------------------------ start screen: Prepare a building / Open a drill / resume
async function recoverIncident(u, error) {
  const missing = error.status === 404 || error.status === 400;
  if (missing) {
    try {
      if (localStorage.getItem('sweep.atlas.session') === u) localStorage.removeItem('sweep.atlas.session');
    } catch { /* private mode */ }
    if (resumeSession === u) resumeSession = null;
    if (S.u === u) S.u = null;
  }
  await showStart('replace', { kind: missing ? 'missing' : 'offline', session: u });
}

async function renderStartPartners() {
  const target = $('startPartners'); if (!target) return;
  const stack = await api('/api/stack').catch(() => ({}));
  if (!target.isConnected) return;
  const d = stack.distil || {}, a = stack.aikido || {};
  const f1 = Number.isFinite(d.measured?.f1) ? ` · ${(d.measured.f1 * 100).toFixed(1)}% F1` : '';
  const cards = [
    ['distil', `⚡ Distil Labs${f1}`, d.state === 'ready'],
    ['gradium', '🔊 Gradium Phonon 31M', stack.partners?.find(p => p.partner === 'Gradium')?.state === 'ready'],
    ['clickhouse', '🗄 ClickHouse chDB', stack.partners?.find(p => p.partner === 'ClickHouse')?.state === 'ready'],
    ['aikido', `🛡 Aikido${a.state === 'verified' ? ' · ' + a.open_issues + local(' open at scanned revision', ' offen im Archivscan') : ''}`, a.state === 'verified'],
    ['gemini', '✦ Google DeepMind Gemini', stack.gemini?.state === 'ready']
  ];
  safeFill(target, cards.map(([key,label,ready]) => `<button type="button" data-partner="${key}" class="partner-chip ${ready ? 'is-ready' : ''}" aria-label="${esc(label + ' — ' + local('inspect status', 'Status prüfen'))}">${esc(label)}</button>`).join(''));
}

async function showStart(navigation = 'push', issue = null) {
  const gen = ++S.gen;
  if (S.u) resumeSession = S.u;
  S.u = null; const el = $('start'); el.hidden = false;
  saveRoute(navigation);

  safeFill(el, `<div class="start-in" role="status">${esc(local('Opening SWEEP…', 'SWEEP wird geöffnet…'))}</div>`);
  const options = {signal: AbortSignal.timeout(10000)};
  const [inc, ven] = await Promise.all([
    api('/api/incidents', options).catch(() => ({incidents: [], unavailable: true})),
    api('/api/venues', options).catch(() => ({venues: [], unavailable: true}))
  ]);
  if (gen !== S.gen) return;
  inc.incidents = (inc.incidents || []).filter((row) => !row.demo);           // ▶ demo rehearsals stay out of Recent incidents
  if (resumeSession && !inc.unavailable && !inc.incidents.some(row => row.session_uuid === resumeSession)) resumeSession = null;
  if (!issue && (inc.unavailable || ven.unavailable)) issue = {kind: 'offline'};
  const notices = {
    missing: local('This incident is missing from this console. Choose a recent incident or open a KALLE drill.', 'Dieser Vorfall fehlt auf dieser Konsole. Letzten Vorfall wählen oder KALLE-Übung öffnen.'),
    offline: local('Could not reach this console. Reconnect to the Mac and try again.', 'Konsole nicht erreichbar. Verbindung zum Mac herstellen und erneut versuchen.'),
    creation: local('Creation could not be confirmed. Refresh recent incidents before starting another one.', 'Erstellung nicht bestätigt. Vorfallliste aktualisieren, bevor Sie einen weiteren anlegen.')
  };
  const retryLabel = issue?.kind === 'creation' ? local('Refresh incidents', 'Liste aktualisieren') : local('Try again', 'Erneut versuchen');
  const notice = issue ? `<div class="entry-status" role="alert"><span>${esc(notices[issue.kind])}</span>${issue.kind === 'missing' ? '' : `<button class="route-back" id="stRetry" type="button">${esc(retryLabel)}</button>`}</div>` : '';
  safeFill(el, `<div class="start-in"><div class="start-nav">${resumeSession ? `<button class="route-back" id="stResume" type="button">${esc(local('← Back to current floor', '← Zur aktuellen Etage'))}</button>` : ''}<button id="stLang" type="button" class="route-language">${lang() === 'en' ? 'DE' : 'EN'}</button></div><div class="start-brand">SWEEP<span>.</span></div><h1>${esc(t('startH'))}</h1><p class="start-lede"><b>${esc(t('startWho'))}</b> ${esc(t('startWhat'))}</p><div class="start-hero"><button class="action-red start-demo" id="stDemo" type="button">▶ ${esc(local('Watch the product demo', 'Produktdemo ansehen'))}</button><span class="small muted">${esc(local('One voice report, one correction, one map · a recorded drill, your incidents stay untouched', 'Vom Telefon zur bestätigten Karte · aufgezeichnete Übung in einem separaten Vorfall'))}</span><span class="start-links"><a href="/atlas/evidence.html" id="stEvidence">${esc(local('Drill evidence', 'Übungsnachweise'))}</a> · <a href="/atlas/evidence.html#technology" id="stTech">${esc(local('Technology & partners', 'Technologie & Partner'))}</a> · <a href="/atlas/evidence.html?${resumeSession ? `session=${encodeURIComponent(resumeSession)}&` : ''}lang=${lang()}#compliance" id="stCompliance">${esc(local('🛡 Audit & Legal Pack', '🛡 Prüf- & Rechtspaket'))}</a></span></div><div id="startPartners" class="start-partners" aria-label="Technology partners"></div>${notice}
    <div class="start-cards">
      <button class="start-card" id="stPrep" type="button"><span class="n">01</span><b>${esc(t('prepare'))}</b><p>${esc(t('prepareP'))}</p><span class="prepare-partner">✦ Powered by Google DeepMind · Gemini Vision</span><span class="go">${lang() === 'de' ? 'Kamera oder Datei →' : 'Camera or file →'}</span></button>
      <button class="start-card red" id="stDrill" type="button"><span class="n">02</span><b>${esc(t('drill'))}</b><p>${esc(t('drillP'))}</p><span class="go">KALLE · 1. OG →</span></button>
    </div>
    <div class="start-live"><b>${esc(t('newLive'))}</b><p class="small muted">${esc(t('liveP'))}</p><div class="live-row"><select id="stVenue">${ven.venues.filter((x) => x.kind === 'preset').sort((a, b) => (b.id === 'kalle-code-1og-full') - (a.id === 'kalle-code-1og-full')).map((x) => `<option value="preset:${esc(x.id)}">${esc(x.name)} · ${x.zones}</option>`).join('')}${(ven.plans || []).map((p) => `<option value="plan:${esc(p.key)}">${esc(p.name)} · v${p.version} · ${p.zones} (${lang() === 'de' ? 'freigegeben' : 'approved'} ${esc(p.reviewer)})</option>`).join('')}</select><button class="action-paper" id="stLive" type="button">${esc(t('newLive'))}</button></div></div>
    <div class="start-recent"><b>${esc(t('recent'))}</b>${inc.incidents.slice(0, 8).map((x) => `<button class="event-row" data-u="${esc(x.session_uuid)}" type="button"><span class="pri">${x.origin === 'simulation' ? (lang() === 'de' ? 'ÜBUNG' : 'DRILL') : 'LIVE'}</span><div><b>${esc(x.name.split('—')[0])}</b><small>${esc(fmtTime(x.created_at))} · op ${x.op_rev} · ${esc(x.mode)}</small></div><span class="st">${esc(t('resume'))} →</span></button>`).join('') || '<p class="muted small">—</p>'}</div></div>`);
  if ($('stRetry')) $('stRetry').onclick = () => issue.session ? openIncident(issue.session) : showStart('replace');
  if ($('stResume')) $('stResume').onclick = () => openIncident(resumeSession);
  $('stLang').onclick = () => { setLang(lang() === 'en' ? 'de' : 'en'); chrome(); showStart('replace', issue); };
  void renderStartPartners();
  $('stPrep').onclick = () => openPrepare(ctx);
  $('stDemo').onclick = async () => { const m = await import('/atlas/demo.js?v=20261129mac4'); m.openDemo(ctx); };
  $('stDrill').onclick = () => openDrill();
  $('stLive').disabled = !$('stVenue').value;
  $('stLive').onclick = () => {
    const [k, id] = $('stVenue').value.split(/:(.+)/);
    return createIncident('/api/sessions', k === 'plan' ? {plan: id} : {preset: id});
  };
  el.querySelectorAll('[data-u]').forEach((b) => { b.onclick = () => openIncident(b.dataset.u); });
}
let creatingIncident = false;
async function createIncident(path, body) {
  if (creatingIncident) return;
  creatingIncident = true;
  const gen = S.gen;
  const drill = path === '/api/drill';
  if (drill) toast(local('Preparing the drill…', 'Übung wird vorbereitet…'));
  try {
    const result = await api(path, {method: 'POST', ...(body && {body: JSON.stringify(body)}), signal: AbortSignal.timeout(90000)});
    if (gen !== S.gen) return;
    const opened = await openIncident(result.session_uuid, {quiet: drill});
    if (opened && drill) toast(local('Drill opened. One report is waiting for review.', 'Übung geöffnet. Eine Meldung wartet auf Prüfung.'));
  } catch {
    if (gen === S.gen) await showStart('replace', {kind: 'creation'});
  } finally { creatingIncident = false; }
}
function openDrill() { return createIncident('/api/drill'); }
ctx.openDrill = openDrill;

// Browser history tracks the two top-level screens and the task sheet above them.
function currentRoute() {
  return { atlas: true, screen: $('start').hidden ? 'floor' : 'start', session: S.u, resume: resumeSession };
}
function saveRoute(mode = 'push', sheet = null) {
  if (mode === 'none') return;
  const next = { ...currentRoute(), sheet };
  const current = history.state;
  if (current?.atlas && current.screen === next.screen && current.session === next.session && current.sheet === sheet) return;
  const url = new URL(location.href);
  url.searchParams.delete('map'); url.searchParams.delete('full');
  if (next.screen === 'start') {
    url.searchParams.delete('session'); url.searchParams.set('screen', 'start');
  } else {
    url.searchParams.delete('screen'); url.searchParams.set('session', next.session);
  }
  history[mode === 'replace' ? 'replaceState' : 'pushState'](next, '', url);
}
function floorBack() {
  if (S.expanded) { $('expandBtn').click(); return; }
  if (S.replay != null) { setReplay(null); return; }
  if (S.view === 'source' || (S.view === 'rooms' && S.scene)) {
    S.view = S.scene ? 'building' : 'rooms'; renderAll(); return;
  }
  if (S.selRoom != null || S.selReport != null) { selectRoom(null); return; }
  showStart();
}
function wireHistory() {
  const sheet = $('sheet');
  new MutationObserver(() => {
    if (!sheet.hidden) {
      const name = sheet.querySelector('.prep') ? 'prepare' : S.sheet;
      if (name) saveRoute(history.state?.sheet ? 'replace' : 'push', name);
    } else if (history.state?.sheet) {
      history.back();
    }
  }).observe(sheet, { attributes: true, attributeFilter: ['hidden'] });
  window.addEventListener('popstate', async (event) => {
    const route = event.state;
    if (!route?.atlas) return;
    if (!sheet.hidden && !route.sheet) {
      const close = sheet.querySelector('#pClose,button[data-close]');
      if (close) close.click();
    }
    if (route.screen === 'start' && $('start').hidden) {
      resumeSession = route.resume || S.u; await showStart('none');
    } else if (route.screen === 'floor' && route.session && ($('start').hidden === false || S.u !== route.session)) {
      await openIncident(route.session, { quiet: true, navigation: 'none' });
    }
    if (sheet.hidden && route.sheet === 'prepare') openPrepare(ctx);
    else if (sheet.hidden && route.sheet && S.u) SH.open(ctx, route.sheet);
  });
}

// ------------------------------------------------------------------ wiring
function wire() {
  wireHistory();
  $('navBack').onclick = floorBack;
  $('routeLanguage').onclick = () => { setLang(lang() === 'en' ? 'de' : 'en'); renderAll(); };
  $('floorHelp').onclick = () => SH.open(ctx, 'instructions');
  $('floorTech').onclick = () => SH.open(ctx, 'tech');
  $('readRoom').onclick = () => {
    const card = $('card'); card.tabIndex = -1; card.focus({ preventScroll: true }); card.scrollIntoView({ block: 'start' });
  };
  $('langEn').onclick = () => { setLang('en'); renderAll(); chrome(); }; $('langRu').onclick = () => { setLang('de'); renderAll(); chrome(); };
  $('toolRadio').onclick = () => SH.open(ctx, 'radio'); $('toolInstr').onclick = () => SH.open(ctx, 'instructions');
  const aiTool = $('toolAI');
  aiTool.setAttribute('aria-controls', 'copilot'); aiTool.setAttribute('aria-expanded', 'false');
  aiTool.onclick = () => {
    // The existing history sheet supplies `at`; keep its revision-bound answers.
    if (S.replay != null) { SH.open(ctx, 'ai'); return; }
    const tab = $('copilotTab'), drawer = $('copilot');
    if (!tab || !drawer) { SH.open(ctx, 'ai'); return; }
    if (!aiTool.dataset.drawerWired) {
      aiTool.dataset.drawerWired = '1';
      new MutationObserver(() => {
        aiTool.setAttribute('aria-expanded', String(!drawer.hidden));
        if (drawer.hidden && drawer.contains(document.activeElement)) (aiTool.offsetParent ? aiTool : tab).focus({ preventScroll: true });
      }).observe(drawer, { attributes: true, attributeFilter: ['hidden'] });
    }
    tab.click();
  };
  $('shareBtn').onclick = () => SH.open(ctx, 'share'); $('radioBtn').onclick = () => SH.open(ctx, 'radio');
  $('demoLaunch').onclick = async () => { const m = await import('/atlas/demo.js?v=20261129mac4'); m.openDemo(ctx); };
  initInfoTips();
  const launchParams = new URLSearchParams(location.search);
  if (launchParams.get('demo') === '1') setTimeout(async () => {
    const m = await import('/atlas/demo.js?v=20261129mac4');
    m.openDemo(ctx, launchParams.get('chapter'));
  }, 600);   // deep link for a jury screen / kiosk
  $('recordBtn').onclick = () => { $('moreMenu').open = false; SH.open(ctx, 'record', { slot: S.selRoom }); };
  $('camMore').onclick = () => { const tools = $('mapTools'), open = !tools.classList.contains('cam-open'); tools.classList.toggle('cam-open', open); $('camMore').setAttribute('aria-expanded', String(open)); syncStage(); };
  $('moreMenu').addEventListener('click', (event) => { if (event.target.closest('button') && !event.target.closest('summary')) $('moreMenu').open = false; });
  document.addEventListener('pointerdown', (event) => { if ($('moreMenu').open && !$('moreMenu').contains(event.target)) $('moreMenu').open = false; }, true);
  $('toolFinish').onclick = () => SH.open(ctx, 'finish');
  $('incidentMenu').addEventListener('click', (event) => {
    if (event.target.closest('button')) $('incidentMenu').open = false;
  });
  document.addEventListener('click', (event) => {
    if (!$('incidentMenu').contains(event.target)) $('incidentMenu').open = false;
  });
  $('toolPrepare').onclick = () => openPrepare(ctx); $('toolDrill').onclick = () => openDrill(); $('toolHome').onclick = () => showStart();
  $('railTeam').onclick = () => SH.open(ctx, 'team'); $('railTech').onclick = () => SH.open(ctx, 'tech');
  $('vBuilding').onclick = () => { S.view = 'building'; if (!S.scene) buildScene(); renderAll(); }; $('vRooms').onclick = () => { S.view = 'rooms'; renderAll(); };
  $('vSource').onclick = () => { S.view = 'source'; renderAll(); }; $('vReplay').onclick = () => { if (S.view === 'source') S.view = 'building'; setReplay(Math.max(0, S.live.op_rev - 1)); };
  $('histRange').oninput = (e) => setReplay(+e.target.value); $('histLive').onclick = () => setReplay(null);
  $('tQueue').onclick = () => { S.tab = 'queue'; renderRows(); }; $('tRooms').onclick = () => { S.tab = 'rooms'; renderRows(); }; $('tAct').onclick = () => { S.tab = 'activity'; renderRows(); };
  $('modeSel').onchange = async (e) => {
    const mode = e.target.value;
    try { await api(`/api/sessions/${S.u}/protocol`, { method: 'POST', body: JSON.stringify({ protocol: mode, ...(mode === 'earthquake' ? { phase: 'active_shaking' } : {}), v9: true, expected_op_rev: S.live.op_rev }) }); await refresh(true); }
    catch (er) { toast(er.message, 'err'); e.target.value = S.live.mode; }
  };
  $('phaseSel').onchange = async (e) => { try { await api(`/api/sessions/${S.u}/protocol`, { method: 'POST', body: JSON.stringify({ protocol: 'earthquake', phase: e.target.value, v9: true, expected_op_rev: S.live.op_rev }) }); await refresh(true); } catch (er) { toast(er.message, 'err'); } };
  document.querySelectorAll('[data-cam]').forEach((b) => { b.onclick = () => cam(b.dataset.cam); });
  $('expandBtn').onclick = () => { S.expanded = !S.expanded; document.body.classList.toggle('expanded', S.expanded); chrome(); syncStage(); };
  $('stage').addEventListener('keydown', (e) => {
    const k = { ArrowLeft: 'rotL', ArrowRight: 'rotR', ArrowUp: 'tiltU', ArrowDown: 'tiltD', '+': 'in', '=': 'in', '-': 'out', f: 'fit', F: 'fit', Enter: 'focus' }[e.key];
    if (k) { e.preventDefault(); cam(k); }
  });
  let wide = window.matchMedia('(min-width: 901px)').matches;
  window.addEventListener('resize', () => { const w = window.matchMedia('(min-width: 901px)').matches; if (w !== wide) { wide = w; renderCard(); } syncStage(); });
  if (window.ResizeObserver) new ResizeObserver(syncStage).observe($('stage'));      // grid, breakpoint, expand and world changes all end up here
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(true); });
}
function cam(k) {
  if (!$('plan2d').hidden && ['in','out','fit'].includes(k)) {
    setPlanScale($('plan2d'), k, S.selRoom, paintScene); return;
  }
  const sc = S.scene; if (!sc || S.view !== 'building') return; hideHint();
  ({ rotL: () => sc.rotate(-15), rotR: () => sc.rotate(15), tiltU: () => sc.tilt(8), tiltD: () => sc.tilt(-8), in: () => sc.zoomBy(1.25), out: () => sc.zoomBy(0.8), fit: () => sc.fit(false), focus: () => sc.focus(S.selRoom) })[k]();
}

// ------------------------------------------------------------------ boot: refresh restores the current operational session and its actual revision
(async function boot() {
  const requestedLook = new URLSearchParams(location.search).get('look');
  let look = 'clean';
  try { look = sessionStorage.getItem('sweep.atlas.look') || look; } catch { /* memory-only session */ }
  if (requestedLook === 'clean' || requestedLook === 'standard') {
    look = requestedLook;
    try { sessionStorage.setItem('sweep.atlas.look', look); } catch { /* memory-only session */ }
  }
  document.body.classList.toggle('look-clean', look === 'clean');
  chrome(); wire(); startPolling();
  const q = new URLSearchParams(location.search);
  if (q.has('map') || q.has('full')) history.replaceState(null, '', location.pathname + location.hash);      // old map-full links land on the complete console
  try { resumeSession = localStorage.getItem('sweep.atlas.session'); } catch { /* private */ }
  if (q.get('screen') === 'start') {
    await showStart('replace'); return;
  }
  const u = q.get('session') || resumeSession;
  if (u) {
    $('start').hidden = false;
    safeFill($('start'), `<div class="start-in" role="status">${esc(local('Opening the floor…', 'Etage wird geöffnet…'))}</div>`);
    await openIncident(u, {quiet: true, navigation: 'replace'});
  }
  else await showStart('replace');
})();
