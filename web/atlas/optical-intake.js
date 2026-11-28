// A camera or image provides text only; the coordinator explicitly records a report after preview.
import { lang, esc, localTime } from '/atlas/i18n.js';
const tr = (en, ru) => lang() === 'ru' ? ru : en;
let decoder;
function loadDecoder() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  if (!decoder) decoder = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/jsQR.js';
    script.onload = () => resolve(window.jsQR);
    script.onerror = () => { decoder = null; reject(new Error(tr('Camera decoder unavailable. Paste the report.', 'Сканер недоступен. Вставьте код сообщения.'))); };
    document.head.append(script);
  });
  return decoder;
}

export function portableIntake(ctx, host, openManual) {
  const incident = ctx.S.u;
  host.innerHTML = '<details><summary>' + esc(tr('Receive a portable report QR', 'Принять QR с полевым сообщением')) + '</summary>' +
    '<p>' + esc(tr('A visitor can carry a short message to this Mac on a screen. Review the anonymous message and its room before adding it to the inbox.', 'Посетитель может принести короткое сообщение на экране телефона. Проверьте анонимное сообщение и комнату перед записью во входящие.')) + '</p>' +
    '<div class="form-row"><button data-camera type="button">' + esc(tr('Scan with camera', 'Сканировать камерой')) + '</button>' +
    '<label>' + esc(tr('Read QR from image', 'Прочитать QR с фото')) + '<input type="file" accept="image/*" data-file></label></div>' +
    '<video muted playsinline hidden style="width:100%;max-height:220px"></video>' +
    '<label>' + esc(tr('Portable report code', 'Код полевого сообщения')) + ' <textarea data-code rows="2" maxlength="720" placeholder="SWFR1.…"></textarea></label>' +
    '<div class="form-row"><button data-preview type="button">' + esc(tr('Preview report', 'Посмотреть сообщение')) + '</button>' +
    '<button data-manual type="button">' + esc(tr('Type a separate report', 'Записать доклад вручную')) + '</button></div>' +
    '<p data-feedback role="status"></p><div data-review></div></details>';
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
    scanButton.textContent = tr('Scan with camera', 'Сканировать камерой');
  }
  async function submit(record) {
    if (!active()) return;
    const envelope = code.value.trim();
    if (record && accepted !== envelope) return;
    const ticket = ++request;
    if (!record) { review.replaceChildren(); accepted = ''; }
    const confirm = q('[data-record]');
    if (confirm) confirm.disabled = true;
    feedback.textContent = tr('Reading…', 'Читаем…');
    try {
      const result = await ctx.api('/api/optical/intake', {method:'POST', body:JSON.stringify({session_uuid:incident, envelope, record})});
      if (!active() || ticket !== request || code.value.trim() !== envelope) return;
      if (record) {
        const receipt = result.receipt;
        if (result.status !== 'RECEIVED' || !receipt?.received || !receipt.report_id) throw Error(tr('No recorded receipt.', 'Нет подтверждения записи.'));
        feedback.textContent = (receipt.duplicate ? tr('Already in the inbox', 'Ранее записано во входящие') : tr('Received by this Mac', 'Записано на этом Mac')) +
          ' · ' + receipt.report_id + ' · ' + tr('awaiting coordinator review', 'ожидает проверки координатором');
        reset(); void ctx.refresh(); return;
      }
      const p = result.preview;
      const names = {help:tr('I need help','Нужна помощь'), person:tr('Person reported','Сообщили о человеке'), locked:tr('Door locked','Дверь заперта'), smoke:tr('Smoke reported','Сообщили о дыме'), outside:tr('I am outside','Я снаружи'), text:tr('Written observation','Текстовое сообщение')};
      const urgent = ['person','help'].includes(p.signal) ? 'P1 · ' : '';
      feedback.textContent = tr('Preview · still on this screen only', 'Предпросмотр · ещё не записано');
      review.innerHTML = '<p><b>' + esc(urgent + names[p.signal]) + '</b> · ' + esc(p.room || tr('room unknown','комната не указана')) +
        '</p><p>' + esc(p.venue) + ' · ' + esc(incident.slice(0,8)) + ' · ' + esc(localTime(p.issued_ms)) + '</p>' +
        (p.note ? '<blockquote>' + esc(p.note) + '</blockquote>' : '') +
        '<p class="small">' + esc(tr('Unsigned visitor statement. Room and time are self-reported.', 'Анонимное сообщение без подписи. Комната и время указаны отправителем.')) + '</p>' +
        '<button data-record type="button" class="action-red">' + esc(tr('Record in this incident’s inbox','Записать во входящие этого инцидента')) + '</button>';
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
    if (!value.startsWith('SWFR1.') || value.length > 720) { feedback.textContent = tr('Expected a portable field report QR (SWFR1).', 'Нужен QR полевого сообщения SWFR1.'); return; }
    code.value = value; void submit(false);
  }
  scanButton.onclick = async () => {
    if (stream) { stop(); return; }
    stop();
    const run = cameraRun;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Error(tr('Camera unavailable; use an image or paste the report.','Камера недоступна. Выберите фото или вставьте код.'));
      const device = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if (run !== cameraRun || !active()) { device.getTracks().forEach(track => track.stop()); return; }
      stream = device; video.srcObject = device; video.hidden = false;
      await video.play(); scanButton.textContent = tr('Stop camera', 'Выключить камеру');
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
      if (file.size > 16_000_000) throw Error(tr('Choose a smaller image.','Выберите фото меньшего размера.'));
      url = URL.createObjectURL(file);
      const image = new Image();
      image.src = url; await image.decode();
      const value = await read(image, image.naturalWidth, image.naturalHeight);
      if (value) consume(value);
      else feedback.textContent = tr('No readable QR in this image.', 'На фото не удалось прочитать QR.');
    } catch (error) { feedback.textContent = error.message; }
    finally { if (url) URL.revokeObjectURL(url); }
  };
  q('details').ontoggle = () => { if (!q('details').open) stop(); };
  const observer = new MutationObserver(() => { if (!alive()) { stop(); observer.disconnect(); } });
  observer.observe(document.getElementById('sheet'), {childList:true, subtree:true});
}
