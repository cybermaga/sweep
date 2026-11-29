// A camera or image provides text only; the coordinator explicitly records a report after preview.
import { lang, esc, localTime } from '/atlas/i18n.js';

const tr = (en, ru) => lang() === 'de' ? ru : en;
let decoder;
function loadDecoder() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  if (!decoder) decoder = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/jsQR.js';
    script.onload = () => resolve(window.jsQR);
    script.onerror = () => { decoder = null; reject(new Error(tr('Camera decoder unavailable. Paste the report.', 'Scanner nicht verfügbar. Meldungscode einfügen.'))); };
    document.head.append(script);
  });
  return decoder;
}

export function portableIntake(ctx, host, openManual) {
  const incident = ctx.S.u;
  safeFill(host, '<details><summary>' + esc(tr('Receive a portable report QR', 'Mobile QR-Meldung empfangen')) + '</summary>' +
    '<p>' + esc(tr('A visitor can carry a short message to this Mac on a screen. Review the anonymous message and its room before adding it to the inbox.', 'Besucher können kurze Meldungen auf ihrem Telefon überbringen. Anonyme Aussage und Raum vor der Aufnahme in den Eingang prüfen.')) + '</p>' +
    '<div class="form-row"><button data-camera type="button">' + esc(tr('Scan with camera', 'Mit Kamera scannen')) + '</button>' +
    '<label>' + esc(tr('Read QR from image', 'QR aus Bild lesen')) + '<input type="file" accept="image/*" data-file></label></div>' +
    '<video muted playsinline hidden style="width:100%;max-height:220px"></video>' +
    '<label>' + esc(tr('Portable report code', 'Mobiler Meldungscode')) + ' <textarea data-code rows="2" maxlength="720" placeholder="SWFR1.…"></textarea></label>' +
    '<div class="form-row"><button data-preview type="button">' + esc(tr('Preview report', 'Meldung ansehen')) + '</button>' +
    '<button data-manual type="button">' + esc(tr('Type a separate report', 'Separate Meldung eingeben')) + '</button></div>' +
    '<p data-feedback role="status"></p><div data-review></div></details>');
  const q = selector => host.querySelector(selector);
  const video = q('video'), feedback = q('[data-feedback]'), review = q('[data-review]'), code = q('[data-code]');
  const scanButton = q('[data-camera]'), previewButton = q('[data-preview]');
  let stream, timer, cameraRun = 0, request = 0, accepted = '';
  const alive = () => host.isConnected && ctx.S.u === incident;
  const active = () => alive() && q('details').open;
  function reset() { request++; accepted = ''; review.replaceChildren(); }
  function stop() {
    cameraRun++; clearTimeout(timer);
    if (stream) for (const track of stream.getTracks()) track.stop();
    stream = null;
    video.srcObject = null; video.hidden = true;
    scanButton.textContent = tr('Scan with camera', 'Mit Kamera scannen');
  }
  async function submit(record) {
    if (!active()) return;
    const envelope = code.value.trim();
    if (record && accepted !== envelope) return;
    const ticket = ++request;
    if (!record) { review.replaceChildren(); accepted = ''; }
    const confirm = q('[data-record]');
    if (confirm) confirm.disabled = true;
    feedback.textContent = tr('Reading…', 'Wird gelesen…');
    try {
      const result = await ctx.api('/api/optical/intake', {method:'POST', body:JSON.stringify({session_uuid:incident, envelope, record})});
      if (!active() || ticket !== request || code.value.trim() !== envelope) return;
      if (record) {
        const receipt = result.receipt;
        if (result.status !== 'RECEIVED' || !receipt?.received || !receipt.report_id) throw Error(tr('No recorded receipt.', 'Keine Empfangsbestätigung.'));
        feedback.textContent = (receipt.duplicate ? tr('Already in the inbox', 'Bereits im Eingang') : tr('Received by this Mac', 'Auf diesem Mac empfangen')) +
          ' · ' + receipt.report_id + ' · ' + tr('awaiting coordinator review', 'wartet auf Prüfung durch die Koordination');
        reset(); void ctx.refresh(); return;
      }
      const p = result.preview;
      const names = {help:tr('I need help','Hilfe benötigt'), person:tr('Person reported','Person gemeldet'), locked:tr('Door locked','Tür verschlossen'), smoke:tr('Smoke reported','Rauch gemeldet'), outside:tr('I am outside','Ich bin draußen'), text:tr('Written observation','Schriftliche Beobachtung')};
      const urgent = ['person','help'].includes(p.signal) ? 'P1 · ' : '';
      feedback.textContent = tr('Preview · still on this screen only', 'Vorschau · noch nicht gespeichert');
      safeFill(review, '<p><b>' + esc(urgent + names[p.signal]) + '</b> · ' + esc(p.room || tr('room unknown','Raum unbekannt')) +
        '</p><p>' + esc(p.venue) + ' · ' + esc(incident.slice(0,8)) + ' · ' + esc(localTime(p.issued_ms)) + '</p>' +
        (p.note ? '<blockquote>' + esc(p.note) + '</blockquote>' : '') +
        '<p class="small">' + esc(tr('Unsigned visitor statement. Room and time are self-reported.', 'Unsignierte Besuchermeldung. Raum und Zeit sind Angaben der sendenden Person.')) + '</p>' +
        '<button data-record type="button" class="action-red">' + esc(tr('Record in this incident’s inbox','Im Eingang dieses Vorfalls speichern')) + '</button>');
      accepted = envelope;
      q('[data-record]').onclick = () => submit(true);
    } catch (error) {
      if (active() && ticket === request) {
        feedback.textContent = error.message;
        if (confirm) confirm.disabled = false;
      }
    }
  }
  code.oninput = () => { reset(); feedback.textContent = ''; };
  previewButton.onclick = () => submit(false);
  q('[data-manual]').onclick = openManual;
  const canvas = document.createElement('canvas'), context = canvas.getContext('2d', {willReadFrequently:true});
  async function read(source, width, height) {
    if (!width || !height || !context) return '';
    const decode = await loadDecoder();
    const scale = Math.min(1, 1200 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    return decode(pixels.data, pixels.width, pixels.height)?.data || '';
  }
  function consume(value) {
    if (!active()) return;
    stop(); reset();
    if (!value.startsWith('SWFR1.') || value.length > 720) { feedback.textContent = tr('Expected a portable field report QR (SWFR1).', 'Mobiler Meldungs-QR (SWFR1) erwartet.'); return; }
    code.value = value; void submit(false);
  }
  scanButton.onclick = async () => {
    if (stream) { stop(); return; }
    stop();
    const run = cameraRun;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Error(tr('Camera unavailable; use an image or paste the report.','Kamera nicht verfügbar. Bild wählen oder Code einfügen.'));
      const device = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if (run !== cameraRun || !active()) { device.getTracks().forEach(track => track.stop()); return; }
      stream = device; video.srcObject = device; video.hidden = false;
      await video.play(); scanButton.textContent = tr('Stop camera', 'Kamera stoppen');
      const tick = async () => {
        if (!active() || run !== cameraRun) { stop(); return; }
        try {
          const value = await read(video, video.videoWidth, video.videoHeight);
          if (run !== cameraRun || !active()) return;
          if (value) consume(value);
          else timer = setTimeout(tick, 160);
        } catch (error) { stop(); feedback.textContent = error.message; }
      };
      void tick();
    } catch (error) { if (run === cameraRun) { stop(); feedback.textContent = error.message; } }
  };
  q('[data-file]').onchange = async event => {
    stop();
    const file = event.target.files[0]; event.target.value = '';
    if (!file) return;
    let url;
    try {
      if (file.size > 16_000_000) throw Error(tr('Choose a smaller image.','Kleineres Bild wählen.'));
      url = URL.createObjectURL(file);
      const image = new Image();
      image.src = url; await image.decode();
      const value = await read(image, image.naturalWidth, image.naturalHeight);
      if (value) consume(value);
      else feedback.textContent = tr('No readable QR in this image.', 'Kein lesbarer QR-Code im Bild.');
    } catch (error) { feedback.textContent = error.message; }
    finally { if (url) URL.revokeObjectURL(url); }
  };
  q('details').ontoggle = () => { if (!q('details').open) stop(); };
  const observer = new MutationObserver(() => { if (!alive()) { stop(); observer.disconnect(); } });
  observer.observe(document.getElementById('sheet'), {childList:true, subtree:true});
}
