// SWEEP v10 · offline assistant (read-only). Explicit Ask mode: a question never becomes a report, whatever its wording.
// Answers carry the model / fallback that produced them, the snapshot revision and a stale flag with Refresh.
const G = { msgs: [], busy: false };
export const guide = G;

export function render(ctx, el) {
  const { t, esc } = ctx;
  if (!el.querySelector('#gForm')) {
    el.innerHTML = `<p class="muted small">${esc(t('readOnly'))}</p><div class="gPills" id="gPills"></div><div class="gChat" id="gChat" aria-live="polite"></div>
      <form id="gForm" class="row" autocomplete="off"><input id="gIn" maxlength="600" aria-label="${esc(t('askPh'))}"><button class="btn primary" id="gGo" type="submit"></button></form>`;
    el.querySelector('#gForm').addEventListener('submit', (e) => { e.preventDefault(); const q = el.querySelector('#gIn').value.trim(); if (q) { el.querySelector('#gIn').value = ''; ask(ctx, q, el); } });
    el.querySelector('#gPills').addEventListener('click', (e) => { const b = e.target.closest('[data-q]'); if (b) ask(ctx, t('quick')[+b.dataset.q], el); });
    el.querySelector('#gChat').addEventListener('click', (e) => {
      const r = e.target.closest('[data-room]'); if (r) { ctx.focusRoom(+r.dataset.room); return; }
      const a = e.target.closest('[data-cta]'); if (a) cta(ctx, JSON.parse(a.dataset.cta));
      const f = e.target.closest('[data-refresh]'); if (f) ask(ctx, f.dataset.refresh, el);
    });
  }
  el.querySelector('#gIn').placeholder = t('askPh'); el.querySelector('#gGo').textContent = t('askBtn'); el.querySelector('#gGo').disabled = G.busy;
  el.querySelector('#gPills').innerHTML = t('quick').map((q, i) => `<button class="btn tiny" data-q="${i}" type="button">${esc(q)}</button>`).join('');
  draw(ctx, el);
}

function draw(ctx, el) {
  const { t, esc } = ctx; const box = el.querySelector('#gChat'); if (!box) return;
  const live = ctx.store.live();
  box.innerHTML = G.msgs.map((m) => m.me ? `<div class="gMsg me">${esc(m.text)}</div>` : m.pending ? '<div class="gMsg ai pending">…</div>' : m.error ? `<div class="gMsg ai bad">${esc(m.error)}</div>` : (() => {
    const r = m.r; const stale = r.stale || (live && live.op_rev !== r.snapshot_op_rev);
    const src = r.source === 'qwen' ? t('srcModel') : r.source === 'template' ? t('srcTemplate') : t('srcFallback');
    const ev = Object.values(r.evidence || {}).flat().filter(Boolean);
    return `<div class="gMsg ai" data-source="${esc(r.source)}"><p>${esc(r.answer)}</p>
      ${(r.focus_slots || []).length ? `<div class="chips">${r.focus_slots.map((s) => `<button class="roomChip" data-room="${s}" type="button">${esc(ctx.zname(s))}</button>`).join('')}</div>` : ''}
      ${r.cta && r.cta.action ? `<button class="btn small" data-cta='${esc(JSON.stringify(r.cta))}' type="button">${esc(ctaLabel(ctx, r.cta))}</button>` : ''}
      <div class="gMeta mono small">${esc(src)} · ${esc(t('snapshotRev')(r.snapshot_op_rev))} · ${r.ms} ms${ev.length ? ` · evidence ${esc(ev.slice(0, 3).join(', '))}` : ''}${r.voice_note ? ` · ${esc(r.voice_note)}` : ''}</div>
      ${stale ? `<p class="warn small">${esc(t('staleAns'))} <button class="btn tiny" data-refresh="${esc(m.q)}" type="button">${esc(t('refresh'))}</button></p>` : ''}</div>`;
  })()).join('');
  box.scrollTop = box.scrollHeight;
}

function ctaLabel(ctx, c) {
  if (c.action === 'open_room') return `${ctx.zname(c.slot)} →`;
  if (c.action === 'review_responder') return ctx.t('needsReview');
  if (c.action === 'finish') return ctx.t('menu').review;
  return ctx.t('panels').overview;
}
function cta(ctx, c) {
  if (c.action === 'open_room') ctx.nav('room', { slot: c.slot });
  else if (c.action === 'finish') ctx.nav('review');
  else ctx.nav('overview');
}

export async function ask(ctx, q, el) {
  if (G.busy) return null;
  G.busy = true; G.msgs.push({ me: true, text: q }); const slot = { pending: true, q }; G.msgs.push(slot);
  if (el) draw(ctx, el);
  try {
    const r = await ctx.api('/api/assistant', { method: 'POST', body: JSON.stringify({ session_uuid: ctx.store.session().session_uuid, question: q, lang: ctx.lang() }) });
    Object.assign(slot, { pending: false, r });
    return r;
  } catch (e) { Object.assign(slot, { pending: false, error: e.message }); return null; }
  finally { G.busy = false; G.msgs = G.msgs.slice(-24); const p = document.getElementById('panelBody'); if (ctx.ui.panel === 'assistant' && p) render(ctx, p); }
}
