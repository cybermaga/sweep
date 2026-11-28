// SWEEP · live process strip: RECEIVE → UNDERSTAND → REVIEW & RECORD → SHARE. Every label is driven by a REAL event (inbox item audit, committed revision, transfer
// state). A scripted/simulated beat shows DEMO. Nothing claims a model, phone, cloud or isolation that is not actually observed in that event.

const STAGES = [['recv', 'RECEIVE', 'Field report'], ['und', 'UNDERSTAND', 'Propose facts'], ['rev', 'REVIEW & RECORD', 'Coordinator decision'], ['share', 'SHARE', 'Responder snapshot']];
const fmt = (iso) => (iso ? new Date(iso).toLocaleTimeString() : '');

export function createProcess(ctx) {
  const host = document.getElementById('process'); const S = { recv: {}, und: {}, rev: {}, share: {}, sid: null, health: null };
  const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pulse = (k) => { if (reduced()) return; const e = host.querySelector(`[data-st="${k}"]`); if (!e) return; e.classList.add('pulse'); setTimeout(() => e.classList.remove('pulse'), 1500); };
  const api = {
    fromInbox(sid, items) {                                   // authoritative: the inbox items and their audit trail on THIS incident
      if (S.sid && S.sid !== sid) { S.recv = {}; S.und = {}; S.rev = {}; }
      S.sid = sid; const it = items.slice().sort((a, b) => (a.received_at < b.received_at ? 1 : -1))[0];
      if (!it) { S.recv = { t: 'No field report yet', s: 'idle' }; S.und = { t: '—', s: 'idle' }; if (!S.rev.applied) S.rev = { t: 'Pending coordinator', s: 'idle' }; return api.draw(); }
      const tr = it.transcription || {}; const prev = JSON.stringify([S.recv.id, S.recv.t, S.und.t]);
      S.recv = { id: it.id, s: tr.status === 'FAILED' ? 'bad' : 'ok', t: tr.status === 'PENDING' ? `Received locally · transcribing` : tr.status === 'FAILED' ? 'Transcription failed — listen to audio' : tr.status === 'SILENCE' || tr.status === 'EMPTY' ? 'Received · no speech detected' : `Received locally · ${fmt(it.received_at)}`,
        d: `${it.callsign} (self-declared)${tr.engine ? ' · Whisper · local' : it.has_audio ? '' : ' · typed'}` };
      const p = it.proposal; S.und = !p ? { t: tr.status === 'PENDING' ? 'Transcribing…' : 'Analyzing…', s: 'wait' } : { t: p.status === 'READY_TO_APPLY' ? 'Proposal ready' : 'Needs review', s: p.status === 'READY_TO_APPLY' ? 'ok' : 'warn', d: `engine ${p.engine === 'qwen' ? 'Qwen local' : p.engine === 'rules' ? 'Rules' : p.engine}` };
      if (it.status === 'APPLIED') S.rev = { t: `Applied · op ${it.applied_op_rev}`, s: 'ok', d: 'Local event log · chDB', applied: true }; else if (!S.rev.applied || S.rev.id !== it.id) S.rev = { id: it.id, t: 'Pending coordinator', s: 'wait' };
      if (JSON.stringify([S.recv.id, S.recv.t, S.und.t]) !== prev) { pulse('recv'); pulse('und'); }
      api.draw();
    },
    applied(sid, id, op) { if (sid !== S.sid) return; S.rev = { id, t: `Applied · op ${op}`, s: 'ok', d: 'Local event log · chDB', applied: true }; pulse('rev'); api.draw(); },
    share(H, demoSim) {                                       // transport events only; an iframe verdict is a DEMO simulator result, never a phone receipt
      const st = H.states || []; const parts = [];
      if (H.floor || H.status) parts.push('Prepared'); if (st.includes('shown')) parts.push('QR shown'); if (H.sound === 'emitted') parts.push('Sound emitted · ggwave'); if (H.sound === 'failed') parts.push('Sound failed');
      if (H.demo && /verified/i.test(H.demo)) parts.push('DEMO simulator verified');
      S.share = { t: parts.length ? parts.join(' · ') : 'Not prepared', s: parts.length ? 'ok' : 'idle', d: (H.floor || H.status) ? `Ed25519 · signed (authenticity, not truth) · ${parts.length ? 'Receipt unconfirmed' : ''}` : '' };
      pulse('share'); api.draw();
    },
    health(h) { S.health = h; api.draw(); },
    draw() {
      if (!host) return;
      safeFill(host, STAGES.map(([k, a, b]) => { const v = S[k] || {}; return `<li class="pst ${v.s || 'idle'}" data-st="${k}" aria-label="${a}: ${v.t || '—'}"><span class="pn">${a}</span><span class="pt">${v.t || '—'}</span>${v.d ? `<span class="pd">${v.d}</span>` : `<span class="pd">${b}</span>`}</li>`; }).join(''));
    },
  };
  api.draw(); return api;
}
