// A location check-in is an explicit message. A room named in a radio report is independent.
(() => {
  const mount = document.getElementById('field-checkin');
  if (!mount) return;
  const heading = document.createElement('label'), select = document.createElement('select');
  const send = document.createElement('button'), cancel = document.createElement('button');
  const outcome = document.createElement('p');
  select.id = 'my-checkin-room'; heading.htmlFor = select.id;
  send.type = cancel.type = 'button';
  outcome.setAttribute('role', 'status');
  mount.append(heading, select, send, cancel, outcome);
  let scope = '', pending, sequence = 0, busy = false, acknowledged = '', failed = false, doorSuggestion = null;
  function message(en, de) { return window.sweepField?.locale() === 'de' ? de : en; }
  function remember() {
    try { localStorage.setItem(scope, JSON.stringify({pending, sequence, acknowledged})); }
    catch { /* Current tab can still send and retry the same event. */ }
  }
  function render() {
    const field = window.sweepField;
    mount.hidden = !field?.ready;
    if (mount.hidden) return;
    const key = field.identity();
    if (!key) { mount.hidden = true; return; }
    if (scope !== 'sweep.checkin.' + key) {
      scope = 'sweep.checkin.' + key;
      let saved;
      try { saved = JSON.parse(localStorage.getItem(scope)); } catch { /* First visit. */ }
      doorSuggestion = null; pending = saved?.pending; sequence = saved?.sequence || 0;
      acknowledged = saved?.acknowledged || ''; failed = Boolean(pending);
    }
    const door = field.takeDoorHint?.();
    if (door && !pending && !select.value && Number.isInteger(door.slot)) doorSuggestion = door;
    const roomValue = pending ? String(pending.room_slot) : select.value || (doorSuggestion ? String(doorSuggestion.slot) : '');
    select.replaceChildren(new Option(message('Choose your location','Standort auswählen'),''));
    field.getRooms().forEach((room, slot) => select.add(new Option(room.name, String(slot))));
    select.value = roomValue;
    heading.textContent = message('My last reported location · visible to the coordinator', 'Mein zuletzt gemeldeter Standort · für die Zentrale sichtbar');
    send.textContent = busy ? message('Sending…','Wird gesendet…') : pending ? message('Retry check-in','Standort erneut senden') : message('Send my check-in','Meinen Standort senden');
    send.disabled = busy || select.value === ''; select.disabled = Boolean(pending);
    cancel.hidden = busy || !pending; cancel.textContent = message('Discard local draft','Lokalen Entwurf verwerfen');
    outcome.textContent = failed && pending ? message('Delivery unconfirmed. Retry this check-in.','Empfang unbestätigt. Standort erneut senden.') :
        doorSuggestion && !pending ? message('Door label: ','Türschild: ') + doorSuggestion.name +
          message('. Confirm only if you are here.', '. Nur bestätigen, wenn Sie hier sind.') :
        acknowledged ? message('Received by coordinator: ','Von der Zentrale empfangen: ') + acknowledged : '';
  }
  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
    const h = Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
    return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
  }
  select.onchange = () => { doorSuggestion = null; render(); };
  cancel.onclick = () => { pending = null; failed = false; select.value = ''; remember(); render(); };
  send.onclick = async () => {
    if (busy || select.value === '') return;
    if (!pending) {
      sequence = Math.max(sequence + 1, Date.now());
      pending = { room_slot: Number(select.value), seq: sequence, observed_at: Date.now(), event_id: uuid() };
      remember();
    }
    busy = true; failed = false; render();
    try {
      const ack = await window.sweepField.post('/api/field/checkins', pending);
      if (ack.event_id !== pending.event_id) throw Error('Receipt mismatch');
      acknowledged = ack.room_name; pending = null; doorSuggestion = null; select.value = ''; remember();
    } catch { failed = true; } finally { busy = false; render(); }
  };
  window.addEventListener('sweep-field-ready', render);
  new MutationObserver(render).observe(document.documentElement,{attributes:true, attributeFilter:['lang']});
  render();
})();
