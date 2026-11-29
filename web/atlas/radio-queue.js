// Build a presentation index over immutable inbox records. No aggregate has an Apply action.

const WINDOW_MS = 5 * 60 * 1000;
const closed = new Set(['APPLIED', 'DISMISSED', 'KEPT_UNVERIFIED']);
const axes = ['inspection', 'door', 'smoke'];
const groups = ['urgent', 'pending', 'room', 'general', 'reviewed'];

// A verified extraction is not the speaker's approval of that reading.
export function reportReviewState(report) {
  if (report.status !== 'PROPOSAL_READY' || report.proposal?.status !== 'READY_TO_APPLY') return 'review';
  const speaker = report.speaker || {};
  const current = !speaker.proposal_id || speaker.proposal_id === report.proposal.proposal_id;
  if (report.apply_blocked || report.proposal.disputed || (current && speaker.state === 'rejected')) return 'correct';
  if (speaker.readback?.kind === 'confirm' && (!current || speaker.state !== 'confirmed')) return 'waiting';
  return 'ready';
}

export function radioFacts(report) {
  const proposals = report.proposal?.items || [];
  const slots = new Set([...(report.rooms_named || []), ...proposals.map(p => p.slot)]);
  if (Number.isInteger(report.signal?.room_slot)) slots.add(report.signal.room_slot);
  const slot = slots.size === 1 ? [...slots][0] : null;
  const facts = {};
  const signal = report.signal?.kind;
  if (signal === 'help' || signal === 'person') facts.help = true;
  if (signal === 'locked') facts.door = 'LOCKED';
  if (signal === 'smoke') facts.smoke = true;
  if (!signal && Number.isInteger(slot) && proposals.length === 1) {
    const { before, after } = proposals[0];
    if (before && after) {
      for (const axis of axes) {
        if (after[axis] != null && before[axis] !== after[axis]) facts[axis] = after[axis];
      }
    }
  }
  const topic = signal === 'outside' ? 'outside' : facts.door != null ? 'door' :
    facts.smoke != null ? 'smoke' : facts.inspection != null ? 'inspection' : '';
  return {slot, facts, topic};
}

function timestamp(report) {
  const value = Date.parse(report.received_at);
  return Number.isFinite(value) ? value : null;
}

function queueLane(report) {
  if (report.requires_help_resolution) return 'urgent';
  if (closed.has(report.status)) return 'reviewed';
  if (report.priority === 'P1') return 'urgent';
  if (report.transcription?.status === 'PENDING' || !report.priority) return 'pending';
  if (report.priority === 'P2') return 'room';
  return 'general';
}

export function buildRadioQueue(reports) {
  const lanes = Object.fromEntries(groups.map(g => [g, []]));
  const keyed = new Map(), evidence = new Map(), conflicts = new Set();
  const byAge = [...reports].sort((a, b) => (timestamp(a) ?? Infinity) - (timestamp(b) ?? Infinity) || String(a.id).localeCompare(String(b.id)));
  for (const report of byAge) {
    const lane = queueLane(report);
    const {slot, facts, topic} = radioFacts(report);
    const time = timestamp(report);
    const located = Number.isInteger(slot) && time != null;
    const region = located ? slot + '/' + Math.floor(time / WINDOW_MS) : null;
    const canGroup = lane === 'room' && region != null && topic && topic !== 'outside';
    const signature = axes.filter(axis => facts[axis] != null).map(axis => axis + '=' + facts[axis]).join(',');
    const key = canGroup ? 'group/' + region + '/' + signature : 'report/' + report.id;
    let group = keyed.get(key);
    if (!group) {
      group = {key, slot, topic, facts, items: []};
      keyed.set(key, group);
      lanes[lane].push(group);
    }
    group.items.push(report);
    if (region != null && lane !== 'reviewed') {
      if (!evidence.has(region)) evidence.set(region, []);
      evidence.get(region).push({report, facts});
    }
  }
  for (const entries of evidence.values()) {
    for (const axis of ['door','smoke','occupancy']) {
      const sides = new Map();
      for (const {report, facts} of entries) {
        let value = facts[axis];
        if (axis === 'occupancy') {
          if (facts.help || facts.inspection === 'PERSON_INSIDE') value = 'help';
          else if (facts.inspection === 'REPORTED_CLEAR') value = 'clear';
        }
        if (value == null) continue;
        if (!sides.has(value)) sides.set(value, []);
        sides.get(value).push(report.id);
      }
      if (sides.size > 1) for (const ids of sides.values()) for (const id of ids) conflicts.add(id);
    }
  }
  // An open located help request is relevant even when a later “clear” arrives in another time window.
  const openHelp = new Map(), blockedClear = new Set();
  for (const r of reports) {
    if (!r.requires_help_resolution) continue;
    const affected = new Set((r.proposal?.items || [])
      .filter(item => item.after?.inspection === 'PERSON_INSIDE').map(item => item.slot));
    if (!affected.size && r.rooms_named?.length === 1) affected.add(r.rooms_named[0]);
    for (const slot of affected) {
      if (!openHelp.has(slot)) openHelp.set(slot, []);
      openHelp.get(slot).push(r.id);
    }
  }
  for (const r of reports) {
    if (closed.has(r.status)) continue;
    for (const item of r.proposal?.items || []) {
      if (item.after?.inspection !== 'REPORTED_CLEAR' || !openHelp.has(item.slot)) continue;
      conflicts.add(r.id); blockedClear.add(r.id);
      for (const id of openHelp.get(item.slot)) conflicts.add(id);
    }
  }
  return {lanes, conflicts, blockedClear, next: ['urgent','room','pending','general'].flatMap(k => lanes[k]).flatMap(g => g.items)
    .find(r => r.requires_help_resolution || r.status !== 'CLARIFICATION_REQUESTED') || null};
}

export function renderRadioQueue(host, index, { text, esc, roomName, time, status, selected, opened, stale, updated, empty, sender, senderKey }) {
  const {lanes, conflicts} = index;
  const names = {
    urgent: text('Urgent · individual requests','Dringend · einzelne Anfragen'),
    pending: text('Waiting for analysis','Auswertung ausstehend'), room: text('Room reports','Raummeldungen'),
    general: text('Other reports and personal updates','Weitere Meldungen und persönliche Angaben'),
    reviewed: text('Reviewed or kept unverified','Geprüft oder unbestätigt belassen'),
  };
  const topicLabel = g => {
    if (g.topic === 'door') return g.facts.door === 'LOCKED' ? text('Door reported locked','Tür als verschlossen gemeldet') : text('Door access','Türzugang');
    if (g.topic === 'smoke') return g.facts.smoke ? text('Smoke reported','Rauch gemeldet') : text('Smoke status','Rauchstatus');
    if (g.facts.inspection === 'REPORTED_CLEAR') return text('Reported clear','Als frei gemeldet');
    return text('Room check','Raumprüfung');
  };
  const kinds = {person:text('Person reported inside','Person im Raum gemeldet'),help:text('Help requested','Hilfe benötigt'),outside:text('Reported outside','Draußen gemeldet'),smoke:text('Smoke reported','Rauchmeldung'),locked:text('Door reported locked','Verschlossene Tür gemeldet')};
  const flag = text('Conflicting reports','Widersprüchliche Meldungen');
  function original(r) {
    const location = radioFacts(r).slot;
    const place = location == null ? (r.priority === 'P1' ? text('Location unknown','Ort unbekannt') : '') : roomName(location);
    const preview = kinds[r.signal?.kind] || r.transcript || (r.has_audio ? text('Audio report','Sprachmeldung') : '');
    return '<button type="button" class="event-row rq-original st-'+esc(r.status)+(selected === r.id?' on':'')+'" data-rep="'+esc(r.id)+'"><span class="pri">'+esc(r.priority || '…')+'</span><div><b>'+esc([sender ? sender(r) : (r.callsign || '?'),place].filter(Boolean).join(' · '))+'</b><small>'+esc(preview)+'</small>'+
      (conflicts.has(r.id)?'<em class="rq-conflict">'+esc(flag)+'</em>':'')+'</div><span class="st">'+esc(time(r.received_at))+'<br>'+esc(status(r))+'</span></button>';
  }
  function fold(key, title, body, klass='') {
    return '<details class="rq-fold '+klass+'" data-queue-key="'+esc(key)+'"'+(opened.has(key)?' open':'')+'><summary>'+title+'</summary>'+body+'</details>';
  }
  function section(key) {
    const cases = lanes[key]; if (!cases.length) return '';
    const count = cases.reduce((n,g) => n+g.items.length,0);
    const title = '<span>'+esc(names[key])+'</span><strong>'+count+'</strong>';
    // single messages are kept together under the phone that sent them (one caller = one block), newest phone activity first
    const singles = senderKey ? cases.filter(g => g.items.length === 1).map(g => g.items[0]) : [];
    const threads = new Map(); for (const r of singles) { const k = senderKey(r); (threads.get(k) || threads.set(k, []).get(k)).push(r); }
    const threadHtml = [...threads.values()].map(rows => rows.length === 1 ? original(rows[0]) :
      '<div class="rq-thread"><div class="rq-thread-h"><b>📱 '+esc(sender(rows[0]))+'</b><span>'+rows.length+' messages</span></div>'+rows.map(original).join('')+'</div>').join('');
    const body = threadHtml + cases.filter(g => !(senderKey && g.items.length === 1)).map(g => {
      if (g.items.length === 1) return original(g.items[0]);
      const n = g.items.length;
      const issue = g.items.some(r=>conflicts.has(r.id));
      const summary='<span><b>'+esc(roomName(g.slot))+'</b> · '+esc(topicLabel(g))+(issue?' · <em class="rq-conflict">'+esc(flag)+'</em>':'')+'</span><strong>'+esc(text(n+' reports', 'Meldungen: '+n))+'</strong>';
      return fold(g.key,summary,g.items.map(original).join(''),'rq-group');
    }).join('');
    if (key === 'pending' || key === 'general' || key === 'reviewed') return fold('lane/'+key,title,body,'rq-lane');
    return '<section class="rq-section rq-'+key+'"><h3>'+title+'</h3>'+body+'</section>';
  }
  const warning = stale ? '<p role="status" class="rq-stale">'+esc(updated?text('Inbox unavailable · last update ','Eingang nicht erreichbar · Stand ')+time(updated):text('Inbox unavailable · waiting for connection','Eingang nicht erreichbar · Verbindung ausstehend'))+'</p>' : '';
  const contents = groups.map(section).join('');
  const focused=host.contains(document.activeElement)?document.activeElement.closest('[data-rep],summary'):null;
  const previousReport=focused?.dataset.rep, previousKey=focused?.parentElement?.dataset.queueKey;
  safeFill(host, warning+(contents || (!stale?'<p class="small muted pad">'+esc(empty)+'</p>':'')));
  host.querySelectorAll('[data-queue-key]').forEach(node=>{
    node.ontoggle=()=>{ if(!node.isConnected)return; if(node.open)opened.add(node.dataset.queueKey);else opened.delete(node.dataset.queueKey); };
  });
  if(previousReport || previousKey) {
    const el = previousReport ? [...host.querySelectorAll('[data-rep]')].find(x=>x.dataset.rep===previousReport) :
      [...host.querySelectorAll('[data-queue-key]')].find(x=>x.dataset.queueKey===previousKey)?.querySelector('summary');
    el?.focus({preventScroll:true});
  }
}
