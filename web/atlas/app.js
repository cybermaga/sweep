// SWEEP atlas console · one committed snapshot drives every surface; proposals are a separate dashed layer until Apply.
import { refreshCheckins, drawCheckins } from '/atlas/checkins.js';
import { createCutaway, webglAvailable } from '/atlas/cutaway3d.js';
import { renderPlan2d, setPlanScale } from '/atlas/plan2d.js';
import { roomIdentity, labelWidth, overlaps, filterRoomIndex } from '/atlas/room-labels.js';
import { t, esc, lang, setLang, localTime as fmtTime } from '/atlas/i18n.js';
import * as SH from '/atlas/sheets.js';
import { buildRadioQueue, radioFacts, renderRadioQueue } from '/atlas/radio-queue.js';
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
const local = (en, ru) => lang() === 'ru' ? ru : en;
window.__atlas = { S, api, ready: false, ctx_render: () => renderAll() };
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
  $('langEn').setAttribute('aria-pressed', String(lang() === 'en')); $('langRu').setAttribute('aria-pressed', String(lang() === 'ru'));
  safeFill($('recordBtn'), `<span aria-hidden="true">✎</span> ${esc(t('record'))}`); safeFill($('shareBtn'), `<span aria-hidden="true">▦</span> ${esc(local('Share the map', 'Передать карту'))}`);
  safeFill($('radioBtn'), `<span aria-hidden="true">((·))</span> ${esc(local('Connect a field radio', 'Подключить рацию'))}`);
  $('demoLaunch').textContent = local('▶ 60-second demo', '▶ Демо · 60 секунд');
  $('toolRadio').textContent = local('Radio', 'Рация');
  $('toolInstr').textContent = local('Instructions', 'Инструкции');
  $('toolAI').textContent = local('Offline AI', 'Офлайн-ИИ');
  $('incMenuLabel').textContent = local('Incidents', 'Инциденты');
  $('toolHome').textContent = local('All incidents', 'Все инциденты');
  $('floorUse').textContent = local('Select a room to see its reports. Check the quoted words and press Apply to update the map.', 'Выберите комнату, чтобы увидеть доклады. Сверьте цитату и нажмите «Применить», чтобы обновить карту.');
  $('floorHelp').textContent = local('Map guide', 'Как читать план');
  $('floorTech').textContent = local('How it works · technologies', 'Технологии по этапам');
  const atFloor = !S.expanded && S.replay == null && (S.view === 'building' || (!S.scene && S.view === 'rooms')) && S.selRoom == null && S.selReport == null;
  $('navBack').textContent = atFloor ? local('← Back to start', '← Назад к началу') : local('← Back to floor', '← Назад к этажу');
  $('routeLanguage').textContent = lang() === 'ru' ? 'EN' : 'RU';
  $('routeLanguage').ariaLabel = local('Switch to Russian', 'Переключить на английский');
  $('toolFinish').textContent = lang() === 'ru' ? 'Проверить и завершить' : 'Review & finish';
  $('toolCompliance').textContent = lang() === 'ru' ? 'Соответствие' : 'Compliance';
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
    S.scene = createCutaway(host, S.manifest, S.geo, { onRoom: (slot) => selectRoom(slot, true), onFrame: placeOverlay, onOrbit: () => hideHint() });
  }
  $('glNote').hidden = !!S.scene;
  if (!S.scene) { $('glNote').textContent = '2D plan · WebGL is unavailable in this browser, so the 3D building is replaced by this named top-down plan.'; if (S.view === 'building') S.view = 'rooms'; }
  const seen = (() => { try { return localStorage.getItem('sweep.atlas.hint') === '1'; } catch { return false; } })();
  $('hint').hidden = seen || !S.scene; $('hint').textContent = t('drag');
  immersiveInsets();
  window.__atlas.scene = S.scene; window.__atlas.ready = true;
}
// full-screen 3D (≥1100 px): the building avoids the floating panels — top bars, the report column on the right, the bottom dock
const immersive = () => window.matchMedia('(min-width: 1100px)').matches;
// Reference layout (≥1100 px): existing controls are MOVED (ids and handlers kept) into three top pills, a sub-row of incident types,
// a bottom dock of quick actions and a vertical camera rail; on narrow screens every node returns to its original place.
const SPMOVE = [['#navBack', 'spBrand'], ['.studio-brand', 'spId'], ['#netBadge', 'spBrand'], ['.floor-info', 'spSub'], ['.world-switch', 'spWorld'], ['#metrics', 'spCounts'], ['#routeLanguage', 'spCounts'],
  ['#regimes', 'spSub'], ['#regimeLine', 'spSub'], ['#toolRadio', 'spDock'], ['#toolAI', 'spDock'], ['#toolShare', 'spDock'], ['#toolFinish', 'spDock'], ['#toolCompliance', 'spDock'],
  ['#toolPrepare', 'spMoreList'], ['#toolInstr', 'spMoreList'], ['#railTeam', 'spMoreList'], ['#recordBtn', 'spMoreList'], ['#incidentMenu', 'spMoreList'], ['#mapTools', 'spRail']];
const spHome = new Map();
function spatialLayout(on) {
  let root = document.getElementById('spTop');
  if (on && !root) {
    const mk = (id, cls, parent) => { const e = document.createElement('div'); e.id = id; e.className = cls; parent.append(e); return e; };
    root = mk('spTop', 'sp-top', document.body);
    mk('spBrand', 'sp-pill sp-brand', root); mk('spWorld', 'sp-pill sp-world', root); mk('spCounts', 'sp-pill sp-counts', root);
    mk('spSub', 'sp-sub', document.body); mk('spDock', 'sp-pill sp-dock', document.body); mk('spRail', 'sp-rail', document.body);
    // one dock: five primary actions + "More ▾" (secondary actions keep their ids, only their place changes)
    const more = document.createElement('details'); more.id = 'spMore'; more.className = 'sp-more';
    const sum = document.createElement('summary'); sum.id = 'spMoreLabel'; more.append(sum);
    const list = document.createElement('div'); list.id = 'spMoreList'; list.className = 'sp-more-list'; more.append(list);
    document.getElementById('spDock').append(more);
    document.addEventListener('pointerdown', (e) => { if (more.open && !more.contains(e.target)) more.open = false; }, true);
    const fit = document.createElement('button'); fit.type = 'button'; fit.id = 'spFit'; fit.onclick = () => { more.open = false; cam('fit'); }; list.append(fit);
    // camera: zoom, fit and expand stay visible; rotate / tilt / focus fold behind one button (the model still orbits by mouse and trackpad)
    const tools = document.getElementById('mapTools');
    if (tools && !document.getElementById('camMore')) {
      const cm = document.createElement('button'); cm.type = 'button'; cm.id = 'camMore'; cm.className = 'map-tool cam-more'; cm.setAttribute('aria-expanded', 'false');
      cm.onclick = () => { const open = !tools.classList.contains('cam-open'); tools.classList.toggle('cam-open', open); cm.setAttribute('aria-expanded', String(open)); };
      tools.querySelector('.zoom-box')?.after(cm);
    }
    const idb = document.createElement('div'); idb.id = 'spId'; idb.className = 'sp-id'; document.getElementById('spBrand').append(idb);
    const venue = document.createElement('span'); venue.id = 'spVenue'; venue.className = 'sp-venue'; idb.after(venue); venue.remove(); idb.append(venue);
  }
  for (const [sel, dest] of SPMOVE) {
    const node = document.querySelector(sel); if (!node) continue;
    if (!spHome.has(sel)) { const mark = document.createComment('home ' + sel); node.before(mark); spHome.set(sel, mark); }
    if (on) { const d = document.getElementById(dest); if (node.parentElement !== d) d.append(node); }
    else { const mark = spHome.get(sel); if (mark && node.previousSibling !== mark) mark.after(node); }
  }
  const moreBox = document.getElementById('spMore'); if (on && moreBox) document.getElementById('spDock').append(moreBox);   // "More ▾" stays last
  if (root) for (const id of ['spTop', 'spSub', 'spDock', 'spRail']) { const e = document.getElementById(id); if (e) e.hidden = !on; }
  if (on) {
    const venue = document.getElementById('spVenue'); if (venue && S.manifest) venue.textContent = `${(S.manifest.name || '').split('—')[0].trim()} · ${S.manifest.zones.length} ${local('rooms', 'помещений')}`;
    const fit = document.getElementById('spFit'); if (fit) safeFill(fit, `🏢 ${esc(local('Whole floor', 'Весь этаж'))}`);
    const nb = document.getElementById('navBack'); if (nb) { nb.title = nb.textContent.trim(); nb.setAttribute('aria-label', nb.title); }
    const tr = document.getElementById('toolRadio'); if (tr) safeFill(tr, `🎙 ${esc(local('iPhone radio', 'Рация iPhone'))}`);
    const sb = document.getElementById('shareBtn'); if (sb) safeFill(sb, `✈ ${esc(local('Share the map', 'Передать карту'))}`);
    const ai = document.getElementById('toolAI'); if (ai) safeFill(ai, `✦ ${esc(local('Offline AI', 'Офлайн-ИИ'))}`);
    const ml = document.getElementById('spMoreLabel'); if (ml) ml.textContent = local('More ▾', 'Ещё ▾');
    const cm = document.getElementById('camMore'); if (cm) { cm.textContent = '🎥 ⋯'; cm.title = local('Rotate, tilt, focus (or drag the model)', 'Поворот, наклон, фокус (или тяните модель)'); cm.setAttribute('aria-label', cm.title); }
  }
}
function immersiveInsets() {
  document.body.classList.add('immersive');
  spatialLayout(immersive() && !!S.u);
  const head = document.querySelector('.command-head'), bar = document.getElementById('spatialBar');
  if (bar) bar.style.top = immersive() && head ? `${Math.round(head.getBoundingClientRect().bottom + 8)}px` : '';
  if (!S.scene) return;
  const desk = document.getElementById('report-desk'), top = bar;
  S.scene.insets = immersive()
    ? { t: Math.round((top ? top.getBoundingClientRect().bottom : 200) + 14), r: Math.round((desk ? innerWidth - desk.getBoundingClientRect().left : 470) + 16), b: 96, l: 24 }
    : { t: 12, r: 12, b: 16, l: 12 };
  S.scene.resize();
}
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
  drawCheckins(S);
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
    const txt = f.kind === 'courtyard' ? (lang() === 'ru' ? 'Двор' : 'Courtyard') : f.kind === 'lift' ? (lang() === 'ru' ? 'Лифты' : 'Lifts') : (lang() === 'ru' ? 'Лестница' : 'Stairs');
    placed.push(bx);
    out.push(`<div class="lbl arch k-${f.kind}" style="left:${q.x.toFixed(1)}px;top:${q.y.toFixed(1)}px">${esc(txt)}</div>`);
  }
  safeFill(box, out.join(''));
  drawLeader();
}
function drawLeader() {
  const svg = $('leader'); const card = document.querySelector('#card .report-card, #card .room-card');
  const slot = S.leaderSlot;
  if (!card || slot == null || S.view === 'source' || window.innerWidth < 900) { svg.replaceChildren(); return; }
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
  let bar = $('tacBar');
  if (!bar) { bar = document.createElement('div'); bar.id = 'tacBar'; bar.className = 'tac-bar'; bar.setAttribute('aria-live', 'polite'); $('stage').after(bar); }
  const words = (S.inbox || []).filter((x) => x.transcript).sort((a, b) => Date.parse(b.received_at || 0) - Date.parse(a.received_at || 0))[0];
  const key = [['tac-no', local('UNCHECKED', 'НЕ ПРОВЕРЕНО')], ['tac-clear', local('CHECKED & CLEAR', 'ПРОВЕРЕНО · ЧИСТО')], ['tac-lock', local('RECHECK / LOCKED', 'ПЕРЕПРОВЕРКА / ЗАПЕРТО')], ['tac-person', local('PERSON INSIDE', 'ЧЕЛОВЕК ВНУТРИ')]];
  safeFill(bar, `<div class="tac-legend">${key.map(([c, l]) => `<span class="${c}"><i></i>${esc(l)}</span>`).join('')}</div>`
    + `<div class="tac-radio" title="${esc(words ? words.transcript : '')}"><b>🎙 ${esc(local('Radio', 'Рация'))}${words && words.callsign ? ' · ' + esc(words.callsign) : ''}:</b> `
    + (words ? `<q>${esc(words.transcript)}</q>` : `<span>${esc(local('waiting for the first report', 'ждём первый доклад'))}</span>`) + '</div>');
}

// ------------------------------------------------------------------ header, counts, context
function renderHeader() {
  const v = shown(); if (!v) return;
  const c = v.counts, n = v.n;
  // the main board: rooms nobody has checked yet (blind spots), then compact clear / recheck / person
  safeFill($('metrics'), `<div class="metric m-NO_REPORT m-board" data-k="NO_REPORT"><b>${c.NO_REPORT}</b><span><em>${esc(local('UNCHECKED', 'НЕ ПРОВЕРЕНО'))}</em><i>${esc(local('BLIND SPOTS LEFT', 'СЛЕПЫХ ЗОН'))}</i></span></div>`
    + [['REPORTED_CLEAR', 'clear'], ['UNCONFIRMED', 'recheck'], ['PERSON_INSIDE', 'person']]
      .map(([k, l]) => `<div class="metric m-${k}" data-k="${k}"><b>${c[k]}</b><span>${esc(t(l))}</span></div>`).join('') + `<div class="metric-of">${esc(t('ofRooms', n))}</div>`);
  renderTac();
  const drill = S.sess.origin === 'simulation';
  $('kindTag').textContent = drill ? (lang() === 'ru' ? 'УЧЕНИЯ /' : 'DRILL /') : (lang() === 'ru' ? 'ИНЦИДЕНТ /' : 'LIVE /');
  $('railKind').textContent = drill ? t('drillTag') : t('liveTag'); $('mobKind').textContent = drill ? (lang() === 'ru' ? 'Учения' : 'Drill') : (lang() === 'ru' ? 'Инцидент' : 'Live');
  $('modeSel').value = S.live.mode; $('phaseSel').hidden = S.live.mode !== 'earthquake'; if (S.live.phase) $('phaseSel').value = S.live.phase;
  $('title').textContent = t('modes')[S.live.mode] || 'SWEEP';
  const site = S.manifest.name.split('—')[0].trim();
  safeFill($('railVenue'), esc(site).replace(' · ', '<br>'));
  $('venueName').textContent = site.split(' · ')[0];
  const levels = (S.manifest.floors || []).map((floor) => floor.name.split(' · ')[0]);
  const floorMeta = [levels.join(' / '), local(`${n} rooms`, `${n} помещений`), `op ${v.op_rev}`].filter(Boolean);
  $('floorCtx').textContent = S.geo && S.geo.template ? t('schematic') : (S.geo ? local('Approved photo model · uncalibrated', 'Модель по фото · без калибровки') : t('schematic'));
  $('plate').textContent = floorMeta.join('  ·  ');
  $('ruleR').textContent = `${S.geo && S.geo.calibrated ? '' : (lang() === 'ru' ? 'без масштаба · высота стен условная' : 'not to scale · wall height illustrative')}`;
  const pol = S.live.policy || {};
  const modeLine = {
    none: lang() === 'ru' ? 'Обход: открытые проверки, назначения и последний принятый доклад.' : 'Routine sweep: open room checks, assignments and the latest accepted report.',
    fire: lang() === 'ru' ? 'Пожар: показаны принятые отметки дыма и запертых дверей. Топология не проверена — маршрут недоступен или помечен как симуляция.' : 'Fire & smoke: accepted smoke and locked-door overlays with report times. Topology is not venue-reviewed — routes are unavailable or marked simulation.',
    earthquake: S.live.phase === 'active_shaking' ? (lang() === 'ru' ? 'Землетрясение · активная фаза: линии движения скрыты.' : 'Earthquake · active shaking: movement lines suppressed. Change phase explicitly before any route.') : (lang() === 'ru' ? 'Землетрясение · после толчков: проверьте новые доклады о повреждениях и перекрытых проходах.' : 'Earthquake · post-shaking: review newly reported damage and blocked passages.'),
    shelter: (pol.targets || []).length ? (lang() === 'ru' ? 'Укрытие: цель из проверенного профиля.' : 'Shelter: target from the reviewed profile.') : (lang() === 'ru' ? 'Цель укрытия недоступна — в профиле нет проверенного укрытия. Комната не выбирается по названию.' : 'Shelter target unavailable — no reviewed shelter in this venue profile. A room is never chosen because its name sounds suitable.'),
    blackout: lang() === 'ru' ? 'Блэкаут: отключение само по себе не доказывает, что проход перекрыт или зона пуста.' : 'Blackout: an outage alone proves neither a blocked passage nor an empty area. Phones on the local Wi-Fi can still report.',
  }[S.live.mode];
  safeFill($('ctxLine'), `<span>${esc(t('modes')[S.live.mode])}</span>${esc(modeLine)} <em>${esc(lang() === 'ru' ? 'Источник политики' : 'Policy source')}: ${esc(pol.provenance || '—')} · ${esc(pol.review || '—')}</em>`);
  document.body.classList.toggle('is-drill', drill);
}

// ------------------------------------------------------------------ right column: report card, responder preview, rows
function stateTxt(a) { if (!a) return '—'; return [t('states')[a.inspection] || a.inspection, a.door === 'LOCKED' ? t('locked') : '', a.smoke ? t('smoke') : ''].filter(Boolean).join(' + '); }
function reportSources(item, proposal) {
  const sources = [];
  if (item.signal) sources.push(local('One-tap field signal', 'Сигнал кнопкой с телефона'));
  if (item.transcription?.status === 'DONE' && item.transcription.engine) {
    const engine = item.transcription.engine;
    sources.push(local('Transcript · ', 'Расшифровка · ') + (engine === 'mlx_whisper' ? 'Whisper' : engine));
  }
  if (proposal.engine) {
    const name = {qwen: 'Qwen', rules: local('local rules', 'локальные правила')}[proposal.engine] || proposal.engine;
    sources.push(local('Analysis · ', 'Разбор · ') + name);
  }
  return sources.join('  /  ');
}
function reportStatus(item) {
  if (item.status === 'APPLIED') return `${t('applied')} · ${local('revision', 'ревизия')} ${item.applied_op_rev}`;
  return {
    RECEIVED: local('Received', 'Получен'),
    PROPOSAL_READY: local('Ready to review', 'Можно подтвердить'),
    NEEDS_REVIEW: local('Needs review', 'Нужна проверка'),
    CLARIFICATION_REQUESTED: local('Clarification requested', 'Ждём уточнения'),
    KEPT_UNVERIFIED: local('Unverified', 'Без подтверждения'),
    DISMISSED: local('Dismissed', 'Снят с рассмотрения'),
  }[item.status] || local('Review status', 'Проверить статус');
}
function renderCard() {
  const el = $('card'); const v = shown();
  const it = S.replay == null ? currentReport() : null;
  if (it) {
    const previousCard = el.querySelector('[data-report]');
    const active = el.contains(document.activeElement) && previousCard?.dataset.report === it.id ? document.activeElement : null;
    const pr = it.proposal || {}; const items = pr.items || [];
    const slot = items.length ? items[0].slot : (it.rooms_named || [])[0];
    S.leaderSlot = typeof slot === 'number' ? slot : null;
    const blocked = S.radio.blockedClear.has(it.id);
    const ready = pr.status === 'READY_TO_APPLY' && it.status === 'PROPOSAL_READY' && !blocked;
    const pending = it.transcription && it.transcription.status === 'PENDING';
    const quoteSpans = items.flatMap((p) => p.quotes || (p.quote ? [p.quote] : []));
    const tr = it.transcript ? esc(it.transcript) : `<span class="muted">${pending ? (lang() === 'ru' ? 'Расшифровка на этом Mac…' : 'Transcribing on this Mac…') : (lang() === 'ru' ? 'Нет текста — прослушайте запись' : 'No transcript — listen to the recording')}</span>`;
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
      for (const [a, b, k] of clean) { marked += esc(raw.slice(at, a)) + (k === 'final' ? `<mark>${esc(raw.slice(a, b))}</mark>` : `<s class="retracted" title="${esc(lang() === 'ru' ? 'исправлено говорящим' : 'corrected by the speaker')}">${esc(raw.slice(a, b))}</s>`); at = b; }
      marked += esc(raw.slice(at));
    } else for (const q of quoteSpans) { const qq = esc(q).replace(/[—\s]+$/, ''); if (qq.length > 3) marked = marked.replace(qq, `<mark>${qq}</mark>`); }
    const rows = items.map((p) => `<div class="pc-row">${items.length > 1 ? `<b>${esc(zname(p.slot))}</b>` : ''}<span class="was">${esc(t('before'))}: ${esc(stateTxt(p.before))}</span><span class="arrow">→</span><span class="now">${esc(stateTxt(p.after))}</span></div>`).join('');
    const why = items.map((p) => p.correction ? (lang() === 'ru' ? `Говорящий поправил себя: учитывается последнее утверждение («${p.quote}»). «Чисто» не принимается, пока дверь заперта.` : `The speaker corrected themselves; the later statement counts (“${p.quote}”). A room behind a locked door cannot be reported clear.`) : (lang() === 'ru' ? `Цитата: «${p.quote}».` : `Grounded in the quote “${p.quote}”.`)).join(' ');
    const unc = [pr.issue, it.corroboration, it.identity, (it.priority_reasons || []).join('; ')].filter(Boolean).map(esc).join(' · ');
    const reportedAt = Date.parse(it.reported_on_phone_at);
    const receivedAt = Date.parse(it.received_at);
    const delayed = Number.isFinite(reportedAt) && receivedAt - reportedAt > 30000;
    const conflict = S.radio.conflicts.has(it.id);
    const resolutionNote = it.resolution_note || [...(it.audit || [])].reverse().find(entry => entry.stage === 'coordinator_dismiss')?.detail;
    const tag = it.priority === 'P1' ? 'P1 · URGENT' : it.priority || '';
    safeFill(el, `<article class="report-card ${ready ? 'is-pending' : 'is-review'} pri-${it.priority || 'P3'}" data-report="${esc(it.id)}">
      <header><span class="card-code">${esc(lang() === 'ru' ? 'Доклад с поля' : 'Field report')} · ${esc(it.callsign || '?')} · ${esc(fmtTime(it.received_at))}</span><span class="phase">${esc(tag)} · ${esc(({ APPLIED: t('applied'), DISMISSED: local('Dismissed', 'Отклонено'), CLARIFICATION_REQUESTED: local('Clarification requested', 'Запрошено уточнение'), KEPT_UNVERIFIED: local('Unverified', 'Без подтверждения') })[it.status] || (ready ? t('awaiting') : local('Needs review', 'Нужна проверка')))}</span></header>
      <h2>${esc(typeof slot === 'number' ? zname(slot) : (lang() === 'ru' ? 'Место не названо' : 'Location not named'))}</h2>
      ${delayed ? '<p class="small">' + esc(local('Recorded on the phone', 'Отмечено на телефоне')) + ' · ' + esc(fmtTime(it.reported_on_phone_at)) + ' / ' + esc(local('Received by the Mac', 'Получено штабом')) + ' · ' + esc(fmtTime(it.received_at)) + '</p>' : ''}
      <p class="report-quote">${it.signal ? marked : '“' + marked + '”'}</p>
      ${it.speaker && it.speaker.readback && ['confirmed', 'rejected'].includes(it.speaker.state) ? `<p class="report-speaker sp-${esc(it.speaker.state)}">${it.speaker.state === 'confirmed' ? '✓ ' + esc(lang() === 'ru' ? `${it.callsign} подтвердил на телефоне: «${it.speaker.confirmed_text}»` : `${it.callsign} confirmed on the phone: “${it.speaker.confirmed_text}”`) : esc(lang() === 'ru' ? `${it.callsign} ответил «Нет, неверно» на прочтение «${it.speaker.confirmed_text}». Эту версию нельзя применить — попросите исправленный доклад.` : `${it.callsign} answered “No — not right” to “${it.speaker.confirmed_text}”. This version cannot be applied — ask for a corrected report.`)}</p>` : ''}
      ${conflict ? '<p class="rq-conflict">' + esc(blocked ? local('Clear is blocked while help is outstanding in this room.', 'Применить «Чисто» можно после разбора запроса помощи в этой комнате.') :
        local('Conflicting reports for this room. Review the individual accounts.', 'По комнате есть противоречивые доклады. Сверьте отдельные сообщения.')) + '</p>' : ''}
      ${resolutionNote ? '<p class="small">' + esc(local('Coordinator’s reason', 'Причина решения координатора')) + ' · ' + esc(resolutionNote) + '</p>' : ''}
      <div class="card-meta"><button class="small-action" id="playBtn" type="button" ${it.has_audio ? '' : 'disabled'}>▶ ${esc(t('play'))}</button><span class="mono">${esc(it.has_audio ? `${(it.transcription || {}).engine || ''} ${(it.transcription || {}).latency_s ? '· ' + it.transcription.latency_s + ' s' : ''}` : (it.signal ? local('Field button', 'Кнопка на телефоне') : local('Typed', 'Набран текстом')))}</span></div>
      ${it.signal || it.transcription?.status === 'DONE' || pr.engine ? `<p class="evidence-source">${esc(reportSources(it, pr))}</p>` : ''}
      ${rows ? `<div class="proposal"><div class="pl-h">${esc(t('proposed'))} </div>${rows}</div>` : `<div class="proposal empty">${esc(pr.issue || (lang() === 'ru' ? 'Предложения нет — уточните или оставьте непроверенным.' : 'No applicable proposal — clarify or keep unverified.'))}</div>`}
      ${(why && rows) || unc ? `<details class="whyd"${S.detailOpen.has(it.id) ? ' open' : ''}><summary>${esc(t('why'))} · ${esc(t('uncertain'))}</summary>${why && rows ? `<p class="why">${esc(why)}</p>` : ''}${unc ? `<p class="unc"><b>${esc(t('uncertain'))}:</b> ${unc}</p>` : ''}</details>` : ''}
      ${it.optical ? '<p class="small"><b>' + esc(local('Unsigned portable report','Анонимное сообщение с QR')) + '</b> · ' + esc(it.optical.room_slot == null ? local('room unknown','комната не указана') : zname(it.optical.room_slot)) + (it.optical.note && it.optical.kind !== 'text' ? ' · ' + esc(it.optical.note) : '') + '</p>' : ''}
      <footer>${it.requires_help_resolution ? '<button class="ask-clarify" id="resolveHelpBtn" type="button">' + esc(local('Resolve help request', 'Закрыть запрос помощи')) + '</button>' : ''}<button class="ask-clarify" id="clarBtn" type="button" ${['APPLIED','DISMISSED'].includes(it.status) ? 'disabled' : ''}>${esc(t('clarify'))}</button><button class="ask-clarify" id="keepBtn" type="button" ${['APPLIED','DISMISSED'].includes(it.status) ? 'disabled' : ''}>${esc(t('keep'))}</button><button class="apply-report" id="applyBtn" type="button" ${ready && !it.apply_blocked ? '' : 'disabled'} ${it.apply_blocked ? `title="${esc(local('The speaker said this reading is not right', 'Говорящий ответил, что понято неверно'))}"` : ''}>${esc(t('apply'))} →</button></footer>
    </article>`);
    const whyDetail = el.querySelector('.whyd');
    if (whyDetail) whyDetail.ontoggle = () => {
      if (!whyDetail.isConnected) return;
      if (whyDetail.open) S.detailOpen.add(it.id); else S.detailOpen.delete(it.id);
    };
    if (active?.id) document.getElementById(active.id)?.focus({preventScroll:true});
    else if (active?.tagName === 'SUMMARY') whyDetail?.querySelector('summary').focus({preventScroll:true});
    $('playBtn').onclick = () => { const p = $('player'); p.src = `/api/inbox/${it.id}/audio`; p.play().catch(() => toast('Audio could not play')); };
    $('applyBtn').onclick = () => applyReport(it);
    if ($('resolveHelpBtn')) $('resolveHelpBtn').onclick = async () => {
      const note = window.prompt(local('What resolved this individual request? Record the reason.', 'Почему этот запрос помощи можно закрыть? Запишите основание.'));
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
  const ret = S.replay == null && S.selRoom == null ? ((S.live.pending || [])[0] || null) : null;
  if (ret) {
    S.leaderSlot = ret.slot;
    safeFill(el, `<article class="report-card is-review" data-return="${esc(ret.id)}"><header><span class="card-code">${esc(lang() === 'ru' ? 'Возврат спасателя · без подписи' : 'Responder return · unsigned')} · ${esc(fmtTime(ret.since_iso))}</span><span class="phase">${esc(t('awaiting'))}</span></header>
      <h2>${esc(ret.name)}</h2><p class="report-quote">“${esc(ret.transcript)}”</p>
      <div class="proposal"><div class="pl-h">${esc(t('proposed'))}</div><div class="pc-row"><b>${esc(ret.name)}</b><span class="arrow">→</span><span class="now">${esc(t('states').UNCONFIRMED)}</span></div></div>
      <p class="why small">${esc(lang() === 'ru' ? 'Возврат никогда не делает комнату «чистой»: подтверждение требует перепроверки; дым и запертая дверь сохраняются.' : 'A return never clears a room: confirming requests a recheck; smoke and lock flags stay.')}</p>
      <footer><button class="ask-clarify" id="retDis" type="button">${esc(lang() === 'ru' ? 'Отклонить' : 'Dismiss')}</button><button class="apply-report" id="retOk" type="button">${esc(lang() === 'ru' ? 'Подтвердить → перепроверка' : 'Confirm → recheck')}</button></footer></article>`);
    const go = async (act) => { try { await api(`/api/sessions/${S.u}/responder-report/${ret.id}/${act}`, { method: 'POST', body: JSON.stringify({ reviewed_op_rev: S.live.op_rev }) }); await refresh(true); } catch (e) { toast(e.message, 'err'); } };
    $('retOk').onclick = () => go('confirm'); $('retDis').onclick = () => go('dismiss');
    return;
  }
  // a room card (selection without a pending report, or replay)
  const slot = S.selRoom;
  if (slot == null || !v) { S.leaderSlot = null; safeFill(el, `<article class="room-card empty-card"><p>${esc(S.inboxStale ? local('Radio inbox unavailable', 'Очередь рации недоступна') : local('No field reports yet. Nothing on the map changes until you apply a report.', 'Докладов пока нет. Карта не меняется, пока вы не примените доклад.'))}</p><div class="empty-acts"><button class="action-red" id="emptyPhone" type="button">${esc(local('Connect a phone', 'Подключить телефон'))}</button><button class="action-paper" id="emptyDemo" type="button">▶ ${esc(local('Watch 60-second demo', 'Демо · 60 секунд'))}</button></div></article>`);
  if ($('emptyPhone')) $('emptyPhone').onclick = () => SH.open(ctx, 'radio');
  if ($('emptyDemo')) $('emptyDemo').onclick = async () => { const m = await import('/atlas/demo.js'); m.openDemo(ctx); }; return; }
  S.leaderSlot = slot;
  const z = v.zones[slot]; const ev = (z.evidence || []).slice(0, 3);
  safeFill(el, `<article class="room-card s-${z.inspection}"><header><span class="card-code">${esc(lang() === 'ru' ? 'Комната' : 'Room')} · ${esc(S.manifest.zones[slot].id)}</span><span class="phase">${S.replay != null ? esc(t('historical')) + ' · op ' + S.replay : 'op ' + v.op_rev}</span></header>
    <h2>${esc(zname(slot))}</h2><div class="state-line"><span class="dot"></span><b>${esc(stateTxt(z))}</b></div>
    ${ev.length ? ev.map((e) => e.role === 'superseded' ? `<p class="report-quote small superseded"><s>“${esc(e.quote)}”</s> <span class="muted mono">${esc(lang() === 'ru' ? 'отозвано говорящим → «' + (e.superseded_by || '') + '»' : 'retracted by the speaker → “' + (e.superseded_by || '') + '”')}</span></p>` : `<p class="report-quote small">“${esc(e.quote)}” <span class="muted mono">${esc(e.callsign || '')} · ${esc(fmtTime(e.at))}</span></p>`).join('') : `<p class="muted">${esc(lang() === 'ru' ? 'Принятых докладов нет. Состояние неизвестно, а не безопасно.' : 'No accepted report. Unknown — not safe.')}</p>`}
    ${(z.assigned || []).length ? `<p class="small">${esc(lang() === 'ru' ? 'Назначено' : 'Assigned')}: ${z.assigned.map((a) => esc(`${a.assignee} · ${a.task} · ${a.state}`)).join(', ')}</p>` : ''}
    ${S.replay == null ? `<footer><button class="small-action" id="assignBtn" type="button">${esc(lang() === 'ru' ? 'Поручить проверку' : 'Assign a check')}</button><button class="small-action" id="recRoom" type="button">${esc(t('record'))}</button><button class="small-action" id="routeNow" type="button">🧭 ${esc(local('Route now', 'Маршрут сейчас'))}</button></footer><div id="routeOut" class="route-out" hidden aria-live="polite"></div>` : ''}</article>`);
  if ($('routeNow')) $('routeNow').onclick = () => routeNow(slot);
  if ($('assignBtn')) $('assignBtn').onclick = () => SH.open(ctx, 'team', { slot });
  if ($('recRoom')) $('recRoom').onclick = () => SH.open(ctx, 'record', { slot });
}
// 🧭 the same deterministic guidance a phone gets, for any room (coordinator view = full picture), with local Phonon voice
async function routeNow(slot) {
  const out = $('routeOut'); if (!out) return;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  out.hidden = false; out.replaceChildren(el('p', 'small', local('Checking…', 'Проверяю…')));
  try {
    const g = await api(`/api/sessions/${encodeURIComponent(S.u)}/guidance?slot=${slot}&lang=${lang()}`);
    const parts = [el('p', 'small muted', `${local('Confirmed revision', 'Подтверждённая сводка')} #${g.op_rev} · ${g.status}`), el('p', 'route-head', g.headline)];
    if ((g.path_rooms || []).length > 1) parts.push(el('p', 'small', g.path_rooms.join(' → ')));
    parts.push(el('p', 'small', g.advice));
    const say = el('button', 'small-action', `🔊 ${local('Speak (local voice)', 'Озвучить (локальный голос)')}`); say.type = 'button';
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
      } catch (e) { say.textContent = `🔊 ${local('voice unavailable', 'голос недоступен')}: ${e.message}`; }
      finally { say.disabled = false; }
    };
    parts.push(say);
    out.replaceChildren(...parts);
  } catch (e) { out.replaceChildren(el('p', 'small', `${local('Route summary unavailable', 'Сводка недоступна')}: ${e.message}`)); }
}
function renderHandoff() {
  const el = $('handoff'); const p = S.preview;
  if (!p || S.replay != null) { el.replaceChildren(); return; }
  const slot = S.leaderSlot;
  let focus = '';
  if (p.kind === 'groups') {
    const gi = slot != null ? p.slot_group[String(slot)] : null; const g = gi != null ? p.groups[gi] : null;
    const codeTxt = { 0: lang() === 'ru' ? 'не всё проверено' : 'not all checked', 1: lang() === 'ru' ? 'чисто' : 'clear', 3: lang() === 'ru' ? 'перепроверка' : 'recheck', 6: lang() === 'ru' ? 'человек где-то в секторе' : 'person somewhere in this sector' };
    focus = g ? `<div class="ho-focus"><b>${esc(lang() === 'ru' ? 'Сектор' : 'Sector')} ${g.index + 1} · ${esc(g.name)}</b> — ${esc(codeTxt[g.code])} · ${g.checked}/${g.members} ${esc(lang() === 'ru' ? 'проверено' : 'checked')}</div>` : '';
    const gc = p.group_counts;
    safeFill(el, `<section class="handoff-mini"><div class="hm-h"><span class="section-tag"><i>/</i> ${esc(t('respWould'))}</span><span class="mono">op ${p.op_rev} · 16 ${esc(lang() === 'ru' ? 'секторов' : 'sectors')}</span></div>
      <div class="hm-grid">${p.groups.map((g) => `<span class="sq c${g.code}${g.index === (slot != null ? p.slot_group[String(slot)] : -1) ? ' on' : ''}" title="${esc(g.name)}">${g.index + 1}</span>`).join('')}</div>
      ${focus}<p class="small muted">${esc(lang() === 'ru' ? `Секторов: чисто ${gc.clear} · перепроверка ${gc.recheck} · человек ${gc.person} · не всё проверено ${gc.unknown} (из 16). Комнат на Mac: ${p.n}.` : `Sectors: clear ${gc.clear} · recheck ${gc.recheck} · person ${gc.person} · unresolved ${gc.unknown} (of 16). Rooms on this Mac: ${p.n}.`)} ${esc(t('respNote'))}.</p>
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
  disclosure.append(label, previewBody);
  el.append(disclosure);
  disclosure.ontoggle = () => { if (disclosure.isConnected) S.previewExpanded = disclosure.open; };
  $('hoOpen').onclick = () => SH.open(ctx, 'share');
}
function renderRows() {
  const el = $('rows'); const v = shown(); if (!v) return;
  ['tQueue', 'tRooms', 'tAct'].forEach((id, i) => $(id).setAttribute('aria-pressed', String(['queue', 'rooms', 'activity'][i] === S.tab)));
  const pend = pendingItems();
  $('ledgerCount').textContent = local(`Awaiting review · ${pend.length} / Total · ${(S.inbox || []).length}`, `На проверке · ${pend.length} / Всего · ${(S.inbox || []).length}`);
  if (S.inboxStale && !S.inboxUpdated) $('ledgerCount').textContent = '—';
  if (S.tab === 'queue') {
    renderRadioQueue(el, S.radio, {
      text: local, esc, roomName: zname, time: fmtTime, status: reportStatus,
      selected: currentReport()?.id, opened: S.queueOpen, stale: S.inboxStale,
      updated: S.inboxUpdated, empty: t('noPending')
    });
  } else if (S.tab === 'rooms') {
    safeFill(el, v.zones.map((z) => `<button class="room-row${z.slot === S.selRoom ? ' on' : ''}" data-slot="${z.slot}" type="button"><span class="row-code">${esc((S.manifest.zones[z.slot].aliases.find((a) => /^[ab]\.?\d/.test(a)) || String(z.slot + 1)).toUpperCase())}</span><span class="row-body"><b>${esc(zname(z.slot))}</b><small class="s-${z.inspection}"><i></i>${esc(stateTxt(z))}</small></span></button>`).join(''));
  } else {
    safeFill(el, [...S.tl].reverse().map((e) => `<button class="event-row" data-op="${e.op_rev}" type="button"><span class="pri mono">op ${e.op_rev}</span><div><b>${esc(e.label)}</b><small>${esc(e.kind)} · ${esc(fmtTime(e.at))}</small></div></button>`).join(''));
  }
  filterRoomIndex(el, S.manifest.zones, S.tab === 'rooms', lang() === 'ru', S.u);
  el.querySelectorAll('[data-rep]').forEach((b) => { b.onclick = () => { S.selReport = b.dataset.rep; const it = S.inbox.find((x) => x.id === S.selReport); const s0 = ((it.proposal || {}).items || [])[0]; S.selRoom = s0 ? s0.slot : radioFacts(it).slot; renderAll(); }; });
  el.querySelectorAll('[data-slot]').forEach((b) => { b.onclick = () => selectRoom(+b.dataset.slot, true); });
  el.querySelectorAll('[data-op]').forEach((b) => { b.onclick = () => setReplay(+b.dataset.op); });
}

function renderAll() {
  if (!S.u || !S.live) return;
  chrome(); renderHeader(); renderCard(); spatialChrome().then(() => { if (immersive()) immersiveInsets(); }).catch(() => {});
  const detail = $('card').querySelector('.report-card,.room-card:not(.empty-card)');
  const jump = $('readRoom');
  jump.hidden = !detail;
  if (detail) {
    const title = detail.querySelector('h2')?.textContent;
    const action = detail.matches('.report-card') ? local('View report', 'К докладу') : local('Room details', 'О комнате');
    jump.textContent = [action, title].filter(Boolean).join(' · ') + ' →';
  }
  renderHandoff(); renderRows(); renderView(); paintScene(); placeOverlay();
}

// ------------------------------------------------------------------ selection, decisions
function selectRoom(slot, user = false) {
  if (slot == null) { S.selRoom = null; S.selReport = null; renderAll(); return; }
  S.selRoom = slot; S.selReport = null; if (user && S.scene) S.scene.select(slot); renderAll();
}
async function applyReport(it) {
  if (S.busy) return; S.busy = true;
  const b = $('applyBtn'); if (b) { b.disabled = true; b.textContent = lang() === 'ru' ? 'Применяю…' : 'Applying…'; }
  try {
    const r = await api(`/api/inbox/${it.id}/apply`, { method: 'POST', body: JSON.stringify({ expected_op_rev: S.live.op_rev, request_id: 'ap' + it.id.slice(-10) }) });
    const slot = (((it.proposal || {}).items || [])[0] || {}).slot;
    S.selReport = null; S.selRoom = typeof slot === 'number' ? slot : null;
    await refresh(true);
    toast(`${t('applied')} · op ${r.op_rev ?? S.live.op_rev} · ${typeof slot === 'number' ? zname(slot) : ''}`, 'ok');
  } catch (e) {
    toast((lang() === 'ru' ? 'Не применено: ' : 'Not applied: ') + e.message, 'err'); await refresh(true);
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
  none: ['🏢', 'Routine sweep: rooms are checked one by one; nothing is assumed clear.', 'Обычный обход: комнаты проверяются по одной, ничего не считается чистым заранее.'],
  fire: ['🔥', 'Fire & smoke: smoke and locked doors are separate facts; any route stays guidance from a reviewed site profile.', 'Пожар и дым: дым и запертые двери — отдельные факты; маршрут — только подсказка из проверенного профиля здания.'],
  earthquake: ['🌍', 'Earthquake: active shaking and post-shaking are separate phases; rechecks queue after shaking, no structural verdict from a voice report.', 'Землетрясение: толчки и после толчков — разные фазы; перепроверки после толчков, без выводов о прочности по голосу.'],
  shelter: ['🚀', 'Air alert / shelter: shelter status and missing people come first; a shelter target needs site approval.', 'Воздушная тревога / укрытие: статус укрытия и недостающие люди — первыми; место укрытия задаёт только здание.'],
  blackout: ['⚡', 'Blackout: shows who still reaches this Mac, queued drafts and the age of the last map.', 'Блэкаут: кто ещё достаёт до Mac, ожидающие черновики и возраст последней карты.'],
};
let healthCache = null;
async function spatialChrome() {
  const world = (S.scene && S.scene.getWorld && S.scene.getWorld()) || (() => { try { return localStorage.getItem('sweep.atlas.world') || 'hologram'; } catch { return 'hologram'; } })();
  document.body.dataset.world = world;
  const wname = { hologram: local('4D Hologram', '4D Голограмма'), apple: local('Apple 3D', 'Apple 3D'), twilight: local('Evening', 'Вечер') };
  document.querySelectorAll('.world-switch [data-world]').forEach((b) => { b.textContent = ({ hologram: '✦ ', apple: '☀ ', twilight: '◐ ' })[b.dataset.world] + wname[b.dataset.world]; b.setAttribute('aria-pressed', String(b.dataset.world === world)); b.title = { apple: local('Daylight model', 'Дневной макет'), hologram: local('4D hologram', '4D голограмма'), twilight: local('Evening model', 'Вечерний макет') }[b.dataset.world]; b.onclick = () => { if (S.scene && S.scene.setWorld) S.scene.setWorld(b.dataset.world); else { try { localStorage.setItem('sweep.atlas.world', b.dataset.world); } catch { /* */ } } spatialChrome(); }; });
  const mode = S.live ? S.live.mode : 'none', names = t('modes');
  const cur = REGIME[mode] || REGIME.none, locked = S.replay != null || !S.live;
  safeFill($('regimes'), `<button type="button" class="regime-cur" aria-haspopup="true" aria-expanded="false" ${locked ? 'disabled' : ''}><span aria-hidden="true">${cur[0]}</span> ${esc(names[mode] || mode)} ▾</button><div class="regime-menu" role="menu" hidden>`
    + Object.keys(REGIME).map((k) => `<button type="button" role="menuitemradio" data-mode="${k}" aria-pressed="${k === mode}" aria-checked="${k === mode}" ${locked ? 'disabled' : ''}><span aria-hidden="true">${REGIME[k][0]}</span> ${esc(names[k] || k)}</button>`).join('') + '</div>');
  const rCur = $('regimes').querySelector('.regime-cur'), rMenu = $('regimes').querySelector('.regime-menu');
  rCur.onclick = () => { rMenu.hidden = !rMenu.hidden; rCur.setAttribute('aria-expanded', String(!rMenu.hidden)); };
  if (!$('regimes').dataset.outside) { $('regimes').dataset.outside = '1'; document.addEventListener('pointerdown', (e) => { const m = $('regimes').querySelector('.regime-menu'); if (m && !m.hidden && !$('regimes').contains(e.target)) { m.hidden = true; $('regimes').querySelector('.regime-cur')?.setAttribute('aria-expanded', 'false'); } }, true); }
  $('regimes').querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { rMenu.hidden = true; if (b.dataset.mode === mode) return; const ms = $('modeSel'); ms.value = b.dataset.mode; ms.dispatchEvent(new Event('change')); }; });
  $('regimeLine').textContent = (REGIME[mode] || REGIME.none)[lang() === 'ru' ? 2 : 1];
  if (!healthCache || Date.now() - healthCache.t > 30000) {
    const [h, st] = await Promise.all([api('/api/health').catch(() => null), api('/api/stack').catch(() => null)]); healthCache = { t: Date.now(), h, st };
  }
  const h = healthCache.h || {};
  const local0 = h.egress_policy === 'LOCAL_ONLY';
  const bridge = h.public_bridge === true;          // phones reach this Mac through a public HTTPS tunnel: processing stays local, transport does not
  $('netBadge').className = 'net-badge ' + (local0 && !bridge ? 'ok' : 'warn');
  safeFill($('netBadge'), bridge ? `● ${esc(local('Local processing · phones via public HTTPS bridge', 'Обработка на Mac · телефоны через публичный HTTPS-мост'))} <small>${esc(local('cloud AI calls', 'облачные ИИ-вызовы'))} ${esc(String(h.incident_cloud_calls ?? 0))}</small>` : local0 ? `● ${esc(local('Offline · 0 cloud', 'Офлайн · 0 облака'))} <small>LOCAL_ONLY · ${esc(local('cloud calls', 'облако'))} ${esc(String(h.incident_cloud_calls ?? 0))}</small>` : `● ${esc(local('Network policy unknown', 'Политика сети неизвестна'))}`);
  const stOf = (x) => (x && x.state) || 'off';
  const pill = (icon, name, status, lvl) => `<span class="tp tp-${lvl}" title="${esc(status)}"><b>${icon} ${esc(name)}</b><small>${esc(status)}</small></span>`;
  const qw = ((h.Qwen || {}).detail || '').replace(/^model /, '').replace(/-Q4_K_M\.gguf$|\.gguf$/, '') || 'Qwen';
  // the six partners in one line, each with its measured state (green = in use now, amber = available / pending, grey = off)
  const st2 = healthCache.st || {};
  const chip = (key, icon, name, status, lvl) => `<span class="tp tp-${lvl}" data-partner="${key}" tabindex="0" aria-label="${esc(name + ' — ' + status)}"><b>${icon} ${esc(name)}</b><small>${esc(status)}</small></span>`;
  const distilOn = /distil/i.test((h.Qwen || {}).detail || '');
  const aik = h.Aikido || {};
  safeFill($('techStrip'), [
    chip('distil', '🧪', 'Distil Labs', distilOn ? local('4B LoRA · local', '4B LoRA · локально') : (st2.distil || {}).state === 'measured' ? local('measured · idle', 'замерена') : local('student pending', 'модель ожидается'), distilOn ? 'on' : 'plan'),
    chip('gemini', '✦', 'Gemini', (st2.gemini || {}).state === 'ready' ? local('plan & review', 'план и разбор') : local('not configured', 'не настроено'), (st2.gemini || {}).state === 'ready' ? 'on' : 'off'),
    chip('clickhouse', '🗄', 'ClickHouse', stOf(h.chDB) === 'ready' ? local('chDB journal', 'журнал chDB') : local('off', 'выкл.'), stOf(h.chDB) === 'ready' ? 'on' : 'off'),
    chip('gradium', '🔊', 'Gradium', stOf(h.Phonon) === 'ready' ? local('Phonon voice', 'голос Phonon') : local('captions only', 'только субтитры'), stOf(h.Phonon) === 'ready' ? 'on' : 'off'),
    chip('f13', '◇', 'F13', (h.F13 || {}).state === 'used' ? local('API verified', 'API подтверждён') : local('local .svg sheet', 'локальная схема .svg'), (h.F13 || {}).state === 'used' ? 'on' : 'plan'),
    chip('aikido', '🛡', 'Aikido', aik.state === 'verified' ? `${local('scan', 'скан')}: ${aik.open_issues} ${local('open', 'открыто')}` : local('scan pending', 'скан ожидается'), aik.state === 'verified' && aik.open_issues === 0 ? 'on' : 'plan'),
  ].join(''));
  $('techStrip').title = local('Doors, trees and furniture in 3D are an illustration, not surveyed exits.', 'Двери, деревья и мебель в 3D — иллюстрация, а не проверенные выходы.');
}
function renderSource() {
  const el = $('sourceView'); if (el.dataset.for === S.sess.sha) return; el.dataset.for = S.sess.sha;
  const g = S.geo || {};
  if (g.template === 'kalle-code-1og-full') {
    safeFill(el, `<div class="src-pick"><button type="button" data-src="code" aria-pressed="true">${lang() === 'ru' ? 'Названия комнат (CODE)' : 'Room names (CODE plan)'}</button><button type="button" data-src="escape" aria-pressed="false">${lang() === 'ru' ? 'План эвакуации' : 'Posted escape plan'}</button></div><img id="srcImg" src="/atlas/source/code-room-plan.jpg" alt="Photograph of the CODE floor plan with room names"><p class="small muted">${esc(lang() === 'ru' ? 'Фотографии-источники. Геометрия модели обведена по ним вручную; без обмеров.' : 'Source photographs. The model geometry was traced from them; not surveyed.')}</p>`);
    el.querySelectorAll('[data-src]').forEach((b) => { b.onclick = () => { el.querySelectorAll('[data-src]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); $('srcImg').src = b.dataset.src === 'code' ? '/atlas/source/code-room-plan.jpg' : '/atlas/source/kalle-escape-plan.jpg'; $('srcImg').classList.toggle('rot-ccw', b.dataset.src === 'escape'); }; });
  } else if (g.source && g.source.draft) {
    safeFill(el, `<img src="/api/plan/drafts/${esc(g.source.draft)}/image/rectified" alt="Rectified photograph of the imported plan"><p class="small muted">${esc(lang() === 'ru' ? 'Выпрямленное фото, из которого утверждена модель.' : 'Rectified photograph the approved model was traced from.')}</p>`);
  } else safeFill(el, `<p class="pad">${esc(lang() === 'ru' ? 'Для этого здания нет исходного фото.' : 'No source photograph is stored for this building.')}</p>`);
}
async function setReplay(op) {
  if (op == null || op >= S.live.op_rev) { S.replay = null; S.v = null; renderAll(); return; }
  S.v = await api(`/api/v10/state?session_uuid=${S.u}&at=${op}`); S.replay = S.v.op_rev;      // a gap in op numbers lands on the snapshot actually in force
  $('histRange').max = String(S.live.op_rev); $('histRange').value = String(S.v.op_rev);
  const ev = S.tl.find((e) => e.op_rev === op) || {};
  $('histInfo').textContent = `op ${S.v.op_rev} · ${fmtTime(S.v.at)} · ${ev.label || ''} · ${lang() === 'ru' ? 'только чтение' : 'read-only'}`;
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

async function showStart(navigation = 'push', issue = null) {
  const gen = ++S.gen;
  if (S.u) resumeSession = S.u;
  S.u = null; const el = $('start'); el.hidden = false;
  saveRoute(navigation);

  safeFill(el, `<div class="start-in" role="status">${esc(local('Opening SWEEP…', 'Открываем SWEEP…'))}</div>`);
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
    missing: local('This incident is missing from this console. Choose a recent incident or open a KALLE drill.', 'На этом пульте нет инцидента из ссылки. Выберите недавний инцидент или откройте учения KALLE.'),
    offline: local('Could not reach this console. Reconnect to the Mac and try again.', 'Связь с пультом прервалась. Восстановите соединение с Mac и повторите.'),
    creation: local('Creation could not be confirmed. Refresh recent incidents before starting another one.', 'Не удалось подтвердить создание. Обновите список инцидентов, прежде чем создавать ещё один.')
  };
  const retryLabel = issue?.kind === 'creation' ? local('Refresh incidents', 'Обновить список') : local('Try again', 'Повторить');
  const notice = issue ? `<div class="entry-status" role="alert"><span>${esc(notices[issue.kind])}</span>${issue.kind === 'missing' ? '' : `<button class="route-back" id="stRetry" type="button">${esc(retryLabel)}</button>`}</div>` : '';
  safeFill(el, `<div class="start-in"><div class="start-nav">${resumeSession ? `<button class="route-back" id="stResume" type="button">${esc(local('← Back to current floor', '← Назад к текущему этажу'))}</button>` : ''}<button id="stLang" type="button" class="route-language">${lang() === 'en' ? 'RU' : 'EN'}</button></div><div class="start-brand">SWEEP<span>.</span></div><h1>${esc(t('startH'))}</h1><div class="start-hero"><button class="action-red start-demo" id="stDemo" type="button">▶ ${esc(local('Watch the 60-second demo', 'Смотреть демо · 60 секунд'))}</button><span class="small muted">${esc(local('A phone becomes a field radio · recorded drill, nothing in your incidents changes', 'Телефон становится рацией · записанное учение, ваши инциденты не меняются'))}</span><span class="start-links"><a href="/atlas/evidence.html" id="stEvidence">${esc(local('Drill evidence', 'Документы учения'))}</a> · <a href="/atlas/evidence.html#technology" id="stTech">${esc(local('Technology & partners', 'Технологии и партнёры'))}</a> · <a href="/atlas/evidence.html?${resumeSession ? `session=${encodeURIComponent(resumeSession)}&` : ''}lang=${lang()}#compliance" id="stCompliance">${esc(local('Compliance', 'Соответствие'))}</a></span></div>${notice}
    <div class="start-cards">
      <button class="start-card" id="stPrep" type="button"><span class="n">01</span><b>${esc(t('prepare'))}</b><p>${esc(t('prepareP'))}</p><span class="go">${lang() === 'ru' ? 'Камера или файл →' : 'Camera or file →'}</span></button>
      <button class="start-card red" id="stDrill" type="button"><span class="n">02</span><b>${esc(t('drill'))}</b><p>${esc(t('drillP'))}</p><span class="go">KALLE · 1. OG →</span></button>
    </div>
    <div class="start-live"><b>${esc(t('newLive'))}</b><p class="small muted">${esc(t('liveP'))}</p><div class="live-row"><select id="stVenue">${ven.venues.filter((x) => x.kind === 'preset').sort((a, b) => (b.id === 'kalle-code-1og-full') - (a.id === 'kalle-code-1og-full')).map((x) => `<option value="preset:${esc(x.id)}">${esc(x.name)} · ${x.zones}</option>`).join('')}${(ven.plans || []).map((p) => `<option value="plan:${esc(p.key)}">${esc(p.name)} · v${p.version} · ${p.zones} (${lang() === 'ru' ? 'утверждено' : 'approved'} ${esc(p.reviewer)})</option>`).join('')}</select><button class="action-paper" id="stLive" type="button">${esc(t('newLive'))}</button></div></div>
    <div class="start-recent"><b>${esc(t('recent'))}</b>${inc.incidents.slice(0, 8).map((x) => `<button class="event-row" data-u="${esc(x.session_uuid)}" type="button"><span class="pri">${x.origin === 'simulation' ? (lang() === 'ru' ? 'УЧ' : 'DRILL') : 'LIVE'}</span><div><b>${esc(x.name.split('—')[0])}</b><small>${esc(fmtTime(x.created_at))} · op ${x.op_rev} · ${esc(x.mode)}</small></div><span class="st">${esc(t('resume'))} →</span></button>`).join('') || '<p class="muted small">—</p>'}</div></div>`);
  if ($('stRetry')) $('stRetry').onclick = () => issue.session ? openIncident(issue.session) : showStart('replace');
  if ($('stResume')) $('stResume').onclick = () => openIncident(resumeSession);
  $('stLang').onclick = () => { setLang(lang() === 'en' ? 'ru' : 'en'); chrome(); showStart('replace', issue); };
  $('stPrep').onclick = () => openPrepare(ctx);
  $('stDemo').onclick = async () => { const m = await import('/atlas/demo.js'); m.openDemo(ctx); };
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
  if (drill) toast(local('Preparing the drill…', 'Готовлю учения…'));
  try {
    const result = await api(path, {method: 'POST', ...(body && {body: JSON.stringify(body)}), signal: AbortSignal.timeout(90000)});
    if (gen !== S.gen) return;
    const opened = await openIncident(result.session_uuid, {quiet: drill});
    if (opened && drill) toast(local('Drill opened. One report is waiting for review.', 'Учения открыты. Один доклад ждёт проверки.'));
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
  $('routeLanguage').onclick = () => { setLang(lang() === 'en' ? 'ru' : 'en'); renderAll(); };
  $('floorHelp').onclick = () => SH.open(ctx, 'instructions');
  $('floorTech').onclick = () => SH.open(ctx, 'tech');
  $('readRoom').onclick = () => {
    const card = $('card'); card.tabIndex = -1; card.focus({ preventScroll: true }); card.scrollIntoView({ block: 'start' });
  };
  $('langEn').onclick = () => { setLang('en'); renderAll(); chrome(); }; $('langRu').onclick = () => { setLang('ru'); renderAll(); chrome(); };
  $('toolRadio').onclick = () => SH.open(ctx, 'radio'); $('toolInstr').onclick = () => SH.open(ctx, 'instructions'); $('toolAI').onclick = () => SH.open(ctx, 'ai');
  $('shareBtn').onclick = () => SH.open(ctx, 'share'); $('radioBtn').onclick = () => SH.open(ctx, 'radio');
  $('demoLaunch').onclick = async () => { const m = await import('/atlas/demo.js'); m.openDemo(ctx); };
  initInfoTips();
  if (new URLSearchParams(location.search).get('demo') === '1') setTimeout(async () => { const m = await import('/atlas/demo.js'); m.openDemo(ctx); }, 600);   // deep link for a jury screen / kiosk $('recordBtn').onclick = () => SH.open(ctx, 'record', { slot: S.selRoom });
  $('toolFinish').onclick = () => SH.open(ctx, 'finish');
  $('incidentMenu').addEventListener('click', (event) => {
    if (event.target.closest('button')) $('incidentMenu').open = false;
  });
  document.addEventListener('click', (event) => {
    if (!$('incidentMenu').contains(event.target)) $('incidentMenu').open = false;
  });
  $('toolPrepare').onclick = () => openPrepare(ctx); $('toolDrill').onclick = () => openDrill(); $('toolHome').onclick = () => showStart();
  $('railTeam').onclick = () => SH.open(ctx, 'team'); $('railTech').onclick = () => SH.open(ctx, 'tech');
  $('vBuilding').onclick = () => { S.view = 'building'; renderAll(); }; $('vRooms').onclick = () => { S.view = 'rooms'; renderAll(); };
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
  $('expandBtn').onclick = () => { S.expanded = !S.expanded; document.body.classList.toggle('expanded', S.expanded); chrome(); setTimeout(() => S.scene && S.scene.resize(), 60); };
  $('stage').addEventListener('keydown', (e) => {
    const k = { ArrowLeft: 'rotL', ArrowRight: 'rotR', ArrowUp: 'tiltU', ArrowDown: 'tiltD', '+': 'in', '=': 'in', '-': 'out', f: 'fit', F: 'fit', Enter: 'focus' }[e.key];
    if (k) { e.preventDefault(); cam(k); }
  });
  let wide = window.matchMedia('(min-width: 901px)').matches;
  window.addEventListener('resize', () => { immersiveInsets(); const w = window.matchMedia('(min-width: 901px)').matches; if (w !== wide) { wide = w; renderCard(); } placeOverlay(); });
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
    safeFill($('start'), `<div class="start-in" role="status">${esc(local('Opening the floor…', 'Открываем этаж…'))}</div>`);
    await openIncident(u, {quiet: true, navigation: 'replace'});
  }
  else await showStart('replace');
})();
