// SWEEP atlas · Prepare a building: photo → frame the drawing → local OCR + traced outlines → side-by-side drawing and
// rotatable 3D draft with one shared selection → operator review (edit, undo/redo) → approve a floor version.
// All processing runs on this Mac (/api/plan/*). An offline action never falls back to a cloud service.
import { esc, lang } from '/atlas/i18n.js';
import { qrSvg } from '/atlas/sheets.js';
import { createDraft3d } from '/atlas/draft3d.js';


const L = (en, de) => (lang() === 'de' ? de : en);
const KINDS = ['room', 'service', 'courtyard', 'lift', 'stair', 'shaft', 'circulation', 'unidentified'];
const KL = { room: ['room', "Raum"], service: ['service room', "Betriebsraum"], courtyard: ['courtyard / void', "Hof / Öffnung"], lift: ['lift core', "Aufzüge"], stair: ['stair', "Treppe"], shaft: ['shaft', "Schacht"], circulation: ['open circulation', "Durchgang"], unidentified: ['unidentified', "nicht erkannt"] };
const ROOMISH = ['room', 'service'];
// "CANTINA KITCHEN" → "Cantina Kitchen"; short codes (HIVE, MREI, A.1, B21) stay as printed.
const titleCase = (s) => (s || '').split(/(\s+)/).map((w) => (/^[A-ZÄÖÜ]{5,}$/.test(w) ? w[0] + w.slice(1).toLowerCase() : w)).join('');
const splitCode = (name) => { const m = /^(.*?)[\s·]*\b([A-Z]\s?\.?\s?\d{1,2}(?:\s?[–-]\s?[A-Z]?\.?\d{1,2})?)$/.exec(name || ''); return m && m[1] ? [m[1].trim(), m[2].replace(/\s/g, '')] : [name || '', '']; };
const needsReview = (c) => c.review === 'proposed';
const flagged = (c) => c.review === 'proposed' && ((c.issues || []).length > 0 || ['unidentified', 'courtyard'].includes(c.kind));          // same rule as the Mac's outlines_need_review count
const stateOf = (c) => (c.review === 'accepted' ? 'accepted' : c.review === 'rejected' ? 'rejected' : c.kind === 'unidentified' ? 'unidentified' : flagged(c) ? 'review' : 'proposed');
const STATE_L = { accepted: ['Accepted', "Übernommen"], rejected: ['Rejected', "Abgelehnt"], unidentified: ['Unidentified · review outline', "Nicht erkannt · Kontur prüfen"], review: ['Review outline', "Kontur prüfen"], proposed: ['Proposed · not yet accepted', "Vorgeschlagen · nicht übernommen"] };

export function openPrepare(ctx, draftId = null) {
  const el = document.getElementById('sheet');
  const opener = document.activeElement;
  for (const [id, href] of [['prepStyles', '/atlas/plan-prep.css'], ['editorStyles', '/atlas/plan-editor.css']]) {
    if (!document.getElementById(id)) { const css = document.createElement('link'); css.id = id; css.rel = 'stylesheet'; css.href = href; document.head.append(css); }
  }
  el.hidden = false;
  safeFill(el, `<section class="prep" role="dialog" aria-modal="true" aria-labelledby="pH">
    <header class="prep-h"><button class="small-action" id="pClose" type="button">← ${esc(ctx.S.u ? L('Back to console', "Zurück zur Konsole") : L('Back to start', "Zurück zum Start"))}</button><h1 id="pH">${esc(L('Prepare a building', "Gebäude vorbereiten"))}</h1><ol class="prep-steps" id="pSteps"></ol></header>
    <div class="prep-body" id="pBody"></div></section>`);
  const P = { d: null, last: null, step: 'capture', sel: null, scene: null, t0: null, phone: null, poll: null, drag: null, mode: null, undo: [], redo: [], view: 'drawing', opacity: 70 }; window.__prep = P;
  const $ = (s) => el.querySelector(s);
  const panel = el.querySelector('.prep');
  const active = () => panel.isConnected && !el.hidden;
  let generation = 0;
  let previewURL = '';
  let saveT = null;
  let lastWrite = Promise.resolve();
  let exitInFlight = false;
  let leaving = false;
  let ro = null;
  const releasePreview = () => { if (previewURL) URL.revokeObjectURL(previewURL); previewURL = ''; };
  const stopScene = () => { if (ro) { ro.disconnect(); ro = null; } if (P.scene) P.scene.destroy(); P.scene = null; };
  const leave = async (restore = true) => {
    if (exitInFlight || leaving) return false;
    exitInFlight = true;
    try {
      await flushEdits();
      leaving = true; generation++; clearInterval(P.poll); releasePreview(); stopScene(); document.removeEventListener('keydown', keys); el.hidden = true; el.replaceChildren();
      if (restore && !ctx.S.u) await ctx.startScreen();
      if (restore && opener?.isConnected && opener.offsetParent) opener.focus();
      return true;
    } catch (e) { ctx.toast(L('Could not save your draft. Try again. ', "Entwurf konnte nicht gespeichert werden. Versuchen Sie es erneut. ") + e.message, 'err'); return false; }
    finally { exitInFlight = false; }
  };
  $('#pClose').onclick = () => leave();
  $('#pClose').focus();
  const steps = () => {
    const current = P.step === 'alignment' ? 'draft' : P.step === 'approved' ? 'draft' : P.step;
    safeFill($('#pSteps'), [['capture', L('1 Photo', "1 Foto")], ['corners', L('2 Frame drawing', "2 Planausschnitt")], ['draft', L('3 Rooms & model', "3 Räume & Modell")]].map(([k, label]) => `<li class="${current === k ? 'on' : ''}" ${current === k ? 'aria-current="step"' : ''}>${esc(label)}</li>`).join(''));
    panel.dataset.step = P.step;
    $('#pBody').scrollTop = 0;
  };
  async function usePrepared() {
    const isKalle = ctx.S.u && ctx.S.manifest?.site_id === 'kalle-code-1og-full';
    if (isKalle) { await leave(); return; }
    try {
      await flushEdits();
      const session = await ctx.api('/api/sessions', { method: 'POST', body: JSON.stringify({ preset: 'kalle-code-1og-full', simulation: true }) });
      if (active() && await leave(false)) await ctx.openIncident(session.session_uuid);
    } catch (e) { if (active()) ctx.toast(e.message, 'err'); }
  }
  const backButton = (label) => `<button class="small-action" data-back-drafts type="button">← ${esc(label)}</button>`;
  function wireDraftBack(target) {
    const btn = $('[data-back-drafts]');
    if (btn) btn.onclick = async () => {
      try { await flushEdits(); stopScene(); if (target === 'corners' && P.d?.status === 'corners') corners(); else await capture(); }
      catch (e) { ctx.toast(L('Could not save draft. ', "Entwurf konnte nicht gespeichert werden. ") + e.message, 'err'); }
    };
  }

  // ---------------------------------------------------------------- 1 · photo: the photo fills the surface, the first action is Choose a photo
  async function capture() {
    const phase = ++generation;
    clearInterval(P.poll); if (P.d) P.last = { id: P.d.id, filename: P.d.source?.filename, status: P.d.status };
    P.d = null; P.sel = null; P.mode = null; P.notes = []; P.drag = null; P.undo = []; P.redo = [];
    releasePreview(); stopScene();
    P.step = 'capture'; steps();
    const drafts = await ctx.api('/api/plan/drafts').catch(() => ({ drafts: [] }));
    if (!active() || phase !== generation) return;
    const last = P.last && drafts.drafts.find((d) => d.id === P.last.id);
    const hero = last ? `/api/plan/drafts/${last.id}/image/oriented` : '/atlas/source/code-room-plan.jpg';
    safeFill($('#pBody'), `<div class="ed-cap">
      <figure class="ed-hero" id="pPreview"><img ${last ? '' : 'class="ed-example-photo"'} src="${hero}" alt="${esc(last ? L('Your selected photo', "Ausgewähltes Foto") : L('Example: photographed CODE floor plan, KALLE 1. OG', "Beispiel: Foto des CODE-Etagenplans, KALLE 1. OG"))}">
        <figcaption>${esc(last ? `${L('Your photo', "Ihr Foto")} · ${last.filename}` : L('Example photo on this Mac · KALLE · CODE · 1. OG', "Beispiel auf diesem Mac · KALLE · CODE · 1. OG"))}</figcaption></figure>
      <div class="ed-cap-side">
        <div class="ed-intro-kicker"><span class="ed-live-dot"></span>${esc(L('BUILDING WORKSPACE', "GEBÄUDE VORBEREITEN"))}<span class="ed-local">${esc(L('ON THIS MAC', "AUF DIESEM MAC"))}</span></div>
        <h2>${esc(L('Turn a floor plan\ninto a working model.', "Vom Plan zum Gebäudemodell."))}</h2>
        <p>${esc(L('Start with a photograph. Review the suggested rooms beside a rotatable 3D draft, then approve the floor.', "Beginnen Sie mit einem Foto. Prüfen Sie die vorgeschlagenen Räume neben dem drehbaren 3D-Modell und geben Sie die Etage anschließend frei."))}</p>
        <div class="ed-path" aria-label="${esc(L('How it works', "So funktioniert es"))}"><span><b>01</b>${esc(L('Photo', "Foto"))}</span><i aria-hidden="true">→</i><span><b>02</b>${esc(L('Review', "Prüfung"))}</span><i aria-hidden="true">→</i><span><b>03</b>${esc(L('3D floor', "3D-Etage"))}</span></div>
        <label class="ed-choose" id="pDrop"><input id="pFile" type="file" accept="image/jpeg,image/png,image/heic,image/heif,image/webp,.heic,.jpg,.jpeg,.png,.webp" capture="environment"><b>${esc(L('Choose a photo', "Foto auswählen"))}</b><span>${esc(L('JPEG, PNG, HEIC or WebP · stays on this Mac', "JPEG, PNG, HEIC oder WebP · bleibt auf diesem Mac"))}</span></label>
        <div id="pStatus" class="cap-status" aria-live="polite"></div>
        ${last ? `<button class="action-red" id="pResume" type="button">${esc(L('Continue with this photo', "Mit diesem Foto fortfahren"))} →</button>` : `<button class="action-paper" id="pSample" type="button">${esc(L('Use the example photo', "Beispielfoto verwenden"))}</button>`}
        <div class="ed-cap-more"><button class="small-action" id="pPhone" type="button">${esc(L('Photograph with an iPhone', "Mit dem iPhone aufnehmen"))}</button>
          <label class="small-action gemini-scan" id="pGeminiLbl"><input id="pGemini" type="file" accept="image/jpeg,image/png,image/webp" hidden>✦ ${esc(L('Scan with Gemini Vision', "Mit Gemini Vision erkennen"))}</label>
          <button class="small-action" id="pPreset" type="button">${esc(L('Open the prepared KALLE floor', "Vorbereitete KALLE-Etage öffnen"))} →</button>${last ? ` <button class="small-action" id="pSample" type="button">${esc(L('Use the example photo', "Beispielfoto verwenden"))}</button>` : ''}</div>
        <div id="pPhoneOut"></div>
        ${drafts.drafts.length ? `<h3>${esc(L('Drafts on this Mac', "Entwürfe auf diesem Mac"))}</h3><div class="ed-drafts">${drafts.drafts.slice(0, 6).map((d) => `<button class="event-row" type="button" data-d="${d.id}"><span class="pri">${esc(d.status)}</span><div><b>${esc(d.filename)}</b><small>${esc(d.created_at)} · ${esc(d.origin)}${d.counts ? ` · ${d.counts.labels_matched} ${L('labels matched', "Beschriftungen zugeordnet")} · ${d.counts.outlines_need_review} ${L('to review', "zu prüfen")}` : ''}</small></div></button>`).join('')}</div>` : ''}
      </div></div>`);
    $('#pFile').onchange = (e) => { const f = e.target.files[0]; if (f) upload(f); };
    el.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => load(b.dataset.d); });
    if ($('#pResume')) $('#pResume').onclick = () => load(last.id);
    $('#pPhone').onclick = phoneLink;
    $('#pGemini').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) geminiScan(f); };
    $('#pPreset').onclick = usePrepared;
    $('#pSample').onclick = async () => {
      try {
        const res = await fetch('/atlas/source/code-room-plan.jpg');
        if (!res.ok) throw new Error(L('Sample photo unavailable', "Beispielfoto nicht verfügbar"));
        const blob = await res.blob();
        if (active() && phase === generation) await upload(new File([blob], 'CODE-KALLE.jpg', { type: 'image/jpeg' }));
      } catch (e) { if (active()) ctx.toast(e.message, 'err'); }
    };
  }
  // Day 0, connected: a photo of the posted plan → Google Gemini → validated venue manifest → a new drill on this Mac (then fully offline).
  async function geminiScan(file) {
    const st = $('#pStatus');
    if (!window.confirm(L('This sends the photo to Google Gemini over the internet. Use it only for preparation, never during an incident. Continue?', "Das Foto wird über das Internet an Google Gemini gesendet. Nur zur Vorbereitung, nicht während eines Vorfalls. Fortfahren?"))) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { safeFill(st, `<span class="warn">${esc(L('Gemini Vision takes JPEG, PNG or WebP', "Gemini Vision akzeptiert JPEG, PNG oder WebP"))}</span>`); return; }
    safeFill(st, `<b>✦ ${esc(L('Gemini is reading the plan', "Gemini liest den Plan"))}…</b> ${esc(file.name)}`);
    const t0 = performance.now();
    try {
      const b64 = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => bad(r.error); r.readAsDataURL(file); });
      const out = await ctx.api('/api/manifests/from-image', { method: 'POST', body: JSON.stringify({ mime: file.type, image_b64: b64, allow_egress: true }) });
      const sess = await ctx.api('/api/sessions', { method: 'POST', body: JSON.stringify({ manifest: out.manifest }) });
      safeFill(st, `✦ ${esc(out.source)} · ${out.zones} ${esc(L('rooms validated', "Räume geprüft"))} · ${Math.round(performance.now() - t0)} ms`);
      location.href = '/?session=' + encodeURIComponent(sess.session_uuid);
    } catch (e) { safeFill(st, `<span class="warn">${esc(L('Gemini scan failed', "Gemini-Erkennung fehlgeschlagen"))}: ${esc(e.message)}</span>`); }
  }
  async function upload(file, attempt = 1) {
    const phase = ++generation; clearInterval(P.poll); releasePreview();
    const st = $('#pStatus'); P.t0 = performance.now();
    const img = $('#pPreview img');
    if (/^image\/(jpeg|png|webp)$/.test(file.type) && img) { img.classList.remove('ed-example-photo'); img.src = previewURL = URL.createObjectURL(file); $('#pPreview figcaption').textContent = file.name; }
    safeFill(st, `<b>${esc(L('Sending to this Mac', "Übertragung auf diesen Mac"))}…</b> ${esc(file.name)} · ${(file.size / 1e6).toFixed(1)} MB${/^image\/(jpeg|png|webp)$/.test(file.type) ? '' : ' · ' + esc(L('this browser cannot preview the format; the Mac decodes it', "Browser kann dieses Format nicht anzeigen; der Mac dekodiert es"))}`);
    try {
      const d = await ctx.api('/api/plan/drafts', { method: 'POST', body: await file.arrayBuffer(), headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name).slice(0, 80) } });
      if (!active() || phase !== generation) return;
      safeFill(st, `${esc(L('Decoded locally', "Lokal dekodiert"))} · ${Math.round(performance.now() - P.t0)} ms`);
      P.d = d; corners();
    } catch (e) {
      if (!active() || phase !== generation) return;
      safeFill(st, `<span class="warn">${esc(L('Not processed', "Nicht verarbeitet"))}: ${esc(e.message)}</span> <button class="small-action" id="pRetry" type="button">${esc(L('Retry', "Erneut versuchen"))} (${attempt})</button>`);
      $('#pRetry').onclick = () => upload(file, attempt + 1);
    }
  }
  async function phoneLink() {
    const phase = ++generation; clearInterval(P.poll);
    try {
      const known = new Set((await ctx.api('/api/plan/drafts')).drafts.map((d) => d.id));
      const r = await ctx.api('/api/plan/phone-link', { method: 'POST' });
      if (!active() || phase !== generation) return;
      safeFill($('#pPhoneOut'), r.url ? `<figure class="qr-block k-prep"><figcaption><span class="qr-badge">${esc(L('PLAN PHOTO LINK · preparation only', "PLANFOTO-LINK · nur Vorbereitung"))}</span></figcaption>${qrSvg(r.url, 'q-prep')}<code class="qr-line">${esc(r.url.replace(/#t=.*/, '#t=…'))}</code><p class="small">${esc(L(`Open with the iPhone camera on the same Wi-Fi. Valid ${Math.round(r.expires_in_s / 60)} min, up to 5 photos, no incident data. The photo travels privately to this Mac over local HTTPS.`, `Mit der iPhone-Kamera im selben WLAN öffnen. Gültig für ${Math.round(r.expires_in_s / 60)} Min., bis zu 5 Fotos, keine Vorfalldaten. Das Foto wird über lokales HTTPS nur an diesen Mac übertragen.`))}</p><p class="small mono" id="pPhoneWait">${esc(L('waiting for a photo…', "Warte auf Foto…"))}</p></figure>` : `<p class="warn">${esc(L('No LAN address for the receiver.', "Keine Empfängeradresse im Netz."))}</p>`);
      clearInterval(P.poll);
      P.poll = setInterval(async () => { const ds = (await ctx.api('/api/plan/drafts').catch(() => ({ drafts: [] }))).drafts; const n = ds.find((d) => !known.has(d.id) && d.origin === 'phone'); if (n && active() && phase === generation) { clearInterval(P.poll); load(n.id); } }, 2000);
    } catch (e) { ctx.toast(e.message, 'err'); }
  }
  async function load(id) {
    const phase = ++generation;
    try {
      const data = await ctx.api(`/api/plan/drafts/${id}`);
      if (!active() || phase !== generation) return;
      P.d = data; P.sel = null; P.mode = null; P.drag = null; P.notes = []; P.undo = []; P.redo = []; clearInterval(P.poll);
      if (P.d.status === 'corners') corners(); else draft();
    } catch (e) { if (active()) ctx.toast(e.message, 'err'); }
  }

  // ---------------------------------------------------------------- 2 · frame the drawing: the whole photo fits the screen, four handles
  function corners() {
    const phase = ++generation;
    P.step = 'corners'; steps(); const d = P.d; const W = d.oriented.w, H = d.oriented.h;
    let cs = d.corners_suggested.map((q) => [...q]); let rot = d.rotation_suggested || 0;
    safeFill($('#pBody'), `<div class="ed-frame"><div class="ed-frame-img"><div class="cimg" style="aspect-ratio:${W}/${H};--ar:${(W / H).toFixed(4)}"><img src="/api/plan/drafts/${d.id}/image/oriented" alt="${esc(L('Your photograph (EXIF orientation applied)', "Ihr Foto (mit EXIF-Ausrichtung)"))}"><svg viewBox="0 0 ${W} ${H}" id="cSvg"><polygon id="cPoly" points=""/>${cs.map((_, i) => `<circle class="h" data-i="${i}" tabindex="0" aria-label="${esc(L('Frame corner', "Ecke des Ausschnitts"))} ${i + 1}" r="${Math.max(W, H) / 60}"/>`).join('')}</svg></div></div>
      <aside class="ed-frame-side">${backButton(L('Back to photo', "Zurück zum Foto"))}
      <span class="ed-panel-kicker">${esc(L('STEP 02 · SOURCE', "SCHRITT 02 · QUELLE"))}</span><h2>${esc(L('Frame the floor drawing', "Etagenplan auswählen"))}</h2>
      <p>${esc(L('Drag the four red handles to the corners of the drawing itself — leave out the legend, title block and neighbouring maps.', "Ziehen Sie die vier roten Markierungen an die Ecken des eigentlichen Plans — ohne Legende, Schriftfeld und benachbarte Zeichnungen."))}</p>
      <div class="seg rot" role="group" aria-label="${esc(L('Rotation', "Drehung"))}">${[0, 90, 180, 270].map((r) => `<button type="button" data-r="${r}" aria-pressed="${r === rot}">${r}°${r === d.rotation_suggested ? ' ★' : ''}</button>`).join('')}</div>
      <p class="small muted">★ ${esc(L('rotation where the text reads best (local OCR)', "Ausrichtung mit der besten Textlesbarkeit (lokale OCR)"))}</p>
      <button class="action-red" id="cGo" type="button">${esc(L('Straighten and read the plan', "Plan entzerren und lesen"))} →</button><div id="cSt" class="cap-status" aria-live="polite"></div>
      <p class="small muted mono">${esc(L('suggested by', "vorgeschlagen"))} ${esc(d.corners_method)} · EXIF ${d.source.exif_orientation} · ${d.source.w}×${d.source.h}px · ${esc(d.source.mime)}</p></aside></div>`);
    wireDraftBack('capture');
    const svg = $('#cSvg');
    const drawC = () => { $('#cPoly').setAttribute('points', cs.map((q) => q.join(',')).join(' ')); svg.querySelectorAll('.h').forEach((c) => { const i = +c.dataset.i; c.setAttribute('cx', cs[i][0]); c.setAttribute('cy', cs[i][1]); }); };
    drawC();
    const toImg = (e) => { const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse()); return [Math.max(0, Math.min(W, q.x)), Math.max(0, Math.min(H, q.y))]; };
    svg.querySelectorAll('.h').forEach((c) => {
      c.addEventListener('pointerdown', (e) => { e.preventDefault(); c.setPointerCapture(e.pointerId); P.drag = +c.dataset.i; });
      c.addEventListener('pointermove', (e) => { if (P.drag === +c.dataset.i) { cs[P.drag] = toImg(e); drawC(); } });
      const stopDrag = () => { P.drag = null; };
      c.addEventListener('pointerup', stopDrag); c.addEventListener('pointercancel', stopDrag);
      c.addEventListener('keydown', (ev) => {
        const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
        if (!delta) return;
        ev.preventDefault(); const i = Number(c.dataset.i); const dist = ev.shiftKey ? 25 : 4;
        cs[i] = [Math.max(0, Math.min(W, cs[i][0] + delta[0] * dist)), Math.max(0, Math.min(H, cs[i][1] + delta[1] * dist))];
        drawC();
      });
    });
    el.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => { rot = +b.dataset.r; el.querySelectorAll('[data-r]').forEach((x) => x.setAttribute('aria-pressed', String(+x.dataset.r === rot))); }; });
    $('#cGo').onclick = async () => {
      $('#cGo').disabled = true; $('#cSt').textContent = L('Straightening, reading names and tracing outlines on this Mac…', "Der Mac entzerrt das Foto, liest Namen und zeichnet Konturen nach…");
      const t0 = performance.now();
      try { const updated = await ctx.api(`/api/plan/drafts/${d.id}/rectify`, { method: 'POST', body: JSON.stringify({ corners: cs, rotation: rot }) }); if (!active() || phase !== generation) return; P.d = updated; P.d._clientMs = Math.round(performance.now() - t0); P.undo = []; P.redo = []; draft(); }
      catch (e) {
        if (!active() || phase !== generation) return;
        safeFill($('#cSt'), `<b>${esc(L('The Mac could not read this frame.', "Der Mac konnte diesen Ausschnitt nicht verarbeiten."))}</b> ${esc(e.message)}<p>${esc(L('Move the handles closer to the drawing and press the button again, or choose another photo.', "Ziehen Sie die Markierungen näher an den Plan und versuchen Sie es erneut oder wählen Sie ein anderes Foto."))}</p><button id="cOther" class="small-action" type="button">${esc(L('Choose another photo', "Anderes Foto wählen"))}</button> <button id="cPreset" class="small-action" type="button">${esc(L('Open prepared KALLE floor', "Vorbereitete KALLE-Etage öffnen"))}</button>`);
        $('#cGo').disabled = false; $('#cOther').onclick = capture; $('#cPreset').onclick = usePrepared;
      }
    };
  }

  // ---------------------------------------------------------------- 3 · drawing | model | selected room — one shared selection
  function countsLine(c) { return `${c.labels_matched} ${L('labels matched', "Beschriftungen zugeordnet")} · ${c.outlines_need_review} ${L('outlines need review', "Konturen zu prüfen")} · ${c.labels_unplaced} ${L('labels without an outline', "Beschriftungen ohne Kontur")} · ${c.accepted_rooms} ${L('rooms accepted', "Räume übernommen")}`; }
  const readOnly = () => P.d && P.d.status !== 'draft';
  function draft() {
    ++generation; P.step = 'draft'; steps(); stopScene(); const d = P.d; const W = d.transform.rectified.w, H = d.transform.rectified.h;
    const tm = d.template_match; const tms = d.timing_ms;
    const ocrNote = d.ocr?.status === 'ocr_unavailable'
      ? L('Automatic reading was unavailable on this Mac. Type the names from the photo and trace missing outlines by hand.', "Texterkennung ist auf diesem Mac nicht verfügbar. Geben Sie die Namen vom Foto ein und zeichnen Sie fehlende Konturen manuell nach.")
      : d.ocr?.status === 'no_labels' ? L('No readable room names were found. Select an outline and type the name printed on the plan.', "Keine Namen erkannt. Wählen Sie eine Kontur und geben Sie den Namen vom Plan ein.") : '';
    safeFill($('#pBody'), `<div class="ed" id="edRoot" data-view="${P.view}">
      <div class="ed-bar">
        ${backButton(L('Photos & drafts', "Fotos & Entwürfe"))}
        <span class="ed-counts mono" id="dCounts">${esc(countsLine(d.counts))}</span>
        <span class="ed-tools seg" role="toolbar" aria-label="${esc(L('Outline tools', "Konturwerkzeuge"))}">
          <button type="button" id="dUndo" title="⌘Z">↶ ${esc(L('Undo', "Rückgängig"))}</button><button type="button" id="dRedo" title="⇧⌘Z">↷ ${esc(L('Redo', "Wiederholen"))}</button>
          <button type="button" id="dAdd">${esc(L('Trace manually', "Manuell nachzeichnen"))}</button><button type="button" id="dSplitV">${esc(L('Split ↕', "Teilen ↕"))}</button><button type="button" id="dSplitH">${esc(L('Split ↔', "Teilen ↔"))}</button><button type="button" id="dMerge">${esc(L('Merge…', "Verbinden…"))}</button><button type="button" id="dDel">${esc(L('Remove', "Löschen"))}</button></span>
        <label class="ed-op small">${esc(L('Photo under outlines', "Foto unter Konturen"))} <input type="range" id="dOp" min="0" max="100" value="${P.opacity}" aria-label="${esc(L('Photo opacity', "Fotodeckkraft"))}"></label>
        <label class="small ed-chk"><input type="checkbox" id="dLbl" checked> ${esc(L('OCR boxes', "OCR-Rahmen"))}</label>
        <span class="seg ed-switch" role="tablist" aria-label="${esc(L('Workspace view', "Editorbereiche"))}"><button type="button" role="tab" aria-controls="edDrawing" data-view="drawing" aria-selected="${P.view === 'drawing'}">${esc(L('Drawing', "Zeichnung"))}</button><button type="button" role="tab" aria-controls="edModel" data-view="model" aria-selected="${P.view === 'model'}">${esc(L('3D model', "3D-Modell"))}</button><button type="button" role="tab" aria-controls="edInspect" data-view="review" aria-selected="${P.view === 'review'}">${esc(L('Room review', "Raumkarte"))}</button></span>
      </div>
      ${ocrNote ? `<p class="prep-manual-hint" role="status">${esc(ocrNote)}</p>` : ''}
      ${readOnly() ? `<p class="prep-manual-hint" role="status">${esc(L(`This draft was approved as ${d.approved?.plan_id || ''} v${d.approved?.version || ''}. It is shown read-only; open the version from a new incident.`, `Dieser Entwurf wurde als ${d.approved?.plan_id || ''} v${d.approved?.version || ''} freigegeben. Nur Leseansicht; öffnen Sie die Version in einem neuen Vorfall.`))}</p>` : ''}
      <div class="ed-panes">
        <section class="ed-pane ed-drawing" id="edDrawing" aria-label="${esc(L('Rectified drawing with outlines', "Entzerrter Plan mit Konturen"))}">
          <header><h2>${esc(L('Source drawing', "Originalplan"))}</h2><span class="ed-legend"><i class="lg-acc"></i>${esc(L('accepted wall', "übernommene Wand"))}<i class="lg-rev"></i>${esc(L('Review outline', "Kontur prüfen"))}<i class="lg-lab"></i>${esc(L('label without outline', "Beschriftung ohne Kontur"))}</span></header>
          <div class="ed-fit"><div class="dimg" id="dImg" style="aspect-ratio:${W}/${H};--ar:${(W / H).toFixed(4)}"><img src="/api/plan/drafts/${d.id}/image/rectified?${d.rectified_sha256.slice(0, 8)}" alt="${esc(L('Rectified photograph of the plan', "Entzerrtes Planfoto"))}" style="opacity:${P.opacity / 100}"><svg viewBox="0 0 ${W} ${H}" id="dSvg"></svg></div></div>
          <footer class="small muted mono">${esc(d.analysis.style)} · ${d.ocr?.engine ? `OCR ${esc(d.ocr.engine)} · ` : ''}${L('rectify', "Entzerrung")} ${tms.rectify} · OCR ${tms.ocr} · ${L('trace', "Konturen")} ${tms.trace} ms · ${esc(d.machine.cpu)}</footer>
        </section>
        <section class="ed-pane ed-model" id="edModel" aria-label="${esc(L('Rotatable 3D draft', "Drehbarer 3D-Entwurf"))}">
          <header><h2>${esc(L('3D model', "3D-Modell"))}</h2><span class="small muted">${esc(L('roofless · wall height illustrative · uncalibrated', "ohne Dach · angenommene Wandhöhe · nicht maßstabsgetreu"))}</span></header>
          <div id="d3" class="d3 ed-3d"><span class="d3-note" id="d3Note">${esc(L('Drag to rotate · select a room to inspect it', "Ziehen zum Drehen. Raum zur Prüfung anklicken."))}</span><div class="ed-tag" id="d3Tag" hidden></div>
            <div class="ed-cam" role="group" aria-label="${esc(L('Camera', "Kamera"))}"><button type="button" data-cam="l" aria-label="${esc(L('Rotate left', "Nach links drehen"))}">⟲</button><button type="button" data-cam="r" aria-label="${esc(L('Rotate right', "Nach rechts drehen"))}">⟳</button><button type="button" data-cam="u" aria-label="${esc(L('Tilt up', "Nach oben neigen"))}">▲</button><button type="button" data-cam="d" aria-label="${esc(L('Tilt down', "Nach unten neigen"))}">▼</button><button type="button" data-cam="f" aria-label="${esc(L('Focus selected', "Zur Auswahl"))}">◎</button><button type="button" data-cam="fit">${esc(L('Fit', "Ganze Etage"))}</button></div></div>
        </section>
        <aside class="ed-side" id="edInspect" aria-label="${esc(L('Room review', "Raumprüfung"))}">
          <div id="dEd" class="ed-room"></div>
          <div class="ed-src"><button type="button" class="ed-orig" id="dOrig"><img src="/api/plan/drafts/${d.id}/image/oriented" alt=""><span>${esc(L('Original photo', "Originalfoto"))} · ${esc(d.source.filename)}</span></button></div>
          ${tm ? `<div class="tm small"><b>${esc(L('Known template matched', "Übereinstimmung mit bekannter Vorlage"))}:</b> ${esc(tm.name)} — ${tm.matched}/${tm.total}. ${esc(L('This draft stays a separate, fresh extraction.', "Dieser Entwurf bleibt eine separate neue Erkennung."))} <button class="linkish" id="dTpl" type="button">${esc(L('Open prepared floor', "Vorbereitete Etage öffnen"))}</button></div>` : `<div class="tm none small">${esc(L('No known template matched — treated as a new building.', "Keine bekannte Vorlage gefunden — dies ist ein neues Gebäude."))}</div>`}
          <button class="linkish small" id="dAlign" type="button">${esc(L('Align with another photo (optional)', "Mit zweitem Foto ausrichten (optional)"))}</button>
          <details class="ed-list" open><summary>${esc(L('Outlines', "Konturen"))} <span class="mono" id="dListN"></span></summary><div class="dlist" id="dList"></div></details>
          <div class="dapprove"><button class="small-action" id="dAcc" type="button">${esc(L('Accept all named room outlines', "Alle benannten Konturen übernehmen"))}</button>
            <div class="ed-ap-row"><label>${esc(L('Venue name', "Gebäudename"))} <input id="dVen" maxlength="80" value="${esc(d.source.filename.replace(/\.[a-z]+$/i, ''))}"></label><label>${esc(L('Reviewer', "Geprüft von"))} <input id="dRev" maxlength="60" placeholder="${esc(L('your name or role', "Name oder Rolle"))}"></label></div>
            <button class="action-red" id="dApprove" type="button">${esc(L('Approve floor model', "Etagenmodell freigeben"))}</button><div id="dApSt" class="small" role="status"></div><div id="dSaveSt" class="small" role="status"></div></div>
        </aside>
      </div></div>`);
    wireDraftBack('capture');
    if ($('#dTpl')) $('#dTpl').onclick = usePrepared;
    $('#dOrig').onclick = showOriginal;
    $('#dOp').oninput = (e) => { P.opacity = +e.target.value; $('#dImg img').style.opacity = P.opacity / 100; };
    const switchView = (view) => {
      P.view = view;
      $('#edRoot').dataset.view = view;
      el.querySelectorAll('.ed-switch [data-view]').forEach(tab => tab.setAttribute('aria-selected', String(tab.dataset.view === view)));
      P.scene?.resize();
    };
    el.querySelectorAll('.ed-switch [data-view]').forEach(tab => {
      tab.onclick = () => switchView(tab.dataset.view);
    });
    drawSvg(); drawList(); editor(); draw3d();
    $('#dLbl').onchange = drawSvg;
    $('#dUndo').onclick = undo; $('#dRedo').onclick = redo;
    $('#dAdd').onclick = () => { switchView('drawing'); P.mode = 'add'; $('#dSvg').classList.add('adding'); ctx.toast(L('Drag a rectangle on the drawing', "Rechteck auf dem Plan aufziehen")); };
    $('#dDel').onclick = () => { if (!P.sel) return; mutate('remove', () => { P.d.candidates = P.d.candidates.filter((c) => c.id !== P.sel); P.sel = null; }); };
    $('#dSplitV').onclick = () => split('v'); $('#dSplitH').onclick = () => split('h');
    $('#dMerge').onclick = () => { if (!P.sel) return; P.mode = 'merge'; ctx.toast(L('Click the outline to merge with', "Kontur zum Verbinden anklicken")); };
    $('#dAcc').onclick = () => mutate('accept named', () => { P.d.candidates.forEach((c) => { if (c.name && ROOMISH.includes(c.kind) && c.review === 'proposed') c.review = 'accepted'; }); });
    $('#dApprove').onclick = approve;
    $('#dAlign') && ($('#dAlign').onclick = alignView);
    el.querySelectorAll('[data-cam]').forEach((b) => { b.onclick = () => { const s = P.scene; if (!s) return; const k = b.dataset.cam; if (k === 'l') s.rotate(-20); else if (k === 'r') s.rotate(20); else if (k === 'u') s.tilt(8); else if (k === 'd') s.tilt(-8); else if (k === 'fit') s.fit(false); else if (k === 'f' && P.sel) focusSel(); }; });
    if (readOnly()) el.querySelectorAll('.ed-tools button, #dAcc, #dApprove').forEach((b) => { b.disabled = true; });
    document.removeEventListener('keydown', keys); document.addEventListener('keydown', keys);
    const svg = $('#dSvg');
    const toImg = (e) => { const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse()); return [Math.max(0, Math.min(W, q.x)), Math.max(0, Math.min(H, q.y))]; };
    let rubber = null; let raf = 0;
    svg.addEventListener('pointerdown', (e) => {
      if (readOnly()) { const pg = e.target.closest('[data-c]'); if (pg) selectCand(pg.dataset.c); return; }
      if (e.target.classList.contains('vx') || e.target.classList.contains('mid')) {
        const c = cand(P.sel); if (!c) return;
        snapshot();                                                              // undo point = the shape before this drag
        let i = +e.target.dataset.i;
        if (e.target.classList.contains('mid')) { const a = c.poly[i], b = c.poly[(i + 1) % c.poly.length]; c.poly.splice(i + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); i += 1; }
        P.drag = { id: P.sel, i, moved: false }; svg.setPointerCapture(e.pointerId); e.preventDefault(); return;
      }
      if (P.mode === 'add') { rubber = { a: toImg(e) }; svg.setPointerCapture(e.pointerId); return; }
      let lb = e.target.closest('[data-lab]'); let pg = e.target.closest('[data-c]');
      if (lb && !e.altKey && !/r-(unplaced|outside-building)/.test(lb.getAttribute('class'))) {   // a room's own name box: select the outline under it
        pg = document.elementsFromPoint(e.clientX, e.clientY).find((n) => n.dataset && n.dataset.c) || null; lb = null;
      }
      if (lb && P.sel) { const L0 = P.d.labels.find((x) => x.id === lb.dataset.lab); const c = cand(P.sel); if (c && L0) mutate('pair label', () => { c.name = L0.text; c.labels = [L0.id]; if (c.kind === 'unidentified') c.kind = 'room'; }); return; }
      if (lb && !P.sel) { const L0 = P.d.labels.find((x) => x.id === lb.dataset.lab); const [x, y, w, h] = L0.box; const pad = Math.max(w, h) * 0.6; addCand([[x - pad, y - pad], [x + w + pad, y - pad], [x + w + pad, y + h + pad], [x - pad, y + h + pad]], L0.text, 'manual from label'); return; }
      if (pg) { if (P.mode === 'merge' && P.sel && pg.dataset.c !== P.sel) { merge(P.sel, pg.dataset.c); P.mode = null; return; } selectCand(pg.dataset.c); }
      else if (!lb) selectCand(null);
    });
    svg.addEventListener('pointermove', (e) => {
      if (P.drag) {
        const k = cand(P.drag.id); if (!k) return; k.poly[P.drag.i] = toImg(e).map((v) => Math.round(v * 10) / 10); P.drag.moved = true; drawSvg();
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; P.scene && P.scene.sync(P.d.candidates, P.sel); placeTag(); });     // live: only this room rebuilds
      }
      if (rubber) { rubber.b = toImg(e); const [a, b] = [rubber.a, rubber.b]; let r = svg.querySelector('#rub'); if (!r) { r = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); r.id = 'rub'; svg.append(r); } r.setAttribute('x', Math.min(a[0], b[0])); r.setAttribute('y', Math.min(a[1], b[1])); r.setAttribute('width', Math.abs(a[0] - b[0])); r.setAttribute('height', Math.abs(a[1] - b[1])); }
    });
    const endDrag = () => {
      if (P.drag) { const moved = P.drag.moved; P.drag = null; if (moved) commit('move boundary point'); else { const s = P.undo.pop(); if (s) P.d.candidates = s.cands; refreshAll(); } }
      if (rubber && rubber.b) { const [a, b] = [rubber.a, rubber.b]; if (Math.abs(a[0] - b[0]) > 8 && Math.abs(a[1] - b[1]) > 8) addCand([[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]], '', 'manual trace'); P.mode = null; svg.classList.remove('adding'); }
      rubber = null;
    };
    svg.addEventListener('pointerup', endDrag); svg.addEventListener('pointercancel', endDrag);
  }
  function keys(e) {
    if (P.step !== 'draft' || !active()) return;
    if (e.target.closest && e.target.closest('input, select, textarea')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); (e.shiftKey ? redo : undo)(); }
    else if (e.key === 'Escape' && P.sel) selectCand(null);
  }
  const cand = (id) => P.d && P.d.candidates.find((x) => x.id === id);
  function selectCand(id) { P.sel = id; drawSvg(); drawList(); editor(); if (P.scene) { P.scene.select(id); placeTag(); } }
  function focusSel() { if (P.scene && P.sel) P.scene.focus(P.sel); }
  function showOriginal() {
    const o = document.createElement('div'); o.className = 'ed-origview'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-label', L('Original photo', "Originalfoto"));
    safeFill(o, `<figure><img src="/api/plan/drafts/${P.d.id}/image/oriented" alt="${esc(L('Original photograph', "Originalfoto"))}"><figcaption>${esc(P.d.source.filename)} · sha256 ${esc(P.d.source.sha256.slice(0, 12))}… · ${P.d.source.w}×${P.d.source.h}px · ${esc(L('kept unchanged on this Mac', "unverändert auf diesem Mac gespeichert"))}</figcaption></figure><button class="small-action" type="button">${esc(L('Close', "Schließen"))}</button>`);
    o.querySelector('button').onclick = () => o.remove(); o.onclick = (e) => { if (e.target === o) o.remove(); };
    panel.append(o); o.querySelector('button').focus();
  }
  // ---------------------------------------------------------------- history: snapshot before each change, undo/redo restore and save
  const clone = (cs) => JSON.parse(JSON.stringify(cs));
  function snapshot() { P.undo.push({ cands: clone(P.d.candidates), sel: P.sel }); if (P.undo.length > 60) P.undo.shift(); P.redo = []; }
  function mutate(note, fn) { if (readOnly()) return; snapshot(); fn(); commit(note); }
  function undo() { if (readOnly() || !P.undo.length) return; P.redo.push({ cands: clone(P.d.candidates), sel: P.sel }); const s = P.undo.pop(); P.d.candidates = s.cands; P.sel = s.sel; commit('undo'); }
  function redo() { if (readOnly() || !P.redo.length) return; P.undo.push({ cands: clone(P.d.candidates), sel: P.sel }); const s = P.redo.pop(); P.d.candidates = s.cands; P.sel = s.sel; commit('redo'); }

  const KCOL = (c) => (c.review === 'rejected' ? 'rej' : c.review === 'accepted' ? 'acc' : c.kind === 'unidentified' || c.kind === 'courtyard' ? 'unk' : 'pro');
  function drawSvg() {
    const d = P.d; const svg = $('#dSvg'); if (!svg) return; const sw = Math.max(d.transform.rectified.w, d.transform.rectified.h) / 700;
    const labs = $('#dLbl').checked ? d.labels.filter((l) => l.role !== 'annotation').map((l) => `<rect class="lab r-${l.role}" data-lab="${l.id}" x="${l.box[0]}" y="${l.box[1]}" width="${l.box[2]}" height="${l.box[3]}" stroke-width="${sw}"><title>${esc(l.text)} (${l.conf})</title></rect>`).join('') : '';
    const ordered = [...d.candidates].sort((a, b) => (a.id === P.sel) - (b.id === P.sel));
    const polys = ordered.map((c) => `<polygon class="cand ${KCOL(c)} k-${c.kind}${c.id === P.sel ? ' sel' : ''}" data-c="${c.id}" points="${c.poly.map((q) => q.join(',')).join(' ')}" stroke-width="${sw * (c.id === P.sel ? 3.2 : c.review === 'accepted' ? 1.6 : 2)}"><title>${esc(c.id)} · ${esc(c.name || '—')} · ${esc(STATE_L[stateOf(c)][lang() === 'de' ? 1 : 0])}</title></polygon>`).join('');
    const sel = cand(P.sel); let vx = '', tag = '';
    if (sel && !readOnly()) {
      vx = sel.poly.map((q, i) => { const n = sel.poly[(i + 1) % sel.poly.length]; return `<rect class="mid" data-i="${i}" x="${(q[0] + n[0]) / 2 - sw * 4}" y="${(q[1] + n[1]) / 2 - sw * 4}" width="${sw * 8}" height="${sw * 8}"><title>${esc(L('Drag to add a corner', "Ziehen, um eine Ecke hinzuzufügen"))}</title></rect>`; }).join('')
        + sel.poly.map((q, i) => `<circle class="vx" data-i="${i}" cx="${q[0]}" cy="${q[1]}" r="${sw * 7}"><title>${esc(L('Drag this boundary point', "Diesen Konturpunkt ziehen"))}</title></circle>`).join('');
    }
    if (sel) { const xs = sel.poly.map((q) => q[0]), ys = sel.poly.map((q) => q[1]); const [nm, code] = splitCode(titleCase(sel.name)); tag = `<g class="seltag" transform="translate(${Math.min(...xs)},${Math.min(...ys) - sw * 6})"><text font-size="${sw * 15}">${esc(nm || L('Unnamed', "Unbenannt"))}<tspan font-size="${sw * 10}" dx="${sw * 5}">${esc(code ? code + ' · ' : '')}${esc(sel.id)}</tspan></text></g>`; }
    safeFill(svg, polys + labs + vx + tag);
  }
  function drawList() {
    const d = P.d; if (!$('#dCounts')) return; $('#dCounts').textContent = countsLine(d.counts);
    const hasSelection = !!cand(P.sel);
    for (const id of ['dSplitV', 'dSplitH', 'dDel', 'dMerge']) { const b = $('#' + id); if (b) b.disabled = readOnly() || !hasSelection; }
    if ($('#dUndo')) { $('#dUndo').disabled = readOnly() || !P.undo.length; $('#dRedo').disabled = readOnly() || !P.redo.length; }
    const rank = (c) => (flagged(c) ? 0 : c.review === 'proposed' ? 1 : c.review === 'accepted' ? 2 : 3);
    const list = [...d.candidates].sort((a, b) => rank(a) - rank(b));
    const unpl = d.labels.filter((l) => l.role === 'unplaced' || l.role === 'outside-building');
    $('#dListN').textContent = `${d.candidates.filter(flagged).length} ${L('need review', "zu prüfen")} · ${d.candidates.filter(needsReview).length} ${L('not accepted', "nicht übernommen")} / ${d.candidates.length}`;
    safeFill($('#dList'), `<table class="clist"><tbody>${list.map((c) => `<tr class="${c.id === P.sel ? 'on' : ''} ${KCOL(c)}" data-row="${c.id}" tabindex="0"><td class="mono">${esc(c.id)}</td><td>${esc(titleCase(c.name) || '—')}</td><td class="small">${esc(STATE_L[stateOf(c)][lang() === 'de' ? 1 : 0])}</td></tr>`).join('')}</tbody></table>
      ${unpl.length ? `<p class="small"><b>${esc(L('Labels without an outline', "Beschriftungen ohne Kontur"))}</b> — ${esc(L('click the red box on the drawing to trace around it', "roten Rahmen im Plan zum Nachzeichnen anklicken"))}: ${unpl.map((l) => esc(l.text)).join(' · ')}</p>` : ''}`);
    el.querySelectorAll('[data-row]').forEach((r) => { r.onclick = () => selectCand(r.dataset.row); r.onkeydown = (e) => { if (e.key === 'Enter') selectCand(r.dataset.row); }; });
  }
  function nextToReview(after) { const list = [...P.d.candidates.filter(flagged), ...P.d.candidates.filter((c) => needsReview(c) && !flagged(c))]; if (!list.length) return null; const i = list.findIndex((c) => c.id === after); return (list[i + 1] || list[0]).id; }
  function editor() {
    const box = $('#dEd'); if (!box) return; const c = cand(P.sel);
    const roomTab = $('.ed-switch [data-view="review"]');
    if (roomTab) roomTab.textContent = c?.name ? L('Review', "Prüfung") + ' · ' + titleCase(c.name) : L('Room review', "Raumkarte");
    if (!c) {
      const n = P.d.candidates.filter(needsReview).length;
      safeFill(box, `<p class="ed-kicker">${esc(L('Selected room', "Ausgewählter Raum"))}</p><h2 class="ed-name">${esc(n && !readOnly() ? L('Review the outlines', "Konturen prüfen") : L('Choose a room', "Raum auswählen"))}</h2><p class="small muted">${esc(n && !readOnly() ? L('Start with a dashed outline. Compare it with the source, then accept it or adjust a corner.', "Beginnen Sie mit einer gestrichelten Kontur. Vergleichen Sie sie mit dem Foto und übernehmen Sie sie oder verschieben Sie eine Ecke.") : L('Select the room on the drawing or the 3D model to read its details.', "Klicken Sie einen Raum im Plan oder 3D-Modell an, um seine Karte zu öffnen."))}</p>${n && !readOnly() ? `<button class="action-red" id="eNext" type="button">${esc(L(`Review the next outline (${n} left)`, `Nächste Kontur prüfen (${n} übrig)`))} →</button>` : ''}`);
      if ($('#eNext')) $('#eNext').onclick = () => selectCand(nextToReview(null));
      return;
    }
    const st = stateOf(c); const [nm, code] = splitCode(titleCase(c.name));
    const action = readOnly() ? null : !c.name && ROOMISH.concat('unidentified').includes(c.kind) ? ['name', L('Type the name printed on the plan', "Namen vom Plan eingeben")] : c.review === 'proposed' ? ['accept', L('Accept this outline', "Diese Kontur übernehmen")] : ['next', L('Next outline to review', "Nächste Kontur prüfen")];
    safeFill(box, `<p class="ed-kicker">${esc(L('Selected room', "Ausgewählter Raum"))}</p>
      <h2 class="ed-name">${esc(nm || L('Unnamed outline', "Unbenannte Kontur"))}${code ? ` <small>${esc(code)}</small>` : ''}</h2>
      <p class="ed-meta"><span class="mono">${esc(c.id)}</span> · ${esc(KL[c.kind][lang() === 'de' ? 1 : 0])} · <span class="ed-state s-${st}">${esc(STATE_L[st][lang() === 'de' ? 1 : 0])}</span> · ${c.poly.length} ${esc(L('points', "Punkte"))}</p>
      ${(c.issues || []).length ? `<p class="small warn">${esc(c.issues.join(' · '))}</p>` : c.suggestion ? `<p class="small muted">${esc(c.suggestion)}</p>` : ''}
      <div class="ed-fields"><input id="eName" value="${esc(c.name)}" maxlength="80" placeholder="${esc(L('room name as printed', "Name wie auf dem Plan"))}" aria-label="${esc(L('Room name', "Raumname"))}" ${readOnly() ? 'disabled' : ''}><select id="eKind" aria-label="${esc(L('Kind', "Typ"))}" ${readOnly() ? 'disabled' : ''}>${KINDS.map((k) => `<option value="${k}" ${k === c.kind ? 'selected' : ''}>${esc(KL[k][lang() === 'de' ? 1 : 0])}</option>`).join('')}</select></div>
      ${action ? `<button class="action-red" id="eAct" type="button">${esc(action[1])}${action[0] === 'name' ? '' : ' →'}</button> ` : ''}${!readOnly() && c.review !== 'rejected' ? `<button class="small-action" id="eRej" type="button">${esc(L('Reject outline', "Kontur ablehnen"))}</button>` : ''}
      <p class="small muted">${esc(readOnly() ? '' : L('Drag a white point to move the boundary; drag a small square to add a corner. The matching 3D wall follows.', "Weißen Punkt ziehen, um die Grenze zu verschieben; das Quadrat fügt eine Ecke hinzu. Die 3D-Wand folgt der Änderung."))}</p>`);
    const id = c.id;
    if (readOnly()) return;
    $('#eName').onchange = (e) => { const k = cand(id); if (!k) return; mutate('rename', () => { k.name = e.target.value.trim(); if (k.kind === 'unidentified' && k.name) k.kind = 'room'; }); };
    $('#eKind').onchange = (e) => { const k = cand(id); if (!k) return; mutate('kind', () => { k.kind = e.target.value; }); };
    if ($('#eRej')) $('#eRej').onclick = () => { const k = cand(id); if (k) mutate('reject', () => { k.review = 'rejected'; }); };
    if ($('#eAct')) $('#eAct').onclick = () => {
      const k = cand(id); if (!k) return;
      if (action[0] === 'name') { $('#eName').focus(); return; }
      if (action[0] === 'accept') { mutate('accept', () => { k.review = 'accepted'; }); return; }
      selectCand(nextToReview(id));
    };
  }
  function addCand(poly, name, src) { mutate(src, () => { const id = 'M' + String(Date.now() % 100000).padStart(5, '0'); P.d.candidates.push({ id, kind: name ? 'room' : 'unidentified', review: 'proposed', name, poly: poly.map((q) => q.map((v) => Math.round(v * 10) / 10)), labels: [], issues: [], source: src }); P.sel = id; }); }
  function clip(poly, axis, v, keepLess) {
    const out = []; const inside = (p) => (keepLess ? p[axis] <= v : p[axis] >= v);
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; const ia = inside(a), ib = inside(b);
      if (ia) out.push(a); if (ia !== ib) { const tt = (v - a[axis]) / (b[axis] - a[axis]); out.push([a[0] + (b[0] - a[0]) * tt, a[1] + (b[1] - a[1]) * tt]); } }
    return out;
  }
  function split(dir) {
    const c = cand(P.sel); if (!c) return; const ax = dir === 'v' ? 0 : 1;
    const vs = c.poly.map((q) => q[ax]); const mid = (Math.min(...vs) + Math.max(...vs)) / 2;
    const a = clip(c.poly, ax, mid, true), b = clip(c.poly, ax, mid, false); if (a.length < 3 || b.length < 3) return;
    mutate('split', () => { c.poly = a.map((q) => q.map((v) => Math.round(v * 10) / 10)); c.review = 'proposed';
      P.d.candidates.push({ ...c, id: c.id.slice(0, 12) + 'b', name: '', kind: 'unidentified', labels: [], poly: b.map((q) => q.map((v) => Math.round(v * 10) / 10)), source: 'split' }); });
  }
  function hull(pts) { pts = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); const lo = [], up = []; for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); } for (const p of pts.reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); } return lo.slice(0, -1).concat(up.slice(0, -1)); }
  function merge(a, b) {
    const A = cand(a), B = cand(b); if (!A || !B) return;
    mutate('merge', () => { A.poly = hull(A.poly.concat(B.poly)); A.name = A.name || B.name; A.labels = [...(A.labels || []), ...(B.labels || [])]; A.review = 'proposed';
      A.issues = [L('merged as convex outline — check vertices', "als konvexe Kontur verbunden — Eckpunkte prüfen")];
      P.d.candidates = P.d.candidates.filter((x) => x.id !== b); });
  }
  function refreshAll() { drawSvg(); drawList(); editor(); draw3d(); }
  function commit(note) {
    refreshAll();
    P.ver = (P.ver || 0) + 1;
    P.notes = (P.notes || []).concat(note);
    clearTimeout(saveT);
    const s = $('#dSaveSt'); if (s) s.textContent = L('Saving on this Mac…', "Wird auf diesem Mac gespeichert…");
    saveT = setTimeout(() => flushEdits().then(() => { const t = $('#dSaveSt'); if (t) t.textContent = L('Saved on this Mac', "Auf diesem Mac gespeichert") + ` · ${new Date().toLocaleTimeString()}`; })
      .catch((e) => { const t = $('#dSaveSt'); if (t) { safeFill(t, `<span class="warn">${esc(L('Edit not saved', "Änderung nicht gespeichert"))}: ${esc(e.message)}</span> <button class="small-action" type="button" id="dSaveRetry">${esc(L('Retry save', "Erneut speichern"))}</button>`); $('#dSaveRetry').onclick = () => commit('retry'); } }), 250);
  }
  function flushEdits() {
    clearTimeout(saveT);
    lastWrite = lastWrite.catch(() => {}).then(async () => {
      if (!P.notes?.length || readOnly()) { if (P.notes) P.notes.length = 0; return; }
      const d = P.d, ver = P.ver, notes = P.notes.splice(0);
      try {
        const updated = await ctx.api(`/api/plan/drafts/${d.id}/edit`, { method: 'POST', body: JSON.stringify({ candidates: d.candidates.map((c) => ({ id: c.id, kind: c.kind, review: c.review, name: c.name, poly: c.poly, labels: c.labels, source: c.source })), note: notes.join(', ').slice(0, 200) }) });
        if (ver === P.ver && P.d === d) { P.d = updated; }
        else { d.counts = updated.counts; d.corrections = updated.corrections; }
        if (active() && P.step === 'draft') drawList();
      } catch (e) { P.notes.unshift(...notes); throw e; }
    });
    return lastWrite;
  }
  function placeTag() {
    const tag = $('#d3Tag'); if (!tag) return; const s = P.scene; const c = cand(P.sel);
    const a = s && c ? s.anchor(c.id) : null;
    if (!a) { tag.hidden = true; return; }
    const [nm, code] = splitCode(titleCase(c.name));
    tag.hidden = false; safeFill(tag, `<span><b>${esc(nm || L('Unnamed', "Unbenannt"))}</b> <small>${esc(code ? code + ' · ' : '')}${esc(c.id)}</small></span>`);
    tag.style.transform = `translate(${Math.round(a.x)}px, ${Math.round(a.y)}px)`;
  }
  function draw3d() {
    const d = P.d; const host = $('#d3'); if (!host) return;
    if (!P.scene) {
      P.scene = createDraft3d(host, d.transform.rectified, { label: L('3D draft of the traced floor', "3D-Entwurf der nachgezeichneten Etage"), onPick: (id) => selectCand(id), onFrame: () => placeTag() });
      if (!P.scene) { $('#d3Note').textContent = L('WebGL is unavailable here · edit in the 2D drawing', "WebGL nicht verfügbar · bearbeiten Sie den 2D-Plan"); return; }
      P.scene.sync(d.candidates, P.sel); P.scene.fit(false);
      ro = new ResizeObserver(() => P.scene && P.scene.resize()); ro.observe(host);
      window.__prep3d = P.scene;
      return;
    }
    P.scene.sync(d.candidates, P.sel);
  }
  // ---------------------------------------------------------------- align two photographed references (≥4 pairs + independent checks)
  async function alignView() {
    try { await flushEdits(); } catch (e) { ctx.toast(e.message, 'err'); return; }
    const phase = ++generation;
    const A = P.d; const ds = (await ctx.api('/api/plan/drafts')).drafts.filter((d) => d.id !== A.id && d.status !== 'corners');
    if (!active() || phase !== generation) return;
    if (!ds.length) { ctx.toast(L('Straighten a second photo first (e.g. the posted escape plan).', "Entzerren Sie zuerst das zweite Foto, zum Beispiel einen Fluchtplan.")); return; }
    stopScene(); P.step = 'alignment'; steps();
    const st = { other: ds[0].id, pairs: [], checks: [], pend: null, check: false, res: null };
    safeFill($('#pBody'), `<div class="align"><div class="al-h"><button class="small-action" id="alBack" type="button">← ${esc(L('Back to draft', "Zurück zum Entwurf"))}</button>
      <label>${esc(L('Second photo', "Zweites Foto"))} <select id="alOther">${ds.map((d) => `<option value="${d.id}">${esc(d.filename)} · ${esc(d.status)}</option>`).join('')}</select></label>
      <label class="small"><input type="checkbox" id="alChk"> ${esc(L('next pair is an independent validation check', "nächstes Paar als unabhängige Prüfung"))}</label>
      <span class="mono small" id="alN"></span><button class="action-paper" id="alGo" type="button">${esc(L('Compute registration', "Ausrichtung berechnen"))}</button></div>
      <p class="small">${esc(L('Click an identifiable point on the left photo, then the same point on the right one (a corner of the courtyard, a lift core, a stair). At least four points spread over the drawing; add a few more as independent checks.', "Klicken Sie links einen markanten Punkt und rechts denselben Punkt an (Hofecke, Aufzugskern, Treppe). Mindestens vier Punkte über den gesamten Plan verteilen; zusätzliche unabhängige Prüfpunkte hinzufügen."))}</p>
      <div class="al-two"><div class="dimg" id="alA"><img src="/api/plan/drafts/${A.id}/image/rectified" alt="A"><svg viewBox="0 0 ${A.transform.rectified.w} ${A.transform.rectified.h}"></svg></div><div class="dimg" id="alB"></div></div><div id="alRes"></div></div>`);
    $('#alBack').onclick = () => draft();
    $('#alChk').onchange = (e) => { st.check = e.target.checked; };
    const loadB = async () => { const tk = (st.load = (st.load || 0) + 1); const B = await ctx.api(`/api/plan/drafts/${st.other}`); if (!active() || phase !== generation || tk !== st.load) return; st.B = B; st.pairs = []; st.checks = []; st.pend = null;
      safeFill($('#alB'), `<img src="/api/plan/drafts/${B.id}/image/rectified" alt="B"><svg viewBox="0 0 ${B.transform.rectified.w} ${B.transform.rectified.h}"></svg>`); wire($('#alB svg'), 'b'); drawPts(); };
    $('#alOther').onchange = (e) => { st.other = e.target.value; loadB(); };
    const pt = (svg, e) => { const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse()); return [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10]; };
    function wire(svg, side) { svg.addEventListener('click', (e) => { const q = pt(svg, e); if (side === 'a') { st.pend = q; } else if (st.pend) { (st.check ? st.checks : st.pairs).push({ a: st.pend, b: q, name: `${st.check ? 'check' : 'pair'} ${(st.check ? st.checks : st.pairs).length + 1}` }); st.pend = null; } drawPts(); }); }
    function drawPts() {
      const r = Math.max(A.transform.rectified.w, A.transform.rectified.h) / 110;
      const mk = (side) => [...st.pairs.map((p, i) => [p, i + 1, 'pp']), ...st.checks.map((p, i) => [p, 'c' + (i + 1), 'pc'])].map(([p, n, c]) => `<g class="${c}"><circle cx="${p[side][0]}" cy="${p[side][1]}" r="${r}"/><text x="${p[side][0] + r * 1.3}" y="${p[side][1] - r}" font-size="${r * 2.2}">${n}</text></g>`).join('');
      safeFill($('#alA svg'), mk('a') + (st.pend ? `<circle class="pend" cx="${st.pend[0]}" cy="${st.pend[1]}" r="${r}"/>` : ''));
      if ($('#alB svg')) safeFill($('#alB svg'), mk('b'));
      $('#alN').textContent = `${st.pairs.length} ${L('pairs', "Paare")} · ${st.checks.length} ${L('checks', "Prüfungen")}${st.pend ? ' · ' + L('now click the same point on the right', "jetzt denselben Punkt rechts") : ''}`;
    }
    wire($('#alA svg'), 'a'); await loadB();
    const show = (res) => {
      const Bw = res.b_size[0], Bh = res.b_size[1], Aw = res.a_size[0], Ah = res.a_size[1]; const H = res.H_b_to_a;
      const m3 = [H[0][0], H[1][0], 0, H[2][0], H[0][1], H[1][1], 0, H[2][1], 0, 0, 1, 0, H[0][2], H[1][2], 0, H[2][2]].map((v) => +v.toFixed(10)).join(',');
      safeFill($('#alRes'), `<div class="al-out"><p class="mono small">${esc(L('fit', "Genauigkeit"))} RMS ${res.fit_rms_px} px · max ${res.fit_max_px} px · ${esc(L('reflection', "Spiegelung"))}: ${res.reflection ? L('YES — check point order', "JA — Punktreihenfolge prüfen") : L('no', "nein")} · ${esc(L('validation', "Prüfung"))}: ${res.validation.length ? res.validation.map((v) => `${esc(v.name)} ${v.error_px} px`).join(', ') : esc(L('no independent checks yet — uncertainty unknown', "keine unabhängigen Prüfpunkte — Unsicherheit unbekannt"))} · ${esc(L('review', "Status"))}: <b>${esc(res.review)}</b></p>
        <label class="small">${esc(L('Blend', "Überblendung"))} <input type="range" id="alBlend" min="0" max="100" value="50"></label> <label class="small">${esc(L('Wipe', "Schieber"))} <input type="range" id="alWipe" min="0" max="100" value="100"></label>
        <button class="small-action" id="alAcc" type="button">${esc(L('Accept this alignment', "Ausrichtung übernehmen"))}</button><button class="small-action" id="alRej" type="button">${esc(L('Keep layers independent', "Ebenen getrennt lassen"))}</button>
        <p class="small muted">${esc(res.note)}</p>
        <div class="al-ov" id="alOv"><div class="al-in" style="width:${Aw}px;height:${Ah}px"><img src="/api/plan/drafts/${A.id}/image/rectified" style="width:${Aw}px;height:${Ah}px" alt=""><img id="alWarp" src="/api/plan/drafts/${st.other}/image/rectified" style="width:${Bw}px;height:${Bh}px;transform-origin:0 0;transform:matrix3d(${m3});opacity:.5" alt=""></div></div></div>`);
      const fit = () => { const o = $('#alOv'); const k = o.clientWidth / Aw; o.querySelector('.al-in').style.transform = `scale(${k})`; o.style.height = `${Ah * k}px`; }; fit();
      $('#alBlend').oninput = (e) => { $('#alWarp').style.opacity = e.target.value / 100; };
      $('#alWipe').oninput = (e) => { $('#alWarp').style.clipPath = `inset(0 ${100 - e.target.value}% 0 0)`; };
      const decide = async (rv) => { try { const r2 = await ctx.api(`/api/plan/drafts/${A.id}/align`, { method: 'POST', body: JSON.stringify({ other: st.other, pairs: st.pairs, checks: st.checks, review: rv }) }); show(r2); ctx.toast(rv === 'accepted' ? L('Alignment accepted for this layer pair', "Ausrichtung übernommen") : L('Layers kept independent', "Ebenen getrennt belassen")); } catch (e) { ctx.toast(e.message, 'err'); } };
      $('#alAcc').onclick = () => decide('accepted'); $('#alRej').onclick = () => decide('rejected');
    };
    $('#alGo').onclick = async () => { try { st.res = await ctx.api(`/api/plan/drafts/${A.id}/align`, { method: 'POST', body: JSON.stringify({ other: st.other, pairs: st.pairs, checks: st.checks }) }); show(st.res); } catch (e) { safeFill($('#alRes'), `<p class="warn">${esc(e.message)}</p>`); } };
    window.__align = st;
  }
  async function approve() {
    const st = $('#dApSt'); const button = $('#dApprove'); button.disabled = true;
    try {
      await flushEdits();
      const r = await ctx.api(`/api/plan/drafts/${P.d.id}/approve`, { method: 'POST', body: JSON.stringify({ reviewer: $('#dRev').value.trim(), venue_name: $('#dVen').value.trim() }) });
      P.step = 'approved'; steps(); stopScene();
      const v = r.version;
      safeFill($('#pBody'), `<div class="approved"><h2>${esc(L('Floor model approved', "Etagenmodell freigegeben"))} · ${esc(r.manifest.name)} · v${v.version}</h2>
        <p class="mono small">${r.manifest.zones.length} ${esc(L('rooms', "Räume"))} · manifest ${esc(v.manifest_sha256.slice(0, 16))}… · ${esc(L('source', "Quelle"))} ${esc(v.source_sha256.slice(0, 12))}… · ${esc(L('reviewer', "geprüft von"))} ${esc(v.reviewer)} · ${esc(v.created_at)} · ${v.corrections.length} ${esc(L('recorded steps/corrections', "erfasste Schritte / Änderungen"))}</p>
        <p class="small">${esc(L('Approval covers names and outlines only. Routes, exits and shelters for this building are not reviewed, so routing stays unavailable. Floors outside the photo are unknown. Units are uncalibrated.', "Nur Namen und Konturen sind freigegeben. Wege, Ausgänge und Schutzräume wurden nicht geprüft; deshalb ist keine Routenführung verfügbar. Etagen außerhalb des Fotos sind unbekannt. Der Maßstab ist nicht kalibriert."))}</p>
        <p class="small warn">${esc(L('Responder phones need this plan before going offline: the compact 16-sector handoff exists only for KALLE; for this building the receiver must be provisioned separately (“receiver needs this plan”).', "Die Telefone der Einsatzkräfte benötigen diesen Plan vor einem Netzausfall. Die kompakte Übertragung mit 16 Sektoren ist nur für KALLE verfügbar. Für dieses Gebäude muss der Empfänger separat vorbereitet werden („Empfänger benötigt diesen Plan“)."))}</p>
        <div class="row"><button class="action-red" id="apLive" type="button">${esc(L('Open a live incident on this plan', "Vorfall auf diesem Plan öffnen"))}</button><button class="action-paper" id="apDrill" type="button">${esc(L('Open a drill on this plan', "Übung auf diesem Plan öffnen"))}</button></div></div>`);
      const go = async (sim) => { const s = await ctx.api('/api/sessions', { method: 'POST', body: JSON.stringify({ plan: `${v.plan_id}/v${v.version}`, ...(sim ? { simulation: true } : {}) }) }); if (await leave(false)) await ctx.openIncident(s.session_uuid); };
      $('#apLive').onclick = () => go(false); $('#apDrill').onclick = () => go(true);
    } catch (e) { safeFill(st, `<span class="warn">${esc(e.message)}</span>`); }
    finally { button.disabled = false; }
  }
  if (draftId) load(draftId); else capture();
}
