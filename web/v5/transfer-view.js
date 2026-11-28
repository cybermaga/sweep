// SWEEP · dedicated full-screen "Phone setup & snapshot transfer". Two DIFFERENT QR codes, never mixed: the SETUP QR only opens the receiver (no incident data);
// the SIGNED DATA QR carries a signed last-known snapshot and is scanned inside the already prepared receiver. Delivery is never claimed from this screen.
import { handoff as H, drawQr, prepare, playSound, statesHtml } from '/v5/handoff-panel.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function mountTransfer(ctx) {
  const root = document.getElementById('transferView'); if (!root) return;
  const draw = () => {
    if (root.hidden) return; const { store } = ctx; const v = store.live(); const n = store.manifest().zones.length;
    const g = H.groups && H.view === 'groups' ? H.groups : null, fl = H.floor && (H.view === 'floor' || !H.groups) ? H.floor : null, st = H.status;
    const cur = g || fl || st; const exp = cur ? cur.expires_at - Math.floor(Date.now() / 1000) : null; const stale = cur && v && v.op_rev !== H.op_rev;
    const kind = g ? '16 logical zones · compact signed status (0x05)' : fl ? `Full floor · ${fl.n} rooms · signed snapshot v1` : st ? 'Signed status (0x05) · up to 16 rooms' : null;
    safeFill(root, `<div class="tvTop"><button class="btn" id="tvBack" type="button">← Back to building</button><h1>Phone setup &amp; snapshot transfer</h1></div>
      <p class="tvWarn"><b>Two different QR codes.</b> The <b>setup QR</b> only opens the receiver app on a phone that is online. The <b>signed data QR</b> carries the last-known building status and is scanned <b>inside the prepared receiver</b>, even in airplane mode. Showing a QR or playing sound does not prove the phone received it.</p>
      <div class="tvGrid">
        <section class="tvCol" aria-labelledby="tv1"><div class="tvBadge setup">SETUP QR · no incident data</div><h2 id="tv1">1 · Set up the phone (once, while online)</h2>
          ${H.setup && H.setup.receiver_url ? `<canvas id="tvSetup" width="420" height="420" class="qr" aria-label="Setup QR: opens the receiver"></canvas><p class="mono small sel">${esc(H.setup.receiver_url)}</p><p class="small ${H.setup.reachable_from_this_mac ? 'ok' : 'warn'}">${H.setup.reachable_from_this_mac ? 'This Mac can reach the receiver address.' : 'The receiver did not answer from this Mac — the address may not be reachable from the phone.'}</p>` : '<p class="muted">Loading the receiver address…</p>'}
          <ol class="tvSteps"><li>Phone on the same Wi-Fi: open the camera, scan this setup QR, open the link.</li><li>Accept the trusted HTTPS page and the camera permission (you do this on the phone).</li><li>Wait for the phone to say <i>offline ready</i> (it measures this itself — this screen cannot know).</li><li>Now you may switch Wi-Fi and cellular off.</li></ol></section>
        <section class="tvCol" aria-labelledby="tv2"><div class="tvBadge data">SIGNED DATA QR · status snapshot</div><h2 id="tv2">2 · Send the snapshot (scan inside the receiver)</h2>
          ${cur && cur.payload ? `${(H.groups && (H.floor || H.status)) ? `<div class="seg" role="group"><button type="button" id="tvG" aria-pressed="${!!g}">16 zones · 0x05</button><button type="button" id="tvF" aria-pressed="${!!fl}">Full floor · v1</button></div>` : ''}
            <canvas id="tvData" width="520" height="520" class="qr" aria-label="Signed data QR: ${esc(kind)}"></canvas>
            <p class="mono small">${esc(kind)} · op ${cur.op_rev} · ${cur.chars} chars</p>
            <p class="small ${exp != null && exp <= 0 ? 'warn' : 'muted'}">${exp != null ? (exp > 0 ? `Valid for ${Math.floor(exp / 60)}:${String(exp % 60).padStart(2, '0')} · signed with Ed25519: authentic and unaltered, not proof the observations are true` : 'Expired — prepare a new snapshot') : ''}</p>
            ${stale ? `<p class="warn"><b>The incident changed since this snapshot (now op ${v.op_rev}).</b> Prepare a new one before scanning.</p>` : ''}
            ${g ? `<p class="small warn">${esc(g.label)}. Person + smoke + locked cannot be shown together; a person in one room means a person somewhere in that zone.</p>` : ''}
            <div class="row"><button class="btn" id="tvPrep" type="button">Prepare a new snapshot</button><button class="btn" id="tvSound" type="button" ${H.sound === 'playing' || (!g && !st) ? 'disabled' : ''}>Play sound (ggwave · status only)</button></div>
            <ol class="states" id="tvStates">${statesHtml(ctx)}</ol>`
          : `<p class="muted">No snapshot prepared yet. It is generated from the current committed revision (op ${v ? v.op_rev : '—'}, ${n} rooms).</p><button class="btn primary" id="tvPrep" type="button" ${H.busy ? 'disabled' : ''}>${H.busy ? 'Preparing the signed snapshot…' : 'Prepare signed snapshot'}</button>${H.limit ? `<p class="warn small">${esc(H.limit)}</p>` : ''}${H.floorWhy ? `<p class="warn small">${esc(H.floorWhy)}</p>` : ''}`}
          <ol class="tvSteps"><li>On the prepared phone press <i>Scan Data-QR</i> and point it at this code.</li><li>The phone shows <i>Verified on this phone</i> with revision, age and expiry — or says why it refused.</li><li>Delivery stays <b>unconfirmed</b> here until a human reports it; a return from the phone is only a pending proposal.</li></ol></section>
      </div>`);
    root.querySelector('#tvBack').onclick = () => { root.hidden = true; document.getElementById('work').hidden = false; document.getElementById('strip').hidden = false; };
    const su = root.querySelector('#tvSetup'); if (su) drawQr(su, H.setup.receiver_url); const dd = root.querySelector('#tvData'); if (dd && cur) drawQr(dd, cur.payload);
    const pr = root.querySelector('#tvPrep'); if (pr) pr.onclick = async () => { const job = prepare(ctx, null); draw(); await job; if (!H.states.includes('shown')) H.states.push('shown'); if (ctx.process) ctx.process.share(H); draw(); };
    const so = root.querySelector('#tvSound'); if (so) so.onclick = async () => { await playSound(ctx, null); draw(); };
    const tg = root.querySelector('#tvG'); if (tg) tg.onclick = () => { H.view = 'groups'; draw(); }; const tf = root.querySelector('#tvF'); if (tf) tf.onclick = () => { H.view = 'floor'; draw(); };
    if (cur && cur.payload && !H.states.includes('shown')) { H.states.push('shown'); if (ctx.process) ctx.process.share(H); }
  };
  ctx.openTransfer = () => { root.hidden = false; document.getElementById('work').hidden = true; document.getElementById('strip').hidden = true; if (!H.setup) ctx.api('/api/setup').then((x) => { H.setup = x; draw(); }).catch(() => {}); draw(); };
  setInterval(() => { if (!root.hidden) draw(); }, 5000);
}
