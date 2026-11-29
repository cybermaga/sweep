(() => {
  'use strict';
  const field = window.sweepField;
  const panel = document.getElementById('door-sign');
  const photo = document.getElementById('door-photo');
  const outcome = document.getElementById('door-result');
  const choices = document.getElementById('door-choices');
  const select = document.getElementById('my-checkin-room');
  if (!panel || !field || !select) return;
  let scope, result, previousView, state = 'idle';
  const messages = {
    idle: ['', ''],
    reading: ['Reading the sign on the Mac…', 'Der Mac liest das Türschild…'],
    choices: ['Check the door sign and choose a room.', 'Türschild prüfen und Raum auswählen.'],
    unknown: ['No matching room on this floor. Choose a room manually.', 'Kein passender Raum auf diesem Stockwerk. Raum manuell wählen.'],
    unreadable: ['This photo could not be read. Try a smaller JPEG or select the room manually.', 'Foto nicht lesbar. Kleineres JPEG verwenden oder Raum manuell wählen.'],
    unavailable: ['The local reader is unavailable. Retry or choose the room manually.', 'Lokale Erkennung nicht verfügbar. Erneut versuchen oder Raum manuell wählen.'],
    busy: ['The Mac is reading another sign. Retry or choose the room manually.', 'Der Mac liest ein anderes Schild. Erneut versuchen oder Raum manuell wählen.'],
    selected: ['Room selected. If you are here, tap “Send my check-in”.', 'Raum gewählt. Wenn Sie hier sind, auf „Meinen Standort senden“ tippen.']
  };
  function render() {
    panel.hidden = !field.ready || !window.isSecureContext;
    if (scope !== field.identity()) { scope = field.identity(); state = 'idle'; result = null; }
    if (state === 'selected' && !select.value) state = 'idle';
    const de = field.locale() === 'de';
    const view = [scope, state, de, select.disabled].join('/');
    if (view === previousView) return;
    previousView = view;
    outcome.textContent = messages[state][de ? 1 : 0];
    photo.disabled = state === 'reading' || select.disabled;
    choices.replaceChildren();
    if (!result || state !== 'choices') return;
    for (const candidate of result.candidates) {
      const button = document.createElement('button');
      button.type = 'button'; button.disabled = select.disabled;
      button.textContent = (de ? 'Wählen: ' : 'Choose ') + candidate.name;
      button.onclick = () => {
        const room = field.verifyDoorLabel(result.manifest_sha256, candidate.id);
        if (!room || select.disabled) { result = null; state = 'unavailable'; render(); return; }
        select.value = String(room.slot);
        select.dispatchEvent(new Event('change'));
        result = null; state = 'selected'; render(); select.focus();
      };
      choices.append(button);
    }
  }
  async function jpeg(file) {
    if (file.size > 25_000_000 || !/^image\/(jpeg|png|heif|heic|webp)$/i.test(file.type)) throw Error('format');
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const scale = Math.min(1, 1400 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext('2d', {alpha:false});
      ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .80));
      if (!blob || blob.size > 1_200_000) throw Error('format');
      return blob;
    } finally { URL.revokeObjectURL(url); }
  }
  photo.addEventListener('change', async () => {
    const input = photo.files[0]; photo.value = '';
    if (!input || photo.disabled) return;
    const initial = field.identity();
    state = 'reading'; result = null; render();
    try {
      const resized = await jpeg(input);
      if (!field.ready || initial !== field.identity()) return;
      const found = await field.readDoorSign(resized);
      if (!field.ready || initial !== field.identity()) return;
      result = found;
      state = found.candidates.length ? 'choices' : 'unknown';
    } catch (error) {
      state = error.status === 429 ? 'busy' : error.status === 422 || error.status === 415 ||
        error.status === 413 || error.message === 'format' || error.name === 'EncodingError' ? 'unreadable' : 'unavailable';
    } finally { if (state === 'reading') state = 'idle'; render(); }
  });
  window.addEventListener('sweep-field-ready', render);
  new MutationObserver(render).observe(document.documentElement, {attributes:true, attributeFilter:['lang']});
  new MutationObserver(() => {
    if (photo.disabled !== (state === 'reading' || select.disabled)) render();
  }).observe(select, {attributes:true, attributeFilter:['disabled']});
  render();
})();
