// SWEEP v10 · room panel: independent facts, original evidence, deterministic room actions (same validation + journal path as
// reports, revision-checked), path result for this room, and manual assignments (local coordination records).

const INTENTS = ['clear', 'locked', 'smoke', 'person', 'recheck'];

export function render(ctx, el, { slot }) {
  const { t, esc, store } = ctx; const v = store.view(); const m = store.manifest(); if (!v || slot == null) return;
  const z = v.zones[slot]; const mz = m.zones[slot]; const fl = m.floors.find((f) => f.id === mz.floor);
  const replay = store.isReplay();
  const facts = [
    `<span class="st ins-${z.inspection}">${esc(t('insp')[z.inspection])}</span>`,
    z.access_label ? `<span class="tag amber">${esc(t('access')[z.access_label] || z.access_label)}</span>` : '',
    ...(z.assigned || []).map((a) => `<span class="tag">${esc(t('tags').assigned)}: ${esc(a.assignee)} · ${esc(t('tasks')[a.task] || a.task)}</span>`),
    (v.policy.targets || []).includes(slot) ? `<span class="tag teal">${esc(t('tags').target)}</span>` : '',
    (v.policy.blocked_targets || []).includes(slot) ? `<span class="tag amber">${esc(t('tags').blockedTarget)}</span>` : '',
    (v.policy.exposed || []).includes(slot) ? `<span class="tag amber">${esc(t('tags').exposed)}</span>` : '',
  ].filter(Boolean).join(' ');
  const r = v.policy.by_source[String(slot)] || {};
  const pathLine = v.policy.goal === 'inspect' ? '' : `<div class="card"><div class="eyebrow">${esc(t('path'))} · ${esc(v.policy.label)}</div>
    <p><span class="mono">${esc(r.status || '')}</span> — ${esc(r.reason || '')}</p>
    ${r.zones ? `<p class="small">${esc(r.zones.map(ctx.zname).join(' → '))}${typeof r.end === 'string' ? ' → ' + esc((v.policy.exits.find((x) => x.id === r.end) || {}).label || r.end) : ''}</p><p class="muted small mono">${esc((r.connectors || []).join(' · '))} · ${esc(v.policy.provenance)}</p>` : ''}
    ${r.waypoints ? `<button class="btn small" id="rpRoute">${esc(t('showPath'))}</button>` : ''}</div>`;
  const ev = (z.evidence || []).map((e) => `<li><q>${esc(e.quote)}</q><span class="muted small"> · ${esc(e.callsign || 'console')} · ${esc(String(e.at || '').slice(11, 19))}${e.report_id ? ` · <span class="mono">${esc(e.report_id)}</span>` : ''}</span><div class="small">${esc((e.facts || []).join(' · '))}</div></li>`).join('');
  const asg = (v.assignments || []).filter((a) => a.slot === slot);
  safeFill(el, `<div class="eyebrow">${esc(t('roomOf')(fl ? fl.name : mz.floor, String(slot + 1).padStart(2, '0')))}</div>
    <h3 class="roomName">${esc(mz.name)}</h3>
    <div class="card"><div class="eyebrow">${esc(t('facts'))}</div><div class="facts">${facts}</div>${!z.smoke && !z.door ? `<p class="muted small">${esc(t('noFacts'))}</p>` : ''}
      ${z.observed_age_s != null ? `<p class="muted small mono">observed ${Math.round(z.observed_age_s)} s ago</p>` : ''}</div>
    ${pathLine}
    <div class="card"><div class="eyebrow">${esc(t('actions'))}</div>
      <div class="acts">${INTENTS.map((k) => { const off = replay || (z.inspection === 'PERSON_INSIDE' && (k === 'clear' || k === 'recheck'));
        return `<button class="btn act-${k}" data-intent="${k}" ${off ? 'disabled' : ''} title="${off && !replay ? esc(t('personBlock')) : ''}">${esc(t('intents')[k])}</button>`; }).join('')}</div>
      ${z.inspection === 'PERSON_INSIDE' ? `<p class="warn small">${esc(t('personBlock'))}</p>` : ''}
      <p class="muted small">${esc(t('actor'))}</p><p class="muted small">${esc(t('evacNote'))}</p>
      <div class="row"><button class="btn small" data-act="zoom">${esc(t('focus3d'))}</button><button class="btn small" data-act="report">${esc(t('reportAbout'))}</button></div></div>
    <div class="card"><div class="eyebrow">${esc(t('evidence'))}</div>${ev ? `<ul class="evlist">${ev}</ul>` : `<p class="muted small">${esc(t('noEvidence'))}</p>`}</div>
    <div class="card"><div class="eyebrow">${esc(t('assign'))}</div>
      ${asg.map((a) => `<div class="asgRow" data-asg="${esc(a.id)}"><span>${esc(a.assignee)} · ${esc(t('tasks')[a.task] || a.task)} · <span class="mono">${esc(t('asgStates')[a.state])}</span></span>
        ${['assigned', 'acknowledged', 'reported'].includes(a.state) && !replay ? `<span class="row">${a.state === 'assigned' ? `<button class="btn tiny" data-to="acknowledged">${esc(t('markAck'))}</button>` : ''}${a.state !== 'reported' ? `<button class="btn tiny" data-to="reported">${esc(t('markReported'))}</button>` : ''}<button class="btn tiny" data-to="closed">${esc(t('close'))}</button><button class="btn tiny" data-to="cancelled">${esc(t('cancel'))}</button></span>` : ''}</div>`).join('')}
      <div class="row asgNew"><input id="asgWho" maxlength="24" value="Alpha" aria-label="${esc(t('assignee'))}"><select id="asgTask" aria-label="${esc(t('task'))}">${Object.entries(t('tasks')).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select><button class="btn small" id="asgGo" ${replay ? 'disabled' : ''}>${esc(t('assign'))}</button></div>
      <p class="muted small">${esc(t('asgNote'))}</p></div>`);
  el.querySelectorAll('[data-intent]').forEach((b) => b.addEventListener('click', () => intent(ctx, slot, b.dataset.intent, b)));
  const rr = el.querySelector('#rpRoute'); if (rr) rr.addEventListener('click', () => ctx.showRoute(slot));
  el.querySelector('[data-act="zoom"]').addEventListener('click', () => ctx.focusRoom(slot));
  el.querySelector('[data-act="report"]').addEventListener('click', () => ctx.nav('report', { prefill: `${mz.name} ` }));
  el.querySelector('#asgGo').addEventListener('click', () => assign(ctx, slot, el.querySelector('#asgWho').value.trim(), el.querySelector('#asgTask').value));
  el.querySelectorAll('[data-asg] [data-to]').forEach((b) => b.addEventListener('click', () => updateAssignment(ctx, b.closest('[data-asg]').dataset.asg, b.dataset.to)));
}

export async function intent(ctx, slot, it, btn) {
  const { store } = ctx;
  if (btn) btn.disabled = true;
  const before = store.live().zones[slot];
  try {
    const r = await ctx.api('/api/reports', { method: 'POST', body: JSON.stringify({ session_uuid: store.session().session_uuid, report_id: ctx.rid('intent'), slot, intent: it, expected_op_rev: store.live().op_rev }) });
    await store.refresh(true);
    const after = store.live().zones[slot];
    ctx.afterCommit({ kind: 'report', who: 'Coordinator console (room action)', words: (r.frames && r.frames[0] && r.frames[0].changes[0] && r.frames[0].changes[0].quote) || it, engine: 'deterministic intent',
      items: [{ slot, name: ctx.zname(slot), before: { inspection: before.inspection, smoke: before.smoke, door: before.door }, after: { inspection: after.inspection, smoke: after.smoke, door: after.door } }],
      op_rev: store.live().op_rev, at: new Date().toISOString(), slots: [slot] });
    return r;
  } catch (e) { ctx.toast(e.message); await store.refresh(true); throw e; }
  finally { if (btn) btn.disabled = false; }
}

export async function assign(ctx, slot, who, task) {
  const { store } = ctx;
  try {
    const r = await ctx.api(`/api/sessions/${store.session().session_uuid}/assignments`, { method: 'POST', body: JSON.stringify({ request_id: ctx.rid('asg'), expected_op_rev: store.live().op_rev, slot, task, assignee: who }) });
    await store.refresh(true);
    ctx.afterCommit({ kind: 'assignment', text: `${who}: ${ctx.t('tasks')[task]} · ${ctx.zname(slot)} (${ctx.t('asgStates').assigned})`, op_rev: r.op_rev, slots: [] });
    return r;
  } catch (e) { ctx.toast(e.message); await store.refresh(true); throw e; }
}
export async function updateAssignment(ctx, id, state) {
  const { store } = ctx;
  try {
    const r = await ctx.api(`/api/sessions/${store.session().session_uuid}/assignments`, { method: 'POST', body: JSON.stringify({ request_id: ctx.rid('asg'), expected_op_rev: store.live().op_rev, assignment_id: id, state }) });
    await store.refresh(true); return r;
  } catch (e) { ctx.toast(e.message); await store.refresh(true); throw e; }
}
