// SWEEP · Incoming field reports (coordinator only). Every phone report is listed here with its original audio and full transcript. A report changes the
// official map ONLY when the coordinator presses Apply on a valid proposal. Priority is a proposal for ordering, never a statement that facts are true.
import { drawQr } from '/v5/handoff-panel.js';

export const IB = { items: [], counts: { urgent: 0, review: 0, applied: 0, all: 0 }, filter: 'all', session: null, last: 0, error: null, link: null, open: null, audioUrl: {}, busy: false, seenSos: new Set() };
const PRI = { P1: ['P1 · URGENT', '⚠'], P2: ['P2 · ROOM REPORT', '●'], P3: ['P3 · UNVERIFIED / GENERAL', '○'] };
const ST = { RECEIVED: 'Received', PROPOSAL_READY: 'Proposal ready', NEEDS_REVIEW: 'Needs review', APPLIED: 'Applied', KEPT_UNVERIFIED: 'Kept unverified', CLARIFICATION_REQUESTED: 'Clarification requested', DISMISSED: 'Dismissed' };

export async function poll(ctx) {                    // cheap: one small JSON request; stale answers for another incident are ignored
  const { store } = ctx; const s = store.session && store.session(); if (!s) return;
  const sid = s.session_uuid;
  try {
    const r = await ctx.api(`/api/inbox?session_uuid=${sid}&filter=all`);
    if (!store.session() || store.session().session_uuid !== sid) return;
    IB.session = sid; IB.all = r.items; IB.counts = r.counts; IB.last = Date.now(); IB.error = null;
    IB.items = r.items.filter((x) => IB.filter === 'urgent' ? x.priority === 'P1' && x.status !== 'APPLIED' && x.status !== 'DISMISSED' : IB.filter === 'review' ? ['NEEDS_REVIEW', 'PROPOSAL_READY', 'RECEIVED', 'CLARIFICATION_REQUESTED', 'KEPT_UNVERIFIED'].includes(x.status) : IB.filter === 'applied' ? x.status === 'APPLIED' : true);
    updateBadge(ctx);
    if (ctx.ui.panel === 'inbox' && !document.activeElement?.closest?.('#ibList textarea, #ibList input')) render(ctx, document.getElementById('panelBody'));
    if (ctx.process) ctx.process.fromInbox(sid, r.items);
  } catch (e) { IB.error = e.message; updateBadge(ctx); }
}
export function start(ctx) { poll(ctx); setInterval(() => poll(ctx), 2000); }

function updateBadge(ctx) {
  const b = document.getElementById('inboxBtn'); if (!b) return;
  const u = IB.counts.urgent, n = IB.counts.review;
  b.textContent = `Incoming reports${IB.error ? ' (offline)' : ` · ${IB.counts.all}`}${u ? ` · ⚠ ${u} URGENT` : n ? ` · ${n} to review` : ''}`;
  b.classList.toggle('urgent', u > 0);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const insp = { NO_REPORT: 'No report', UNCONFIRMED: 'Recheck required', REPORTED_CLEAR: 'Reported clear', PERSON_INSIDE: 'Person reported' };
const fmt = (iso) => (iso ? new Date(iso).toLocaleTimeString() : '');

export function render(ctx, el) {
  const { store } = ctx; const v = store.view(); if (!v) return;
  const tabs = [['urgent', 'Urgent', IB.counts.urgent], ['review', 'Needs review', IB.counts.review], ['applied', 'Applied', IB.counts.applied], ['all', 'All', IB.counts.all]];
  el.innerHTML = `<div class="seg ibTabs" role="tablist" aria-label="Inbox filter">${tabs.map(([k, l, n]) => `<button role="tab" aria-selected="${IB.filter === k}" aria-pressed="${IB.filter === k}" data-f="${k}">${l} ${n}</button>`).join('')}</div>
    <p class="muted small" id="ibHonest">Reports come from individual phones (hold to speak or typed) and are stored on this computer. This is not a shared voice channel: nobody else hears them. Nothing below changes the map until you press Apply.${IB.error ? ` <b class="warn">Inbox unavailable: ${esc(IB.error)}</b>` : ''}</p>
    <details class="card" id="ibLink"${IB.link ? ' open' : ''}><summary>Field link for a phone (same Wi-Fi)</summary>
      <div class="row"><select id="ibRole" aria-label="Role"><option value="occupant">Occupant</option><option value="warden">Warden</option></select>
      <input id="ibCs" maxlength="24" placeholder="Callsign (self-declared)" aria-label="Callsign" style="flex:1;min-width:0"><button class="btn small" id="ibMk">Create link</button></div>
      ${IB.link ? `<canvas id="ibQr" width="260" height="260" class="qr small" aria-label="Field link QR"></canvas><p class="mono small sel">${esc(IB.link.url.replace(/#t=.*/, '#t=…'))}</p><p class="small muted">Expires ${new Date(IB.link.expires_at * 1000).toLocaleTimeString()} · scoped to this incident and role · the callsign is a label, not authentication. Needs trusted HTTPS on the phone for the microphone.</p>` : '<p class="small muted">The link carries a short-lived field token, never a coordinator credential.</p>'}</details>
    <div id="ibList">${IB.items.length ? IB.items.map((it) => card(ctx, it)).join('') : empty()}</div>`;
  el.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { IB.filter = b.dataset.f; poll(ctx).then(() => render(ctx, el)); }));
  const mk = el.querySelector('#ibMk'); if (mk) mk.addEventListener('click', () => mkLink(ctx, el));
  if (IB.link) drawQr(el.querySelector('#ibQr'), IB.link.url);
  el.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => act(ctx, el, b.dataset.id, b.dataset.act)));
  el.querySelectorAll('[data-play]').forEach((b) => b.addEventListener('click', () => play(ctx, b.dataset.play, b)));
  el.querySelectorAll('[data-open]').forEach((d) => d.addEventListener('toggle', () => { IB.open = d.open ? d.dataset.open : null; }));
}
function empty() {
  return `<div class="card ibEmpty"><b>No field reports in this view.</b><p class="small">To receive one: create a field link above, open it on a phone connected to the same Wi-Fi, and use <i>Hold to speak</i> (or type a message). Reports appear here with the original audio and full transcript. Example cards are shown only inside a labelled demo.</p></div>`;
}
function card(ctx, it) {
  const [pl, pi] = PRI[it.priority] || PRI.P3; const p = it.proposal || {};
  const prop = (p.items || []).map((i) => `<div class="delta"><b>${esc(i.name)}</b><span>${esc(insp[i.before?.inspection] || '')} → <span class="st ins-${esc(i.after?.inspection)}">${esc(insp[i.after?.inspection] || '')}</span>${i.after?.smoke ? ' · smoke reported' : ''}${i.after?.door === 'LOCKED' ? ' · door reported locked' : ''}</span><q class="small">${esc(i.quote || '')}</q></div>`).join('');
  const done = it.status === 'APPLIED' || it.status === 'DISMISSED';
  return `<article class="card ibCard ${it.priority === 'P1' && !done ? 'sos' : ''}" data-id="${esc(it.id)}">
    <div class="ibHead"><span class="ibPri ${it.priority}" role="status"><span aria-hidden="true">${pi}</span> ${pl}</span><span class="tag">${esc(ST[it.status] || it.status)}</span></div>
    <div class="meta">${esc(it.callsign)} · ${esc(it.role)} · <b>self-declared, not authenticated</b> · ${esc(it.device_id)} · ${fmt(it.received_at)}${it.via && it.via !== 'field' ? ' · ' + esc(it.via) : ''}</div>
    <ul class="small ibWhy">${(it.priority_reasons || []).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    ${it.has_audio ? `<button class="btn small" data-play="${esc(it.id)}" aria-label="Play original audio">▶ Play original audio (${it.audio.duration_s} s)</button>` : '<span class="small muted">typed message — no audio</span>'}
    <p class="ibTr"><span class="eyebrow">Full transcript${it.transcription?.engine ? ' · ' + esc(it.transcription.engine) + ' (local)' : ''} · ${esc(it.transcription?.language || '')}</span>${it.transcript ? `<q>${esc(it.transcript)}</q>` : `<i class="warn">${esc(it.transcription?.status || 'no transcript')}${it.transcription?.error ? ': ' + esc(it.transcription.error) : ''} — listen to the audio</i>`}</p>
    ${p.status ? `<div class="ibProp"><span class="eyebrow">Proposal (not applied) · ${esc(p.engine || '')} · base op ${p.base_op_rev ?? ''} · ${esc(String(p.status).replace(/_/g, ' ').toLowerCase())}</span>${prop || `<p class="small warn">${esc(p.issue || 'no supported fact proposed')}</p>`}</div>` : ''}
    ${it.corroboration ? `<p class="small warn"><b>${esc(it.corroboration)}</b></p>` : ''}
    ${done ? `<p class="small ok">${it.status === 'APPLIED' ? `Applied by coordinator · op ${it.applied_op_rev}` : 'Dismissed'}</p>` : `<div class="row">
      <button class="btn primary" data-act="apply" data-id="${esc(it.id)}" ${p.status === 'READY_TO_APPLY' ? '' : 'disabled'} title="${p.status === 'READY_TO_APPLY' ? '' : 'Nothing valid to apply: clarify or keep unverified'}">Apply</button>
      <button class="btn small" data-act="clarify" data-id="${esc(it.id)}">Request clarification</button><button class="btn small" data-act="keep" data-id="${esc(it.id)}">Keep unverified</button>
      ${it.has_audio ? `<button class="btn small" data-act="retranscribe" data-id="${esc(it.id)}">Re-transcribe</button>` : ''}</div>`}
    <details data-open="${esc(it.id)}" ${IB.open === it.id ? 'open' : ''}><summary class="small">Audit trail</summary><ol class="small">${(it.audit || []).map((a) => `<li class="mono">${fmt(a.at)} · ${esc(a.stage)} ${esc(a.detail || '')}</li>`).join('')}</ol><p class="small muted">Report ${esc(it.id)}</p></details></article>`;
}
async function mkLink(ctx, el) {
  try {
    const r = await ctx.api('/api/field/tokens', { method: 'POST', body: JSON.stringify({ session_uuid: ctx.store.session().session_uuid, role: el.querySelector('#ibRole').value, callsign: el.querySelector('#ibCs').value.trim() || null, ttl_s: 3600 }) });
    const setup = await ctx.api('/api/setup').catch(() => null);
    const origin = setup && setup.receiver_url ? setup.receiver_url.replace(/\/receive.*$/, '') : location.origin + '/phone';
    IB.link = { url: `${origin}/ptt#t=${r.token}`, expires_at: r.expires_at }; render(ctx, el);
  } catch (e) { ctx.toast(e.message); }
}
async function play(ctx, id, btn) {
  try {
    if (!IB.audioUrl[id]) { const r = await fetch(`/api/inbox/${id}/audio`, { cache: 'no-store' }); if (!r.ok) throw new Error('audio unavailable'); IB.audioUrl[id] = URL.createObjectURL(await r.blob()); }
    const a = new Audio(IB.audioUrl[id]); a.play(); btn.textContent = '■ Playing original audio…'; a.onended = () => { btn.textContent = '▶ Play original audio'; };
  } catch (e) { ctx.toast(e.message); }
}
async function act(ctx, el, id, a) {
  if (IB.busy) return; IB.busy = true;
  try {
    const { store } = ctx; const it = (IB.all || []).find((x) => x.id === id);
    if (a === 'apply') {
      const r = await ctx.api(`/api/inbox/${id}/apply`, { method: 'POST', body: JSON.stringify({ expected_op_rev: store.live().op_rev, request_id: 'ap-' + id.slice(-10) }) });
      await store.refresh(true);
      const items = ((it && it.proposal && it.proposal.items) || []);
      ctx.afterCommit({ kind: 'report', who: `${it.callsign} (${it.role}, self-declared) via phone`, words: it.transcript || '', items, engine: `${it.proposal.engine} · applied by coordinator`, op_rev: store.live().op_rev, at: new Date().toISOString(), slots: items.map((i) => i.slot), invalidated: [], source: it.has_audio ? 'phone voice' : 'phone typed' });
      ctx.toast(`Applied · op ${r.applied_op_rev}`);
      if (ctx.process) ctx.process.applied(store.session().session_uuid, id, r.applied_op_rev);
    } else await ctx.api(`/api/inbox/${id}/${a}`, { method: 'POST', body: JSON.stringify({}) });
  } catch (e) { ctx.toast(e.message); await ctx.store.refresh(true).catch(() => {}); }
  finally { IB.busy = false; await poll(ctx); render(ctx, el); }
}
