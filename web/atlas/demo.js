// SWEEP · 60-second product film replaying a prepared, isolated drill.
// One click paints the first frame at once (the question, when you need this, who it is for, preparation progress, Cancel/Exit) while the
// Mac prepares a REAL recorded run in an isolated demo incident: shared entrance code → own identity, Babylon door label → room hint, the
// rehearsal voice through local Whisper and the local model, the speaker's read-back answer, a separate blanket claim from Bravo, the
// coordinator's Apply through the normal path, a signed full floor checked by the phone's own verifier code. The 60-second clock starts
// only when that evidence and the playback media are ready (and the opening card has been readable); this player then replays the evidence
// on one clock: seven chapters, each split into beats with one headline and a clear actor/action/result.
// Nothing here writes to the caller's incident. Every number, name and state on screen comes from the prepared demo incident or from
// /api/health + /api/stack. The demo is English only.
// Sound: ONE transport — at most one spoken source at a time; narration that would not fit its chapter is dropped to captions. Speech is
// never pitch-shifted or resampled; the warden's line passes a light radio band-pass + compressor. Every start/stop is logged in
// window.__demo.log for the listen test.
import { createCutaway, webglAvailable } from '/atlas/cutaway3d.js';
import { esc, lang } from '/atlas/i18n.js';
import { qrSvg } from '/atlas/sheets.js';
import { renderPlan2d } from '/atlas/plan2d.js';

const DUR = 60000, GAP = 600, AIR = 570;
const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// The founder-approved causal sequence: report → read-back → human Apply → photo/help → handoff.
const CH = [['plan',0],['join',6400],['model',12600],['confirm',22000],['help',37800],['handoff',46200],['audit',53200]];
const CH_NAME = {plan:'Fire drill',join:'Phone check-in',model:'Distil offline AI',help:'Photo, reply & AI help',confirm:'Read-back & Apply',handoff:'Zero-signal handoff',audit:'Audit & Legal Pack'};
const chapterAt = (t) => CH.reduce((acc, c) => (t >= c[1] ? c[0] : acc), 'plan');
const chEnd = (id) => { const i = CH.findIndex((c) => c[0] === id); return i + 1 < CH.length ? CH[i + 1][1] : DUR; };
const VOICE_AT = 16800, CLICK_AT = 34400;
// User-approved local narrator lines. [start ms, chapter, sentence]
const SAY = {
  s1: [200, 'plan', "A fire alarm goes off. How do you reach three hundred and fifty people?"],
  s2: [6550, 'join', "One scan turns Mira's phone into a radio. She can send photos, too."],
  s3: [12600, 'model', "Listen as Distil Labs picks up Mira's correction."],
  s5: [29400, 'confirm', "Gradium asked Mira if that was right. Once she confirms, the coordinator saves her report in ClickHouse."],
  s4: [38000, 'help', "Another visitor can't name her room. She sends a photo, and the coordinator writes back."],
  s6: [46400, 'handoff', "Outside, a rescuer scans the map and sees where someone was last reported."],
  s7: [53400, 'audit', "The safety lead gets the record. Gemini can help review it. Aikido scanned the software."],
};
const READBACK_AT = 22200;
// camera: [t, share of the way to the reported room, zoom, orbit°, tilt°] — the pose is reached AT t and eased over the whole interval from the
// previous keyframe: slow orbital glide over the floor → push in on the reported room while Mira speaks → hold close through Apply → majestic pull-back
const KF = [[0,0,.96,-18,0],[6400,0,1.12,-6,0],[12600,0,1.06,-2,-1],[15600,.45,1.42,12,-4],[21800,.45,1.46,13,-4],[23400,.55,1.54,12,-4],[35400,.55,1.56,10,-4],[38800,.15,1.12,-8,0],[46200,0,1.05,-8,0],[DUR,0,1.05,-8,0]];
// partner chips jump to the moment each partner is on screen
const JUMP = { gemini: 0, distil: 12600, gradium: READBACK_AT, clickhouse: CLICK_AT, aikido: 57000 }, CHIPS = ['gemini', 'distil', 'gradium', 'clickhouse', 'aikido'];
// simple line icons (inline SVG, currentColor)
const svg = (d, extra = '') => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${d}</svg>`;
const IC = {
  phone: svg('<rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18.5h2"/>'),
  monitor: svg('<rect x="2.5" y="4" width="19" height="12.5" rx="1.8"/><path d="M8.5 20.5h7M12 16.5v4"/>'),
  plane: svg('<path d="M10.5 21l1.5-7-6.5 2v-2l6.5-4.5V4a1.5 1.5 0 013 0v5.5L21.5 14v2L15 14l1.5 7-3-1.5z"/>'),
  door: svg('<path d="M6 21V4.5A1.5 1.5 0 017.5 3h9A1.5 1.5 0 0118 4.5V21M4 21h16M14.5 12.5v.01"/>'),
  fire: svg('<path d="M12 21c3.6 0 6-2.5 6-5.8 0-2.6-1.5-4.3-3-6-.4 1.5-1.2 2.3-2.2 2.8C13 9 12 6 9.5 3.5c.2 2.7-1 4.3-2.2 6C6.400 11 6 12.800 6 15.200 6 18.500 8.400 21 12 21z"/>'),
  drill: svg('<path d="M4 10v4a1 1 0 001 1h2l5 4V5L7 9H5a1 1 0 00-1 1zM16 9a4 4 0 010 6M18.500 6.500a8 8 0 010 11"/>'),
  power: svg('<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z"/>'),
  crowd: svg('<circle cx="8" cy="8" r="2.6"/><circle cx="16.500" cy="9" r="2.1"/><path d="M3 19.500c.4-3.300 2.400-5 5-5s4.600 1.700 5 5M14.500 14.800c.6-.2 1.300-.3 2-.3 2.200 0 4 1.500 4.500 5"/>'),
  compass: svg('<circle cx="12" cy="12" r="9"/><path d="M15.500 8.500l-2 5-5 2 2-5z"/>'),
  check: svg('<path d="M5 12.500l4.500 4.500L19 7.500"/>'),
  lock: svg('<rect x="5.500" y="10.500" width="13" height="10" rx="2"/><path d="M8.500 10.500V8a3.500 3.500 0 017 0v2.500"/>'),
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.500 11.500a6.500 6.500 0 0013 0M12 18v3"/>'),
  sos: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7.500v5.500M12 16.300v.01"/>'),
  wifi: svg('<path d="M3.500 9.500a12.500 12.500 0 0117 0M6.500 13a8 8 0 0111 0M9.500 16.300a3.800 3.800 0 015 0M12 19.500v.01"/>'),
  nonet: svg('<circle cx="12" cy="12" r="9"/><path d="M5.700 5.700l12.600 12.600"/>'),
  person: svg('<circle cx="12" cy="6" r="3"/><path d="M6.500 21v-5.500a5.500 5.500 0 0111 0V21"/>'),
  shield: svg('<path d="M12 3l7 3v5.500c0 4.400-2.900 7.900-7 9.500-4.100-1.600-7-5.100-7-9.500V6z"/><path class="tick" d="M9 12l2.200 2.200L15 10.500"/>'),
};

// click → first frame: the launch buttons live in the console; this capture listener times every click after the module is loaded,
// the very first click is timed by the request for this module (it starts inside that click's handler)
let lastClick = 0, moduleTimed = false, hintsShown = false;
document.addEventListener('click', (e) => { const b = e.target && e.target.closest && e.target.closest('#demoLaunch, #stDemo, #emptyDemo'); if (b) lastClick = performance.now(); }, true);
function clickOrigin(now) {
  if (lastClick && now - lastClick < 5000) { const c = lastClick; lastClick = 0; return [c, 'click-event']; }
  if (!moduleTimed) {
    moduleTimed = true;
    try { const en = performance.getEntriesByName(import.meta.url).pop(); if (en && now - en.startTime < 5000) return [en.startTime, 'module-request']; } catch { /* timing is optional */ }
  }
  return [now, 'open-call'];
}
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean);
const processFlow = (details=[]) => `<ol class="dm-process" aria-label="SWEEP report to decision">${['Phone report','Quote check / read-back','Coordinator approves','Map & record'].map((s,i)=>`<li style="--step:${i}"><b>${esc(s)}</b>${details[i]?`<span>${esc(details[i])}</span>`:''}</li>`).join('')}</ol>`;
const WORKFLOW={plan:['Prepared floor','Reviewed before the drill. Optional Gemini import; this film uses the reviewed KALLE sample.'],join:['Entry QR + building Wi-Fi','The entrance code identifies each phone. Reporting needs local Wi-Fi to this Mac.'],radio:['Mira reports the room','The actual rehearsal voice is transcribed locally. Original words stay attached.'],quote:['Exact quote + correction','“Clear” was corrected to “locked”. The correction stays in the proposal; an unnamed all-clear changes zero rooms.'],readback:['Spoken read-back','Mira checks the meaning before the coordinator can use it.'],no:['No → stop','A rejected reading cannot be applied. The recorded HTTP 409 leaves the approved map unchanged. A different corrected report must be reviewed.'],yes:['Yes → coordinator Apply','Mira’s yes permits review. Only the coordinator’s Apply changes the room and writes the journal.'],photo:['Room unknown → photo','The actual image reaches the coordinator’s inbox. It does not automatically locate the phone or change the map.'],reply:['Identify + reply to same phone','The coordinator assigns the room by human judgment and sends the actual reply to the phone that sent the image.'],handoff:['Signed rescuer map','A prepared phone verifies the full-floor QR without a network. Compact sound carries sectors. Integrity is not a safety guarantee.'],audit:['Drill record + observer gaps','The safety lead can trace the source quote, confirmation and decision. An observer still checks who reached the assembly point.'],helper:['Optional read-only helper','The local helper reads approved facts. It cannot apply room changes or certify an escape route.']};
function workflowTree(open=false){const node=k=>`<button type="button" data-wf-node="${k}" aria-expanded="false">${esc(WORKFLOW[k][0])}</button>`,row=keys=>`<div class="wf-row">${keys.map(node).join('<i class="dm-wf-connector" aria-hidden="true">→</i>')}</div>`,fork=keys=>`<div class="wf-fork">${keys.map(k=>`<div><i class="dm-wf-connector" aria-hidden="true">↓</i>${node(k)}</div>`).join('')}</div>`;return `<details class="dm-workflow-expand"${open?' open':''}><summary class="dm-workflow-toggle">Inspect the process</summary><div class="dm-workflow-tree" aria-label="SWEEP process and branches">${row(['plan','join'])}${row(['radio','quote','readback'])}<p class="wf-branch-label">Reporter’s answer · two alternatives</p>${fork(['no','yes'])}<p class="wf-branch-label">If the room is unknown</p>${row(['photo','reply'])}<p class="wf-branch-label">Two outputs from the approved revision</p>${fork(['handoff','audit'])}${node('helper')}<div class="dm-workflow-detail" hidden></div></div></details>`;}
// The whole cycle as a constellation: the alarm is the epicentre; a link is laid to each next node (entrance QR → phone radio → Mac → read-back →
// coordinator → shared map → signed map → drill record) and the partner that serves a node is pulled in beside it. Every node is a button.
// In the film the graph follows the clock (pure in t, so pausing and seeking show the right moment); on the opening card it cascades once.
// node: [id, x%, y%, at ms, workflow key, title, sub, partner, partner at ms]
const GXN = [
  ['a', 14, 14, 200, null, 'FIRE ALARM', '350 people', null, 0],
  ['b', 48, 22, 800, 'join', 'ENTRANCE QR', 'scan at the door', null, 0],
  ['c', 84, 12, 1400, 'radio', 'PHONE RADIO', 'voice · photo', null, 0],
  ['d', 84, 45, 2000, 'quote', 'BUILDING MAC', 'Mac: speech → proposal', 'DISTIL LABS', 2300],
  ['e', 50, 41, 2700, 'readback', 'READ-BACK', 'speaker confirms', 'GRADIUM', 2950],
  ['f', 16, 46, 3350, 'yes', 'COORDINATOR', 'human Apply', 'CLICKHOUSE', 3600],
  ['g', 14, 76, 4000, 'plan', 'SHARED MAP', 'reviewed KALLE sample', 'GEMINI', 4250],
  ['h', 50, 72, 4650, 'handoff', 'SIGNED MAP', 'rescuer · no signal', 'ED25519', 4850],
  ['i', 86, 77, 5150, 'audit', 'DRILL RECORD', 'safety lead', 'AIKIDO', 5400],
];
const GXI = { a: ['fire', '#ff453a'], b: ['door', '#0a84ff'], c: ['mic', '#0a84ff'], d: ['monitor', '#5ac8fa'], e: ['drill', '#ff9f0a'], f: ['person', '#30d158'], g: ['compass', '#5ac8fa'], h: ['lock', '#64d2ff'], i: ['check', '#c7c7cc'] };
// edge: [from, to, at ms, dashed]
const GXE = [['a', 'b', 500], ['b', 'c', 1100], ['c', 'd', 1700], ['d', 'e', 2400], ['e', 'f', 3050], ['f', 'g', 3700], ['g', 'h', 4350], ['h', 'i', 4850], ['e', 'c', 2900, 1]];
const graph = () => {
  const at = Object.fromEntries(GXN.map((n) => [n[0], n]));
  const edges = GXE.map(([f, t, when, dash], o) => { const A = at[f], B = at[t]; return `<line class="gx-l${dash ? ' gx-back' : ''}" data-at="${when}" style="--o:${o}" x1="${A[1]}" y1="${A[2]}" x2="${B[1]}" y2="${B[2]}" vector-effect="non-scaling-stroke"/>`; }).join('');
  const sparks = GXE.map(([f, t, when], o) => { const A = at[f], B = at[t]; return `<i class="gx-spark" data-at="${when + 300}" style="--o:${o};--x1:${A[1]}%;--y1:${A[2]}%;--x2:${B[1]}%;--y2:${B[2]}%" aria-hidden="true"></i>`; }).join('');
  const nodes = GXN.map(([id, x, y, when, key, title, sub, pt, pat], o) => { const tag = key ? 'button' : 'div';
    return `<${tag}${key ? ` type="button" data-wf-main="${key}"` : ''} class="gx-n gx-${id}" data-at="${when}" style="--o:${o};--c:${GXI[id][1]};left:${x}%;top:${y}%"><i class="gx-dot" aria-hidden="true">${IC[GXI[id][0]]}</i><b>${esc(title)}</b><span class="gx-s">${esc(sub)}</span>${pt ? `<em class="gx-p" data-at="${pat}">${esc(pt)}</em>` : ''}</${tag}>`; }).join('');
  return `<div class="dm-gx" role="group" aria-label="SWEEP cycle: from the alarm to the signed map and the drill record"><svg class="gx-net" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">${edges}</svg>${sparks}${nodes}</div>`;
};
function crisisShot(open=false){
  return `<div class="dm-crisis-shot"><p class="dm-scenario-count">350 people · drill scenario</p>${graph()}<p class="dm-src">Illustrated cycle, not a live input. 350 is the drill scenario, not a connected-phone count.</p>${workflowTree(open)}</div>`;
}

export async function openDemo(ctx, initialChapter = null) {
  if (document.getElementById('demo')) return;
  const openedAt = performance.now(); const [clickAt, clickSource] = clickOrigin(openedAt);
  const prevFocus = document.activeElement;
  const gesture = !(navigator.userActivation && navigator.userActivation.hasBeenActive === false);   // a deep link (kiosk) opens without a click
  const el = document.createElement('section');
  el.id = 'demo'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', '60-second product demo');
  const chapHtml = (off) => CH.map(([k, at], i) => `<button type="button" class="dm-chp" data-ch="${k}" data-at="${at}" style="left:${(at / DUR) * 100}%;width:${((chEnd(k) - at) / DUR) * 100}%" title="${i + 1}/${CH.length} · ${esc(CH_NAME[k])}"${off ? ' disabled' : ''}><b>${i + 1}</b><span>${esc(CH_NAME[k])}</span></button>`).join('');
  const WHEN = [['phone', 'Any phone · no app'], ['monitor', 'One shared floor map'], ['nonet', 'Local AI · no cloud'], ['check', 'Human approval']];
  safeFill(el, `<div class="dm-bar"><div class="dm-title"><b>SWEEP</b><span>Phone reports. One shared building map.</span></div>
      <span class="dm-label" id="dmLabel">Recorded drill · isolated demo incident</span>
      <div class="dm-keys"><button type="button" id="dmPause" disabled>Pause</button><button type="button" id="dmMute" aria-pressed="false" disabled>Sound on</button><button type="button" id="dmCc" aria-pressed="true" disabled>Captions</button><button type="button" id="dmReplay" disabled>Restart</button><button type="button" id="dmExit">Exit · Esc</button></div></div>
    <div class="dm-line" id="dmProg"><i id="dmBar"></i>${chapHtml(true)}</div>
    <div class="dm-show" id="dmShow"><div class="dm-body" id="dmBody"></div><div class="dm-open" id="dmPrep"><div class="ff-in">
      <p class="ff-k">SWEEP · Fire drill at KALLE</p>
      <h1 class="ff-h">A fire alarm.<br><span>One coordinator needs the whole picture.</span></h1>
      ${crisisShot()}
      <div class="ff-foot">
        <p class="ff-st"><span id="dmPrepSt" role="status">Loading the recorded drill…</span> <span id="dmPrepT" aria-hidden="true">0.0 s</span></p>
        <div class="ff-acts"><button type="button" id="dmStart" class="dm-go" hidden>Start now</button><button type="button" id="dmCancel" class="dm-alt">Cancel</button></div></div></div></div></div>`);
  document.body.append(el); document.body.classList.add('demo-open');
  const $ = (s) => el.querySelector(s);
  const state = { t: 0, playing: false, last: 0, raf: 0, muted: false, cc: true, ch: null, painted: '', scene: null, audio: {}, startedAt: 0, endedAt: 0, destroyed: false, log: [], active: null, soundBlocked: false, gen: 0,
    clickAt, clickSource, openedAt, firstFrameAt: 0, firstFrameMs: null, prepMs: null, holdMs: null, prepared: false, ready: false, prepStep: 0, chapters: CH.map(([id, at]) => ({ id, at })), beats: [], beat: null, head: null, partner: null,
    caller: callerOf(), restored: null, meter: { src: 'none', level: 0 } };
  window.__demo = state;
  requestAnimationFrame(() => requestAnimationFrame(() => { state.firstFrameAt = performance.now(); state.firstFrameMs = Math.round(state.firstFrameAt - clickAt); }));   // the frame after the first paint
  const timers = new Set(); const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); if (!state.destroyed) fn(); }, ms); timers.add(id); return id; };
  const urls = []; const abort = new AbortController(); const sig = { signal: abort.signal };
  const clock = setInterval(() => { const c = el.querySelector('#dmPrepT'); if (c && !state.prepared && !state.destroyed) c.textContent = `${((performance.now() - openedAt) / 1000).toFixed(1)} s`; }, 100);
  wireExit();                                                   // exit/cancel are live before any asynchronous preparation
  wireWorkflow($('#dmPrep'));
  $('#dmCancel').onclick = exit;
  const step = (i) => {                                         // one plain status line; no internal pipeline on screen
    state.prepStep = i; const n = el.querySelector('#dmPrepSt'); if (!n || state.prepared) return;
    n.textContent = 'Loading the recorded drill…';
  };
  const tts = (text) => ctx.api('/api/dispatch-tts', { method: 'POST', body: JSON.stringify({ text }), ...sig }).then((r) => r.tts_url);
  let ev, health, stack;
  const healthP = ctx.api('/api/health', sig).catch(() => ({}));
  try {
    [ev, health, stack] = await Promise.all([ctx.api('/api/demo/prepare', { method: 'POST', ...sig }), healthP, ctx.api('/api/stack', sig).catch(() => ({}))]);
  } catch (e) {
    if (state.destroyed) return;
    clearInterval(clock); el.classList.add('failed');
    safeFill($('#dmPrep'), `<p class="ff-k">Recorded simulation</p><h1 class="ff-h">The recorded run could not be prepared.</h1><p class="ff-p">${esc(e.message)} · Nothing was changed.</p><div class="dm-acts"><button type="button" id="dmRetry" class="dm-go">Try again</button><button type="button" id="dmCancel2" class="dm-alt">Back to my incident</button></div>`);
    $('#dmRetry').onclick = () => { exit(); openDemo(ctx); }; $('#dmCancel2').onclick = exit;
    return;
  }
  if (state.destroyed) return;
  state.ev = ev; health = health || {}; stack = stack || {};
  step(1, `${ev.approval.op_before} → ${ev.approval.op_after}`);
  let before, after, st, items;
  try {
    [before, after, st, items] = await Promise.all([
      ctx.api(`/api/v10/state?session_uuid=${ev.session_uuid}&at=${ev.approval.op_before}`, sig),
      ctx.api(`/api/v10/state?session_uuid=${ev.session_uuid}&at=${ev.approval.op_after}`, sig),
      ctx.api(`/api/state?session_uuid=${ev.session_uuid}`, sig),
      ctx.api(`/api/inbox?session_uuid=${ev.session_uuid}&filter=all`, sig).then((r) => r.items || []).catch(() => null),
    ]);
  } catch {
    if (!state.destroyed) { clearInterval(clock); $('#dmPrepSt').textContent = 'The recorded run could not be loaded. Exit to return to your incident.'; }
    return;
  }
  if (state.destroyed) return;
  const geo = await ctx.api(`/api/geometry/${st.manifest_sha256}`, sig).catch(() => null); state.geo = geo; state.manifest = st.manifest;
  if (state.destroyed) return;
  const setup = await ctx.api('/api/setup', sig).catch(() => ({}));
  if (state.destroyed) return;
  step(2, 'loading');
  await Promise.all([loadMedia(ev), loadAuditEvidence(ev.session_uuid), ctx.api('/api/assistant',{method:'POST',body:JSON.stringify({session_uuid:ev.session_uuid,question:'How does it work offline?',lang:'en',at:ev.approval.op_after}),...sig}).then(r=>{state.helper=r;}).catch(()=>{state.helper=null;})]);
  if (state.destroyed) return;

  // ------------------------------------------------------------------ facts of this recorded run (nothing below is invented)
  const host = ((setup.receiver_url || '').match(/^https:\/\/([^/]+)/) || [])[1] || 'mac.local:8445';
  const total = state.manifest.zones.length, slot = ev.room.slot, room = ev.room.name;
  const cb = ev.map.counts_before, ca = ev.map.counts_after, me = ev.entrance.identity;
  const tr = ev.voice.transcript || '', W = [...tr.matchAll(/\S+/g)].map((m) => ({ w: m[0], a: m.index, b: m.index + m[0].length }));
  const struck = (ev.proposal.quotes || []).slice(0, -1).map((q) => [tr.indexOf(q), q.length]).filter(([i]) => i >= 0).map(([i, n]) => [i, i + n]);
  const kept = Number.isInteger(ev.proposal.start_cp) ? [ev.proposal.start_cp, ev.proposal.end_cp] : null;
  const inR = (w, rs) => rs.some(([a, b]) => w.a < b && w.b > a);
  const after0 = ev.proposal.after || {}, fact = [after0.door === 'LOCKED' ? 'door locked' : null, after0.inspection === 'UNCONFIRMED' ? 'check again' : after0.inspection === 'REPORTED_CLEAR' ? 'clear' : after0.inspection === 'PERSON_INSIDE' ? 'person inside' : null].filter(Boolean).join(' — ') || 'changed';
  const v = state.audio.voice, VD = v ? v.dur * 1000 : 4600, n = Math.max(1, W.length);
  const wordAt = (i) => VOICE_AT + (VD * i) / n;                 // no word timings in the recorded run: words are spread evenly over the clip
  const lastStruck = W.reduce((acc, w, i) => (inR(w, struck) ? i : acc), -1);
  const firstKept = kept ? W.findIndex((w) => inR(w, [kept])) : -1;
  const dotKept = kept ? W.findIndex((w, i) => i >= firstKept && firstKept >= 0 && /[.!?]$/.test(w.w)) : -1;
  const tCorr = Math.round(Math.min(18800,Math.max(17800,lastStruck>=0?wordAt(lastStruck+1):VOICE_AT+VD*.3)));
  const tLock = Math.round(Math.min(20500,Math.max(tCorr+600,dotKept>=0?wordAt(dotKept+1):VOICE_AT+VD*.7)));
  const tSent = Math.round(Math.min(21700,Math.max(tLock+600,VOICE_AT+VD+100)));
  const BEATS = [['plan',0,'plan'],['plan',3000,'planReady'],
    ['join',6400,'join'],['join',8000,'offline'],['join',10200,'overview'],
    ['model',12600,'model'],['model',16000,'press'],['model',VOICE_AT,'listen'],['model',tCorr,'strike'],['model',tLock,'under'],['model',tSent,'sent'],['model',21800,'blanket'],
    ['confirm',22000,'reject'],['confirm',READBACK_AT,'ask'],['confirm',25000,'buttons'],['confirm',27000,'pause'],['confirm',28900,'tap'],['confirm',29400,'ready'],['confirm',33700,'hover'],['confirm',CLICK_AT,'click'],['confirm',35400,'journal'],
    ['help',37800,'photoReply'],['help',42000,'guidance'],
    ['handoff',46200,'rescuer'],['handoff',46800,'rxscan'],['handoff',47700,'verified'],['handoff',50000,'rxmap'],
    ['audit',53200,'floorSheet'],['audit',55100,'compliance'],['audit',57000,'security'],['audit',58200,'end']];
  const AT = {joined:7600,keep:21400,tick:29000,evidence:53200,suggest:21400,photoSent:37800,sign:46200,...Object.fromEntries(BEATS.map((b) => [b[2], b[1]]))}; const on = (id) => state.t >= AT[id];
  const beatAt = (t) => BEATS.reduce((acc, b) => (t >= b[1] ? b : acc), BEATS[0]);
  const local0 = health.egress_policy === 'LOCAL_ONLY', bridge = health.public_bridge === true, calls = health.incident_cloud_calls;
  const egress = bridge ? 'Processing stays on the Mac; phones connect through a public HTTPS bridge.' : local0 ? `Nothing leaves the building: ${calls ?? 0} cloud calls.` : 'The network policy of this Mac is unknown.';
  const egressTag = bridge ? `Local processing · phones via public HTTPS bridge · cloud AI calls ${calls ?? 0}` : local0 ? `LOCAL_ONLY · ${calls ?? 0} cloud calls` : 'Network policy unknown';
  const HEAD = {
    helper:['Ask the offline helper.','Actual local reply, read from the recorded incident.'],
    join:['Fire drill at KALLE. Mira joins the team.','Her entrance QR connects her phone to the coordinator’s Mac over building Wi-Fi.'],
    contrast:['A keyword is not a room report.','Illustrative keyword mistake — not a measured base-model result.'],
    reject:['If Mira says “No”, nothing changes.','A rejected reading stays blocked. She reviews a new corrected report.'],
    corrected:['A new corrected report is reviewed.','A different report — the rejected one remains blocked.'],
    guidance:['“Where can I move right now?”','The visitor sees known hazards. The offline helper explains how it works.'],
    guidanceBasis:['Known hazards. Uncertainty made visible.','No certified route is invented for an unreviewed floor topology.'],
    floorSheet:['The actual floor sheet is ready.','Built-in deterministic SVG · SHA-256 of these exact bytes.'],
    compliance:['Verified controls. Human checks remain.','Five rows from this incident’s DE/EU evidence report.'],
    scope:['A scan receipt has a specific scope.','Recorded commit and scan time — not a fresh scan of tonight’s edits.'],
    fire:['Fire.','An evacuation starts.'],
    earthquake:['Earthquake.','Teams need a shared picture.'],
    blackout:['A blackout.','The building still needs checking.'],
    internet:['Mira can still reach the coordinator.','Simulated internet loss. The building’s Wi-Fi keeps the local connection.'],
    model:['Offline AI, built for room reports.','Distil fine-tuned Qwen · runs on this Mac.'],
    modelFacts:['The room. The status. The correction.','A proposal for the coordinator to review.'],
    overview:['Evacuating a building.','Reports arrive from every floor.'],
    unchecked:['Which rooms still need checking?',`${cb.NO_REPORT} rooms have no approved report yet.`],
    overview:['Which rooms still need checking?',`Recorded KALLE fire drill · ${cb.NO_REPORT} of ${total} rooms still need reports.`],
    plan:['Fire drill at KALLE.','350 people in the drill scenario. One coordinator needs to know who still needs help.'],
    planReady:['One coordinator needs the whole picture.',`${cb.NO_REPORT} of ${total} rooms still need reports. The prepared floor is ready before the drill.`],
    security:['The code check has a receipt.', 'Aikido Security · recorded scan result.'],
    securityScope:['Code evidence, with a clear scope.','A code scan is not a building-safety certification.'],
    hook: ['“Clear.” Wait. The door is locked.', 'One correction changes the decision.'],
    photo: ['Unsure of the room? Send context.', ev.photo ? 'Actual uploaded KALLE floor-plan photograph.' : 'Photo evidence unavailable.'],
    photoSent: ['The coordinator receives the image.', ev.photo ? `${ev.photo.stored_bytes} stored bytes · report photo verified.` : 'Photo evidence unavailable.'],
    photoReply: ['Another visitor cannot name the room.', 'The coordinator sees the photo and replies to that same phone.'],
    journal: ['The safety lead can retrace the decision.', 'Mira’s words, her confirmation and the coordinator’s action stay together.'],
    journalQuote: ['Who decided. What changed. When.', 'Review the original words beside the decision.'],
    record: ['The drill becomes a reviewable record.', 'Reported rooms. Decisions. Evidence gaps.'],
    recordReady: ['Ready for the next debrief.', 'Prepare the drill record from this incident.'],
    arrive: ['Mira arrives for her shift.', 'Mira is the fire warden in this recorded simulation.'],
    scan: ['She scans the QR at the door.', 'No app. No account. Just the phone camera.'],
    joined: ['One scan. Her phone is a radio.', 'Hold to talk, request help, or ask where to move.'],
    visitor: ['One scan. Her phone is a radio.', 'A visitor who scans gets the same page.'],
    alarm: ['Then the alarm goes.', 'People leave. Someone must check every room.'],
    offline: ['Mira can still reach the coordinator.', 'Simulated internet loss. Building Wi-Fi keeps her phone connected to the Mac.'],
    works: ['SWEEP keeps working.', 'The phone talks to the Mac over the building’s own Wi-Fi.'],
    local: ['Local AI. No internet required.', 'Reporting needs the building’s Wi-Fi connection to the Mac.'],
    press: ['Now hear the correction.', `${room} · recorded report, room from the door label.`],
    listen: ['A warden reports a locked room.', 'The recorded words stay attached to the proposal.'],
    strike: ['She says “clear” — then stops herself.', 'The replay highlights the correction in her recorded report.'],
    under: ['SWEEP keeps the correction.', '“Clear” was retracted. “Locked” stays proposed.'],
    sent: ['She says “clear” — then stops herself.', 'Her voice is already on the coordinator’s Mac.'],
    keep: ['The correction drives the proposal.', 'The first claim stays in the record, marked as retracted.'],
    suggest: ['SWEEP keeps only the correction.', `It suggests: ${room} — ${fact}.`],
    wait: ['The map has not changed yet.', `Still ${cb.NO_REPORT} rooms without an approved report.`],
    blanket: ['A blanket “all clear” changes nothing.', 'It names no room, so no room turns green.'],
    ask: ['Mira hears what SWEEP understood.', 'She checks the meaning before the coordinator can use it.'],
    buttons: ['The reporter checks the meaning.', 'Confirm it — or correct it.'],
    pause: ['The map waits for confirmation.', 'The proposed room status has not been applied.'],
    tap: ['The reporter confirms: “Yes, correct”.', 'The coordinator receives the confirmation.'],
    tick: ['The reporter confirms: “Yes, correct”.', 'The coordinator receives the confirmation.'],
    ready: ['The coordinator decides.', 'Mira’s confirmed report and her exact words are visible on the Mac.'],
    hover: ['The coordinator approves.', 'Apply changes the shared map.'],
    click: ['The shared map updates.', `${room}: ${fact}.`],
    receipt: ['The decision is recorded.', `${cb.NO_REPORT} → ${ca.NO_REPORT} rooms without an approved report.`],
    rescuer: ['Rescuers need the last approved picture.', 'Scan the coordinator’s screen. The map travels in the code itself.'],
    sign: ['The rescuer gets the map with no signal.', 'The coordinator’s monitor shows one signed code.'],
    rxscan: ['Scan the coordinator’s screen.', 'A prepared phone checks the floor without internet or Wi-Fi.'],
    verified: ['The rescuer can see where help is needed.', 'Reported hazards and unknown rooms remain visible. A signature does not prove safety.'],
    rxmap: ['The rescuer can see where help is needed.', 'Reported hazards and unknown rooms remain visible. A signature does not prove safety.'],
    same: ['Same map. No internet. Nobody guessed.', `${room}: ${fact} — on both screens.`],
    evidence: ['Ready for the audit.', 'Technical evidence, not a legal certificate.'],
    end: ['From conflicting voices to one reviewed map.', 'Try a voice report. Review the correction. Inspect the evidence.'],
  };
  state.beats = BEATS.map(([ch, t, id]) => ({ ch, t, id, head: HEAD[id][0], sub: HEAD[id][1] }));
  // ------------------------------------------------------------------ partners: who helps at which step, from the live /api/health + /api/stack
  const qwenDetail = (health.Qwen && health.Qwen.detail) || '', distilLoaded = /distil/i.test(qwenDetail), distilOn = distilLoaded && ev.proposal.engine === 'qwen';
  const dm = (stack.distil || {}).measured, pct = (x) => (x * 100).toFixed(1);
  // live: f1 / base_f1 from /api/stack (blind_holdout_v3). Repo facts (README "Distil Labs", artifacts/eval/distil_blind_v3_ready.json): 3,115 verified training rows, 162 MB adapter.
  const dnum = dm ? `blind test ${pct(dm.f1)}% vs ${pct(dm.base_f1)}% untuned` : '';
  const distilOff = distilLoaded ? `fine-tuned model loaded, but the rules checker read this report${dnum ? ' · ' + dnum : ''}` : dm ? `measured; not loaded on this Mac — the rules checker read this report · ${dnum}` : ((stack.distil || {}).detail || 'not active on this Mac — the rules checker read this report');
  const distilStory = dm ? `Fine-tuned with Distil Labs: 3,115 training examples. Binding F1: ${pct(dm.f1)}% vs ${pct(dm.base_f1)}% untuned (+${((dm.f1 - dm.base_f1) * 100).toFixed(1)} points). F1 balances precision and recall; it is not an accuracy percentage. ${distilLoaded ? 'Loaded on this Mac' : 'Measured; not loaded on this Mac'}. The blind test includes a false clear: human review stays essential.` : ((stack.distil || {}).detail || 'No fine-tuned model was measured in this build.');
  const bars = (big) => (dm ? `<span class="bars${big ? ' big' : ''}"><span><em>untuned</em><i style="width:${pct(dm.base_f1)}%"></i><b>${pct(dm.base_f1)}%</b></span><span class="g"><em>fine-tuned</em><i style="width:${pct(dm.f1)}%"></i><b>${pct(dm.f1)}%</b></span></span>` : '');
  const aik = health.Aikido || {}, gemOn = (stack.gemini || {}).state === 'ready', chOn = (health.chDB || {}).state === 'ready';
  const phononOn = (health.Phonon || {}).state === 'ready', rbSpoken = !!(state.audio['say-readback'] && !state.audio['say-readback'].dropped), anyVoice = Object.keys(state.audio).some((k) => k.startsWith('say-'));
  const P = {
    gemini: { name: 'Gemini', off: 'Optional · not configured here', on: gemOn, when: 'prepared earlier', line: () => (gemOn ? 'Day 0: can turn a photo of a wall plan into a 3D floor — before an incident, never during this run' : 'Day-0 plan import (optional; not configured on this Mac)') },
    distil: { name: 'Distil Labs', off: distilLoaded ? 'Loaded · not used for this report' : dm ? 'Measured · not loaded on this Mac' : 'Not active on this Mac', on: distilOn, when: 'in this run', line: (ch) => (!distilOn ? distilOff : ch === 'correction' ? `keeps the correction, drops the retracted “clear”${dnum ? ' · ' + dnum : ''}` : `Fine-tuned Qwen3.5-4B (LoRA, on this Mac) turns her words into room facts${dnum ? ' · ' + dnum : ''}`) },
    gradium: { name: 'Gradium', off: 'Read-back shown as text', on: phononOn && rbSpoken, when: 'in this run', line: () => (phononOn && rbSpoken ? 'Phonon 31M speaks the actual read-back locally' : 'Read-back shown as text; no Gradium speech claimed') },
    clickhouse: { name: 'ClickHouse', off: 'Journal engine off', on: chOn, when: 'in this run', line: () => (chOn ? `embedded chDB journals revision ${ev.approval.op_after} (append-only), ready for replay` : 'journal engine off on this Mac') },
    sweep: { name: 'SWEEP', on: true, builtin: true, when: 'offline handoff', line: () => 'Ed25519 signed map · built-in vector floor sheet (.svg) with its own SHA-256 digest' },
    aikido: { name: 'Aikido', off: 'Code scan · not verified here', on: aik.state === 'verified', when: 'code security', line: () => (aik.state === 'verified' ? `code scan: ${aik.open_issues} open issue groups` : aik.detail || `code scan state: ${aik.state || 'no report yet'}`) },
  };
  const RAIL = ['distil', 'gemini', 'clickhouse', 'gradium', 'aikido'];
  const litFor = (ch, id) => ch==='plan'?['gemini']:ch==='confirm' ? (on('ready')?['clickhouse']:['gradium']) : ch==='evidence' ? (['security','scope'].includes(id)?['aikido']:['sweep']) : ({overview:['sweep'],voice:['distil'],blanket:['sweep'],handoff:['sweep']})[ch]||[];
  // ------------------------------------------------------------------ audit readiness of THIS demo incident: the same rules as the evidence page (#compliance)
  const its = items || [], rejected = its.filter((x) => (x.speaker || {}).state === 'rejected'), blockedOk = rejected.every((x) => x.status !== 'APPLIED');
  const VS = { ok: 'Verified', fail: 'Failed', nr: 'Not recorded', scope: 'Scope not assessed' };
  const COMP = [['ArbSchG §10(1)–(2) · ArbStättV §4(4) · ASR A2.3 sec. 10–11', [its.length ? 'ok' : 'nr']],
    ['EU AI Act · Reg. (EU) 2024/1689 · Art. 12(1)–(2), 14(4)(b),(d), 15(1)', [rejected.length && !blockedOk ? 'fail' : its.length ? 'ok' : 'nr', 'scope']],
    ['NIS2 · Dir. (EU) 2022/2555 · Art. 21(2)(c)', [local0 && calls === 0 ? 'ok' : 'nr', 'scope']],
    ['GDPR · Reg. (EU) 2016/679 · Art. 25(1), 32(1)(a)–(b)', ['ok']]];
  state.compliance = state.auditMatrix ? state.auditMatrix.map(r=>({law:r.law,chips:r.chips.map(c=>c.text)})) : null;
  const evidenceUrl = (hash) => `/atlas/evidence.html?session=${encodeURIComponent(ev.session_uuid)}&report=${encodeURIComponent(ev.voice.report_id)}&lang=en${hash || ''}`;

  // ------------------------------------------------------------------ the stage: two labelled screens, one headline, one partner line
  const tag = (ic, who, sub) => `${IC[ic]}<b>${esc(who)}</b><span>${esc(sub)}</span>`;
  const entryQr = qrSvg(`https://${host}/ptt#join=…`, 'dm-pst-qr');
  $('#dmLabel').textContent = 'Recorded drill · isolated demo incident';
  safeFill($('#dmProg'), `<i id="dmBar"></i>${chapHtml(false)}`);
  const show = $('#dmShow'); show.insertBefore(Object.assign(document.createElement('div'), { className: 'dm-head', id: 'dmHead' }), $('#dmBody'));
  safeFill($('#dmHead'), `<p class="hd-step"><b id="dmStep">1/7</b><span id="dmStepN">${esc(CH_NAME.plan)}</span></p><h2 id="dmH"></h2><p class="hd-sub" id="dmS"></p>
    <p class="hd-hints" id="dmHints" hidden>Click a chapter to jump · ← → previous / next · Space to pause</p>`);
  const prep = $('#dmPrep');                                      // the opening card stays on top of the film until the clock starts
  const shell = document.createElement('div'); shell.className = 'dm-film'; shell.id = 'dmFilm';
  safeFill(shell, `<section class="dm-mon" id="dmMon"><p class="dm-tag" id="dmMonTag">${tag('monitor', 'COORDINATOR’S MONITOR', 'the Mac in the control room')}</p>
      <div class="dm-mon-in"><div class="dm-mac" id="dmMac"><div class="dm-stage" id="dmStage"></div><div class="dm-labels" id="dmLabels" aria-hidden="true"></div>
          <div class="dm-tally" id="dmCounts"></div><div class="dm-link" id="dmLink" hidden></div></div>
        <aside class="dm-desk" id="dmDesk"></aside>
        <div class="dm-fin" id="dmEnd" hidden></div></div>
      <div class="dm-door" id="dmEntry"><p class="dm-tag">${tag('door', 'AT THE DOOR', 'main entrance of the building')}</p>
        <div class="en-scene"><div class="en-mira" aria-hidden="true">${svg('<circle cx="12" cy="5" r="3"/><path d="M6.500 22v-6.500a5.500 5.500 0 0111 0V22"/><rect x="16" y="11" width="4" height="7" rx="1"/>')}<span>Mira</span></div>
          <div class="dm-poster"><p class="pst-k">${esc(ev.venue || '')}</p><h3>SCAN TO REPORT</h3><p class="pst-s">This door’s QR opens the field radio</p>
            <div class="pst-qr">${entryQr}<i class="scanline" aria-hidden="true"></i></div><p class="pst-n">Illustration of the entrance code. The live code is printed by the coordinator; its token is not shown.</p></div>
          <div class="en-visitor" id="dmVisitor"><p class="en-vk">A visitor who scans sees this</p><p class="en-vb">${IC.compass}<span>Where can I move right now?</span></p><p class="en-vs">and can request help — same page, no app</p></div></div></div></section>
    ${ev.photo?.url ? `<span class="dm-photo-transfer" aria-hidden="true"><img src="${esc(ev.photo.url)}" alt="" class="dm-flying-photo"><i class="dm-flying-reply"></i></span>` : ''}<div class="dm-conduit" id="dmConduit" aria-hidden="true" hidden></div><section class="dm-dev" id="dmDev"><p class="dm-tag" id="dmPhTag"></p><div class="dm-phone" id="dmPhone"></div></section>`);
  $('#dmBody').append(shell);
  const rail = document.createElement('div'); rail.className = 'dm-rail'; rail.id = 'dmRail';
  safeFill(rail, `<div class="dm-pow" id="dmPow"></div><ul class="dm-chips" aria-label="Partners · jump to their moment in the film">${CHIPS.map((k) => `<li><button type="button" class="dm-chip" data-partner="${k}" data-at="${JUMP[k]}" title="Jump to ${esc(P[k].name)} · ${esc(CH_NAME[chapterAt(JUMP[k])])}">${esc(P[k].name)}</button></li>`).join('')}</ul>`);
  rail.querySelectorAll('.dm-chip').forEach((b) => { b.onclick = () => { const go = state.playing, to = Number(b.dataset.at); state.log.push({ t: Math.round(state.t), ev: 'partner-jump', src: b.dataset.partner, to }); seek(to, go); }; });
  show.insertBefore(rail, prep);
  show.insertBefore(Object.assign(document.createElement('p'), { className: 'dm-says', id: 'dmCap' }), prep); $('#dmCap').setAttribute('aria-live', 'polite');
  el.dataset.ch = 'entrance';                                    // the film layout is in place before the 3D stage measures itself
  state.before = before; state.after = after;
  if (webglAvailable()) {
    state.scene = createCutaway($('#dmStage'), st.manifest, geo, {onContextLost:(lost)=>{
      if(state.destroyed)return;state.scene=null;state.cam=null;state.painted='';
      try{lost?.destroy();}catch{/* the named plan remains available */}
      showNamedPlan();paintMap();
    }});
    darkStage(state.scene);
    if (state.scene) { state.scene.insets = { t: 84, r: 18, b: 18, l: 18 }; state.scene.fit(false); state.scene.paint(before.zones, {}); await calibrate(state.scene); }
    else showNamedPlan();
  } else showNamedPlan();
  if (state.destroyed) return;
  state.before = before; state.after = after;
  safeFill($('#dmLabels'), ['Babylon', 'Makers Space', 'Houston', 'Garden Main'].map((w) => state.manifest.zones.find((z) => z.name.startsWith(w))).filter(Boolean).map((z) => { const [nm, code] = z.name.split(/ (?=[A-Z]\.\d)/); return `<span class="dl" data-slot="${z.slot}"><b>${esc(nm)}</b>${code ? `<small>${esc(code)}</small>` : ''}</span>`; }).join(''));
  $('#dmPause').onclick = () => (state.playing ? pause() : play());
  $('#dmReplay').onclick = () => seek(0, true); state.seek = (t, go) => seek(Math.max(0, Math.min(DUR, Number(t) || 0)), !!go);
  $('#dmMute').onclick = () => { state.muted = !state.muted; $('#dmMute').setAttribute('aria-pressed', String(state.muted)); $('#dmMute').textContent = state.muted ? 'Sound off' : 'Sound on'; Object.values(state.audio).forEach((a) => { a.el.muted = state.muted; }); if (state.muted) hiss('off'); else if (state.active && state.active.key === 'voice') hiss('on'); state.log.push({ t: Math.round(state.t), ev: state.muted ? 'mute' : 'unmute' }); };
  $('#dmCc').onclick = () => { state.cc = !state.cc; $('#dmCc').setAttribute('aria-pressed', String(state.cc)); $('#dmCap').hidden = !state.cc; };
  el.querySelectorAll('.dm-chp').forEach((b) => { b.onclick = () => seek(Number(b.dataset.at), true); });
  document.addEventListener('visibilitychange', onVis); window.addEventListener('resize', onResize);
  clearInterval(clock); state.prepared = true; state.prepMs = Math.round(performance.now() - clickAt);
  step(3); render(0);                                            // the film's first frame waits under the opening card; the clock is still at 0
  if (state.destroyed) return;
  const previewChapter = CH.find(([id]) => id === initialChapter);
  prep.remove(); el.classList.add('live'); el.querySelectorAll('.dm-keys button').forEach((b) => { b.disabled = false; });
  state.ready = true; state.holdMs = Math.round(performance.now() - clickAt) - state.prepMs;   // only now may the 60-second clock start
  if (!hintsShown) { hintsShown = true; $('#dmHints').hidden = false; }
  if (previewChapter) seek(previewChapter[1], false);
  else play();
  if(state.workflowOpen)pause();

  function wireWorkflow(host){
    const details=host?.querySelector('.dm-workflow-expand');if(!details)return;
    const shot=host.querySelector('.dm-crisis-shot');
    if(shot&&!shot.dataset.wired){
      shot.dataset.wired='1';
      for(const [selector,key] of [['.dm-arrivals','join'],['.dm-mini-phone','radio'],['.dm-coordinator-seat','yes']]){const node=shot.querySelector(selector);if(node){node.dataset.wfMain=key;node.setAttribute('role','button');node.tabIndex=0;node.setAttribute('aria-label','Inspect '+WORKFLOW[key][0]);}}
    }
    details.ontoggle=()=>{state.workflowOpen=details.open;if(details.open&&state.ready)pause();};
    const tree=details.querySelector('.dm-workflow-tree'),panel=tree.querySelector('.dm-workflow-detail');
    tree.querySelectorAll('[data-wf-node]').forEach(button=>{button.onclick=()=>{
      if(state.ready)pause();state.workflowOpen=true;
      tree.querySelectorAll('[data-wf-node]').forEach(b=>b.setAttribute('aria-expanded',String(b===button)));
      const key=button.dataset.wfNode;state.workflowReturn=state.workflowMainTrigger||button;state.workflowMainTrigger=null;panel.hidden=false;
      safeFill(panel,`<b>${esc(WORKFLOW[key][0])}</b><p>${esc(WORKFLOW[key][1])}</p><div><button type="button" data-wf-close>Close details</button><button type="button" data-wf-resume>${state.ready?'Resume film':'Continue'}</button></div>`);
      panel.querySelector('[data-wf-close]').onclick=()=>{panel.hidden=true;button.setAttribute('aria-expanded','false');if(state.workflowReturn?.hasAttribute('data-wf-main')){details.open=false;state.workflowOpen=false;}state.workflowReturn?.focus();};
      panel.querySelector('[data-wf-resume]').onclick=()=>{panel.hidden=true;state.workflowOpen=false;details.open=false;if(state.ready)play();};
      panel.querySelector('[data-wf-close]').focus();
    };});
    shot?.querySelectorAll('[data-wf-main]').forEach(button=>{
      const inspect=()=>{shot.querySelectorAll('[data-wf-main]').forEach(n=>n.classList.toggle('is-selected',n===button));details.open=true;state.workflowOpen=true;state.workflowMainTrigger=button;tree.querySelector(`[data-wf-node="${button.dataset.wfMain}"]`)?.click();};
      button.onclick=inspect;if(button.tagName!=='BUTTON')button.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();inspect();}};
    });
  }

  // ------------------------------------------------------------------ one clock, one audio transport
  function onVis() { if (document.hidden && state.playing) pause(); }
  function onResize() { if (!state.destroyed && state.ready) conduit(); }
  const audioTime = () => state.playing ? Math.min(DUR,performance.now()-state.transportOrigin) : state.t;
  function stopAudio(natural=false) {
    if(!natural)clearInterval(state.audioTimer);
    if (state.active) {
      const a=state.active,media=a.el.currentTime;
      a.el.onended=null;a.el.onplaying=null;if(a.key==='voice')hiss(natural?'end':'off');
      if(!natural)try{a.el.pause();}catch{/* already stopped */}
      a.completed=natural;a.resumeOffset=natural?0:media;
      state.lastAudioEndedAt=performance.now();
      state.log.push({t:Math.round(audioTime()),ev:'stop',src:a.key,reason:natural?'ended':'paused',media_time_s:media,media_duration_s:a.dur,wall_ms:performance.now()});
      state.active=null;
    }
  }
  function resetAudioAt(t) {
    state.lastAudioEndedAt=null;
    Object.values(state.audio).forEach(a=>{a.completed=a.at+a.dur*1000<=t;a.resumeOffset=t>a.at&&!a.completed?(t-a.at)/1000:0;});
  }
  function play() {
    if(state.securityOpen){state.securityOpen=false;const security=$('#dmSoftwareSecurity');if(security)security.open=false;}
    if (state.destroyed || !state.ready) return; if (state.t >= DUR) { state.t = 0; state.ch = null; state.beat = null; state.painted = ''; state.fin = null;resetAudioAt(0); }
    state.playing = true; state.last = performance.now(); if (!state.startedAt || state.t === 0) { state.startedAt = performance.now(); state.endedAt = 0; }
    el.classList.remove('paused'); $('#dmPause').textContent = 'Pause'; cancelAnimationFrame(state.raf); state.raf = requestAnimationFrame(tick);
    if (state.ac && state.ac.state === 'suspended') state.ac.resume().catch(() => {});
    state.transportOrigin=performance.now()-state.t;
    clearInterval(state.audioTimer);state.audioTimer=setInterval(()=>syncAudio(audioTime()),10);timers.add(state.audioTimer);syncAudio(state.t);
  }
  function pause() { if (!state.ready) return; state.playing = false; el.classList.add('paused'); $('#dmPause').textContent = state.t>=DUR?'Play again':'Resume'; cancelAnimationFrame(state.raf); stopAudio(); }
  function seek(t, go) { if (!state.ready || state.destroyed) return; stopAudio(); cancelAnimationFrame(state.raf);resetAudioAt(t);state.playing=false;state.last=performance.now();el.classList.add('paused');$('#dmPause').textContent=t>=DUR?'Play again':'Resume'; state.fin = null; state.finAuto = false; state.t = t; state.ch = null; state.beat = null; state.painted = ''; state.endedAt = 0; if (t === 0) state.startedAt = 0; render(t); if (go) play(); }
  function tick(now) {
    if (!state.playing || state.destroyed) return;
    state.t = Math.min(DUR, state.t + Math.max(0, now - state.last)); state.last = now;   // a frame stamped before play() never moves the clock back
    render(state.t);
    if (state.t >= DUR) { state.playing = false; state.endedAt = performance.now(); stopAudio(); endCard('end'); $('#dmPause').textContent = 'Play again'; state.finAuto = false; state.raf = requestAnimationFrame(finale); return; }
    state.raf = requestAnimationFrame(tick);
  }
  function syncAudio(t) {
    if(!state.playing||state.destroyed||state.active)return;
    if(state.lastAudioEndedAt!=null&&performance.now()-state.lastAudioEndedAt<GAP)return;
    const want = Object.values(state.audio).filter(a=>!a.dropped&&!a.completed&&t>=a.at).sort((a,b)=>a.at-b.at)[0]||null;
    if (want && !state.active && state.playing) {
      state.active = want;
      const offset=want.resumeOffset||0;
      try { want.el.currentTime = offset; } catch { /* */ }
      want.el.onended=()=>{if(state.active===want)stopAudio(true);};
      want.el.onplaying=()=>{if(state.active===want)state.log.push({t:Math.round(audioTime()),ev:'media-playing',src:want.key,media_time_s:want.el.currentTime,wall_ms:performance.now()});};
      want.el.muted = state.muted; if (want.key === 'voice') hiss('on');
      state.log.push({ t: Math.round(t), ev: 'start', src: want.key, offset_s:offset,scheduled_at:want.at,wall_ms:performance.now(),muted: state.muted });
      want.el.play().catch((e) => {
        if (state.destroyed) return;
        if (e && e.name === 'NotAllowedError') soundBlocked();
        state.log.push({ t: Math.round(state.t), ev: 'blocked', src: want.key, err: e && e.name });
      });
    }
  }
  function soundBlocked() {
    if (state.soundBlocked) return; state.soundBlocked = true;
    const b = document.createElement('button'); b.type = 'button'; b.id = 'dmEnable'; b.className = 'dm-enable'; b.textContent = 'Enable sound';
    b.onclick = () => {                                           // unlock every source inside the gesture, silently: nothing audible overlaps
      if (state.ac) state.ac.resume().catch(() => {});
      Object.values(state.audio).forEach((a) => { a.el.muted = true; const done = () => { if (state.destroyed) return; if (state.active !== a) { try { a.el.pause(); } catch { /* */ } } a.el.muted = state.muted; }; a.el.play().then(done).catch(done); });
      state.soundBlocked = false; b.remove(); stopAudio(); state.log.push({ t: Math.round(state.t), ev: 'sound-enabled' });if(state.playing)play();
    };
    $('.dm-keys').prepend(b);
  }
  // ------------------------------------------------------------------ data-flow conduit: what travels between the phone and the Mac on this beat
  // Pure in the beat id (so seeking works). Every figure comes from the recorded run or /api/health; the drawing lives in the gap between the screens.
  function flowSpec(ch, id) {
    const T = (text, tone) => ({ text, tone }), N = (text) => ({ text, cls: 'cd-num' });
    const asr = ev.mode?.no_ml ? 'SCRIPT' : /whisper/i.test(ev.voice.engine || '') ? 'WHISPER' : 'TRANSCRIPT';
    const model = distilOn ? `DISTIL 4B${/v3/i.test(qwenDetail) ? ' V3' : ''}` : 'RULES CHECK', pipe = ['VOICE ↓', `${asr} ↓`, model];
    const rev = ev.approval.op_after, vf = ev.signed.verify || {}, gap = ['AIR-GAP', '0 WI-FI', '0 SIGNAL'];
    if (ch === 'plan') return id === 'plan'
      ? { key: 'plan', tone: 'blue', dash: 'mac', top: ['DAY-0 PLAN', `↓ ${total} ROOMS`], sub: [gemOn ? 'GEMINI VISION' : 'PLAN IMPORT', 'OPTIONAL'], pk: [['dot', true, 0], ['dot', true, .5], ['dot', true, 1]], dur: 1.5 }
      : { key: 'planReady', tone: 'ok', lit: true, pop: true, top: ['DAY-0 PLAN', `↓ ${total} ROOMS`], sub: Number.isInteger(calls) ? [N(String(calls)), bridge ? 'CLOUD AI CALLS' : 'CLOUD CALLS'] : ['LOCAL AI', 'ON THIS MAC'] };
    if (ch === 'join') return { key: id === 'join' ? 'join' : 'joinOff', tone: 'blue', arrow: 'both', top: ['QR LINK', '↔ LOCAL WI-FI'], sub: id === 'join' ? ['NO APP', 'NO ACCOUNT'] : ['INTERNET ✕', 'LOCAL WI-FI ●'], pk: [['dot', true, 0, -6], ['dot', false, .35, 6], ['dot', true, .7, -6], ['dot', false, 1.05, 6]], dur: 1.4 };
    if (ch === 'model') return ['listen', 'strike', 'under'].includes(id)
      ? { key: 'voice', tone: 'amber', top: pipe, sub: ['MIRA SPEAKS'], pk: [['wave', true, 0, 0, 'rose'], ['wave', true, .4, 0, 'amber'], ['wave', true, .8, 0, 'rose']], dur: 1.2 }
      : on('sent') ? { key: 'voiceSent', tone: 'amber', lit: true, top: pipe, sub: ['RECEIVED', 'ON THE MAC'] } : { key: 'modelIdle', tone: 'dim', top: pipe, sub: ['ON THIS MAC'] };
    if (ch === 'confirm') {
      if (id === 'reject') return { key: 'gate', tone: 'dim', top: ['READ-BACK', 'GATE'], sub: ['MAP UNCHANGED'] };
      if (!on('tap')) return { key: 'readback', tone: 'amber', top: P.gradium.on ? ['GRADIUM', 'READ-BACK'] : ['READ-BACK', 'AS TEXT'], sub: ['MIRA CHECKS', 'THE MEANING'], pk: [['wave', false, 0], ['wave', false, .45], ['wave', false, .9]], dur: 1.35 };
      const yes = ev.readback && ev.readback.answer === 'yes';
      if (!on('click')) return { key: 'yes', tone: yes ? 'ok' : 'dim', top: [yes ? 'YES, CORRECT' : 'NO ANSWER', '↓ APPLY'], sub: ['WAITS FOR THE', 'COORDINATOR'], pk: yes ? [['big', true, 0]] : [], dur: 1.7 };
      return { key: 'apply', tone: 'ok', lit: true, shock: true, pop: true, top: chOn ? ['CLICKHOUSE', `chDB · REV ${rev}`] : ['JOURNAL', `REV ${rev}`], sub: [N(`${cb.NO_REPORT} → ${ca.NO_REPORT}`), 'UNREPORTED'] };
    }
    if (ch === 'help') {
      if (id === 'photoReply') return ev.photo ? { key: 'photo', tone: 'cyan', arrow: 'both', top: [T(`${Math.max(1, Math.round(ev.photo.stored_bytes / 1024))} KB JPEG`, 'cyan'), T('ROOM REPLY', 'ok')], sub: ['SAME PHONE'], pk: [['photo', true, 0, 0, 'cyan', 'seq1'], ['big', false, 0, 0, 'ok', 'seq2']], dur: 4 } : null;
      return { key: 'guidance', tone: 'ok', top: [`REV ${(ev.guidance && ev.guidance.source_revision) ?? rev}`, 'HAZARDS'], sub: ['APPROVED', 'FACTS ONLY'], pk: [['dot', false, 0], ['dot', false, .6], ['dot', false, 1.2]], dur: 1.8 };
    }
    if (ch === 'handoff') {
      if (on('verified')) return { key: 'verified', tone: vf.ok ? 'ok' : 'rose', barrier: true, beam: 'still', pop: true, top: ['AIR-GAP', vf.ok ? '✓ SIGNED MAP' : 'NOT VERIFIED'], sub: vf.ok ? ['ED25519', 'OFFLINE CHECK'] : ['CHECK FAILED'] };
      return on('rxscan') ? { key: 'scan', tone: 'blue', barrier: true, beam: 'sweep', rings: true, top: gap, sub: ['OPTICAL QR', '+ GGWAVE'] } : { key: 'airgap', tone: 'dim', barrier: true, arrow: 'none', top: gap, sub: ['QR + GGWAVE'] };
    }
    return null;
  }
  function conduitSvg(sp, w, h, side) {
    const cy = Math.round(h / 2), xm = side === 'r' ? 8 : w - 8, xp = w - xm, mid = w / 2;
    const text = (lines, y0, cls) => lines.map((s, i) => `<text x="${mid}" y="${y0 + i * 15}" text-anchor="middle" class="${cls}${s.cls ? ' ' + s.cls : ''}${s.tone ? ' t-' + s.tone : ''}">${esc(s.text ?? s)}</text>`).join('');
    const pk = ([shape, toMac, delay, lane = 0, tone = '', seq = '']) => {
      const x = toMac ? xp : xm, dx = toMac ? xm - xp : xp - xm, y = cy + lane;
      const body = shape === 'wave' ? [-6, 0, 6].map((o, i) => `<rect x="${x + o - 1.5}" y="${y - [5, 8, 4][i]}" width="3" height="${[10, 16, 8][i]}" rx="1.5"/>`).join('')
        : shape === 'photo' ? `<rect x="${x - 9}" y="${y - 7}" width="18" height="14" rx="3"/><circle class="hole" cx="${x}" cy="${y}" r="3"/>` : `<circle cx="${x}" cy="${y}" r="${shape === 'big' ? 6 : 3.6}"/>`;
      return `<g class="pk${seq ? ' ' + seq : ''}${tone ? ' t-' + tone : ''}" style="--dm-travel:${dx}px;animation-delay:${delay}s;animation-duration:${sp.dur || 1.4}s">${body}</g>`;
    };
    const toMac = sp.pk && sp.pk.length ? sp.pk[0][1] : sp.dash === 'mac', dirLeft = toMac ? xm < xp : xp < xm;
    const arrow = sp.arrow === 'none' || sp.barrier || (!(sp.pk && sp.pk.length) && !sp.dash && sp.arrow !== 'both') ? '' : sp.arrow === 'both' ? '↔' : dirLeft ? '←' : '→';
    const top = text(sp.top, cy - 36 - (sp.top.length - 1) * 15, 'cd-top'), num = sp.sub[0] && sp.sub[0].cls === 'cd-num';
    const sub = num ? `<g class="${sp.pop ? 'cd-pop' : ''}">${text([sp.sub[0]], cy + 58, 'cd-sub')}${text(sp.sub.slice(1), cy + 76, 'cd-sub')}</g>` : text(sp.sub, cy + 46, 'cd-sub');
    return `<svg viewBox="0 0 ${w} ${h}" class="cd-${sp.tone}${sp.lit ? ' cd-lit' : ''}${sp.dash ? ' cd-dash' : ''}" style="--dm-dash:${(sp.dash === 'mac') === (xm < xp) ? 18 : -18}px" focusable="false">
      ${top}<line class="wire" x1="${Math.min(xm, xp)}" y1="${cy}" x2="${Math.max(xm, xp)}" y2="${cy}"/>
      ${sp.barrier ? `<line class="barrier" x1="${mid}" y1="${cy - 26}" x2="${mid}" y2="${cy + 26}"/>` : ''}
      ${sp.beam ? `<line class="beam${sp.beam === 'still' ? ' still' : ''}" x1="${Math.min(xm, xp)}" y1="${cy}" x2="${Math.max(xm, xp)}" y2="${cy}"/>` : ''}
      ${sp.rings ? [0, .5, 1].map((d) => `<circle class="ring" cx="${xm}" cy="${cy}" r="7" style="animation-delay:${d}s"/>`).join('') : ''}
      ${sp.shock ? [0, .45].map((d) => `<circle class="ring shock" cx="${xm}" cy="${cy}" r="6" style="animation-delay:${d}s"/>`).join('') : ''}
      <circle class="port" cx="${xm}" cy="${cy}" r="3.500"/><circle class="port${sp.key === 'verified' ? ' cd-pop' : ''}" cx="${xp}" cy="${cy}" r="${sp.key === 'verified' ? 5 : 3.5}"/>
      ${(sp.pk || []).map(pk).join('')}${arrow ? `<text class="cd-static" x="${mid}" y="${cy - 8}" text-anchor="middle">${arrow}</text>` : ''}${sub}</svg>`;
  }
  function conduit() {                                            // lives only in the real gap between the two screens (desktop); hidden when one of them is
    const box = $('#dmConduit'), sp = state.flow; if (!box) return;
    const off = () => { if (!box.hidden) { box.hidden = true; box.replaceChildren(); } state.conduitKey = ''; };
    if (!sp || window.innerWidth < 1100) return off();
    const f = $('#dmFilm').getBoundingClientRect(), m = $('#dmMon').getBoundingClientRect(), d = $('#dmDev').getBoundingClientRect();
    if (!m.width || !d.width) return off();
    const l = Math.min(m.right, d.right), r = Math.max(m.left, d.left), w = Math.round(r - l);
    const t = Math.max($('#dmMonTag').getBoundingClientRect().bottom, $('#dmPhTag').getBoundingClientRect().bottom, m.top, d.top), h = Math.round(Math.min(m.bottom, d.bottom) - t);
    if (w < 96 || h < 220) return off();
    const side = d.left > m.left ? 'r' : 'l', key = `${sp.key}|${w}|${h}|${side}`;
    box.hidden = false; box.style.left = `${Math.round(l - f.left)}px`; box.style.top = `${Math.round(t - f.top)}px`; box.style.width = `${w}px`; box.style.height = `${h}px`;
    if (key === state.conduitKey) return; state.conduitKey = key; box.dataset.flow = sp.key; safeFill(box, conduitSvg(sp, w, h, side));
  }
  // ------------------------------------------------------------------ camera: one continuous move driven by the clock (pure in t, so seeking works)
  async function calibrate(sc) {                                  // wide pose from fit(); close pose from the scene's own focus() on the reported room
    const wide = sc.pose(); let close = null;
    try {
      sc.focus(slot);
      for (let i = 0, prevZ = -1; i < 24 && !state.destroyed; i++) { await new Promise((r) => setTimeout(r, 50)); const p = sc.pose(); if (i > 2 && Math.abs(p.zoom - prevZ) < 1e-4 && p.zoom > wide.zoom * 1.2) { close = p; break; } prevZ = p.zoom; }
    } catch { /* wide shots only */ }
    sc.fit(false); state.cam = { wide, target: close ? close.target : wide.target, ok: !!close };
  }
  function camera(t) {
    const sc = state.scene, c = state.cam; if(!sc){if(state.fallback2d)paintMap();return;}if(!c)return;
    const box=$('#dmStage').getBoundingClientRect();
    if(box.width>0&&box.height>0&&(Math.abs(box.width-sc.size.w)>1||Math.abs(box.height-sc.size.h)>1)){sc.resize();state.camKey=null;}
    let i = 0; while (i + 2 < KF.length && t >= KF[i + 1][0]) i++;
    const a = KF[i], b = KF[i + 1]; let u = Math.max(0, Math.min(1, (t - a[0]) / Math.max(1, b[0] - a[0])));
    u = reduced() ? 1 : u*u*u*(u*(u*6-15)+10); // one continuous eased move per interval; reduced motion cuts straight to the settled view
    const mix = (k) => a[k] + (b[k] - a[k]) * u, m = c.ok ? mix(1) : 0, rad = Math.PI / 180;
    const pose = { az: c.wide.az + mix(3) * rad, polar: c.wide.polar + mix(4) * rad, zoom: c.wide.zoom * (c.ok ? mix(2) : 1 + (mix(2) - 1) * 0.25), target: c.wide.target.map((x, k) => x + (c.target[k] - x) * m) };
    const key = `${pose.az.toFixed(4)}|${pose.zoom.toFixed(3)}|${m.toFixed(3)}`; if (key === state.camKey) return; state.camKey = key;
    sc.setPose(pose); state.pose = pose;
  }
  // ------------------------------------------------------------------ one render per frame from the evidence record
  function sync(box, list) {                                      // keyed sections: an unchanged section stays exactly where it is (continuity), a new one eases in
    const want = list.filter(Boolean); const keys = new Set(want.map((x) => x[0]));
    [...box.children].forEach((c) => { if (!keys.has(c.dataset.k)) c.remove(); });
    let prev = null;
    for (const [k, html, cls = ''] of want) {
      let c = [...box.children].find((x) => x.dataset.k === k);
      if (!c) { c = document.createElement('div'); c.dataset.k = k; c.className = `dm-sec dm-in ${cls}`; c.dataset.h = ''; }
      else if (c.dataset.c !== cls) c.className = `dm-sec ${cls}`;
      c.dataset.c = cls;
      if (c.__h !== html) { c.__h = html; safeFill(c, html); }
      const ref = prev ? prev.nextSibling : box.firstChild; if (ref !== c) box.insertBefore(c, ref);
      prev = c;
    }
  }
  const wordsHtml = (cls = '') => `<p class="tw-line ${cls}" lang="en">${W.map((w, i) => `<span class="tw" data-i="${i}">${i ? '' : '“'}${esc(w.w)}${i === W.length - 1 ? '”' : ''}</span>`).join(' ')}</p>`;
  function markWords(t) {                                         // words appear with the voice; the retracted words are struck and the kept ones underlined at those moments
    const live = t < 21400;
    el.querySelectorAll('.tw').forEach((s) => { const i = Number(s.dataset.i), w = W[i];
      s.classList.toggle('on', !live || t >= wordAt(i)); s.classList.toggle('struck', inR(w, struck) && t >= tCorr); s.classList.toggle('under', !!kept && inR(w, [kept]) && t >= tLock && (!live || t >= wordAt(i))); });
  }
  function head(id, ch) {
    const i = CH.findIndex((c) => c[0] === ch), h = ch==='audit' ? ['Give the safety lead a drill record.',`Who confirmed each room, what was approved and what still needs checking. ${ca.NO_REPORT} rooms need reports.`] : ch==='model'?['“Clear.” No — Mira could not enter.','SWEEP keeps her correction. The coordinator can see exactly what she said.']: HEAD[id];
    $('#dmStep').textContent = `${i + 1}/${CH.length}`; $('#dmStepN').textContent = CH_NAME[ch];
    if (state.head !== h[0]) { state.head = h[0]; const n = $('#dmH'); n.textContent = h[0]; n.classList.remove('dm-in'); void n.offsetWidth; n.classList.add('dm-in'); }
    if ($('#dmS').textContent !== h[1]) { const n = $('#dmS'); n.textContent = h[1]; n.classList.remove('dm-in'); void n.offsetWidth; n.classList.add('dm-in'); }
    if (state.t > 9000) $('#dmHints').hidden = true;
  }
  function powered(ch, id) {
    const lit = litFor(ch, id), rows = lit.map((k) => ({ key: k, name: P[k].name, on: P[k].on, label: P[k].builtin ? 'Built into SWEEP' : P[k].on ? 'Powered by' : P[k].off, line: P[k].line(ch) }));
    const concise={plan:'Gemini · optional Day-0 plan import; reviewed KALLE sample in this film',overview:'Offline coordination · phones use local Wi-Fi',voice:`Qwen3.5-4B LoRA · ${dm?`${pct(dm.f1)}% binding F1 vs ${pct(dm.base_f1)}% base`:'not measured in this build'} · ${calls??'—'} cloud AI calls`,blanket:'Room-specific reports · photo storage · coordinator replies',confirm:on('ready')?'ClickHouse chDB · applied revision and source quote':'Gradium Phonon · actual spoken read-back',handoff:'Approved-state guidance · Ed25519 signed map · QR / ggwave supported',evidence:['security','scope'].includes(id)?`Historical scan receipt · commit ${String(aik.commit||aik.scanned_sha||'unavailable').slice(0,12)}`:'Actual SVG bytes · incident-bound audit evidence'};
    rows.forEach(r=>{if(r.on)r.line=concise[ch]||r.line;});
    state.partner = { ch, lit, rows };
    sync($('#dmPow'), rows.map((r) => [r.key, `<p class="pw-k">${esc(r.label)}</p><p class="pw-n">${esc(r.name)}</p><p class="pw-l">${esc(r.line)}</p>${r.key === 'distil' ? bars(false) : ''}`, r.on ? 'on' : 'off']));
    el.querySelectorAll('.dm-chip').forEach((b) => { const k = b.dataset.partner, cur = lit.includes(k); b.classList.toggle('lit', cur); b.dataset.state = P[k].on ? 'active' : 'inactive'; if (cur) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
  }
  function counts() {
    const applied = on('click'), c = applied ? ca : cb, roll = state.beat === 'click';
    const row = [['PERSON_INSIDE', 'Person inside'], ['UNCONFIRMED', 'Check again'], ['REPORTED_CLEAR', 'Clear'], ['NO_REPORT', 'Not checked']];
    safeFill($('#dmCounts'), row.map(([k, nm]) => { const ch = applied && cb[k] !== c[k];
      return `<span class="c-${k}${ch ? ' changed' : ''}${state.beat === 'wait' && k === 'NO_REPORT' ? ' pulse' : ''}"><b${ch && roll ? ' class="roll"' : ''}>${ch && roll ? `<i>${cb[k]}</i><i>${c[k]}</i>` : c[k]}</b>${esc(nm)}</span>`; }).join(''));
  }
  function showNamedPlan() {
    state.fallback2d=true;$('#dmLabels').hidden=true;
    safeFill($('#dmStage'),'<p class="dm-plan-note">Named floor plan · same approved room facts</p><div id="dmPlan2d"></div>');
    $('#dmStage').classList.add('dm-plan-fallback');state.painted='';
    renderPlan2d($('#dmPlan2d'),state.manifest,state.geo,state.before.zones.map(z=>({...z,smoke:z.smoke===true})),{selected:slot});
  }
  function paintMap() {
    const sc = state.scene;
    if(!sc){if(state.fallback2d){const key=on('click')?'after':on('suggest')?'proposal':'before',host=$('#dmPlan2d'),size=host?`${host.clientWidth}x${host.clientHeight}`:'';if(!host||!host.clientWidth||!host.clientHeight)return;if(state.painted===key&&state.planSize===size)return;state.painted=key;state.planSize=size;
      const zones=(key==='after'?state.after:state.before).zones.map(z=>({...z,smoke:z.smoke===true}));
      renderPlan2d($('#dmPlan2d'),state.manifest,state.geo,zones,{selected:slot,proposed:key==='proposal'?{[slot]:1}:{}});}return;}
    const key = on('click') ? 'after' : on('suggest') ? 'proposal' : 'before';
    if (state.painted === key) return; state.painted = key;
    sc.paint((key === 'after' ? state.after : state.before).zones, key === 'proposal' ? { proposed: { [slot]: 1 }, selected: slot } : on('press') ? { selected: slot } : {});
  }
  const radioNote = ev.mode && ev.mode.no_ml ? 'Recorded simulation · no speech recognition here: the transcript is the rehearsal script.'
    : ev.voice.radio_simulated ? 'Rehearsal radio simulation. This same distorted sample was sent through local speech recognition.'
    : v && v.revoiced ? 'Recorded simulation · her words are re-voiced locally with radio noise. Whisper transcribed the clean sample recording.'
      : 'Recorded simulation · synthesized sample voice, not a field recording.';
  function phone(ch, id) {
    const rx = on('rescuer');
    safeFill($('#dmPhTag'), rx ? tag('plane', 'RESCUER’S PHONE', 'airplane mode') : tag('phone', 'WARDEN’S iPHONE', 'what you see after scanning the door QR'));
    $('#dmPhone').classList.toggle('rx', rx);
    const S = [];
    if(ch==='plan'){
      safeFill($('#dmPhTag'),tag('person','PEOPLE → COORDINATOR','recorded KALLE fire drill'));
      S.push(['crisis',crisisShot(!!state.workflowOpen,ev.photo?.url),'dm-plan-crisis']);
    }else if(ch==='blanket'&&['guidance','helper'].includes(id)){
      const g=ev.guidance;
      safeFill($('#dmPhTag'),tag('phone','VISITOR’S PHONE','approved facts · private reports protected'));
      S.push(['id','<b>Where can I move right now?</b><span>Room states, not other people’s reports</span>','ph-head']);
      if(g)S.push(['guidance',`<div class="ph-ask"><p class="ph-k">${esc(g.status)} · revision ${esc(String(g.source_revision??g.op_rev))}</p><p class="ph-q">${esc(g.headline)}</p></div><div class="dm-guidance-facts"><p><b>Locked</b> ${esc((g.locked_rooms||[]).join(' · ')||'None recorded')}</p><p><b>Smoke</b> ${esc((g.smoke_rooms||[]).join(' · ')||'None recorded')}</p></div><p class="dm-src">${esc(g.basis)} No certified route is claimed.</p>`,'dm-guidance']);
      else S.push(['guidance-missing','The recorded pre-Apply guidance is unavailable.','dm-src']);
    }else if (ch === 'overview') {
      S.push(['id',`<b>Mira’s phone · entrance QR</b><span>Recorded join: ${esc(me)} · KALLE fire drill</span>`,'ph-head']);
      S.push(['flow',`<div class="dm-drill-link"><div class="dm-wan-route">${IC.nonet}<div><b>Internet / WAN</b><span>Unavailable in this drill</span></div><strong>✕</strong></div><div class="dm-local-route"><div>${IC.phone}<b>Mira’s phone</b></div><i aria-hidden="true">→</i><div>${IC.monitor}<b>Coordinator’s Mac</b></div></div><p class="dm-local-status">● Building Wi-Fi stays connected</p><div class="dm-local-map">${IC.check}<span>One shared floor map<br><b>${cb.NO_REPORT} of ${total} rooms still need reports</b></span></div></div>`,'dm-flow-wrap']);
      S.push(['net','Simulated internet loss · reporting uses local Wi-Fi.','dm-src']);
      const smokeRooms=state.before.zones.map((z,i)=>z.smoke===true?state.manifest.zones[i].name:null).filter(Boolean),peopleRooms=state.before.zones.map((z,i)=>z.inspection==='PERSON_INSIDE'?state.manifest.zones[i].name:null).filter(Boolean);
      S.push(['fire-facts',`<p><b>Smoke reported:</b> ${esc(smokeRooms.join(' · ')||'None recorded')}</p><p><b>Person reported inside:</b> ${esc(peopleRooms.join(' · ')||'None recorded')}</p>`,'dm-fire-facts']);
    } else if (ch === 'model') {
      S.push(['id','<b>Offline AI</b><span>Distil fine-tuned Qwen on this Mac</span>','ph-head']);
      S.push(['facts',`<div class="dm-fact-pair"><span>ROOM</span><b>${esc(room)}</b><span>PROPOSED STATUS</span><b>${esc(fact)}</b></div><p class="dm-src">Recorded report · a person still decides.</p>`,'dm-facts']);
    } else if (ch === 'blanket') {
      if(id==='blanket'){
        S.push(['id',`<b>${esc(ev.blanket.callsign)}</b><span>Another received report</span>`,'ph-head']);
        S.push(['blanket',`<div class="dm-fact-pair"><span>UNBOUND CLAIM</span><b>“${esc(ev.blanket.text)}”</b><span>APPROVED ROOM CHANGES</span><b>${ev.blanket.items}</b></div><p class="ph-wait">An exact room is required.</p>`,'dm-facts']);
      }else if(ev.photo){
        safeFill($('#dmPhTag'),tag('phone','VISITOR’S PHONE','photo and reply · same device'));
        S.push(['id',`<b>${esc(ev.photo.participant?.callsign||'SWEEP · Field radio')}</b><span>Photo received · ${ev.photo.stored_bytes} stored bytes</span>`,'ph-head']);
        S.push(['photo-title',`<p class="ph-k">${on('photoReply')?'Your photo delivered → reply received':on('photoSent')?'Photo received':'I do not know my room'}</p>`,'dm-photo-title']);
        S.push(['photo-scene',`<img class="dm-real-photo${on('photoReply')?' compact':''}" src="${esc(ev.photo.url)}" alt="Actual uploaded KALLE floor-plan photograph"><p class="dm-photo-label">Uploaded floor-plan photo · not a door photograph</p>`,'dm-photo-wrap']);
        S.push(['photo-action',on('photoReply')?`<div class="ph-ask"><p class="ph-k">Coordinator’s actual reply</p><p class="ph-q">${esc(ev.photo.reply)}</p></div>`:`<div class="ph-btn">${IC.phone}<span>${on('photoSent')?'Stored on the Mac':'Send this photo'}</span></div>`,'dm-photo-action']);
      }else S.push(['missing','Photo evidence unavailable.','dk-empty']);
    } else if (ch==='confirm' && ['reject','corrected'].includes(id)) {
      const r=ev.rejection;
      S.push(['id','<b>Read-back gate</b><span>Two distinct recorded reports</span>','ph-head']);
      S.push(['gate',`<div class="dm-fact-pair"><span>${id==='reject'?'REJECTED REPORT':'NEW CORRECTED REPORT'}</span><b>${id==='reject'?'No — correct it':'Review again'}</b><span>REPORT</span><small>${esc(String(id==='reject'?r?.report_id:ev.voice.report_id).slice(0,18))}</small></div><p class="ph-wait">${id==='reject'?`Apply refused · HTTP ${esc(String(r?.apply_http??'unavailable'))}`:'The rejected report remains blocked.'}</p>`,'dm-facts']);
    } else if (ch==='handoff' && !rx) {
      const g=ev.guidance;
      safeFill($('#dmPhTag'),tag('phone','VISITOR’S PHONE','approved-state guidance'));
      S.push(['id','<b>Where can I move right now?</b><span>Occupant view · room states only</span>','ph-head']);
      if(g){S.push(['guidance',`<div class="ph-ask"><p class="ph-k">${esc(g.status)} · revision ${esc(String(g.source_revision))}</p><p class="ph-q">${esc(g.headline)}</p></div><div class="dm-guidance-facts"><p><b>Locked</b> ${esc((g.locked_rooms||[]).join(' · ')||'None recorded')}</p><p><b>Smoke</b> ${esc((g.smoke_rooms||[]).join(' · ')||'None recorded')}</p></div><p class="dm-src">${esc(g.basis)}</p>`,'dm-guidance']);}
      else S.push(['missing','Guidance evidence unavailable.','dk-empty']);
    } else if (rx) {
      const vf = ev.signed.verify || {}, bab = (vf.zones || []).find((z) => z.name === room);
      S.push(['rxnet', `${IC.plane}<span>Airplane mode · no Wi-Fi · no signal</span>`, 'ph-net off']);
      if (!on('verified')) S.push(['rxcam', `<div class="vf${on('rxscan') ? ' scanning' : ''}">${on('rxscan') && ev.signed.payload ? qrSvg(ev.signed.payload, 'dm-vf-qr') : ''}<i class="scanline" aria-hidden="true"></i></div><p class="ph-st">${on('rxscan') ? 'Scanning the code on the coordinator’s monitor' : 'Camera ready'}</p>`, 'ph-cam']);
      else {
        S.push(['rxok', vf.ok ? `${IC.check}<span>Signed map verified</span>` : `<span>Signature check unavailable: ${esc(vf.detail || '')}</span>`, vf.ok ? 'rx-ok' : 'rx-bad']);
        S.push(['rxmini', miniMap(), 'rx-map']); const priority=(vf.zones||[]).find(z=>z.insp==='PERSON_INSIDE');
        if(priority)S.push(['rxpriority',`<button type="button" id="dmRxMakers" data-rx-room="${esc(priority.name)}" aria-expanded="${state.rxInspect===priority.name}"><b>${esc(priority.name)}</b><span>${IC.person}Person reported inside</span></button>`,'rx-room rx-priority']);
        if(bab)S.push(['rxroom',`<button type="button" id="dmRxBabylon" data-rx-room="${esc(bab.name)}" aria-expanded="${state.rxInspect===bab.name}">${roomRow()}</button>`,'rx-room']);
        const selected=(vf.zones||[]).find(z=>z.name===state.rxInspect);
        if(selected)S.push(['rxdetail',`<b>${esc(selected.name)}</b><p>${esc(selected.insp==='PERSON_INSIDE'?'Person reported inside':selected.insp==='UNCONFIRMED'?'Needs another check':selected.insp)} · Door ${selected.locked?'locked':'not reported locked'} · Smoke ${selected.smoke?'reported':'not reported'}</p><p>Approved revision ${esc(String(ev.signed.op_rev))}. These are reported facts, not a safety guarantee.</p><div><button type="button" id="dmRxClose">Close details</button><button type="button" id="dmRxResume">Resume film</button></div>`,'dm-rx-detail']);
      }
      S.push(['rxnote', 'Prepared receiver · stored trust key · signature and expiry checked. Simulated here with the phone’s own verification code.', 'dm-src']);
    } else if (!on('joined')) {
      S.push(['cam', `<div class="vf${on('scan') ? ' scanning' : ''}">${on('scan') ? entryQr : ''}<i class="scanline" aria-hidden="true"></i></div><p class="ph-st">${on('scan') ? 'Camera · reading the door QR' : 'Camera'}</p>`, 'ph-cam']);
    } else {
      const talking = on('press') && !on('sent'), offline = on('offline');
      S.push(['id', `<b>Radio to the coordinator</b><span>${esc(me)} · joined by the door QR</span>`, 'ph-head']);
      S.push(['net', offline ? `${IC.nonet}<span>Internet ✕ · Building Wi-Fi ●</span>` : `${IC.wifi}<span>Internet ● · Building Wi-Fi ●</span>`, `ph-net${offline ? ' off' : ''}`]);
      if (on('press')) S.push(['room', `Room <b>${esc(room)}</b><small>from the door label</small>`, 'ph-room']);
      if (!on('keep')) S.push(['ptt', `<div class="ph-hold${talking ? ' on' : ''}" id="dmHold">${IC.mic}<span>${talking ? 'Release to send' : 'Hold to talk'}</span></div>${on('press') ? `<canvas id="dmLvl" width="300" height="36"></canvas><p class="ph-st" id="dmPhSt">${on('sent') ? 'Sent to the coordinator’s Mac' : 'Mira is speaking'}</p><p class="ph-noise">Noisy radio channel — simulated for this film</p>` : ''}`, 'ph-ptt']);
      if (!on('press')) { S.push(['help', `${IC.sos}<span>Request help</span>`, 'ph-btn']); S.push(['guide', `${IC.compass}<span>Where can I move right now?</span>`, 'ph-btn']); }
      if (on('listen') && !on('ask')) S.push(['listen', `<p class="ph-k">${ev.mode?.no_ml?'Rehearsal script · no speech recognition':'Processed on this Mac · transcript replay'}</p>${wordsHtml()}`, 'ph-listen']);
      if (on('suggest') && !on('ask')) S.push(['got', `<p class="ph-k">SWEEP understood</p><p class="ph-got"><b>${esc(room)}</b> — ${esc(fact)}</p>`, 'ph-under']);
      if (on('ask')) {
        const yes = ev.readback && ev.readback.answer === 'yes';
        S.push(['ask', `<p class="ph-k">SWEEP asks back</p><p class="ph-q">${esc((ev.readback && ev.readback.text) || '')}</p>`, 'ph-ask']);
        if (on('buttons')) S.push(['yn', `<span class="yes${on('tap') && yes ? ' tapped' : ''}">Yes, correct</span><span class="no">No — correct it</span>`, 'ph-yn']);
        if (on('tick')) S.push(['conf', yes ? `${IC.check}<span>Confirmed by the speaker</span>` : '<span>No answer recorded</span>', 'ph-conf']);
        if (on('ready')) S.push(['wait', on('click') ? `Applied by the coordinator · ${esc(ev.approval.at)}` : 'Waiting for the coordinator', 'ph-wait']);
      }
      if (on('keep') && !on('ask')) S.push(['note', radioNote, 'dm-src']);
    }
    sync($('#dmPhone'), S);
    if(ch==='plan')wireWorkflow($('#dmPhone'));
    $('#dmPhone').querySelectorAll('[data-rx-room]').forEach(b=>{b.onclick=()=>{pause();state.rxInspect=b.dataset.rxRoom;state.rxReturn=b.id;phone('handoff',state.beat);$('#dmRxClose')?.focus();};});
    const rxClose=$('#dmRxClose'),rxResume=$('#dmRxResume');
    if(rxClose)rxClose.onclick=()=>{state.rxInspect=null;phone('handoff',state.beat);el.querySelector('#'+state.rxReturn)?.focus();};
    if(rxResume)rxResume.onclick=()=>{state.rxInspect=null;phone('handoff',state.beat);play();};
    if(['join','model','help','confirm'].includes(state.ch))$('#dmPhTag span').textContent='Internet ✕ · Building Wi-Fi ●';
  }
  const roomRow = () => `<b>${esc(room)}</b><span>${IC.lock}${esc(fact)}</span>`;
  function desk(ch, id) {
    const S = [], t = state.t, [nm, code] = room.split(/ (?=[A-Z]\.\d)/);
    if(id==='helper'||id==='guidance'&&state.ch==='help')S.push(['helper',`<p class="dk-k">Offline AI helper · actual response</p><h3>“How does it work offline?”</h3><p class="dm-helper-answer">${esc(state.helper?.answer||'The helper could not be reached for this recording.')}</p><p class="dm-src">${esc(state.helper?.source||'unavailable')} · read-only · revision ${esc(String(state.helper?.snapshot_op_rev??'—'))}</p>`,'dk-card dm-helper-card']);
    else if(ch==='overview') S.push(['overview',`<p class="dk-k">The coordinator’s shared picture</p><div class="dm-revision"><b>${cb.NO_REPORT}</b></div><h3>rooms still need a report</h3><p class="dk-b">${total} rooms on this floor.<br>Each approved report changes one shared picture.</p>`,'dk-card dm-montage-card']);
    else if(ch==='voice') S.push(['contrast',`<div class="dm-compare"><div><p class="dk-k">Illustrative keyword mistake</p><b class="dm-false-clear">“Clear” → false green</b><small>Not a measured base-model output.</small></div><div><p class="dk-k">Actual SWEEP proposal · map unchanged</p><b class="dm-correct-lock">${esc(fact)}</b><blockquote>“${esc(ev.proposal.quote)}”</blockquote></div></div><p class="dm-compare-note">Blind binding F1: ${dm?pct(dm.f1):'—'}% · base ${dm?pct(dm.base_f1):'—'}%.</p>`,'dk-card dm-compare-card']);
    else if(ch==='blanket'&&id==='blanket') S.push(['blanket',`<div class="dm-blanket-proof"><div><p class="dk-k">Actual report · ${esc(ev.blanket.callsign)}</p><h3>“${esc(ev.blanket.text)}”</h3><p class="dm-zero"><b>${ev.blanket.items}</b> room changes</p><p class="dk-b">No room named.<br>No room turns green.</p></div><div><p class="dk-k">Approved map stays unchanged</p>${miniMap(state.before)}<p class="dm-unchanged-count"><b>${cb.NO_REPORT}</b> of ${total} rooms still unreported</p><p class="dm-src">An exact room is required.</p></div></div>`,'dk-card dm-blanket-card']);
    else if(ch==='blanket'&&ev.photo) S.push(['photo',`<img class="dm-coordinator-photo" src="${esc(ev.photo.url)}" alt="Actual incoming photo attachment on the coordinator’s Mac"><div><p class="dk-k">Coordinator’s inbox · ${esc(ev.photo.participant?.callsign||'visitor')}</p><div class="dm-photo-receipt"><b>Photo received · ${esc(ev.photo.room.name)}</b><span>✓ ${ev.photo.stored_bytes} bytes stored · report ${esc(String(ev.photo.report_id).slice(0,8))}</span></div><p class="dk-b">${esc(ev.photo.reply)}</p><p class="dm-src">Human assignment · reply to the same phone. ${esc(ev.photo.source_label)}</p></div>`,'dk-card dm-montage-card dm-photo-inspector']);
    else if(ch==='confirm'&&!on('ready')){
      const r=ev.rejection;
      S.push(['gate',`<div><p class="dk-k">Earlier report rejected · map unchanged</p><blockquote>“${esc(r?.readback||'')}”</blockquote><p class="dk-b">Apply blocked · HTTP ${esc(String(r?.apply_http??'—'))}<br>Revision ${esc(String(r?.op_before??'—'))} → ${esc(String(r?.op_after??'—'))}</p></div><div class="dm-new-report"><b>New corrected report → Mira’s phone</b><p>“${esc(ev.proposal.quote)}”</p><span>${on('tap')?'Mira confirmed. Coordinator may review.':'Waiting for Mira’s answer.'}</span><p class="dm-src">Different report. The rejection stays blocked.</p></div>`,'dk-card dm-gate-card']);
    }
    else if(id==='journal') S.push(['journal', `<p class="dk-k">Lock 3 · coordinator Apply → local journal</p><div class="dm-revision">rev <b>${esc(ev.approval.op_after)}</b></div><h3>${esc(nm)}</h3><p class="dk-b">${esc(fact)}</p><p class="dk-s">Coordinator Apply · ${esc(ev.approval.at)}</p><blockquote>${esc(ev.proposal.quote || tr)}</blockquote>`, 'dk-card dm-journal-card']);
    else if(ch==='confirm'&&on('ready'))S.push(['approval',`<div><p class="dk-k">Mira’s confirmed report · ${esc(room)}</p><blockquote>“${esc(ev.proposal.quote)}”</blockquote><p class="dk-sug">${esc(fact)}</p><p class="ph-conf">${IC.check}Confirmed by the speaker</p></div><div class="apply-row"><button type="button" class="dm-apply fake${on('click')?' done':on('hover')?' hot':''}" id="dmApply" tabindex="-1">Apply to map</button><i class="dm-pointer" id="dmPtr" aria-hidden="true"></i><span class="actor">Recorded coordinator action</span>${on('click')?`<p class="dm-src">Applied · revision ${ev.approval.op_after}</p>`:''}</div>`,'dk-card dm-approval-inspector']);
    else if(ch==='model') S.push(['model',`<p class="dk-k">Source → proposed facts</p><h3>${esc(room)}</h3><p class="dk-b">${esc(ev.proposal.quote||tr)}</p><p class="dk-s">${esc(fact)}</p><p class="dm-src">AI proposes. The coordinator applies.</p>`,'dk-card dm-montage-card']);
    else if (ch === 'photo') S.push(['photo', `<p class="dk-k">Coordinator · feature preview</p><h3>${on('photoReply') ? 'Reply sent.' : on('photoSent') ? 'Photo received.' : 'Find the right room.'}</h3><p class="dk-b">${on('photoReply') ? 'The phone displays the coordinator’s answer.' : on('photoSent') ? 'Review the image. Confirm the room.' : 'A picture adds context to an uncertain report.'}</p>`, 'dk-card dm-montage-card']);
    else if (ch === 'journal') S.push(['journal', `<p class="dk-k">Applied journal</p><div class="dm-revision">rev <b>${esc(ev.approval.op_after)}</b></div><h3>${esc(nm)}</h3><p class="dk-b">${esc(fact)}</p><p class="dk-s">Coordinator Apply · ${esc(ev.approval.at)}</p><blockquote>${esc(ev.proposal.quote || tr)}</blockquote>`, 'dk-card dm-journal-card']);
    else if (!on('listen')) S.push(['empty', '<p class="dk-k">Report inbox</p><p class="dk-empty">No reports yet.</p>', 'dk-card']);
    else if (on('rescuer')) {
      if (on('sign') && !on('evidence')) S.push(['qr', `<p class="dk-k">Full-floor QR</p>${ev.signed.payload ? qrSvg(ev.signed.payload, 'dm-qr-svg') : ''}<p class="dk-s">All ${total} rooms · map version ${esc(String(ev.signed.op_rev))}<br>ggwave carries a compact sector, not all room names.</p>`, 'dk-qr']);
      S.push(['room', roomRow(), 'rx-room']);
    } else {
      S.push(['rep', `<p class="dk-k">${on('sent') ? 'Voice report' : 'Receiving voice…'} · ${esc(ev.voice.callsign)}</p><h3>${esc(nm)} <small>${esc(code || '')}</small></h3>${wordsHtml('dk-q')}`, 'dk-card']);
      if (on('suggest')) S.push(['sug', `<p class="dk-k">SWEEP suggests</p><p class="dk-sug">Not checked → <b>${esc(fact)}</b></p>`, 'dk-card dk-sugc']);
      if (on('blanket') && !on('ask')) S.push(['bravo', `<p class="dk-k">Another report · ${esc(ev.blanket.callsign || 'Bravo')}</p><p class="dk-b">“${esc(ev.blanket.text || '')}” — no room named, ${ev.blanket.items} room changes</p>`, 'dk-card dk-bravo']);
      if (on('tick')) S.push(['conf', `${IC.check}<span>Confirmed by the speaker</span>`, 'ph-conf']);
      else if (on('ask')) S.push(['asking', 'Asking the speaker…', 'dk-wait']);
      else if (on('wait')) S.push(['wait', 'Waiting for the coordinator — the map has not changed', 'dk-wait']);
      if (on('ready')) S.push(['apply', `<button type="button" class="dm-apply fake${on('click') ? ' done' : on('hover') ? ' hot' : ''}${t >= CLICK_AT && t < CLICK_AT + 350 ? ' pressed' : ''}" id="dmApply" tabindex="-1">Apply to map</button><i class="dm-pointer" id="dmPtr" aria-hidden="true"></i><span class="actor">Recorded coordinator action</span>`, 'apply-row']);
      if (on('receipt')) S.push(['ok', `${IC.check}<span>Applied by the coordinator · ${esc(ev.approval.at)}</span>`, 'dk-ok']);
    }
    if(ch==='voice')S.push(['bravo-proof',`<b>${esc(ev.blanket.callsign)}: “${esc(ev.blanket.text)}”</b><span>No room named → ${ev.blanket.items} room changes. An exact room is required.</span>`,'dm-bravo-proof']);
    sync($('#dmDesk'), S);
  }
  const FIN = ['summary', 'phone', 'model', 'how', 'partners', 'evidence'], FIN_NAME = { summary: 'Summary', phone: 'On the phone', model: 'The model', how: 'How it works', partners: 'Powered by', evidence: 'Audit' }, FIN_MS = 7000;
  const compHtml = () => (state.compliance ? `<ul class="cp">${state.compliance.map((r) => `<li><span>${esc(r.law)}</span><em>${r.chips.map((c) => `<i class="vs vs-${c === 'Verified' ? 'ok' : c === 'Failed' ? 'fail' : 'nr'}">${esc(c)}</i>`).join('')}</em></li>`).join('')}</ul>` : '<p class="dk-empty">The report list of this incident could not be read — open the compliance report.</p>');
  const TILES = [['Voice reports', 'Hold the button, say the room, let go.'], ['It asks back', 'Unsure? It reads back and waits for a yes.'], ['Human Apply only', 'The map changes only when a person says so.'], ['Live map of unchecked rooms', 'Every room nobody checked stays visible.'],
    ['“Where can I move right now?”', 'Visitors scan the same QR and ask.'], ['Signed offline handoff', 'A rescuer’s phone checks the map itself.'], ['Audit-ready record', 'Every report and decision is written down.']];
  function finPanel(k) {
    if (k === 'summary') return `<div class="dm-summary-layout"><div id="dmSummaryMap">${state.floorSheet?`<img src="${esc(state.floorSheet.url)}" alt="Actual KALLE floor map after the drill">`:miniMap()}<p>${esc(room)} · locked<br>${ca.NO_REPORT} rooms still need reports</p></div><div><p class="end-k">The same report, all the way to a decision</p><p class="end-line">Explore SWEEP.</p>${processFlow([ev.proposal.quote,'Reporter confirmed the read-back',`Applied revision ${ev.approval.op_after}`,`${room}: locked`])}<p class="fin-p">Try a report on your phone or inspect the actual drill evidence.</p></div></div><div id="dmTryOut"></div>`;
    if (k === 'phone') return phoneExplorer();
    if (k === 'model') return `<p class="end-k">The fine-tuned model</p><p class="fin-h">A small model, tuned for this one job.</p><p class="fin-p">${esc(distilStory)}</p>${bars(true)}${dm ? `<p class="fin-s">Binding F1 on ${esc(dm.set || 'the blind set')} · ${esc(String(dm.episodes ?? '—'))} episodes · measured ${esc(String(dm.run || '').slice(0, 10))}</p>` : ''}`;
    if (k === 'how') return howPanel();
    if (k === 'partners') return `<p class="end-k">Powered by</p><ul class="end-p">${RAIL.map((x) => `<li class="${P[x].on ? 'on' : 'off'}"><b>${esc(P[x].name)}</b><em>${esc(P[x].on ? P[x].when : P[x].off)}</em><span>${esc(P[x].line(x === 'distil' ? 'voice' : ''))}</span></li>`).join('')}</ul>`;
    return `<p class="end-k">Ready for the audit · this demo incident</p>${compHtml()}<p class="cp-n">Technical evidence, not a legal certificate.</p>`;
  }
  // The architecture map: four clickable nodes; a node shows its upstream / downstream links and figures of THIS recorded drill (nothing typed in).
  const FLOW = [['phone', 'phone', 'Phone', 'door QR, voice'], ['mac', 'monitor', 'Mac in the building', 'speech to text → fine-tuned model → read-back voice → coordinator’s Apply → journal'], ['signed', 'lock', 'Signed map', 'one code on the monitor'], ['rescuer', 'plane', 'Rescuer’s phone', 'checks it with no signal']];
  function flowFacts(k) {
    const f = [], add = (val, label) => { if (val != null && val !== '') f.push([String(val), label]); }, vf = ev.signed.verify || {}, rj = ev.rejection || {}, lat = Number(ev.voice.latency_s);
    if (k === 'phone') {
      add(me, 'identity from the entrance QR'); if (v) add(`${v.dur.toFixed(1)} s`, 'recorded voice report'); if (ev.photo) add(`${Math.max(1, Math.round(ev.photo.stored_bytes / 1024))} KB`, 'room photo stored as JPEG');
      if (ev.readback && ev.readback.answer) add(ev.readback.answer === 'yes' ? 'Yes' : ev.readback.answer, 'speaker’s read-back answer');
      return ['Any phone on the building Wi-Fi. No app, no account.', f];
    }
    if (k === 'mac') {
      if (Number.isFinite(lat) && lat > 0) add(`${lat.toFixed(2)} s`, `${/whisper/i.test(ev.voice.engine || '') ? 'local Whisper' : 'local'} transcript latency`);
      if (dm) add(`${pct(dm.f1)}%`, `Distil binding F1 · ${pct(dm.base_f1)}% untuned`);
      if (rj.apply_http != null) add(`HTTP ${rj.apply_http}`, 'rejected read-back stays locked');
      add(`rev ${ev.approval.op_before} → ${ev.approval.op_after}`, chOn ? 'ClickHouse chDB journal' : 'local journal');
      if (Number.isInteger(calls)) add(calls, 'cloud AI calls during incidents');
      return ['Speech, model, read-back, human Apply and journal run on this Mac.', f];
    }
    if (k === 'signed') {
      add(vf.ok ? 'Ed25519 ✓' : 'Not verified', 'signature check'); add(`rev ${ev.signed.op_rev}`, 'approved snapshot'); add(total, 'rooms in one code');
      if (ev.signed.payload) add(ev.signed.payload.length, 'characters in the QR payload');
      return ['Integrity of the approved map. A signature does not prove safety.', f];
    }
    add(vf.ok ? 'Verify OK' : 'Not verified', 'with no Wi-Fi and no signal'); add((vf.zones || []).length, 'rooms with a reported state');
    if (state.floorSheet) add(state.floorSheet.sha256.slice(0, 12), 'floor-sheet SHA-256'); if (state.auditMatrix) add(state.auditMatrix.length, 'audit rows from this incident');
    return ['A prepared phone checks the map itself; the safety lead gets the record.', f];
  }
  function howPanel() {
    const sel = FLOW.findIndex((n) => n[0] === state.flowNode), name = (i) => FLOW[i][2];
    const nodes = FLOW.map(([key, ic, title, sub], i) => `<li data-flow-node="${key}" class="${sel < 0 ? '' : i === sel ? 'sel' : i < sel ? 'up' : 'down'}"><button type="button" class="flow-btn" aria-pressed="${i === sel}" aria-controls="dmFlowDetail">${IC[ic]}<b>${esc(title)}</b><span>${esc(sub)}</span></button></li>`).join('');
    let detail = '';
    if (sel >= 0) {
      const [note, facts] = flowFacts(FLOW[sel][0]), up = FLOW.slice(0, sel).map((n) => n[2]).join(' → '), down = FLOW.slice(sel + 1).map((n) => n[2]).join(' → ');
      detail = `<div class="flow-detail" id="dmFlowDetail" role="region" aria-label="${esc(name(sel))} · figures from this recorded drill"><p class="fd-k">${esc(name(sel))} · this recorded drill</p>
        <ul class="fd-facts">${facts.map(([a, b]) => `<li><b>${esc(a)}</b><span>${esc(b)}</span></li>`).join('')}</ul>
        <p class="fd-links">${up ? `<span class="fd-up">Receives from: ${esc(up)}</span>` : '<span class="fd-up">Starts the chain</span>'}${down ? `<span class="fd-down">Sends to: ${esc(down)}</span>` : '<span class="fd-down">End of the chain</span>'}</p>
        <p class="fd-n">${esc(note)}</p><button type="button" class="flow-close" id="dmFlowClose">Show all features</button></div>`;
    }
    return `<p class="end-k">How SWEEP works · select a step</p><ol class="flow${sel >= 0 ? ' has-sel' : ''}" id="dmFlow">${nodes}</ol>
      ${detail || `<ul class="tiles">${TILES.map(([a, b]) => `<li><b>${esc(a)}</b><span>${esc(b)}</span></li>`).join('')}</ul>`}`;
  }
  // A deliberately labelled, local walkthrough. These buttons illustrate existing phone workflows;
  // they never request the camera/microphone or create a report. The live QR remains a separate action.
  const PHONE_FEATURES = {
    voice: { label: 'Voice & read-back', title: 'Say it. Check it. Then approve.', before: 'Hold to talk · release to send', after: 'Read-back: “Door locked. Correct?”', action: 'Preview the read-back', result: 'The speaker can confirm or reject. Only the coordinator’s Apply updates the map.', detail: 'Speech is processed on the Mac. The source quote stays beside the proposed change.', icon: 'mic' },
    photo: { label: 'Send a room photo', title: 'Lost? Show the coordinator.', before: '“I don’t know which room I’m in.”', after: 'Photo sent to the coordinator', action: 'Preview sending a photo', result: 'The coordinator reviews the picture and confirms the room. The photo does not change a room status.', detail: 'When the room is unclear, the phone offers a photo upload. It resizes the image and removes embedded metadata.', icon: 'door' },
    reply: { label: 'Coordinator reply', title: 'A reply reaches the same phone.', before: 'Waiting for the coordinator…', after: 'Coordinator: room confirmed', action: 'Preview a coordinator reply', result: 'The phone shows the decision and can read the message aloud. The reply stays attached to this report.', detail: 'Clarification, room confirmation and applied decisions return to the reporting phone.', icon: 'phone' },
    help: { label: 'Request help', title: 'Raise a signal without a speech.', before: 'Request help', after: 'Help signal sent to the coordinator', action: 'Preview a help signal', result: 'The coordinator sees the request. This does not call or notify emergency services.', detail: 'One-tap help and room signals are separate from an approved map update.', icon: 'sos' },
    move: { label: 'Where can I move?', title: 'Guidance with a stated basis.', before: 'Choose your room', after: 'Guidance uses the approved revision', action: 'Preview the guidance check', result: 'Known smoke and locked doors constrain guidance. If no usable path is established, ask the coordinator.', detail: 'The phone displays the revision, known hazards and uncertainty. It does not certify a safe escape route.', icon: 'compass' },
    offline: { label: 'Connection lost', title: 'A saved draft is not a sent report.', before: 'Not sent · draft kept on this phone', after: 'Retry when the connection returns', action: 'Preview the retry state', result: 'The phone keeps the report for retry. “Received” appears only after the Mac acknowledges it.', detail: 'Local Wi-Fi is needed for reporting. The signed responder map is the separate fully offline handoff.', icon: 'nonet' },
  };
  function phoneExplorer() {
    const key = state.phoneFeature || 'photo', f = PHONE_FEATURES[key], advanced = !!state.phoneAdvanced;
    return `<div class="phone-explorer"><div class="phone-explorer-copy"><p class="end-k">Interactive phone walkthrough</p><h3 class="fin-h">${esc(f.title)}</h3>
      <div class="phone-feature-tabs" aria-label="Phone features">${Object.entries(PHONE_FEATURES).map(([id, x]) => `<button type="button" data-phone-feature="${id}" aria-pressed="${id === key}">${esc(x.label)}</button>`).join('')}</div>
      <p class="phone-feature-detail">${esc(advanced ? f.result : f.detail)}</p><p class="phone-prototype-note">Illustration of implemented workflows. No photo, voice or help request is sent from this preview.</p></div>
      <div class="phone-prototype" data-feature="${esc(key)}" data-advanced="${advanced}" aria-label="Interactive iPhone prototype"><div class="phone-prototype-top"><b>SWEEP</b><span>Preview</span></div>
        <p class="phone-prototype-caption">${esc(f.label)}</p><div class="phone-prototype-screen"><span class="phone-ic" aria-hidden="true">${IC[f.icon]}</span><strong>${esc(advanced ? f.after : f.before)}</strong>
        ${key === 'photo' ? `<div class="phone-photo-example" aria-label="Illustrated room photo"><span>ROOM PHOTO</span><b>Door · A.1</b><small>Illustration, not a captured image</small><i class="phone-upload" aria-hidden="true"></i></div>` : ''}${key === 'move' ? `<div class="phone-hazard" aria-hidden="true">${IC.shield}</div>` : ''}</div>
        <button type="button" id="dmPhoneAction" class="dm-go">${esc(advanced ? 'Reset preview' : f.action)}</button></div></div>`;
  }
  function endCard(id) {
    el.dataset.finished=String(state.t>=DUR);
    const box = $('#dmEnd'); box.hidden = !on('evidence') && !['audit','security'].includes(state.ch); if (box.hidden) { state.fin = null; return; }
    if(state.ch==='audit'&&state.t<DUR){
      el.dataset.finale='record';
      const names=['ArbSchG §10 · ArbStättV §4 · ASR A2.3','EU AI Act · Articles 12, 14, 15','NIS2 · Article 21','GDPR · Articles 25, 32','DORA · Article 11'];
      const receiptTime=aik.scanned_at_unix?new Date(aik.scanned_at_unix*1000).toISOString().replace('T',' ').replace('.000Z',' UTC'):aik.scanned_at||'not supplied';
      const detail=state.auditInspect?`<div id="dmAuditDetail" class="dm-audit-detail"><b>Coordinator decision · revision ${ev.approval.op_after}</b><blockquote>“${esc(ev.proposal.quote)}”</blockquote><p>${esc(room)}: ${esc(fact)} · applied ${esc(ev.approval.at)}.</p><p>Still needs an observer: who reached the assembly point. A room report does not prove this.</p><a href="${esc(evidenceUrl('compliance'))}" target="_blank" rel="noopener">Open this incident’s evidence</a><div><button type="button" id="dmAuditClose">Close details</button><button type="button" id="dmAuditResume">Resume film</button></div></div>`:state.floorSheet?`<img src="${esc(state.floorSheet.url)}" alt="Actual SVG floor sheet for this incident">`:'<p>Floor export unavailable.</p>';
      const laws=state.auditMatrix?state.auditMatrix.map((r,i)=>`<div><strong title="${esc(r.law)}">${esc(names[i]||r.law)}</strong><span>${r.chips.map(c=>`<i class="vs ${esc(c.kind)}">${esc(c.text)}</i>`).join('')}${i===0&&!r.chips.some(c=>/needs observer/i.test(c.text))?'<i class="vs vs-observer">Needs observer</i>':''}</span></div>`).join(''):'<p>Open the evidence report for the current matrix.</p>';
      const software=`<details id="dmSoftwareSecurity" class="dm-audit-receipt"${state.securityOpen?' open':''}><summary>Software security · Aikido historical code scan</summary><div id="dmSecurityReceipt"><p><b>${esc(String(aik.open_issues??'—'))} open issue groups</b> · ${esc(receiptTime)}</p><p>Commit <code>${esc(String(aik.scanned_sha||aik.commit||'not supplied'))}</code> · that software revision only; not rescanned tonight.</p><p>This scan does not certify legal compliance, the drill record or building safety.</p><div><button type="button" id="dmSecurityClose">Close details</button><button type="button" id="dmSecurityResume">Resume film</button></div></div></details>`;
      const body=`<div class="dm-audit-split"><section class="dm-audit-floor${id==='floorSheet'?' emphasis':''}"><p class="end-k">Floor map · revision ${ev.approval.op_after}</p>${detail}${state.floorSheet?`<code>SVG SHA-256 ${esc(state.floorSheet.sha256.slice(0,16))}</code>`:''}<p>The signed JSON handoff is a separate artifact.</p>${state.auditInspect?'':'<button type="button" id="dmAuditInspect">Inspect the evidence</button>'}</section><section class="dm-audit-controls${id==='compliance'?' emphasis':''}"><p class="end-k">The safety lead gets a drill record</p><h3>What the log proves</h3><div class="dm-compact-laws">${laws}</div><p class="dm-observer-note">An observer still confirms who reached the assembly point.</p></section>${software}${id==='end'?'<div class="dm-final-invite"><span>Explore the recorded decision.</span><button type="button" id="dmRunDrill" class="dm-go">Run a drill on your phone</button></div>':''}</div>`;
      sync(box,[[id,body,'fin-panel']]);
      const security=box.querySelector('#dmSoftwareSecurity');
      security.querySelector('summary').onclick = event => {
        event.preventDefault();
        state.securityOpen = !security.open;
        if (state.securityOpen) pause();
        security.open = state.securityOpen;
      };
      box.querySelector('#dmSecurityClose').onclick=()=>{state.securityOpen=false;security.open=false;security.querySelector('summary').focus();};
      box.querySelector('#dmSecurityResume').onclick=()=>{state.securityOpen=false;security.open=false;play();};
      const inspect=box.querySelector('#dmAuditInspect'),close=box.querySelector('#dmAuditClose'),resume=box.querySelector('#dmAuditResume');
      if(inspect)inspect.onclick=()=>{pause();state.auditInspect=true;endCard(state.beat);$('#dmAuditClose')?.focus();};
      if(close)close.onclick=()=>{state.auditInspect=false;endCard(state.beat);$('#dmAuditInspect')?.focus();};
      if(resume)resume.onclick=()=>{state.auditInspect=false;endCard(state.beat);play();};
      const run=box.querySelector('#dmRunDrill');if(run)run.onclick=()=>{pause();state.t=DUR;endCard('end');tryRadio();};
      return;
    }
    const k = id === 'evidence' ? 'evidence' : (state.fin || 'summary'); state.fin = id === 'evidence' ? null : k; el.dataset.finale = k;
    sync(box, [['p-' + k + (id === 'evidence' ? '-beat' : ''), finPanel(k), 'fin-panel'],
      id === 'end' ? ['nav', FIN.map((x) => `<button type="button" class="fin-dot${x === k ? ' on' : ''}" data-fin="${x}">${esc(FIN_NAME[x])}</button>`).join(''), 'fin-nav'] : null,
      ['acts', `<button type="button" id="dmTry" class="dm-go">Try it on your phone — scan the QR</button><button type="button" id="dmPhoneExplore" class="dm-alt">Explore phone features</button><button type="button" id="dmExplore" class="dm-alt" data-open="">Explore the evidence</button><button type="button" id="dmBack" class="dm-alt">Back to my incident</button>`, 'dm-acts']]);
    box.querySelectorAll('[data-open]').forEach((b) => { b.onclick = () => { pause(); state.finAuto = false; window.open(evidenceUrl(b.dataset.open), '_blank', 'noopener'); }; });
    box.querySelectorAll('[data-fin]').forEach((b) => { b.onclick = () => { state.finAuto = false; state.fin = b.dataset.fin; endCard('end'); }; });
    box.querySelector('#dmPhoneExplore').onclick = () => { state.finAuto = false; state.fin = 'phone'; endCard('end'); };
    function wirePhone() {
      box.querySelectorAll('[data-phone-feature]').forEach((b) => { b.onclick = () => { state.finAuto = false; state.phoneFeature = b.dataset.phoneFeature; state.phoneAdvanced = false; safeFill(box.querySelector('.fin-panel'), phoneExplorer()); wirePhone(); }; });
      const action = box.querySelector('#dmPhoneAction'); if (action) action.onclick = () => { state.phoneAdvanced = !state.phoneAdvanced; safeFill(box.querySelector('.fin-panel'), phoneExplorer()); wirePhone(); };
    }
    wirePhone();
    function wireFlow(focusKey) {
      const refill = (k) => { state.finAuto = false; safeFill(box.querySelector('.fin-panel'), howPanel()); wireFlow(k); };
      box.querySelectorAll('[data-flow-node] .flow-btn').forEach((b) => { b.onclick = () => { const k = b.closest('[data-flow-node]').dataset.flowNode; state.flowNode = state.flowNode === k ? null : k; refill(k); }; });
      const close = box.querySelector('#dmFlowClose'); if (close) close.onclick = () => { const k = state.flowNode; state.flowNode = null; refill(k); };
      if (focusKey && FLOW.some((n) => n[0] === focusKey)) box.querySelector(`[data-flow-node="${focusKey}"] .flow-btn`)?.focus();
    }
    wireFlow();
    box.querySelector('#dmBack').onclick = exit; box.querySelector('#dmTry').onclick = () => { state.finAuto = false; state.fin = 'summary'; endCard('end'); tryRadio(); };
  }
  function finale(now) {                                          // after the 60 seconds: the finished map keeps turning and the closing sections follow one another, once
    if (state.destroyed || state.playing || state.t < DUR) return;
    camera(DUR); labels();
    if (state.finAuto) { const i = Math.min(FIN.length, Math.floor((now - state.endedAt) / FIN_MS) + 1), k = i >= FIN.length ? 'summary' : FIN[i]; if (i >= FIN.length) state.finAuto = false; if (k !== state.fin) { state.fin = k; endCard('end'); } }
    state.raf = requestAnimationFrame(finale);
  }
  async function tryRadio() {
    pause();
    try {
      const tok = await ctx.api('/api/demo/radio-link', { method: 'POST', body: JSON.stringify({ session_uuid: ev.session_uuid }), ...sig });
      const su = await ctx.api('/api/setup', sig).catch(() => ({}));
      if (state.destroyed || !$('#dmTryOut')) return;
      const base = (su.receiver_url || '').replace(/\/receive$/, ''), url = base ? `${base}/ptt#t=${tok.token}` : null;
      safeFill($('#dmTryOut'), su.problem ? `<p class="warn">Phones cannot connect yet. ${esc(su.action || '')}</p>` : '');
      safeAppend($('#dmTryOut'), url ? `${qrSvg(url, 'dm-try-qr')}<p>Scan with the iPhone Camera on this Wi-Fi. This link belongs to the demo incident only and expires in 30 minutes.</p>` : '<p>No phone address on this network.</p>');
    } catch (e) { if (!state.destroyed && $('#dmTryOut')) $('#dmTryOut').textContent = e.message; }
  }
  function paint(ch, id) {                                        // everything that changes on a beat
    el.dataset.ch = ch; el.dataset.beat = id;
    el.dataset.focus = ch==='plan'||ch==='join'?'building':ch==='model'?'review':ch==='help'?(id==='guidance'?'review':'photo'):ch==='confirm'?(on('ready')?'mac':'review'):ch==='handoff'?'handoff':'record';
    el.querySelectorAll('.dm-chp').forEach((b) => { const cur = b.dataset.ch === ch; b.classList.toggle('on', cur); b.classList.toggle('past', Number(b.dataset.at) < CH.find((c) => c[0] === ch)[1]); if (cur) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
    const visual = ({plan:'plan',join:'overview',model:'voice',help:'blanket',confirm:'confirm',handoff:'handoff',audit:'evidence'})[ch];
    head(id, ch); powered(visual, id); counts(); paintMap(); phone(visual, id); desk(visual, id); endCard(id);
    state.flow = flowSpec(ch, id); el.dataset.flow = state.flow ? state.flow.key : ''; conduit(); $('#dmVisitor').classList.toggle('on', on('visitor')); $('#dmEntry').classList.toggle('scan', on('scan') && !on('joined')); $('#dmEntry').classList.toggle('joined', on('joined'));
    const link = $('#dmLink'); link.hidden = !(on('works') && !on('press'));
    if (!link.hidden && link.dataset.k !== id) { link.dataset.k = id; safeFill(link, `<p class="lk-row">${IC.phone}<span>Mira’s phone</span><i class="lk-dots" aria-hidden="true"></i>${IC.monitor}<span>Coordinator’s Mac</span></p><p class="lk-s">the building’s own Wi-Fi</p>${on('local') ? `<p class="lk-b${local0 && !bridge ? ' ok' : ''}">${esc(egressTag)}</p>` : ''}`); }
    if (id === 'click') click();
  }
  function caption(html) { if (state.capHtml === html) return; state.capHtml = html; safeFill($('#dmCap'), html); }
  function render(t) {
    $('#dmBar').style.width = `${(t / DUR) * 100}%`;
    const [ch, , id] = beatAt(t);
    if (id !== state.beat || ch !== state.ch) { state.t = t; state.ch = ch; state.beat = id; paint(ch, id); }
    // captions = the sentence being spoken, nothing else
    const vv = state.audio.voice, vEnd = VOICE_AT + VD;
    const said = Object.entries(state.narrationScript || SAY).map(([k, s]) => ({ k, at: s[0], text: s[2], a: state.audio['say-' + k] })).concat(ev.readback && ev.readback.text ? [{ k: 'readback', at: READBACK_AT, text: ev.readback.text, a: state.audio['say-readback'] }] : [])
      .find((s) => t >= s.at && t < s.at + (s.a ? s.a.dur * 1000 : words(s.text).length * 400) + 700);
    if (t >= VOICE_AT && t < vEnd + 900) { const k = Math.max(0, Math.min(W.length, Math.ceil(((t - VOICE_AT) / VD) * W.length))); caption(`<span class="says-who">Mira${vv ? '' : ' · recorded words'}</span> “${esc(W.slice(0, k).map((w) => w.w).join(' '))}”`); }
    else caption(said ? esc(said.text) : '');
    const fade = 1; // the new cut starts at the action; the old entrance exposition is not shown
    const en = $('#dmEntry'); en.style.opacity = String(1 - fade); en.style.visibility = fade >= 1 ? 'hidden' : ''; en.style.pointerEvents = 'none';
    camera(t); labels(); markWords(t);
    if (ch === 'plan') graphStep(t);
    if (ch === 'model') level(t);
    if (ch === 'confirm') pointer(t);
  }
  function graphStep(t) {                                         // the cycle graph follows the clock: every node, edge and partner has its moment
    const g = $('#dmPhone .dm-gx'); if (!g) return; const all = [...g.querySelectorAll('[data-at]')], n = all.filter((x) => t >= Number(x.dataset.at)).length;
    if (state.gxEl === g && state.gxN === n) return; state.gxEl = g; state.gxN = n; g.dataset.live = '1';
    let cur = null; all.forEach((x) => { const lit = t >= Number(x.dataset.at); x.classList.toggle('on', lit); x.classList.remove('cur'); if (lit && x.classList.contains('gx-n')) cur = x; });
    if (cur && n < all.length) cur.classList.add('cur');
  }
  function level(t) {                                             // live meter: the playing clip's AnalyserNode when it is audible, its recorded envelope otherwise
    const c = el.querySelector('#dmLvl'); if (!c) return; const g = c.getContext('2d'), cue = state.audio.voice, p = state.peaks || [];
    const pos = (t - VOICE_AT) / VD, rec = pos >= 0 && pos < 1; let lv = rec && p.length ? p[Math.min(p.length - 1, Math.floor(pos * p.length))] : 0, src = p.length ? 'envelope' : 'none';
    if (rec && state.an && cue && state.active === cue && !state.muted && state.ac && state.ac.state === 'running') {
      const buf = state.anBuf || (state.anBuf = new Uint8Array(state.an.fftSize)); state.an.getByteTimeDomainData(buf);
      let s = 0; for (let i = 0; i < buf.length; i++) { const x = (buf[i] - 128) / 128; s += x * x; } const rms = Math.sqrt(s / buf.length);
      if (rms > 0.002) { lv = Math.min(1, rms * 4.5); src = 'analyser'; }
    }
    state.meter = { src, level: +lv.toFixed(3) };
    g.clearRect(0, 0, c.width, c.height); g.fillStyle = rec ? '#b8c3d0' : 'rgba(245,245,247,.3)';
    for (let i = 0; i < 60; i++) { const k = Math.floor((pos - (60 - i) / 300) * p.length); const pv = i === 59 ? lv : k >= 0 && k < p.length ? p[k] : 0; const h = Math.max(2, pv * c.height); g.fillRect(i * 5, (c.height - h) / 2, 3, h); }
  }
  function pointer(t) {
    const p = el.querySelector('#dmPtr'), btn = el.querySelector('#dmApply'); if (!p || !btn) return;
    const k = Math.max(0, Math.min(1, (t - 33700) / 700)), e = k * k * (3 - 2 * k);
    p.style.transform = reduced() ? 'translate(0,0)' : `translate(${(1 - e) * 110}px, ${(1 - e) * 70}px)`;
    btn.classList.toggle('pressed', t >= CLICK_AT && t < CLICK_AT + 350);
  }
  function labels() {                                             // a few room names follow the camera; none may sit under the counters
    const sc = state.scene, box = $('#dmLabels'); if (!sc || !box) return;
    const now = state.painted === 'after' ? state.after : state.before, br = box.getBoundingClientRect(), cr = $('#dmCounts').getBoundingClientRect(), placed = [];
    const close = state.pose && state.pose.zoom > (state.cam ? state.cam.wide.zoom * 1.7 : 9);
    box.querySelectorAll('.dl').forEach((d) => {
      const s = Number(d.dataset.slot), a = sc.anchor(s), zz = now.zones[s] || {}; let show = !!(a && a.vis) && (s === slot || !close);
      const x = a ? a.x : 0, y = a ? a.y : 0, w = d.offsetWidth || 90, h = d.offsetHeight || 34, r = { l: x - w / 2, r: x + w / 2, t: y - h * 1.1, b: y - h * 0.1 };
      if (show && (r.l < 8 || r.r > br.width - 8 || r.t < 8 || r.b > br.height - 8)) show = false;
      if (show && r.l < cr.right - br.left + 10 && r.t < cr.bottom - br.top + 10) show = false;
      if (show && placed.some((q) => r.l < q.r + 6 && r.r > q.l - 6 && r.t < q.b + 4 && r.b > q.t - 4)) show = false;
      d.hidden = !show; if (!show) return; placed.push(r);
      d.style.left = `${x.toFixed(1)}px`; d.style.top = `${y.toFixed(1)}px`;
      d.className = `dl ${zz.inspection === 'PERSON_INSIDE' ? 'p' : zz.inspection === 'UNCONFIRMED' ? 'r' : zz.inspection === 'REPORTED_CLEAR' ? 'c' : ''}${s === slot && state.painted === 'proposal' ? ' prop' : ''}${s === slot && state.flow && state.flow.key === 'voice' ? ' hot' : ''}${s === slot && ['click', 'journal'].includes(state.beat) ? ' shock' : ''}`;
    });
  }
  function miniMap(snapshot) {                                          // the rescuer's floor drawn from the verified snapshot (rooms with a state)
    const g = state.geo || {}, zones = state.manifest.zones; const vf = ev.signed.verify || {}; const flagged = new Map((snapshot ? snapshot.zones.map((z,i)=>({name:zones[i].name,insp:z.inspection,locked:z.door==='LOCKED',smoke:z.smoke===true})) : vf.zones || []).map((z) => [z.name, z]));
    const poly = (z) => (g.rooms && g.rooms[z.id]) || (z.rect ? [[z.rect[0], z.rect[1]], [z.rect[0] + z.rect[2], z.rect[1]], [z.rect[0] + z.rect[2], z.rect[1] + z.rect[3]], [z.rect[0], z.rect[1] + z.rect[3]]] : []);
    const pts = zones.flatMap(poly).concat(g.site || []); if (!pts.length) return '';
    const x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0])), y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
    const col = (f) => !f ? '#1b2334' : f.insp === 'PERSON_INSIDE' ? '#fb7185' : f.insp === 'UNCONFIRMED' ? '#f59e0b' : f.insp === 'REPORTED_CLEAR' ? '#34d399' : (f.smoke || f.locked) ? '#f59e0b' : '#1b2334';
    const shapes = zones.map((z) => { const f = flagged.get(z.name); const p = poly(z); if (!p.length) return ''; return `<polygon points="${p.map((q) => q.join(',')).join(' ')}" fill="${col(f)}" stroke="#475069" stroke-width="0.25"/>`; }).join('');
    return `<svg class="rx-mini" viewBox="${x0 - 1} ${y0 - 1} ${x1 - x0 + 2} ${y1 - y0 + 2}" role="img" aria-label="Verified floor on the phone">${g.site ? `<polygon points="${g.site.map((q) => q.join(',')).join(' ')}" fill="#0d1220" stroke="#6b7590" stroke-width="0.4"/>` : ''}${shapes}</svg>`;
  }
  function click() {
    if (state.muted || !state.playing) return;
    try { const ac = audioCtx(); const o = ac.createOscillator(), g = ac.createGain(); o.type = 'triangle'; o.frequency.value = 520; g.gain.setValueAtTime(0.08, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.09); o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.1); state.log.push({ t: Math.round(state.t), ev: 'cue', src: 'commit-click' }); } catch { /* optional */ }
  }
  function darkStage(sc) {                                      // the show is dark in every console world; the caller's saved world is left as it was
    try {
      if (!sc || !sc.getWorld || sc.getWorld() !== 'apple') return;
      const saved = localStorage.getItem('sweep.atlas.world'); sc.setWorld('hologram');
      if (saved == null) localStorage.removeItem('sweep.atlas.world'); else localStorage.setItem('sweep.atlas.world', saved);
    } catch { /* storage is optional */ }
  }
  // ------------------------------------------------------------------ media
  async function loadAuditEvidence(u) {
    const url = `/api/sessions/${encodeURIComponent(u)}/floor-report.svg`;
    const floor = fetch(url, {credentials:'same-origin',redirect:'error',...sig}).then(async r=>{
      if(!r.ok)throw new Error(String(r.status)); const bytes=await r.arrayBuffer();
      const hash=await crypto.subtle.digest('SHA-256',bytes);
      state.floorSheet={url,sha256:[...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join(''),bytes:bytes.byteLength};
    }).catch(()=>{state.floorSheet=null;});
    const matrix = new Promise(resolve=>{
      const frame=document.createElement('iframe');frame.hidden=true;frame.setAttribute('aria-hidden','true');
      frame.src=`/atlas/evidence.html?session=${encodeURIComponent(u)}&lang=en#compliance`;
      let check, deadline, done=false;
      const finish=()=>{if(done)return;done=true;clearInterval(check);clearTimeout(deadline);frame.remove();resolve();};
      check=setInterval(()=>{
        if(state.destroyed)return finish();
        try{const rows=[...frame.contentDocument.querySelectorAll('#compliance .comp .tr:not(.th)')];
          if(rows.length!==5)return;
          state.auditMatrix=rows.map(r=>({law:r.children[0].querySelector('b').textContent,control:r.children[1].textContent,artifact:r.children[2].textContent,chips:[...r.children[3].querySelectorAll('.vs')].map(x=>({text:x.textContent,kind:[...x.classList].find(c=>c.startsWith('vs-'))||'vs-nr'})),human:r.children[4].textContent}));finish();
        }catch{/* wait for the same-origin evidence page */}
      },100);
      deadline=setTimeout(finish,7000);el.append(frame);
    });
    await Promise.all([floor,matrix]);
  }
  function audioCtx() { return state.ac || (state.ac = new (window.AudioContext || window.webkitAudioContext)()); }
  function radioChain(a,alreadyRadio=false) {                     // Recorded radio input stays unchanged; clean legacy sample may receive the playback effect.
    try {
      if(alreadyRadio){const ac=audioCtx(),src=ac.createMediaElementSource(a),an=ac.createAnalyser();an.fftSize=1024;src.connect(an);an.connect(ac.destination);state.an=an;state.radio={chain:'Recorded radio simulation · unchanged audio',noise:false};if(ac.state==='suspended')ac.resume().catch(()=>{});return true;}
      const ac = audioCtx(), src = ac.createMediaElementSource(a), hp = ac.createBiquadFilter(), lp = ac.createBiquadFilter(), sh = ac.createWaveShaper(), comp = ac.createDynamicsCompressor(), g = ac.createGain(), an = ac.createAnalyser();
      hp.type = 'highpass'; hp.frequency.value = 300; hp.Q.value = 0.7; lp.type = 'lowpass'; lp.frequency.value = 3400; lp.Q.value = 0.7;
      const curve = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = (i / 511.5) - 1; curve[i] = Math.tanh(1.8 * x) / Math.tanh(1.8); } sh.curve = curve;
      comp.threshold.value = -20; comp.knee.value = 12; comp.ratio.value = 2; comp.attack.value = 0.005; comp.release.value = 0.15; g.gain.value = 1.15; an.fftSize = 1024;
      src.connect(hp).connect(lp).connect(sh).connect(comp).connect(g).connect(ac.destination); g.connect(an); state.an = an;
      const nb = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = nb.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.5; for (let k = 0; k < 14; k++) { const at = Math.floor(Math.random() * (d.length - 200)); for (let i = 0; i < 120; i++) d[at + i] += (Math.random() * 2 - 1) * (1 - i / 120); }
      const ns = ac.createBufferSource(), nf = ac.createBiquadFilter(), ng = ac.createGain(); ns.buffer = nb; ns.loop = true; nf.type = 'bandpass'; nf.frequency.value = 1700; nf.Q.value = 0.5; ng.gain.value = 0;
      ns.connect(nf).connect(ng).connect(ac.destination); ns.start(); state.noiseG = ng; state.radio = { chain: 'bandpass 300–3400 Hz + soft clip + compressor', noise: true };
      if (ac.state === 'suspended') ac.resume().catch(() => {});
      return true;
    } catch { return false; }
  }
  function hiss(mode) {                                           // 'on' with a squelch click · 'end' squelch then silence · 'off' at once (pause, seek, mute, exit)
    const g = state.noiseG, ac = state.ac; if (!g || !ac) return;
    try { const t0 = ac.currentTime; g.gain.cancelScheduledValues(t0);
      if (mode === 'on' && !state.muted) { g.gain.setValueAtTime(0.2, t0); g.gain.linearRampToValueAtTime(0.04, t0 + 0.09); }
      else if (mode === 'end' && !state.muted) { g.gain.setValueAtTime(0.18, t0); g.gain.linearRampToValueAtTime(0, t0 + 0.08); }
      else g.gain.setValueAtTime(0, t0); } catch { /* the bed is optional */ }
  }
  function blobAudio(blob) { const u = URL.createObjectURL(blob); urls.push(u); const a = new Audio(u); a.preload = 'auto'; return a; }
  function wavInfo(buf) {                                         // PCM16 WAV: sample rate and the data chunk (never assumed)
    const dv = new DataView(buf); let o = 12, sr = 16000, chn = 1, off = 44, len = buf.byteLength - 44;
    try { while (o + 8 <= buf.byteLength) { const id = String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3)), sz = dv.getUint32(o + 4, true);
      if (id === 'fmt ') { chn = dv.getUint16(o + 10, true); sr = dv.getUint32(o + 12, true); } if (id === 'data') { off = o + 8; len = Math.min(sz, buf.byteLength - off); break; } o += 8 + sz + (sz & 1); } } catch { /* header defaults */ }
    const nS = Math.floor(len / (2 * chn)), stp = Math.max(1, Math.floor(nS / 300)), peaks = [];
    for (let i = 0; i < 300; i++) { let m = 0; for (let j = i * stp; j < Math.min(nS, (i + 1) * stp); j += 2) m = Math.max(m, Math.abs(dv.getInt16(off + j * 2 * chn, true))); peaks.push(Math.min(1, (m / 32768) * 1.6)); }
    return { dur: nS / sr, peaks };
  }
  async function clip(url) {                                      // a clip from this Mac's own /api/ only; waits while the local voice is still rendering it
    for (let i = 0; i < 40 && !state.destroyed; i++) {
      let path; try { const local = new URL(url, location.origin); if(local.origin !== location.origin)return null;
        path = /^\/atlas\/audio\/[a-zA-Z0-9_./-]+\.wav$/.test(local.pathname) && !local.pathname.includes('..') ? local.pathname : SweepDOM.apiPath(url);
      } catch { return null; }
      const r = await fetch(path, { cache: 'no-store', redirect: 'error', credentials: 'same-origin', ...sig }).catch(() => null);
      if (state.destroyed) return null;
      if (r && r.status === 200) return r.arrayBuffer();
      if (r && r.status !== 202) return null;
      await new Promise((res) => setTimeout(res, 400));
    }
    return null;
  }
  function trimQuietPadding(buf, maxMs) {
    // PCM16 only. Never cut speech: every removed frame is <=32/32768 (-60.2 dB),
    // and at least120ms after the final louder sample remains. No resampling or speed change.
    const dv=new DataView(buf);let o=12,format=0,channels=0,rate=0,bits=0,dataAt=0,sizeAt=0,len=0;
    try{while(o+8<=buf.byteLength){const id=String.fromCharCode(...new Uint8Array(buf,o,4)),size=dv.getUint32(o+4,true);
      if(id==='fmt '){format=dv.getUint16(o+8,true);channels=dv.getUint16(o+10,true);rate=dv.getUint32(o+12,true);bits=dv.getUint16(o+22,true);}
      if(id==='data'){dataAt=o+8;sizeAt=o+4;len=Math.min(size,buf.byteLength-dataAt);break;}o+=8+size+(size&1);}
      if(format!==1||bits!==16||!rate||!channels||!dataAt)return {buf};
      const frames=Math.floor(len/(channels*2)),target=Math.floor(maxMs*rate/1000),raw=frames/rate;
      if(target>=frames||target<1)return {buf,raw_dur_s:raw};
      let last=frames-1;
      for(;last>=0;last--){let loud=false;for(let c=0;c<channels;c++)if(Math.abs(dv.getInt16(dataAt+(last*channels+c)*2,true))>32){loud=true;break;}if(loud)break;}
      const silent=(frames-1-last)/rate;
      if(target<last+1+Math.ceil(rate*.12))return {buf,raw_dur_s:raw,silent_tail_s:silent};
      const bytes=target*channels*2,trimmed=buf.slice(0,dataAt+bytes),out=new DataView(trimmed);
      out.setUint32(4,trimmed.byteLength-8,true);out.setUint32(sizeAt,bytes,true);
      return {buf:trimmed,raw_dur_s:raw,trimmed_s:(frames-target)/rate,silent_tail_s:silent,tail_peak_limit_pcm16:32};
    }catch{return {buf};}
  }
  async function loadMedia(evr) {
    if(evr.mode?.no_ml){state.voiced=false;state.narrationScript=SAY;state.cues=[];return;}
    const voiced = (health.Phonon||{}).state === 'ready';
    const narration = voiced ? Object.entries(SAY).map(([id,s])=>({id,at_ms:s[0],text:s[2]})) : [];
    state.narrationScript = SAY;
    state.narrator = voiced ? 'Gradium Phonon local' : null;
    state.voiced = voiced;
    let accepting = true;
    const schedule=[...Object.values(SAY).map(s=>s[0]),VOICE_AT,READBACK_AT].sort((a,b)=>a-b);
    const use = (key, at, buf, extra = {}) => {
      let padding={};
      if(key!=='voice'){const next=schedule.find(t=>t>at)??DUR+GAP;const maxMs=Math.min(chEnd(extra.ch)-AIR,next-GAP)-at;padding=trimQuietPadding(buf,maxMs);buf=padding.buf;delete padding.buf;}
      const inf = wavInfo(buf); if (!accepting || state.destroyed) return inf;
      const a = blobAudio(new Blob([buf], { type: 'audio/wav' })); state.audio[key] = { key, el: a, at, dur: inf.dur, ...extra,...padding };
      if(padding.trimmed_s)state.log.push({t:0,ev:'trimmed-quiet-padding',src:key,...padding});return inf;
    };
    const jobs = [];
    // Preserve the actual recorded input. The prepared narrator never replaces the warden.
    jobs.push((async () => {
      if (evr.voice.audio_url && !state.destroyed) { try { const buf = await clip(evr.voice.audio_url); if (buf && !state.destroyed) { const inf = use('voice', VOICE_AT, buf, { raw_url:evr.voice.audio_url,revoiced: false, text:evr.voice.transcript }); state.peaks = inf.peaks; } } catch { /* captions carry the words */ } }
      if (accepting && state.audio.voice) radioChain(state.audio.voice.el,!!evr.voice.radio_simulated);
    })());
    for(const x of narration) jobs.push((async()=>{try{const raw_url=await tts(x.text),buf=await clip(raw_url);if(buf)use('say-'+x.id,x.at_ms,buf,{raw_url,text:x.text,ch:chapterAt(x.at_ms),voice:'Gradium Phonon local'});}catch{/* captions remain */}})());
    if (evr.readback && evr.readback.text && evr.readback.text.length <= 200 && (health.Phonon||{}).state==='ready') jobs.push((async()=>{
      try { const raw_url=evr.readback.tts_url || await tts(evr.readback.text),buf=await clip(raw_url); if(buf)use('say-readback',READBACK_AT,buf,{raw_url,text:evr.readback.text,ch:'confirm',voice:'Gradium Phonon local'}); }catch{/* actual read-back text remains visible */}
    })());
    await Promise.race([Promise.all(jobs), new Promise(resolve => setTimeout(resolve, 30000))]);
    accepting = false; // optional narration never holds the film indefinitely or appears midway through playback
    if (state.destroyed) return;
    await Promise.all(Object.values(state.audio).map((a) => new Promise((res) => { if (a.el.readyState >= 1) return res(); a.el.onloadedmetadata = res; a.el.onerror = res; setTimeout(res, 1500); })));
    if (state.destroyed) return;
    // Measured fit: >=570ms chapter air and600ms scheduled voice gap. The ready-Phonon QA contract requires all nine sources, with no drops.
    const A = state.audio, drop = (a, why) => { a.dropped = true; state.log.push({ t: 0, ev: 'dropped', src: a.key, why }); };
    const fits = (a) => a.at + a.dur * 1000 <= chEnd(a.ch) - AIR;
    if (A['say-readback'] && !fits(A['say-readback'])) drop(A['say-readback'], 'longer than its chapter');
    if (A['say-ask'] && A['say-readback'] && !A['say-readback'].dropped) drop(A['say-ask'], 'the read-back itself is spoken');
    const all = Object.values(A).sort((x, y) => x.at - y.at);
    for (const a of all) if (!a.dropped && a.key !== 'voice' && !fits(a)) drop(a, 'longer than its chapter');
    const live = all.filter((a) => !a.dropped);
    for (let i = 0; i + 1 < live.length; i++) { const a = live[i], nx = live[i + 1]; if (a.at + a.dur * 1000 > nx.at - GAP) drop(a.key === 'voice' ? nx : a, 'would reach the next line'); }
    state.cues = all.map((a) => ({ src: a.key, at: a.at, dur_s:a.dur, raw_dur_s:a.raw_dur_s??a.dur,trimmed_s:a.trimmed_s||0,silent_tail_s:a.silent_tail_s||0, dropped: !!a.dropped, text: a.text || null, air_ms: a.ch ? Math.round(chEnd(a.ch) - (a.at + a.dur * 1000)) : Math.round(22000 - (a.at + a.dur * 1000)) }));
  }
  function callerOf() { try { const A = window.__atlas; return A && A.S ? { u: A.S.u, sel: A.S.selRoom, view: A.S.view, pose: A.scene && A.scene.pose ? JSON.stringify(A.scene.pose()) : null } : null; } catch { return null; } }
  function restoreCaller() {                                    // the show never writes to the caller (incident, selection, view, camera); this verifies it and puts back a drifted selection/view
    const was = state.caller, now = callerOf(); if (!was || !now) return null;
    try {
      const A = window.__atlas;
      if (now.u === was.u && (now.sel !== was.sel || now.view !== was.view)) { A.S.selRoom = was.sel; A.S.view = was.view; A.ctx_render && A.ctx_render(); }
    } catch { /* report the comparison below */ }
    const end = callerOf(); return !!end && end.u === was.u && end.sel === was.sel && end.view === was.view && end.pose === was.pose;
  }
  function wireExit() {
    const ex = el.querySelector('#dmExit'); if (ex) ex.onclick = exit;
    state.onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); exit(); return; }
      if (e.altKey || e.metaKey || e.ctrlKey || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
      const ctl = e.target && e.target.closest && e.target.closest('button, a[href], summary, [role="button"], .dm-keys, .dm-acts, .ff-acts');
      if (e.key === ' ' && !ctl) {                                  // Space: start / pause / resume (real controls keep their own Space)
        e.preventDefault(); if (!state.ready) { if (state.prepared && state.skipHold) state.skipHold(); return; } state.playing ? pause() : play();
      }
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && state.ready) {       // ← → previous / next chapter
        const i = CH.findIndex((c) => c[0] === chapterAt(state.t)), j = Math.max(0, Math.min(CH.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
        if (j !== i || e.key === 'ArrowLeft') { e.preventDefault(); seek(CH[j][1], true); }
      }
    };
    document.addEventListener('keydown', state.onKey, true);
    el.tabIndex = -1; el.focus();
  }
  function exit() {
    if (state.openAudio) { try { state.openAudio.pause(); } catch { /* */ } state.openAudio = null; }
    if (state.destroyed) return; state.destroyed = true; state.playing = false; cancelAnimationFrame(state.raf);
    stopAudio(); timers.forEach((id) => { clearTimeout(id); clearInterval(id); }); timers.clear(); clearInterval(clock);
    try { abort.abort(); } catch { /* */ }
    Object.values(state.audio).forEach((a) => { try { a.el.onloadedmetadata = a.el.onerror = null; a.el.pause(); a.el.removeAttribute('src'); a.el.load(); } catch { /* */ } });
    urls.forEach((u) => { try { URL.revokeObjectURL(u); } catch { /* */ } }); urls.length = 0;
    try { state.ac && state.ac.close(); } catch { /* */ }
    if (state.scene) state.scene.destroy();
    document.removeEventListener('visibilitychange', onVis); window.removeEventListener('resize', onResize); document.removeEventListener('keydown', state.onKey, true);
    el.remove(); document.body.classList.remove('demo-open');
    state.restored = restoreCaller();
    state.log.push({ t: Math.round(state.t), ev: 'exit', restored: state.restored });
    if (prevFocus && prevFocus.isConnected) prevFocus.focus();
  }
}
