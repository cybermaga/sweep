// SWEEP v10 · Record report: transcript → interpretation (proposal, no mutation) → explicit Apply (server-side commit).
// Input intent is explicit: this panel only ever writes reports; the assistant panel only ever asks questions.
import { ConsoleAudio } from '/static/audio.js';


const audio = new ConsoleAudio({});
const F = { callsign: 'Alpha', transcript: '', original: null, input: 'type', lang: 'en', engine: null, proposal: null, busy: false, error: null, stale: false, rec: null };
export const form = F;

function engineDefault(ctx) { const q = ((ctx.health() || {}).Qwen || {}).state; return q === 'ready' ? 'qwen' : 'rules'; }

export function render(ctx, el, args = {}) {
  const { t, esc } = ctx;
  if (args.prefill && el.dataset.prefilled !== args.prefill) { F.transcript = args.prefill; F.proposal = null; el.dataset.prefilled = args.prefill; }
  if (!F.engine) F.engine = engineDefault(ctx);
  if (!el.querySelector('#rpForm')) {
    safeFill(el, `<form id="rpForm" autocomplete="off">
      <label class="fld">${esc(t('reporter'))}<input id="rpCs" maxlength="24"></label>
      <p class="muted small" id="rpProv"></p>
      <div class="row seg" role="group"><button type="button" class="btn small" id="rpType"></button><button type="button" class="btn small" id="rpMic"></button>
        <label class="small inl">${esc(t('inLang'))} <select id="rpLang"><option value="en">EN</option><option value="ru">RU</option></select></label>
        <label class="small inl">${esc(t('engine'))} <select id="rpEng"><option value="qwen">Qwen (local)</option><option value="rules">Rules</option></select></label></div>
      <div id="rpMicRow" class="micRow" hidden><button type="button" class="btn" id="rpHold">●</button><span id="rpMicState" class="small muted"></span></div>
      <label class="fld">${esc(t('transcript'))}<textarea id="rpText" rows="4" maxlength="4000"></textarea></label>
      <p class="muted small" id="rpOrig" hidden></p>
      <div class="row"><button type="submit" class="btn primary" id="rpAnalyze"></button></div>
    </form><div id="rpOut" aria-live="polite"></div>`);
    const f = el.querySelector('#rpForm');
    f.addEventListener('submit', (e) => { e.preventDefault(); analyze(ctx, el); });
    el.querySelector('#rpCs').addEventListener('input', (e) => { F.callsign = e.target.value; prov(); });
    el.querySelector('#rpText').addEventListener('input', (e) => { F.transcript = e.target.value; if (F.proposal) { F.proposal = null; ctx.setProposal(null); draw(); } });
    el.querySelector('#rpType').addEventListener('click', () => { F.input = 'type'; sync(); });
    el.querySelector('#rpMic').addEventListener('click', () => { F.input = 'mic'; sync(); });
    el.querySelector('#rpLang').addEventListener('change', (e) => { F.lang = e.target.value; sync(); });
    el.querySelector('#rpEng').addEventListener('change', (e) => { F.engine = e.target.value; });
    const hold = el.querySelector('#rpHold');
    hold.addEventListener('pointerdown', (e) => { e.preventDefault(); micDown(ctx, el); });
    hold.addEventListener('pointerup', () => micUp(ctx, el)); hold.addEventListener('pointerleave', () => F.rec && micUp(ctx, el));
    el.querySelector('#rpCs').value = F.callsign; el.querySelector('#rpText').value = F.transcript;
    el.querySelector('#rpLang').value = F.lang; el.querySelector('#rpEng').value = F.engine;
  }
  function prov() { el.querySelector('#rpProv').textContent = t('onBehalf')((F.callsign || '—').trim() || '—'); }
  function sync() {
    if (!el.querySelector('#rpType')) return;                  // the panel was replaced (e.g. after Apply)
    el.querySelector('#rpType').textContent = t('inType'); el.querySelector('#rpMic').textContent = t('inMic');
    el.querySelector('#rpType').setAttribute('aria-pressed', String(F.input === 'type')); el.querySelector('#rpMic').setAttribute('aria-pressed', String(F.input === 'mic'));
    const ruMic = F.input === 'mic' && F.lang === 'ru';
    el.querySelector('#rpMicRow').hidden = F.input !== 'mic';
    el.querySelector('#rpHold').disabled = ruMic || ctx.store.isReplay();
    el.querySelector('#rpMicState').textContent = ruMic ? t('micEnOnly') : F.rec ? t('micRec') : t('micIdle');
    el.querySelector('#rpText').placeholder = t('phPlaceholder');
    el.querySelector('#rpAnalyze').textContent = F.busy ? t('analyzing') : t('analyze');
    el.querySelector('#rpAnalyze').disabled = F.busy || ctx.store.isReplay();
    const o = el.querySelector('#rpOrig'); o.hidden = !F.original; if (F.original) o.textContent = `${t('original')}: “${F.original}”`;
  }
  function draw() { drawOut(ctx, el); }
  F._sync = sync;
  prov(); sync(); draw();
}

function drawOut(ctx, el) {
  const { t, esc } = ctx; const out = el.querySelector('#rpOut'); if (!out) return;
  const p = F.proposal;
  if (F.error) { safeFill(out, `<div class="card bad"><p>${esc(F.error)}</p>${F.stale ? `<button class="btn" id="rpRe">${esc(t('analyze'))}</button>` : ''}</div>`); const b = out.querySelector('#rpRe'); if (b) b.addEventListener('click', () => analyze(ctx, el)); return; }
  if (!p) { out.replaceChildren(); return; }
  const rows = p.items.map((i) => `<div class="delta" data-slot="${i.slot}"><b>${esc(i.name)}</b><span>${esc(t('insp')[i.before.inspection])} → <span class="st ins-${i.after.inspection}">${esc(t('insp')[i.after.inspection])}</span>
      ${i.after.smoke !== i.before.smoke ? ` · ${esc(i.after.smoke ? t('tags').smoke : 'smoke negated')}` : ''}${i.after.door !== i.before.door ? ` · ${esc(i.after.door === 'LOCKED' ? t('tags').door : 'door open')}` : ''}${i.correction ? ` · <i>${esc(t('correction'))}</i>` : ''}</span>
      <q class="small">${esc(i.quote)}</q></div>`).join('');
  safeFill(out, `<div class="card proposal st-${p.status}" id="rpCard"><div class="eyebrow">${esc(t('proposedNote'))}</div>
    <p><b class="pstat">${esc(t('propStatus')[p.status])}</b> · <span class="mono small">${esc(p.engine)} · base op ${p.base_op_rev}</span></p>
    <q>${esc(p.transcript)}</q>${rows ? `<div class="deltas">${rows}</div>` : ''}${p.issue ? `<p class="warn">${esc(p.issue)}</p>` : ''}
    <div class="row">${p.status === 'READY_TO_APPLY' ? `<button class="btn primary" id="rpApply">${esc(t('apply'))}</button>` : `<button class="btn" id="rpRecord">${esc(t('recordNoChange'))}</button>`}<button class="btn" id="rpCancel">${esc(t('cancelProposal'))}</button></div></div>`);
  const a = out.querySelector('#rpApply'); if (a) a.addEventListener('click', () => commit(ctx, el));
  const r = out.querySelector('#rpRecord'); if (r) r.addEventListener('click', () => commit(ctx, el));
  out.querySelector('#rpCancel').addEventListener('click', () => { F.proposal = null; ctx.setProposal(null); drawOut(ctx, el); });
}

export async function analyze(ctx, el, opts = {}) {
  const { store } = ctx;
  if (F.busy) return null;
  const text = (opts.transcript ?? F.transcript).trim();
  if (!text) return null;
  F.busy = true; F.error = null; F.stale = false; F.proposal = null; ctx.setProposal(null);
  if (el && F._sync) { F._sync(); drawOut(ctx, el); }
  try {
    const cs = (opts.callsign ?? F.callsign).trim();
    const p = await ctx.api('/api/reports/analyze', { method: 'POST', body: JSON.stringify({ session_uuid: store.session().session_uuid, request_id: ctx.rid('an'),
      source: opts.source || (F.input === 'mic' && F.original ? 'mic' : 'typed'), engine: opts.engine || F.engine || 'rules', transcript: text, expected_op_rev: store.live().op_rev, ...(cs ? { callsign: cs } : {}) }) });
    p.commitId = ctx.rid('cm'); p.who = cs || 'unnamed reporter';
    F.proposal = p; ctx.setProposal(p);
    return p;
  } catch (e) { F.error = e.message; F.stale = e.status === 409; ctx.setProposal(null); if (e.status === 409) await store.refresh(true); throw e; }
  finally { F.busy = false; if (el && F._sync) { F._sync(); drawOut(ctx, el); } }
}

export async function commit(ctx, el) {
  const { store, t } = ctx; const p = F.proposal; if (!p || F.busy) return null;
  F.busy = true;
  try {
    const r = await ctx.api('/api/reports/commit', { method: 'POST', body: JSON.stringify({ session_uuid: store.session().session_uuid, proposal_id: p.proposal_id, expected_op_rev: store.live().op_rev, request_id: p.commitId }) });
    await store.refresh(true);
    const slots = p.items.map((i) => i.slot);
    ctx.afterCommit({ kind: 'report', who: `${p.who} (entered by coordinator; self-declared)`, words: p.transcript, items: p.items, issue: r.outcome === 'ACCEPTED' ? null : `${t('recorded')}: ${r.issue || r.outcome}`,
      engine: `${p.engine} · ${r.outcome === 'ACCEPTED' ? t('applied') : t('recorded')}`, op_rev: store.live().op_rev, at: new Date().toISOString(), slots, invalidated: r.invalidated_paths || [], source: p.source });
    F.proposal = null; F.transcript = ''; F.original = null; ctx.setProposal(null);
    if (el) { const ta = el.querySelector('#rpText'); if (ta) ta.value = ''; }
    ctx.nav('overview');
    return r;
  } catch (e) {
    F.error = e.status === 409 ? t('stale') : e.message; F.stale = e.status === 409 || e.status === 404; F.proposal = null; ctx.setProposal(null);
    await store.refresh(true); if (el) drawOut(ctx, el); throw e;
  } finally { F.busy = false; if (el && F._sync) F._sync(); }
}

async function micDown(ctx, el) {
  if (F.rec || F.lang === 'ru') return;
  try { if (!audio.stream) await audio.openMic(null); audio.start({}); F.rec = { at: Date.now() }; F._sync && F._sync(); }
  catch (e) { ctx.toast(`Microphone unavailable: ${e.message}`); }
}
async function micUp(ctx, el) {
  if (!F.rec) return; F.rec = null; F._sync && F._sync();
  const r = audio.stop(); if (!r || r.dur < 0.4 || r.rms < 0.002) { ctx.toast('No speech captured.'); return; }
  el.querySelector('#rpMicState').textContent = ctx.t('micTrans');
  try {
    const res = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: r.wav }); const j = await res.json();
    if (!res.ok) throw new Error(j.error || res.status);
    if (j.silence || !j.transcript) { ctx.toast('Silence — nothing captured.'); return; }
    F.original = j.transcript; F.transcript = j.transcript; el.querySelector('#rpText').value = j.transcript;
  } catch (e) { ctx.toast(`Transcription failed: ${e.message}`); }
  finally { F._sync && F._sync(); }
}
