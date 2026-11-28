// SWEEP v10 · incident panels: overview (latest change · review queue · next priority · policy), team & roles, review & finish,
// export, diagnostics, and the secondary "How SWEEP works" view. Everything reads the store's committed snapshot.
const fmtT = (iso) => (iso ? String(iso).slice(11, 19) : '');

export function renderOverview(ctx, el) {
  const { t, esc, store } = ctx; const v = store.view(); if (!v) return;
  const lc = store.S.lastChange;
  const tl = store.S.timeline || [];
  let latest;
  if (lc && lc.kind === 'report') {
    latest = `<div class="card latest" id="latestCard"><div class="eyebrow">${esc(t('latestChange'))} · op ${lc.op_rev}</div>
      <dl class="kv"><dt>${esc(t('who'))}</dt><dd>${esc(lc.who)}</dd><dt>${esc(t('words'))}</dt><dd><q>${esc(lc.words)}</q></dd></dl>
      <div class="deltas">${(lc.items || []).map((i) => `<div class="delta"><b>${esc(i.name)}</b><span>${esc(t('insp')[i.before.inspection])} → <span class="st ins-${i.after.inspection}">${esc(t('insp')[i.after.inspection])}</span>${i.after.smoke && !i.before.smoke ? ' · ' + esc(t('tags').smoke) : ''}${i.after.door === 'LOCKED' && i.before.door !== 'LOCKED' ? ' · ' + esc(t('tags').door) : ''}${i.correction ? ` · <i>${esc(t('correction'))}</i>` : ''}</span></div>`).join('') || `<p class="muted">${esc(lc.issue || '')}</p>`}</div>
      ${(lc.invalidated || []).filter((x) => x.source === lc.focusSource || (lc.items || []).some((i) => i.slot === x.source) || x.source === ctx.ui.routeSource).slice(0, 2).map((x) => `<p class="warn">${esc(t('pathInvalidated')(ctx.zname(x.source), x.because.map((b) => `${b.name}: ${b.facts.join(' + ').replace('_', ' ')}`).join('; ') || 'policy changed'))}</p>`).join('')}
      <div class="meta mono">${esc(t('revTime'))}: op ${lc.op_rev} · ${esc(fmtT(lc.at))} · ${esc(lc.engine || '')}</div>
      ${(lc.items || []).length > 1 ? `<button class="btn small" id="focusNext">${esc(t('focusNext'))}</button>` : ''}</div>`;
  } else if (lc) {
    latest = `<div class="card latest" id="latestCard"><div class="eyebrow">${esc(t('latestChange'))} · op ${lc.op_rev ?? v.op_rev}</div><p>${esc(lc.text)}</p></div>`;
  } else {
    const e = tl.length > 1 ? tl[tl.length - 1] : null;
    latest = `<div class="card latest" id="latestCard"><div class="eyebrow">${esc(t('latestChange'))}</div><p>${e ? `<span class="mono">op ${e.op_rev}</span> · ${esc(e.label)}` : esc(t('noChangeYet'))}</p></div>`;
  }
  const replay = store.isReplay();
  const pend = v.pending.map((p) => `<div class="card review" data-rsp="${esc(p.id)}"><div class="eyebrow">${esc(t('needsReview'))} · ${esc(t('unsignedReturn'))}</div>
      <p><q>${esc(p.transcript)}</q></p><p class="muted small">${esc(t('returnNote'))}${p.binding ? ` · op ${p.binding.op_rev} · ${esc(p.binding.callsign)} (self-declared)` : ''}</p>
      <div class="row"><button class="btn primary" data-act="confirm" ${replay ? 'disabled' : ''}>${esc(t('confirmRecheck'))}</button><button class="btn" data-act="dismiss" ${replay ? 'disabled' : ''}>${esc(t('dismiss'))}</button></div></div>`).join('');
  const pri = window.__v10 ? window.__v10.priority() : null;
  const pol = v.policy;
  const checklist = (v.checklist || []).map((c) => `<label class="chk"><input type="checkbox" data-item="${esc(c.id)}" ${c.done ? 'checked' : ''} ${replay ? 'disabled' : ''}> ${esc(c.text)}${c.mandatory ? ' <b class="tag amber">REQUIRED</b>' : ''}</label>`).join('');
  el.innerHTML = `${latest}${pend}
    <div class="card"><div class="eyebrow">${esc(t('nextPriority'))}</div><p class="big">${esc(pri ? pri.text : '')}</p>${pri && pri.slot != null ? `<button class="btn small" id="openPri">${esc(ctx.zname(pri.slot))} →</button>` : ''}</div>
    <div class="card"><div class="eyebrow">${esc(t('policyCard'))}</div><p><b>${esc(ctx.modeLabel(v.mode, v.phase))}</b> · goal <span class="mono">${esc(pol.goal)}</span></p>
      <p class="muted small">${esc(t('provenance'))}: ${esc(pol.provenance === 'DEMO_ASSUMPTION' ? t('simTopo') : pol.provenance)}${v.profile ? ` · profile ${esc(v.profile.version)}` : ''}</p>
      ${pol.targets && pol.targets.length ? `<p class="small">${esc(t('tags').target)}: ${esc(pol.targets.map(ctx.zname).join(', '))}</p>` : ''}
      ${pol.blocked_targets && pol.blocked_targets.length ? `<p class="small warn">${esc(t('tags').blockedTarget)}: ${esc(pol.blocked_targets.map(ctx.zname).join(', '))}</p>` : ''}
      ${checklist ? `<div class="checklist">${checklist}</div>` : ''}</div>`;
  const fn = el.querySelector('#focusNext');
  if (fn) { let k = 0; fn.addEventListener('click', () => { const it = lc.items[k % lc.items.length]; k++; ctx.focusRoom(it.slot); ctx.spot([it.slot]); }); }
  const op = el.querySelector('#openPri'); if (op) op.addEventListener('click', () => ctx.nav('room', { slot: pri.slot }));
  el.querySelectorAll('[data-rsp] [data-act]').forEach((b) => b.addEventListener('click', () => decideReturn(ctx, b.closest('[data-rsp]').dataset.rsp, b.dataset.act, b)));
  el.querySelectorAll('[data-item]').forEach((c) => c.addEventListener('change', async () => {
    try { await ctx.api(`/api/sessions/${store.session().session_uuid}/protocol/check`, { method: 'POST', body: JSON.stringify({ item: c.dataset.item, done: c.checked, expected_op_rev: store.live().op_rev }) }); await store.refresh(true); }
    catch (e) { ctx.toast(e.message); await store.refresh(true); }
  }));
}

export async function decideReturn(ctx, id, act, btn) {
  const { store } = ctx;
  if (btn) btn.disabled = true;
  try {
    const p = store.live().pending.find((x) => x.id === id);
    const r = await ctx.api(`/api/sessions/${store.session().session_uuid}/responder-report/${id}/${act}`, { method: 'POST', body: JSON.stringify({ reviewed_op_rev: store.live().op_rev }) });
    await store.refresh(true);
    ctx.afterCommit({ kind: 'return', op_rev: store.live().op_rev, slots: p && p.slot != null ? [p.slot] : [],
      text: act === 'confirm' ? `${p ? p.name : ''}: responder return confirmed by coordinator → ${ctx.t('insp').UNCONFIRMED}. Smoke / access facts retained.` : `${p ? p.name : ''}: responder return dismissed.` });
    ctx.ui.panel === 'overview' && window.__v10.render();
    return r;
  } catch (e) { ctx.toast(e.message); await store.refresh(true); if (btn) btn.disabled = false; throw e; }
}

export function renderTeam(ctx, el) {
  const { t, esc, store } = ctx; const v = store.view();
  const asg = (v.assignments || []).map((a) => `<tr><td>${esc(a.assignee)}</td><td>${esc(t('tasks')[a.task] || a.task)}</td><td>${esc(ctx.zname(a.slot))}</td><td><span class="mono">${esc(t('asgStates')[a.state])}</span></td><td class="mono small">op ${a.op_rev}</td></tr>`).join('');
  el.innerHTML = `<table class="roles"><thead><tr>${t('roleH').map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${t('roles').map((r) => `<tr><td><b>${esc(r[0])}</b></td><td>${esc(r[1])}</td><td class="muted">${esc(r[2])}</td></tr>`).join('')}</tbody></table>
    <h3>${esc(t('assignments'))}</h3>${asg ? `<table class="asg"><tbody>${asg}</tbody></table>` : `<p class="muted">${esc(t('noAssignments'))}</p>`}<p class="muted small">${esc(t('asgNote'))}</p>`;
}

export async function renderReview(ctx, el) {
  const { t, esc, store } = ctx; const u = store.session().session_uuid;
  el.innerHTML = `<p class="muted">${esc(t('reviewIntro'))}</p><div id="revBody">…</div>`;
  let doc;
  try { doc = await ctx.api(`/api/sessions/${u}/closure`); }
  catch (e) { el.querySelector('#revBody').textContent = e.message; return; }
  const code = doc.clean ? 200 : 409;
  const body = el.querySelector('#revBody'); if (!body) return;
  if (doc.clean) {
    body.innerHTML = `<div class="card"><p>${esc(t('cleanOk'))}</p><p class="muted small">${esc(doc.scope_notice)}</p></div><button class="btn primary" id="revClean">${esc(t('signClean'))}</button>
      <button class="btn" id="revExport">${esc(t('exportRecord'))}</button><p id="revNote" class="muted small"></p>`;
    body.querySelector('#revClean').addEventListener('click', async () => {
      const r = await fetch(`/api/sessions/${u}/signoff`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); const d = await r.json();
      body.querySelector('#revNote').textContent = r.ok ? `${d.decision} · ${d.scope_notice || ''}` : (d.error || d.title || r.status); ctx.ui.lastSignoff = { status: r.status, decision: d.decision };
    });
  } else {
    const lists = Object.entries(t('exLabels')).map(([k, lbl]) => { const xs = doc[k] || []; if (!xs.length) return ''; return `<div class="lst" data-k="${k}"><b>${esc(lbl)} (${xs.length})</b>: ${esc(xs.map((x) => x.name).join(', '))}</div>`; }).join('');
    body.innerHTML = `<div class="card"><div class="eyebrow">${esc(t('unresolved'))}</div>${lists}</div>
      <label class="fld">${esc(t('reason'))}<textarea id="revReason" rows="2" maxlength="280"></textarea></label>
      <div class="row"><button class="btn" id="revKeep">${esc(t('keepOpen'))}</button><button class="btn primary" id="revSign" disabled>${esc(t('signExceptions'))}</button></div>
      <button class="btn" id="revExport">${esc(t('exportRecord'))}</button><p id="revNote" class="muted small"></p>`;
    const rs = body.querySelector('#revReason');
    rs.addEventListener('input', () => { body.querySelector('#revSign').disabled = rs.value.trim().replace(/\s+/g, ' ').length < 6; });
    body.querySelector('#revKeep').addEventListener('click', () => ctx.back());
    body.querySelector('#revSign').addEventListener('click', async () => {
      const r = await fetch(`/api/sessions/${u}/signoff`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: rs.value }) });
      const d = await r.json(); body.querySelector('#revNote').textContent = r.ok ? `${d.decision} · ${d.title}` : (d.error || r.status);
      ctx.ui.lastSignoff = { status: r.status, decision: d.decision };
    });
  }
  body.querySelector('#revExport').addEventListener('click', () => exportRecord(ctx, body.querySelector('#revNote')));
  ctx.ui.lastReview = { code, doc };
}

export async function exportRecord(ctx, noteEl, download = true) {
  const doc = await ctx.api(`/api/sessions/${ctx.store.session().session_uuid}/record`);
  ctx.ui.lastRecord = doc;
  if (download) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 1)], { type: 'application/json' }));
    a.download = `sweep-session-record-${doc.incident_id}.json`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  if (noteEl) noteEl.textContent = `SWEEP_SESSION_RECORD · ${doc.completion.status} · op ${doc.operational_revision} · ${doc.completion.unresolved_count} unresolved · chain ${String(doc.verification.chain_sha256).slice(0, 8)}`;
  return doc;
}

export async function showDiagnostics(ctx) {
  const { t, esc } = ctx; const sheet = ctx.$('sheet'); const back = ctx.$('sheetBack');
  const [h, sec] = await Promise.all([ctx.api('/api/health').catch(() => ({})), ctx.api('/api/security-report').catch(() => ({ results: [] }))]);
  const v = ctx.store.view();
  const rows = Object.entries(h).filter(([, x]) => x && typeof x === 'object' && 'state' in x).map(([k, x]) => `<tr><td>${esc(k)}</td><td class="mono">${esc(x.state)}</td><td class="muted small">${esc(x.detail || '')}</td></tr>`).join('');
  sheet.innerHTML = `<h2>${esc(t('diag').title)}</h2>
    <h3>${esc(t('diag').health)}</h3><table class="asg"><tbody>${rows}</tbody></table>
    <p class="small">${esc(t('diag').egress)}: <span class="mono">${esc(h.egress_policy || '?')}</span> · incident cloud calls counted by the console: <span class="mono">${esc(h.incident_cloud_calls ?? '?')}</span></p>
    <h3>${esc(t('diag').profile)}</h3><p class="small mono">${v.profile ? `${esc(v.profile.provenance)} · ${esc(v.profile.review)} · ${esc(v.profile.version)} · sha256 ${esc(v.profile.sha256.slice(0, 16))}…<br>policy ${esc(v.policy.policy_version)} · ${esc(v.policy.policy_sha256.slice(0, 16))}…` : esc(t('noTopology'))}</p>
    <p class="muted small">${v.profile ? esc(v.profile.note) : ''}</p>
    <h3>${esc(t('diag').security)}</h3><p class="small mono">${esc((sec.results || []).filter((r) => r.ok).length)}/${esc((sec.results || []).length)} passed</p>
    <h3>${esc(t('diag').compare)}</h3><div id="cmpOut" class="small muted">—</div><button class="btn small" id="cmpRun">Run</button>
    <div class="row"><button class="btn" id="sheetClose">${esc(t('diag').close)}</button></div>`;
  back.hidden = false;
  sheet.querySelector('#sheetClose').addEventListener('click', () => { back.hidden = true; });
  sheet.querySelector('#cmpRun').addEventListener('click', async () => {
    const lc = ctx.store.S.lastChange; const tr = lc && lc.words;
    if (!tr) { sheet.querySelector('#cmpOut').textContent = 'No report in this session yet.'; return; }
    const r = await ctx.api('/api/compare', { method: 'POST', body: JSON.stringify({ session_uuid: ctx.store.session().session_uuid, transcript: tr }) }).catch((e) => ({ error: e.message }));
    sheet.querySelector('#cmpOut').textContent = JSON.stringify(r).slice(0, 600);
  });
}

/** "Technology & evidence": what each component actually is in THIS run. Status words come from /api/health; everything else is a scoped statement. */
function techHtml(ctx) {
  const { esc } = ctx; const h = ctx.health() || {}; const st = (k) => (h[k] && h[k].state) || (typeof h[k] === 'string' ? h[k] : 'unknown');
  const row = (name, status, note) => `<tr><th scope="row">${esc(name)}</th><td><b>${esc(status)}</b></td><td class="muted">${esc(note)}</td></tr>`;
  return `<section class="card" id="techEvidence" aria-labelledby="techT"><h2 id="techT">Technology &amp; evidence</h2>
    <p class="small muted"><b>LOCAL RESPONSE MODE</b> · egress policy ${esc(h.egress_policy || 'unknown')} · cloud calls made by this console process during incidents: ${esc(h.incident_cloud_calls ?? 'unknown')}. This counter is not a proof that the whole computer or network is isolated; any no-external-requests test states its own scope.</p>
    <h3>1 · Preparation (optional, connected)</h3><table class="tech">${row('Google Gemini · plan proposal', 'optional path · not used in this incident', 'Image → proposed manifest only when you enable it, with internet and consent. A format validator is not proof the geometry is true; human mapping review is required. Source photos for KALLE: unreviewed.')}</table>
    <h3>2 · Response (local)</h3><table class="tech">${row('Speech-to-text', `Whisper · local — ${st('Whisper')}`, 'mlx-whisper worker configured for English; Russian speech is not claimed.')}
      ${row('Interpretation', `Qwen local — ${st('Qwen')} · Rules always available`, 'Qwen3.5-4B (llama-server :8092) or deterministic rules propose facts with exact quotes; the coordinator decides. Distil: training planned — no fine-tuned model artifact is loaded or claimed.')}
      ${row('Event log', `Local event log · chDB — ${st('chDB')}`, 'Local journal; not inherently immutable. Signatures and hash chains may reveal some changes, relative to key trust.')}
      ${row('Voice output', `Local voice output · Phonon — ${st('Phonon')}`, 'Speech OUTPUT only (English); used for readback only when a readback actually plays; not a speech recognizer.')}
      ${row('Signing', 'Ed25519 · signed', 'Authenticity and integrity relative to the provisioned key. It does not prove an observation is true.')}
      ${row('Sound data', 'ggwave · sound (when selected)', 'Small status frames, speaker→microphone. An emitted tone is not proof of receipt.')}</table>
    <h3>3 · Review (optional, connected)</h3><table class="tech">${row('ClickHouse Cloud sync', st('ClickHouseCloud') === 'off' ? 'Not connected' : String(st('ClickHouseCloud')), 'Optional recovery sync, only on explicit action with consent; off during the offline incident.')}</table>
    <h3>4 · Security &amp; audit</h3><table class="tech">${row('Local security checks', 'scripts/security-check.py · not run from this screen', 'Your own checks, not a third-party scan.')}${row('Aikido', 'not connected', 'No Aikido integration or result is claimed.')}${row('Cortea', 'not connected', 'A signed session record is not a legally valid or Cortea-approved audit.')}</table></section>`;
}

export function renderHow(ctx, el) {
  const { t, esc, store } = ctx; const v = store.view(); const lc = store.S.lastChange; const h = ctx.health() || {}; const ho = ctx.ui.handoff || {};
  const ev = [
    lc && lc.words ? `“${lc.words}” · ${lc.source || ''} · Whisper ${(h.Whisper || {}).state || '?'}` : `${t('how').none} · Whisper ${(h.Whisper || {}).state || '?'}`,
    lc && lc.items ? `${lc.engine || ''} · ${lc.items.map((i) => `${i.name}: ${t('insp')[i.after.inspection]}`).join('; ')}` : t('how').none,
    `op ${v.op_rev} · ${ctx.modeLabel(v.mode, v.phase)} · ${v.profile ? v.profile.provenance : 'NO_TOPOLOGY'} · ${Object.entries(v.counts).map(([k, n]) => `${t('counts')[k]} ${n}`).join(' · ')}`,
    ho.status ? `0x05 op ${ho.status.op_rev} · ${ho.status.chars} chars${ho.context && ho.context.payload ? ' + context' : ''} · ${(ho.states || []).join(' → ')} · pending returns ${v.pending.length}` : `${t('how').none} · pending returns ${v.pending.length}`,
  ];
  el.innerHTML = `<span class="eyebrow">${esc(t('how').title)}</span><h1>${esc(t('how').lead)}</h1><div class="howGrid">${t('how').steps.map((s, i) => `<article data-step="${i}" tabindex="0"><span class="num mono">${esc(s[0])}</span><p>${esc(s[1])}</p><div class="evidence"><span class="eyebrow">${esc(t('how').latest)}</span><p class="small">${esc(ev[i])}</p></div></article>`).join('')}</div>`;
  ctx.$('howBack').textContent = '← ' + t('how').backToBuilding;
  el.insertAdjacentHTML('beforeend', techHtml(ctx));
  el.querySelectorAll('[data-step]').forEach((a) => a.addEventListener('click', () => { ctx.showHow(false); const i = +a.dataset.step; ctx.nav(i < 2 ? 'report' : i === 3 ? 'share' : 'overview'); }));
}

export async function importPlan(ctx, file) {
  if (!file) return;
  try {
    const m = JSON.parse(await file.text());
    const r = await ctx.api('/api/sessions', { method: 'POST', body: JSON.stringify({ manifest: m }) });
    await ctx.openIncident(r.session_uuid); ctx.toast(ctx.t('toasts').importOk);
  } catch (e) { ctx.toast(e.message); }
}
