// SWEEP v10 · Share with responder: setup QR (real receiver URL) · signed status (unchanged 0x05) → signed context (separate
// envelope), one enlarged QR at a time · optional sound · honest, independent transfer states · responder return intake.
import qrcode from '/vendor/qrcode.mjs';
import { ConsoleAudio } from '/static/audio.js';

const audio = new ConsoleAudio({});
const H = { setup: null, status: null, context: null, op_rev: null, step: 1, states: [], sound: null, demo: null, receiptOperator: false, limit: null, floor: null, floorWhy: null, groups: null, view: 'groups', busy: false, cam: null };
export const handoff = H;

export function reset() { Object.assign(H, { status: null, context: null, floor: null, floorWhy: null, groups: null, op_rev: null, step: 1, states: [], sound: null, demo: null, receiptOperator: false, limit: null, busy: false }); stopCam(); }
export function leave() { stopCam(); }

export function drawQr(canvas, payload) {
  const g = canvas.getContext('2d'); g.clearRect(0, 0, canvas.width, canvas.height);
  if (!payload) return null;
  const q = qrcode(0, 'M'); q.addData(payload); q.make(); const n = q.getModuleCount();
  const quiet = 4, m = Math.floor(canvas.width / (n + 2 * quiet)), o = Math.floor((canvas.width - m * n) / 2);
  g.imageSmoothingEnabled = false; g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, canvas.width, canvas.height); g.fillStyle = '#000000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) g.fillRect(o + c * m, o + r * m, m, m);
  return { payload, modules: n, ecc: 'M', quiet: Math.floor(o / m), module_px: m };
}

export function render(ctx, el) {
  const { t, esc, store } = ctx; ctx.ui.handoff = H;
  const v = store.live(); const replay = store.isReplay();
  if (!H.setup) ctx.api('/api/setup').then((s) => { H.setup = s; if (ctx.ui.panel === 'share') render(ctx, el); }).catch(() => {});
  const nZones = store.manifest() ? store.manifest().zones.length : 0, over = nZones > 16;        // compact 0x05 carries at most 16 zones: say so before anything is attempted
  const limitText = over ? `${H.limit || t('limit16')(nZones)} · ${t('floorNote')}` : H.limit;
  const superseded = (H.status || H.floor) && v && v.op_rev !== H.op_rev;
  const exp = (H.status || H.floor) ? (H.status || H.floor).expires_at - Math.floor(Date.now() / 1000) : null;
  const useGroups = !!(H.groups && H.view === 'groups' && !H.status);
  const cur = useGroups ? H.groups : H.floor ? H.floor : (H.step === 1 ? H.status : H.context);
  const curPayload = cur && cur.payload;
  const gx = H.groups; const gname = (i) => (gx && gx.groups[i]) ? gx.groups[i] : null;
  const codeTxt = { 0: 'Not fully checked / unknown', 1: 'Reported clear (every member)', 3: 'Recheck required', 6: 'Person reported somewhere in this zone' };
  const groupHtml = useGroups ? `<p class="small stepLbl" id="hoStep">16 logical zones · compact signed status (0x05)</p>
        <canvas id="hoQr" width="420" height="420" class="qr" aria-label="Signed compact status QR, 16 logical zones"></canvas>
        <p class="mono small">0x05 · ${gx.chars} chars · ${gx.bytes} bytes · op ${gx.op_rev} · ${esc(gx.incident_id)} · group manifest ${esc(gx.group_manifest_sha256.slice(0, 12))} · mapping ${esc(gx.mapping_sha256.slice(0, 12))}</p>
        <p class="warn small" id="hoGroupLoss">${esc(gx.label)}. One 3-bit code per zone cannot carry person + smoke + locked together, which room, the mode, or any route. A person in one room means a person somewhere in that zone; a single locked room never makes the whole zone “locked”. Send a separately verified context for details. Physical iPhone scan: not verified yet.</p>
        <div class="ibCounts"><span><b>Zones</b> (of ${gx.group_counts.denominator}): ${gx.group_counts.person} person · ${gx.group_counts.recheck} recheck · ${gx.group_counts.clear} clear · ${gx.group_counts.unknown} unknown</span><br><span><b>Rooms</b> (of ${gx.room_counts.denominator}): ${gx.room_counts.PERSON_INSIDE} person · ${gx.room_counts.UNCONFIRMED} recheck · ${gx.room_counts.REPORTED_CLEAR} clear · ${gx.room_counts.NO_REPORT} no report</span></div>
        <p class="small ${exp != null && exp <= 0 ? 'warn' : 'muted'}" id="hoExp">${exp != null ? esc(exp > 0 ? t('expires')(`${Math.floor(exp / 60)}:${String(exp % 60).padStart(2, '0')}`) : t('expired')) : ''}</p>
        <div class="row"><button class="btn small" id="hoBig">${esc(t('enlarge'))}</button><button class="btn small" id="hoSound" ${H.sound === 'playing' || superseded ? 'disabled' : ''}>${esc(t('playSound'))} (ggwave · status only)</button><button class="btn small" id="hoOp">${esc(t('receiptOperator'))}</button></div>
        <details class="card" id="hoLegend" open><summary>16-zone legend · members · checked N / M</summary><ol class="small ibLegend">${gx.groups.map((g) => `<li><b>${g.index + 1} · ${esc(g.name)}</b> — ${esc(codeTxt[g.code])} · checked ${g.checked} / ${g.members}${g.compact_loses_detail ? ' · <span class="warn">code 6/3 hides detail</span>' : ''}<br><span class="muted">${g.rows.map((r) => `${esc(r.name)}${r.inspection === 'REPORTED_CLEAR' ? ' ✓' : r.inspection === 'PERSON_INSIDE' ? ' ⚠person' : r.inspection === 'UNCONFIRMED' ? ' ↻' : ' ·'}${r.smoke ? ' smoke' : ''}${r.locked ? ' locked' : ''}${r.stale ? ' (stale)' : ''}`).join(', ')}</span></li>`).join('')}</ol><p class="small muted">Rehearsal abstraction of the 39 photographed spaces; restrooms assigned by proximity; not reviewed. Full-room detail stays in the coordinator view.</p></details>
        <ol class="states" id="hoStates">${statesHtml(ctx)}</ol>` : '';
  const viewSel = (H.groups && H.floor) ? `<div class="seg" role="group" aria-label="Transfer type"><button type="button" id="hoVGroups" aria-pressed="${H.view === 'groups'}">16 logical zones · 0x05</button><button type="button" id="hoVFloor" aria-pressed="${H.view === 'floor'}">Full floor · 39 rooms · signed QR v1</button></div>` : '';
  const floorHtml = useGroups ? viewSel + groupHtml : H.floor ? `${viewSel}${superseded ? `<p class="warn" id="hoSuper">${esc(t('superseded')(v.op_rev))}</p><button class="btn" id="hoPrepare">${esc(t('prepare'))}</button>` : ''}
        <p class="small stepLbl" id="hoStep">${esc(t('floorStep'))}</p>
        <canvas id="hoQr" width="420" height="420" class="qr" aria-label="${esc(t('floorStep'))}"></canvas>
        <p class="mono small">SWEEP_FLOOR_SNAPSHOT v1 · ${H.floor.n} rooms · ${H.floor.chars} chars · ${H.floor.bytes} bytes · op ${H.floor.op_rev} · ${esc(H.floor.incident_id)}${H.floor.mode !== 'none' ? ' · ' + esc(H.floor.mode) : ''} · ${esc(H.floor.provenance)}</p>
        <p class="warn small" id="hoFloorLimits">${esc(t('floorLimits'))}</p>
        <p class="small ${exp != null && exp <= 0 ? 'warn' : 'muted'}" id="hoExp">${exp != null ? esc(exp > 0 ? t('expires')(`${Math.floor(exp / 60)}:${String(exp % 60).padStart(2, '0')}`) : t('expired')) : ''}</p>
        <div class="row"><button class="btn small" id="hoBig" ${curPayload ? '' : 'disabled'}>${esc(t('enlarge'))}</button><button class="btn small" id="hoOp">${esc(t('receiptOperator'))}</button></div>
        <ol class="states" id="hoStates">${statesHtml(ctx)}</ol>` : (H.floorWhy ? `<p class="warn" id="hoFloorWhy">${esc(H.floorWhy)}</p>` : '');
  el.innerHTML = `
    <button class="btn primary" id="hoFull" type="button">Open the full-screen phone setup &amp; transfer view</button>
    <section class="card"><div class="eyebrow">${esc(t('setupPhone'))}</div>
      <p class="small">${esc(t('setupQr'))}</p>
      ${H.setup && H.setup.receiver_url ? `<canvas id="setupQr" width="168" height="168" class="qr small" aria-label="${esc(t('setupQr'))}"></canvas><p class="mono small sel">${esc(H.setup.receiver_url)}</p>
        <p class="small ${H.setup.reachable_from_this_mac ? 'ok' : 'warn'}">${esc(H.setup.reachable_from_this_mac ? t('reachable') : t('unreachable'))}</p>` : '<p class="muted small">…</p>'}
      <p class="muted small">${esc(t('setupNote'))}</p><p class="warn small">${esc(t('setupUnverified'))}</p></section>
    <section class="card"><div class="eyebrow">${esc(t('sendUpdate'))}</div>
      ${replay ? `<p class="warn">${esc(t('replayLocked'))}</p>` : ''}
      ${limitText ? `<p class="warn" id="hoLimit">${esc(limitText)}</p>` : ''}
      ${H.floor || useGroups ? floorHtml : !H.status ? `<button class="btn primary" id="hoPrepare" ${replay || H.busy || (over && H.floorWhy) ? 'disabled' : ''}>${esc(H.busy ? t('preparing') : t('prepare'))}</button>` : `
        ${superseded ? `<p class="warn" id="hoSuper">${esc(t('superseded')(v.op_rev))}</p><button class="btn" id="hoPrepare">${esc(t('prepare'))}</button>` : ''}
        <p class="small stepLbl" id="hoStep">${esc(H.step === 1 ? t('stepStatus') : t('stepContext'))}</p>
        ${curPayload ? `<canvas id="hoQr" width="300" height="300" class="qr" aria-label="${esc(H.step === 1 ? t('stepStatus') : t('stepContext'))}"></canvas>
          <p class="mono small">${H.step === 1 ? `0x05 · ${H.status.chars} chars · ${H.status.bytes} bytes · op ${H.status.op_rev} · ${esc(H.status.incident_id)}` : `SWEEP_OPERATION_CONTEXT v1 · ${H.context.chars} chars · ${esc(H.context.mode)}${H.context.phase ? ' · ' + esc(H.context.phase) : ''} · ${esc(H.context.provenance)}`}</p>`
          : `<p class="warn" id="hoNoCtx">${esc(t('statusOnly'))}${H.context && H.context.unsupported ? ' — ' + esc(H.context.unsupported) : ''}</p>`}
        <p class="small ${exp != null && exp <= 0 ? 'warn' : 'muted'}" id="hoExp">${exp != null ? esc(exp > 0 ? t('expires')(`${Math.floor(exp / 60)}:${String(exp % 60).padStart(2, '0')}`) : t('expired')) : ''}</p>
        <div class="row"><button class="btn small" id="hoPrev" ${H.step === 1 ? 'disabled' : ''}>${esc(t('prev'))}</button><button class="btn small" id="hoNext" ${H.step === 2 ? 'disabled' : ''}>${esc(t('next'))}</button><button class="btn small" id="hoBig" ${curPayload ? '' : 'disabled'}>${esc(t('enlarge'))}</button></div>
        <div class="row"><button class="btn small" id="hoSound" ${H.sound === 'playing' || superseded ? 'disabled' : ''}>${esc(t('playSound'))}</button><button class="btn small" id="hoOp">${esc(t('receiptOperator'))}</button></div>
        <ol class="states" id="hoStates">${statesHtml(ctx)}</ol>`}
    </section>
    <section class="card"><div class="eyebrow">${esc(t('unsignedReturn'))}</div>
      <div class="row"><button class="btn small" id="hoScan" ${replay ? 'disabled' : ''}>${esc(H.cam ? 'Stop camera' : t('scanReturn'))}</button></div>
      <video id="hoCam" playsinline muted ${H.cam ? '' : 'hidden'}></video><canvas id="hoCamC" hidden></canvas>
      <div class="row"><input id="hoPaste" maxlength="600" placeholder="SRR1.…" aria-label="${esc(t('pasteReturn'))}"><button class="btn small" id="hoPasteGo" ${replay ? 'disabled' : ''}>${esc(t('pasteReturn'))}</button></div>
      <p class="muted small" id="hoRetNote"></p></section>
    <details class="card" id="hoSim" ${H.simOpen ? 'open' : ''}><summary>${esc(t('previewSim'))}</summary>
      <p class="muted small">Simulation inside this console. Not a physical phone; no physical receipt is inferred.</p>
      ${ctx.ui.physical ? '<p class="warn small">Physical mode: the simulator is disabled — use sound or QR on a real prepared phone.</p>' : `<iframe id="hoFrame" title="${esc(t('previewSim'))}" src="${H.simOpen ? '/phone/receive' : 'about:blank'}"></iframe>
      <div class="row"><button class="btn small" id="hoDemo" ${H.status && !superseded ? '' : 'disabled'}>Verify on simulator</button></div><p class="small" id="hoDemoNote">${esc(H.demo || '')}</p>`}</details>`;
  if (H.setup && H.setup.receiver_url) drawQr(el.querySelector('#setupQr'), H.setup.receiver_url);
  if (curPayload) { ctx.ui.qr = { ...drawQr(el.querySelector('#hoQr'), curPayload), step: H.step }; if (!H.states.includes('shown')) H.states.push('shown'); }
  const on = (id, f) => { const b = el.querySelector(id); if (b) b.addEventListener('click', f); };
  on('#hoPrepare', () => prepare(ctx, el));
  on('#hoPrev', () => { H.step = 1; render(ctx, el); });
  on('#hoNext', () => { H.step = 2; render(ctx, el); });
  on('#hoBig', () => enlarge(ctx));
  on('#hoSound', () => playSound(ctx, el));
  on('#hoFull', () => ctx.openTransfer && ctx.openTransfer());
  on('#hoVGroups', () => { H.view = 'groups'; render(ctx, el); }); on('#hoVFloor', () => { H.view = 'floor'; render(ctx, el); });
  if (ctx.process) ctx.process.share(H);
  on('#hoOp', () => { H.receiptOperator = true; render(ctx, el); });
  on('#hoScan', () => (H.cam ? (stopCam(), render(ctx, el)) : scanReturn(ctx, el)));
  on('#hoPasteGo', () => submitReturn(ctx, el, el.querySelector('#hoPaste').value.trim()));
  on('#hoDemo', () => demoVerify(ctx, el));
  const det = el.querySelector('#hoSim'); if (det) det.addEventListener('toggle', () => { if (det.open !== !!H.simOpen) { H.simOpen = det.open; render(ctx, el); } });
  clearInterval(H.tick); if (H.status) H.tick = setInterval(() => { const e = el.querySelector('#hoExp'); if (!e || ctx.ui.panel !== 'share') { clearInterval(H.tick); return; } const s = H.status.expires_at - Math.floor(Date.now() / 1000); e.textContent = s > 0 ? t('expires')(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`) : t('expired'); }, 1000);
}

export function statesHtml(ctx) {
  const { t, esc } = ctx; const s = t('states');
  const items = [['prepared', s.prepared + (H.status ? ` · op ${H.status.op_rev}` : ''), true], ['shown', s.shown, H.states.includes('shown')],
    ['sound', H.sound === 'playing' ? t('soundPlaying') : H.sound === 'emitted' ? `${t('soundEmitted')}${H.soundMs ? ` · ${(H.soundMs / 1000).toFixed(1)} s` : ''}` : H.sound === 'failed' ? t('soundFailed') : '—', !!H.sound],
    ['receipt', H.receiptOperator ? `${t('receiptOperator')} — ${t('receiptOperatorNote')}` : s.receipt, true],
    ['demo', H.demo || '', !!H.demo]];
  return items.filter((x) => x[2]).map(([k, l]) => `<li data-state="${k}">${esc(l)}</li>`).join('');
}

export async function prepare(ctx, el) {
  const { store } = ctx; if (H.busy) return null;
  H.busy = true; H.limit = null; if (el) render(ctx, el);
  try {
    const r = await ctx.api(`/api/sessions/${store.session().session_uuid}/transfer`, { method: 'POST', body: JSON.stringify({ expected_op_rev: store.live().op_rev }) });
    if (!r.status) {
      Object.assign(H, { limit: r.limit, status: null, context: null, floor: r.floor && r.floor.payload ? r.floor : null, floorWhy: r.floor && r.floor.unsupported ? r.floor.unsupported : null,
        groups: r.groups && r.groups.payload ? r.groups : null, view: 'groups' });
      if (H.floor || H.groups) Object.assign(H, { op_rev: r.op_rev, step: 1, states: ['prepared'], sound: null, demo: null, receiptOperator: false, key: r.public_key_b64 });
      return r;
    }
    H.floor = null; H.floorWhy = null; H.groups = null;
    Object.assign(H, { status: r.status, context: r.context, op_rev: r.op_rev, step: 1, states: ['prepared'], sound: null, demo: null, receiptOperator: false, key: r.public_key_b64 });
    return r;
  } catch (e) { ctx.toast(e.message); if (e.status === 409) await store.refresh(true); throw e; }
  finally { H.busy = false; if (el && ctx.ui.panel === 'share') render(ctx, el); }
}

export async function playSound(ctx, el) {
  const frame = H.status || (H.groups && H.view === 'groups' ? H.groups : null);          // sound carries only the compact 0x05 frame (status only)
  if (!frame || H.sound === 'playing') return;
  H.sound = 'playing';
  if (el) render(ctx, el);
  const t0 = performance.now();
  try { await Promise.race([audio.playPacket(frame.payload, 'GGWAVE_PROTOCOL_AUDIBLE_FAST'), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000))]); H.sound = 'emitted'; H.soundMs = Math.round(performance.now() - t0); }
  catch { H.sound = 'failed'; }
  if (el && ctx.ui.panel === 'share') render(ctx, el);
}

function enlarge(ctx) {
  const ov = ctx.$('qrBig'); const cur = H.groups && H.view === 'groups' && !H.status ? H.groups : H.floor ? H.floor : (H.step === 1 ? H.status : H.context); if (!cur || !cur.payload) return;
  const thumb = (() => { const c = document.querySelector('#map3d canvas'); try { return c ? c.toDataURL('image/png') : null; } catch { return null; } })();
  ov.innerHTML = `<div class="qrBigIn"><p class="stepLbl">${ctx.esc(H.step === 1 ? ctx.t('stepStatus') : ctx.t('stepContext'))}</p><canvas id="qrBigC" width="560" height="560"></canvas>
    <div class="row">${thumb ? `<img class="thumb" alt="" src="${thumb}">` : ''}<button class="btn primary" id="qrBigBack">${ctx.esc(ctx.t('returnBuilding'))}</button></div></div>`;
  drawQr(ov.querySelector('#qrBigC'), cur.payload); ov.hidden = false;
  ov.querySelector('#qrBigBack').addEventListener('click', () => { ov.hidden = true; });
}

async function demoVerify(ctx, el) {
  if (ctx.ui.physical || !H.status) return null;
  const f = el.querySelector('#hoFrame'); if (!f || !f.contentWindow) return null;
  const w0 = () => f.contentWindow;
  // wait until the embedded receiver is FULLY provisioned (manifests, pinned coordinator key, v10 verifier); posting earlier made it verify against
  // the built-in demo key and answer "rejected" even for a valid snapshot (a race that only showed up under load)
  for (let i = 0; i < 200 && !(w0().__receiver && w0().__receiver.ready && w0().__rv10 && w0().__rv4 && w0().__rv4.keys && w0().__rv4.keys['*']); i++) await new Promise((r) => setTimeout(r, 100));
  const verdict = await new Promise((res) => {
    const to = setTimeout(() => { window.removeEventListener('message', on); res(null); }, 12000);
    function on(e) { if (e.origin === location.origin && e.data && e.data.type === 'sweep-phone-verdict') { clearTimeout(to); window.removeEventListener('message', on); res(e.data); } }
    window.addEventListener('message', on);
    f.contentWindow.postMessage({ type: 'sweep-payload', payload: H.status.payload, source: 'demo-harness' }, location.origin);
  });
  let cv = null;
  if (verdict && verdict.verified && H.context && H.context.payload) {
    cv = await new Promise((res) => {
      const to = setTimeout(() => { window.removeEventListener('message', on); res({ verified: false, reason: 'no answer from the simulator' }); }, 8000);
      function on(e) { if (e.origin === location.origin && e.data && e.data.type === 'sweep-context-verdict') { clearTimeout(to); window.removeEventListener('message', on); res(e.data); } }
      window.addEventListener('message', on);
      const w = (el.querySelector('#hoFrame') || f).contentWindow;
      w.postMessage({ type: 'sweep-context', payload: H.context.payload, source: 'demo-harness' }, location.origin);
    });
  }
  H.ctxVerdict = cv;
  H.demo = verdict && verdict.verified ? `${ctx.t('demoVerified')}${cv ? (cv.verified ? ' · context verified on the simulator' : ` · context rejected: ${cv.reason}`) : ''}` : ctx.t('demoRejected');
  H.demoVerdict = verdict;
  const note = el.querySelector('#hoDemoNote'); if (note) note.textContent = H.demo;          // light update: never recreate the simulator iframe
  const st = el.querySelector('#hoStates'); if (st) st.innerHTML = statesHtml(ctx);
  return verdict;
}
export { demoVerify };

export async function submitReturn(ctx, el, code) {
  const { store } = ctx;
  if (!code) return null;
  try {
    const r = await ctx.api(`/api/sessions/${store.session().session_uuid}/responder-return`, { method: 'POST', body: JSON.stringify({ code }) });
    await store.refresh(true);
    const n = el && el.querySelector('#hoRetNote'); if (n) n.textContent = r.outcome === 'DUPLICATE' ? 'Duplicate return (already pending or decided) — no second effect.' : ctx.t('returnAccepted');
    ctx.afterCommit({ kind: 'return', text: `${ctx.t('unsignedReturn')}: ${r.item ? r.item.transcript : ''} → ${ctx.t('needsReview')}`, op_rev: store.live().op_rev, slots: r.item && r.item.slot != null ? [r.item.slot] : [] });
    return r;
  } catch (e) { const n = el && el.querySelector('#hoRetNote'); if (n) n.textContent = e.message; else ctx.toast(e.message); throw e; }
}

async function scanReturn(ctx, el) {
  if (!navigator.mediaDevices || !window.jsQR) { ctx.toast('Camera scanning unavailable in this browser.'); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    H.cam = stream; render(ctx, el);
    const v = el.querySelector('#hoCam'), c = el.querySelector('#hoCamC'); v.srcObject = stream; await v.play();
    const g = c.getContext('2d', { willReadFrequently: true });
    const tick = () => {
      if (!H.cam) return;
      if (v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight; g.drawImage(v, 0, 0); const r = window.jsQR(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
        if (r && r.data && r.data.startsWith('SRR1.')) { stopCam(); submitReturn(ctx, el, r.data).finally(() => render(ctx, el)); return; } }
      requestAnimationFrame(tick);
    };
    tick();
  } catch (e) { ctx.toast(`Camera unavailable: ${e.message}`); stopCam(); }
}
function stopCam() { if (H.cam) H.cam.getTracks().forEach((x) => x.stop()); H.cam = null; }

// Simulation-only helper (guided scenario): build the same bounded SWEEP_RESPONDER_RETURN a prepared phone would show.
export function simulatedReturnCode(ctx, slot, callsign = 'Rescue1') {
  if (!H.status) throw new Error('prepare a signed snapshot first');
  const b = new Uint8Array(9); crypto.getRandomValues(b);
  const d = { a: 'PERSON_EVACUATED', c: callsign, d: H.status.frame_sha256, i: ctx.store.session().session_uuid, m: ctx.store.session().manifest_sha256, q: 'sim' + [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), r: H.status.op_rev, t: 'SWEEP_RESPONDER_RETURN', v: 1, z: slot };
  const json = JSON.stringify(Object.fromEntries(Object.entries(d).sort(([a], [b2]) => (a < b2 ? -1 : 1))));
  return 'SRR1.' + btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
