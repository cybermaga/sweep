// SWEEP v10 · coordinator console: composition and navigation only. State lives in state.js (one committed snapshot);
// the 3D view, the 2D plan, counters, panels and the assistant are projections of that snapshot.
import { T } from '/v5/i18n.js';
import { api, rid, createStore } from '/v5/state.js';
import { createScene4d } from '/v5/scene4d.js';
import { createPlan2d } from '/v5/plan2d.js';
import { createLabels } from '/v5/labels3d.js';
import { mountRoomIndex, renderRoomIndex } from '/v5/room-index.js';
import * as Incident from '/v5/incident-panel.js';
import * as Room from '/v5/room-panel.js';
import * as Report from '/v5/report-panel.js';
import * as Handoff from '/v5/handoff-panel.js';
import * as Guide from '/v5/assistant-ui.js';
import * as Inbox from '/v5/inbox-panel.js';
import { createProcess } from '/v5/process-strip.js';
import { mountTransfer } from '/v5/transfer-view.js';
import { createScenario } from '/v5/scenarios.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);
let LANG = (() => { try { return localStorage.getItem('sweep-lang') === 'ru' ? 'ru' : 'en'; } catch { return 'en'; } })();
const t = (k) => (T[LANG][k] !== undefined ? T[LANG][k] : T.en[k]);
const store = createStore();
const UI = { panel: 'overview', panelArgs: {}, stack: [], selected: null, view: params.get('map') === '2d' ? '2d' : '3d', floor: 'all', map: null, labels: null,
  health: null, venues: [], incidents: [], proposal: null, routeSource: null, flashRoute: false, physical: params.get('physical') === '1', ready: false, mapReady: false };

// ------------------------------------------------------------------ helpers shared with panels
function toast(msg, ms = 3200) { const el = $('toast'); el.textContent = msg; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, ms); }
const zname = (s) => (store.manifest() ? store.manifest().zones[s].name : String(s));
const ctx = {
  store, api, rid, esc, t, toast, zname, lang: () => LANG, ui: UI, $,
  nav: (panel, args = {}) => nav(panel, args), back: () => back(), focusRoom: (s) => focusRoom(s), showRoute: (s) => { UI.routeSource = s; paintMap(); },
  spot: (slots) => spot(slots), setProposal: (p) => { UI.proposal = p; paintMap(); }, health: () => UI.health, map: () => UI.map,
  afterCommit: (info) => afterCommit(info), modeLabel: (m, ph) => modeLabel(m, ph),
};
function modeLabel(m, ph) { return t('modes')[m] + (m === 'earthquake' && ph ? ' · ' + t('phases')[ph] : ''); }

// ------------------------------------------------------------------ navigation: exactly one right-panel task
const PANELS = { inbox: Inbox.render, overview: Incident.renderOverview, room: Room.render, report: Report.render, share: Handoff.render, assistant: Guide.render, team: Incident.renderTeam, review: Incident.renderReview };
function nav(panel, args = {}) {
  if (UI.panel === panel && JSON.stringify(UI.panelArgs) === JSON.stringify(args)) { renderPanel(); return; }
  if (panel !== 'report' && UI.proposal) { UI.proposal = null; }
  if (UI.panel === 'share' && panel !== 'share') Handoff.leave(ctx);
  if (panel !== 'overview') UI.stack.push({ panel: UI.panel, args: UI.panelArgs });
  else UI.stack = [];
  UI.panel = panel; UI.panelArgs = args;
  if (panel === 'room') { UI.selected = args.slot; UI.routeSource = args.slot; } else if (panel === 'overview') UI.selected = null;
  renderPanel(); paintMap();
}
function back() {
  const prev = UI.stack.pop() || { panel: 'overview', args: {} };
  if (UI.panel === 'share') Handoff.leave(ctx);
  if (UI.proposal) UI.proposal = null;
  UI.panel = prev.panel; UI.panelArgs = prev.args;
  UI.selected = prev.panel === 'room' ? prev.args.slot : null;
  renderPanel(); paintMap();
}
function renderPanel() {
  $('panelTitle').textContent = t('panels')[UI.panel] || '';
  $('panelBack').hidden = UI.panel === 'overview';
  $('panel').dataset.task = UI.panel;
  const pb = $('panelBody'); if (pb.dataset.task !== UI.panel + JSON.stringify(UI.panelArgs)) { pb.scrollTop = 0; pb.innerHTML = ''; pb.dataset.task = UI.panel + JSON.stringify(UI.panelArgs); }
  PANELS[UI.panel](ctx, pb, UI.panelArgs);
  $('askLauncher').hidden = UI.panel === 'assistant';
  { const rail = $('roomRail'); if (rail) { if (UI.panel === 'inbox' || UI.panel === 'share') { if (rail.dataset.railPrev === undefined) rail.dataset.railPrev = rail.dataset.open; rail.dataset.open = '0'; } else if (rail.dataset.railPrev !== undefined) { rail.dataset.open = rail.dataset.railPrev; delete rail.dataset.railPrev; } } }       // the queue needs the room: the index rail folds while Incoming reports is open
}

// ------------------------------------------------------------------ header + situation strip
function renderHeader() {
  const s = store.session(), v = store.view(), m = store.manifest();
  if (!s || !v) return;
  $('venueSel').innerHTML = UI.venues.map((x) => `<option value="${esc(x.id)}"${x.id === m.site_id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')
    + (UI.venues.some((x) => x.id === m.site_id) ? '' : `<option value="${esc(m.site_id)}" selected>${esc(m.name)}</option>`);
  $('incidentChip').textContent = s.origin === 'simulation' ? t('simulation') : t('rehearsal');
  $('incidentChip').classList.toggle('sim', s.origin === 'simulation');
  $('modeSel').innerHTML = Object.entries(t('modes')).map(([k, lbl]) => `<option value="${k}"${k === v.mode ? ' selected' : ''}>${esc(lbl)}</option>`).join('');
  $('modeSel').disabled = store.isReplay();
  $('phaseWrap').hidden = v.mode !== 'earthquake';
  $('phaseSel').innerHTML = Object.entries(t('phases')).map(([k, lbl]) => `<option value="${k}"${k === v.phase ? ' selected' : ''}>${esc(lbl)}</option>`).join('');
  $('phaseSel').disabled = store.isReplay();
  $('modeLbl').textContent = t('incidentMode'); $('phaseLbl').textContent = t('phase'); $('venueLbl').textContent = t('venue');
  $('consoleRole').textContent = t('console'); $('teamBtn').textContent = t('teamRoles');
  $('hdrEn').setAttribute('aria-pressed', String(LANG === 'en')); $('hdrRu').setAttribute('aria-pressed', String(LANG === 'ru'));
  const h = UI.health || {}; const q = (h.Qwen || {}).state;
  $('sysStatus').textContent = `${t('status').local} · Qwen ${q === 'ready' ? t('status').ready : q === 'loading' ? t('status').loading : t('status').rules}`;
  $('sysStatus').title = `egress_policy ${h.egress_policy || '?'} · incident cloud calls counted by the console: ${h.incident_cloud_calls ?? '?'}`;
  $('moreBtn').textContent = t('more');
}
function priority(v) {
  const z = v.zones, nm = (i) => zname(i);
  if (v.pending.length) return { text: t('pri').pending(v.pending[0].name), kind: 'pending', slot: v.pending[0].slot };
  const persons = z.filter((x) => x.inspection === 'PERSON_INSIDE');
  if (persons.length) {
    const p = persons[0]; const extra = [p.door === 'LOCKED' ? t('tags').door : null, p.smoke ? t('tags').smoke : null].filter(Boolean).join(' · ');
    const r = v.policy.by_source[String(p.slot)] || {};
    const route = v.policy.goal === 'inspect' ? '' : r.status || '';
    return { text: t('pri').person(nm(p.slot), [extra, route].filter(Boolean).join(' · ')), kind: 'person', slot: p.slot };
  }
  if (v.policy.goal === 'hold') return { text: t('pri').hold, kind: 'hold' };
  const re = z.find((x) => x.inspection === 'UNCONFIRMED'); if (re) return { text: t('pri').recheck(nm(re.slot)), kind: 'recheck', slot: re.slot };
  const nx = (v.policy.priority || []).find((s) => z[s].inspection === 'NO_REPORT') ?? z.find((x) => x.inspection === 'NO_REPORT')?.slot;
  if (nx != null) return { text: z.every((x) => x.inspection === 'NO_REPORT') ? t('pri').start : t('pri').next(nm(nx)), kind: 'next', slot: nx };
  return { text: t('pri').done, kind: 'done' };
}
function renderStrip() {
  const v = store.view(); if (!v) return;
  const p = priority(v);
  $('priText').textContent = p.text; $('priLbl').textContent = t('priority'); $('strip').dataset.kind = p.kind; $('strip').dataset.mode = v.mode;
  for (const k of ['PERSON_INSIDE', 'UNCONFIRMED', 'REPORTED_CLEAR', 'NO_REPORT']) { $(`c_${k}`).textContent = v.counts[k]; $(`l_${k}`).textContent = t('counts')[k]; }
  $('cTotal').textContent = t('countsOf')(v.n);
  $('cRestr').textContent = v.restricted.length; $('lRestr').textContent = t('restricted'); $('lRestr').title = t('restrictedNote');
  $('replayBar').hidden = !store.isReplay();
  if (store.isReplay()) { $('replayText').textContent = t('replayAt')(v.op_rev, (v.at || '').slice(11, 19)); $('replayNew').textContent = store.S.newLive ? t('newLive')(store.S.newLive) : ''; $('replayLive').textContent = t('returnLive'); $('replayLock').textContent = t('replayLocked'); }
  document.body.classList.toggle('replay', store.isReplay());
}

// ------------------------------------------------------------------ building view (3D or exact 2D), one snapshot
function extraOf(v) {
  const pol = v.policy;
  return { targets: pol.targets || [], blocked_targets: pol.blocked_targets || [], exposed: pol.exposed || [], hold: pol.goal === 'hold', selected: UI.selected,
    proposed: UI.proposal ? Object.fromEntries((UI.proposal.items || []).map((i) => [i.slot, i.after])) : {} };
}
function routeSrc(v) { return UI.routeSource ?? (v.zones.find((z) => z.inspection === 'PERSON_INSIDE') || {}).slot; }
function routeFor(v) {
  const src = routeSrc(v);
  if (src == null) return null;
  const r = v.policy.by_source[String(src)];
  if (!r || !r.waypoints) return null;
  return { ...r, source: src, kind: v.policy.goal === 'shelter' ? 'shelter' : 'exit' };
}
function paintMap() {
  const v = store.view(); if (!v || !UI.map || UI.mapSite !== store.manifest().site_id + store.session().session_uuid) return;   // map of the incident we left

  const ex = extraOf(v);
  UI.map.paint(v.zones, ex);
  UI.map.setRoute(routeFor(v), UI.flashRoute); UI.flashRoute = false;
  if (UI.labels) UI.labels.update(v.zones, ex);
  renderRouteNote(v); renderModeBanner(v); mountRoomIndex(ctx); renderRoomIndex(ctx);
}
function renderModeBanner(v) {
  const el = $('modeBanner'); if (!el) return;
  const pol = v.policy || {};
  const hold = pol.goal === 'hold', noTarget = pol.goal === 'shelter' && !(pol.targets || []).length;
  el.hidden = !(hold || noTarget); el.className = hold ? 'hold' : 'amber';
  el.textContent = hold ? t('holdBanner') : noTarget ? t('noTargetBanner') : '';
}
function renderRouteNote(v) {
  const src = routeSrc(v); const el = $('routeNote');
  if (src == null || v.policy.goal === 'inspect') { el.hidden = true; return; }
  const res = v.policy.by_source[String(src)] || {};
  el.hidden = false;
  const info = UI.map && UI.map.info ? UI.map.info() : {};
  const off = info.route && info.route.offFloor ? ' · continues on another floor' : '';
  el.innerHTML = `<b>${esc(zname(src))}</b> · <span class="mono">${esc(res.status || '')}</span> · ${esc(res.reason || '')}${res.waypoints ? ` · ${esc(v.policy.provenance)}` : ''}${esc(off)}`;
}
async function buildMap() {
  if (UI.map) { UI.map.destroy(); UI.map = null; }
  if (UI.labels) { UI.labels.destroy(); UI.labels = null; }
  UI.mapReady = false; UI.mapSite = null;
  const m = store.manifest(), prof = store.view() && store.view().profile;
  const host3 = $('map3d'), host2 = $('map2d');
  host3.hidden = UI.view !== '3d'; host2.hidden = UI.view !== '2d'; $('labels').hidden = UI.view !== '3d';
  const onRoom = (s) => { if (UI.panel === 'room' && UI.selected === s) return; nav('room', { slot: s }); };
  if (UI.view === '3d') {
    UI.map = await createScene4d(host3, m, { profile: prof, onRoom, onEmpty: () => {}, onFrame: () => UI.labels && UI.labels.place() }).catch(() => null);
    if (!UI.map) { UI.view = '2d'; host3.hidden = true; host2.hidden = false; $('labels').hidden = true; }
  }
  if (UI.view === '2d') UI.map = createPlan2d(host2, m, prof, { onRoom, onEmpty: () => {}, t });
  if (UI.view === '3d') UI.labels = createLabels($('labels'), UI.map, m, t);
  UI.mapSite = m.site_id + store.session().session_uuid;
  UI.map.fit(); if (UI.floor !== 'all') UI.map.setFloor(UI.floor);
  renderTools(); paintMap();
  UI.mapReady = true;
}
function renderTools() {
  const m = store.manifest(); if (!m) return;
  $('v3d').setAttribute('aria-pressed', String(UI.view === '3d')); $('v2d').setAttribute('aria-pressed', String(UI.view === '2d'));
  $('floorSel').innerHTML = `<option value="all">${esc(t('floorsAll'))}</option>` + [...m.floors].sort((a, b) => b.level - a.level).map((f) => `<option value="${esc(f.id)}"${UI.floor === f.id ? ' selected' : ''}>${esc(f.name)}</option>`).join('');
  $('floorSel').hidden = m.floors.length < 2;
  $('btnOverview').textContent = t('overview'); $('btnCutaway').textContent = UI.map && UI.map.cutawayOn ? t('shell') : t('cutaway');
  $('btnCutaway').hidden = UI.view !== '3d';
  const v = store.view();
  $('mapTitle').textContent = m.name;
  $('mapSub').textContent = v && v.profile ? `${t('schematic')} · ${t('schematicNote')}` : `${t('schematic')} · ${t('noTopology')}`;
  $('recordBtn').textContent = t('recordReport'); $('shareBtnLbl').textContent = t('share'); $('guidedBtn').textContent = t('guided');
  $('askLauncher').textContent = t('askLauncher'); $('panelBack').textContent = '← ' + t('back');
}
async function focusRoom(slot) {
  const z = store.manifest().zones[slot];
  if (UI.floor !== 'all' && z.floor !== UI.floor) { UI.floor = z.floor; $('floorSel').value = z.floor; UI.map.setFloor(z.floor); }  // expose the floor first
  await (UI.map.focusRoom && UI.map.focusRoom(slot));
  paintMap();
}
function spot(slots) { for (const s of slots) if (UI.map) UI.map.spotlight(s); }

// ------------------------------------------------------------------ event history + replay
function renderHistory() {
  const ev = store.S.timeline || []; const v = store.view();
  $('histLbl').textContent = t('history');
  $('history').innerHTML = ev.slice(-14).map((e) => `<button class="ev${v && e.op_rev === v.op_rev ? ' cur' : ''}" data-op="${e.op_rev}" title="${esc(e.label)}"><span class="mono">op ${e.op_rev}</span> ${esc(e.label.length > 34 ? e.label.slice(0, 33) + '…' : e.label)}</button>`).join('');
  const h = $('history'); h.scrollLeft = h.scrollWidth;
}
async function replayTo(op) {
  if (!store.live()) return;
  if (op >= store.live().op_rev) { store.returnLive(); return; }
  await store.replay(op);
}

// ------------------------------------------------------------------ commit feedback: spotlight + latest-change card
function afterCommit(info) {
  store.S.lastChange = info;
  if (info.slots && info.slots.length) setTimeout(() => spot(info.slots), 60);
  if (info.invalidated && info.invalidated.length) UI.flashRoute = true;
}

// ------------------------------------------------------------------ mode, venue, incident
async function setMode(mode, phase) {
  const v = store.live(); const s = store.session();
  const before = modeLabel(v.mode, v.phase);
  try {
    const r = await api(`/api/sessions/${s.session_uuid}/protocol`, { method: 'POST', body: JSON.stringify({ protocol: mode, ...(mode === 'earthquake' ? { phase: phase || 'post_shaking' } : {}), v9: true, expected_op_rev: v.op_rev }) });
    await store.refresh(true);
    afterCommit({ kind: 'mode', text: t('modeChanged')(before, modeLabel(mode, mode === 'earthquake' ? (phase || 'post_shaking') : null)), op_rev: r.op_rev, slots: [] });
    UI.flashRoute = true; render();
    return r;
  } catch (e) { toast(`${t('toasts').modeErr}: ${e.message}`); await store.refresh(true); render(); throw e; }
}
async function switchVenue(siteId) {
  const same = UI.incidents.find((i) => i.site_id === siteId && i.origin !== 'simulation');
  const uuid = same ? same.session_uuid : (await api('/api/sessions', { method: 'POST', body: JSON.stringify({ preset: siteId }) })).session_uuid;
  await openIncident(uuid);
}
async function openIncident(uuid) {
  UI.selected = null; UI.routeSource = null; UI.proposal = null; UI.floor = 'all'; UI.stack = []; UI.panel = 'overview'; UI.panelArgs = {};
  Handoff.reset(ctx);
  const ok = await store.open(uuid); if (!ok) return;
  UI.incidents = (await api('/api/incidents')).incidents;
  await buildMap(); render();
}
ctx.openIncident = openIncident; ctx.setMode = setMode; ctx.switchVenue = switchVenue;

// ------------------------------------------------------------------ language, menus, how-it-works
function setLang(l) {
  LANG = l === 'ru' ? 'ru' : 'en'; document.documentElement.lang = LANG;
  try { localStorage.setItem('sweep-lang', LANG); } catch { /* private */ }
  renderTools(); render();
}
function renderMenu() {
  const s = store.session();
  const items = [['review', t('menu').review], ['export', t('menu').export], ['newSim', t('menu').newSim], ['team', t('menu').team], ['how', t('menu').how], ['diag', t('menu').diag], ['importPlan', t('menu').importPlan]];
  if (s && s.origin === 'simulation') items.splice(3, 0, ['returnRehearsal', t('returnRehearsal')]);
  $('moreMenu').innerHTML = items.map(([k, l]) => `<button role="menuitem" data-k="${k}">${esc(l)}</button>`).join('');
}
async function menuAction(k) {
  $('moreMenu').hidden = true; $('moreBtn').setAttribute('aria-expanded', 'false');
  if (k === 'review') nav('review');
  else if (k === 'export') Incident.exportRecord(ctx);
  else if (k === 'newSim') scenario.arm();
  else if (k === 'returnRehearsal') scenario.exit();
  else if (k === 'team') nav('team');
  else if (k === 'how') showHow(true);
  else if (k === 'diag') Incident.showDiagnostics(ctx);
  else if (k === 'importPlan') $('planFile').click();
}
function showHow(on) {
  $('howView').hidden = !on; $('work').hidden = on; $('strip').hidden = on;
  if (on) Incident.renderHow(ctx, $('howBody'));
}
ctx.showHow = showHow;

// ------------------------------------------------------------------ render everything from the current snapshot
function render() {
  if (!store.view()) return;
  renderHeader(); renderStrip(); renderHistory(); renderMenu(); renderTools();
  paintMap(); renderPanel(); scenario.render();
}

const scenario = createScenario(ctx);
ctx.process = createProcess(ctx);
ctx.$('inboxBtn').addEventListener('click', () => nav('inbox'));
Inbox.start(ctx);
mountTransfer(ctx);
ctx.scenario = scenario;

// ------------------------------------------------------------------ wiring
function wire() {
  $('panelBack').addEventListener('click', back);
  $('askLauncher').addEventListener('click', () => nav('assistant'));
  $('recordBtn').addEventListener('click', () => nav('report', {}));
  $('shareBtn').addEventListener('click', () => nav('share'));
  $('guidedBtn').addEventListener('click', () => scenario.arm());
  $('teamBtn').addEventListener('click', () => nav('team'));
  $('modeSel').addEventListener('change', (e) => setMode(e.target.value, e.target.value === 'earthquake' ? 'post_shaking' : null).catch(() => {}));
  $('phaseSel').addEventListener('change', (e) => setMode('earthquake', e.target.value).catch(() => {}));
  $('venueSel').addEventListener('change', (e) => switchVenue(e.target.value).catch((err) => toast(err.message)));
  $('hdrEn').addEventListener('click', () => setLang('en')); $('hdrRu').addEventListener('click', () => setLang('ru'));
  $('v3d').addEventListener('click', () => { if (UI.view !== '3d') { UI.view = '3d'; buildMap(); } });
  $('v2d').addEventListener('click', () => { if (UI.view !== '2d') { UI.view = '2d'; buildMap(); } });
  $('floorSel').addEventListener('change', (e) => { UI.floor = e.target.value; UI.map.setFloor(UI.floor); paintMap(); });
  $('btnOverview').addEventListener('click', () => { UI.floor = 'all'; $('floorSel').value = 'all'; UI.map.setFloor('all'); if (UI.map.overview) UI.map.overview(); UI.map.fit(); paintMap(); });
  $('btnCutaway').addEventListener('click', () => { UI.map.cutaway(!UI.map.cutawayOn); renderTools(); });
  $('moreBtn').addEventListener('click', () => { const m = $('moreMenu'); m.hidden = !m.hidden; $('moreBtn').setAttribute('aria-expanded', String(!m.hidden)); });
  $('moreMenu').addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) menuAction(b.dataset.k); });
  document.addEventListener('click', (e) => { if (!e.target.closest('#moreMenu') && !e.target.closest('#moreBtn')) { $('moreMenu').hidden = true; $('moreBtn').setAttribute('aria-expanded', 'false'); } });
  $('labels').addEventListener('click', (e) => { const b = e.target.closest('.lbl'); if (b) nav('room', { slot: +b.dataset.slot }); });
  $('history').addEventListener('click', (e) => { const b = e.target.closest('[data-op]'); if (b) replayTo(+b.dataset.op).catch((err) => toast(err.message)); });
  $('replayLive').addEventListener('click', () => store.returnLive());
  $('howBack').addEventListener('click', () => showHow(false));
  $('planFile').addEventListener('change', (e) => Incident.importPlan(ctx, e.target.files[0]).finally(() => { e.target.value = ''; }));
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.repeat) return;
    const a = document.activeElement; const tag = (a && a.tagName) || '';
    if (/INPUT|TEXTAREA|SELECT|BUTTON/.test(tag) || (a && a.isContentEditable) || !$('sheetBack').hidden) return;
    if (!scenario.armed()) return;
    e.preventDefault(); scenario.next();
  });
  window.addEventListener('resize', () => { if (UI.map) { UI.map.fit(); paintMap(); } });
  store.subscribe((why) => { if (why !== 'open') render(); });
}

async function boot() {
  wire();
  document.documentElement.lang = LANG;
  const [h, vs, inc] = await Promise.all([api('/api/health').catch(() => ({})), api('/api/venues'), api('/api/incidents')]);
  UI.health = h; UI.venues = vs.venues.filter((x) => x.kind === 'preset'); UI.incidents = inc.incidents;
  let want = null; try { want = localStorage.getItem('sweep-v10-session'); } catch { /* private */ }
  const pick = UI.incidents.find((i) => i.session_uuid === want) || UI.incidents.find((i) => i.origin !== 'simulation') || UI.incidents[0];
  const uuid = pick ? pick.session_uuid : (await api('/api/sessions', { method: 'POST', body: JSON.stringify({ preset: 'delta-campus-12' }) })).session_uuid;
  await store.open(uuid);
  await buildMap(); render();
  store.startPolling(2000);
  setInterval(() => api('/api/health').then((x) => { UI.health = x; renderHeader(); }).catch(() => {}), 15000);
  UI.ready = true;
}

// automation surface for the acceptance suite (mutations still go through the same UI paths and APIs)
window.__v10 = {
  ui: UI, store, ctx, nav, back, setMode, switchVenue, openIncident, setLang, focusRoom, replayTo, priority: () => priority(store.view()),
  view: () => store.view(), counts: () => store.view() && store.view().counts, scenario, map: () => UI.map, labels: () => (UI.labels ? UI.labels.boxes() : []),
  get ready() { return UI.ready; }, get mapReady() { return UI.mapReady; }, buildMap, showHow, render,
};
boot().catch((e) => { console.warn('boot failed', e); toast(`${t('toasts').netErr}: ${e.message}`, 10000); });
