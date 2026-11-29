// Caller-declared locations are private to the coordinator and independent of room reports.
import { localTime } from '/atlas/i18n.js';

const byId = id => document.getElementById(id);
const text = (en, ru) => document.documentElement.lang === 'de' ? ru : en;
let marks = null, session = '', epoch = 0, lastRead = 0;
let fetching = false, unavailable = false, lastDisplay = '';

function ageSeconds(mark) {
  return Math.max(0, Math.floor((Date.now() - Math.min(mark.observed_at, mark.received_at)) / 1000));
}
function age(mark) {
  const seconds = ageSeconds(mark);
  return seconds < 60 ? seconds + text('s', ' s') : Math.floor(seconds / 60) + text('m', ' Min.');
}
function time(mark) {
  return localTime(mark.observed_at);
}
const stale = mark => ageSeconds(mark) >= 300;

export async function refreshCheckins(state, api) {
  if (session !== state.u) {
    session = state.u;
    marks = null;
    fetching = false;
    lastRead = 0;
    unavailable = false;
    epoch++;
  }
  if (!session || fetching || Date.now() - lastRead < 1300) return;
  const currentEpoch = epoch, currentSession = session;
  fetching = true;
  lastRead = Date.now();
  try {
    const result = await api('/api/checkins?session_uuid=' + encodeURIComponent(currentSession));
    if (currentEpoch !== epoch || currentSession !== state.u) return;
    marks = result;
    unavailable = false;
  } catch {
    if (currentEpoch === epoch) unavailable = true;
  } finally {
    if (currentEpoch === epoch) {
      fetching = false;
      lastDisplay = '';
      drawCheckins(state);
    }
  }
}

function rowsFor(state) {
  return marks && state.u === marks.session_uuid && state.replay == null ? marks.latest : [];
}

function anchor(state, slot, stage) {
  if (state.view === 'building' && state.scene) return state.scene.anchor(slot, 0.6);
  const room = byId('plan2d')?.querySelector('[data-slot="' + slot + '"]');
  if (!room) return null;
  const bounds = room.getBoundingClientRect(), origin = stage.getBoundingClientRect();
  return {x: bounds.left + bounds.width / 2 - origin.left, y: bounds.top + bounds.height / 2 - origin.top};
}

export function drawCheckins(state) {
  const box = byId('radio-pins'), stage = byId('stage');
  if (!box || !stage) return;
  const display = [state.u, state.replay, document.documentElement.lang].join('|');
  if (display !== lastDisplay) {
    drawHistory(state);
    lastDisplay = display;
  }
  const grouped = new Map();
  if (state.view !== 'source') {
    for (const mark of rowsFor(state)) {
      if (!grouped.has(mark.room_slot)) grouped.set(mark.room_slot, []);
      grouped.get(mark.room_slot).push(mark);
    }
  }
  const keep = new Set();
  for (const [slot, rows] of grouped) {
    const point = anchor(state, slot, stage);
    if (!point || point.x < 0 || point.x > stage.clientWidth || point.y < 0 || point.y > stage.clientHeight) continue;
    let pin = box.querySelector('[data-radio-slot="' + slot + '"]');
    if (!pin) {
      pin = document.createElement('span');
      pin.className = 'radio-location';
      pin.dataset.radioSlot = String(slot);
      const icon = document.createElement('i');
      icon.setAttribute('aria-hidden', 'true');
      pin.append(icon, document.createElement('b'));
      box.append(pin);
    }
    keep.add(pin);
    pin.style.left = point.x + 'px';
    pin.style.top = point.y + 'px';
    const mark = rows[0];
    const label = mark.callsign + (rows.length > 1 ? ' +' + (rows.length - 1) : '') + ' · ' + age(mark);
    if (pin.lastChild.textContent !== label) pin.lastChild.textContent = label;
    pin.classList.toggle('stale', rows.every(stale));
    pin.title = rows.map(p => p.callsign + ' · ' + p.room_name + ' · ' + time(p)).join('\n');
  }
  for (const child of Array.from(box.children)) if (!keep.has(child)) child.remove();
}

function drawHistory(state) {
  const host = byId('checkin-log'), caption = byId('checkin-summary');
  if (!host || !caption) return;
  const latest = rowsFor(state), replay = state.replay != null;
  caption.textContent = text('Team radio check-ins', 'Standortmeldungen des Teams') + ' · ' + (replay ? '—' : latest.length);
  host.replaceChildren();
  if (replay || unavailable || !latest.length) {
    const note = document.createElement('p');
    note.textContent = replay ? text('Location history is hidden in floor replay.', 'Teamstandorte werden im Etagenverlauf ausgeblendet.') :
      unavailable ? text('Refresh unavailable. Marks show the last update.', 'Aktualisierung nicht verfügbar. Letzte empfangene Markierungen werden angezeigt.') :
      text('No location check-ins received. Caller positions are unknown.', 'Keine Standortmeldungen. Positionen der Beteiligten unbekannt.');
    host.append(note);
  }
  if (!latest.length) return;
  const names = new Map(), history = new Map();
  for (const mark of latest) names.set(mark.callsign, (names.get(mark.callsign) || 0) + 1);
  for (const mark of marks.recent) {
    if (!history.has(mark.device)) history.set(mark.device, []);
    history.get(mark.device).push(mark);
  }
  for (const mark of latest) {
    const row = document.createElement('p'), name = document.createElement('strong');
    name.textContent = mark.callsign + (names.get(mark.callsign) > 1 ? ' · ' + mark.device.slice(-4) : '');
    row.append(name, ' · ' + mark.room_name + ' · ' + time(mark) + ' · ' +
      (stale(mark) ? text('stale · ', 'veraltet · ') : '') + age(mark) + ' ' + text('ago', 'zuvor'));
    const recent = (history.get(mark.device) || []).sort((a, b) => a.seq - b.seq).slice(-3);
    if (recent.length > 1) {
      const trail = document.createElement('small');
      trail.textContent = recent.map(item => time(item) + ' ' + item.room_name).join(' → ');
      row.append(document.createElement('br'), trail);
    }
    host.append(row);
  }
}
