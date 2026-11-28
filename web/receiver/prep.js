// SWEEP · "Photograph this plan": token-scoped, expiring photo upload to the coordinator's Mac (preparation mode, no incident data).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const h = new URLSearchParams(location.hash.slice(1));
  const TOKEN = h.get('t') || sessionStorage.getItem('sweep-plan-token') || '';
  if (h.get('t')) { sessionStorage.setItem('sweep-plan-token', TOKEN); history.replaceState(null, '', location.pathname); }
  const pill = (k, t) => { const c = $('conn'); c.className = 'pill ' + k; c.textContent = t; };
  let pending = null;
  async function check() {
    if (!TOKEN) { pill('bad', 'No link — ask the coordinator'); return; }
    try { const r = await fetch('/api/plan/phone-status', { headers: { 'X-Plan-Token': TOKEN }, cache: 'no-store' }); if (r.status === 401) { pill('bad', 'Link expired'); return; }
      const j = await r.json(); pill('ok', `Connected locally · ${Math.round(j.expires_in_s / 60)} min left`); } catch { pill('wait', 'Mac not reachable on this Wi-Fi'); }
  }
  function upload() {
    const f = pending; if (!f) return;
    $('retry').hidden = true; $('bar').hidden = false; $('barI').style.width = '0';
    $('st').textContent = `Sending ${(f.file.size / 1e6).toFixed(1)} MB to the Mac…`;
    const x = new XMLHttpRequest(); x.open('POST', '/api/plan/phone-upload');
    x.setRequestHeader('X-Plan-Token', TOKEN); x.setRequestHeader('X-Idem-Key', f.idem); x.setRequestHeader('X-Filename', encodeURIComponent(f.file.name || 'phone-photo').slice(0, 80));
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) $('barI').style.width = (100 * e.loaded / e.total).toFixed(0) + '%'; };
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch { /* */ }
      if (x.status === 200 && j.draft) { $('st').textContent = 'Received by the Mac' + (j.duplicate ? ' (already there)' : '') + '. Continue on the Mac. · Получено на Mac.'; pending = null; }
      else { $('st').textContent = 'NOT SENT: ' + (j.error || 'HTTP ' + x.status); $('retry').hidden = false; } };
    x.onerror = () => { $('st').textContent = 'NOT SENT — the Mac is not reachable. Your photo is kept here; retry when connected.'; $('retry').hidden = false; };
    x.send(f.file);
  }
  $('file').onchange = (e) => { const file = e.target.files[0]; if (!file) return;
    pending = { file, idem: 'p' + Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, '0')).join('') };
    const u = URL.createObjectURL(file); $('prev').src = u; $('prev').hidden = false; upload(); };
  $('retry').onclick = upload;
  check(); setInterval(check, 20000);
})();
