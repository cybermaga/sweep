// Keep canonical names intact. Change only the visual hierarchy of a printed room identifier.
export function roomIdentity(name) {
  const full = String(name).trim();
  const suffix = full.match(/^(.+?)\s+([AB]\.?\d+(?:\s*[-–]\s*[AB]\.?\d+)?)$/i);
  if (suffix) return { name: suffix[1], code: suffix[2] };
  const prefix = full.match(/^([AB]\.?\d+(?:\s*[-–]\s*[AB]\.?\d+)?)\s+(.+)$/i);
  if (prefix) return { name: prefix[2], code: prefix[1] };
  return { name: full, code: '' };
}
const measures = new Map();
let pencil;
export function labelWidth(text, font) {
  const key = font + '|' + text;
  if (!measures.has(key)) {
    pencil ||= document.createElement('canvas').getContext('2d');
    if (!pencil) return text.length * 7;
    pencil.font = font;
    if (measures.size > 4096) measures.clear();
    measures.set(key, pencil.measureText(text).width);
  }
  return measures.get(key);
}
export function overlaps(a, b) { return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0; }

if (typeof document !== 'undefined' && !document.getElementById('room-type-styles')) {
  const style = document.createElement('link');
  style.id = 'room-type-styles'; style.rel = 'stylesheet';
  style.href = new URL('./room-labels.css', import.meta.url).href;
  document.head.append(style);
}

export function filterRoomIndex(list, zones, active, ru, incident) {
  let filter = document.getElementById('room-filter');
  if (!filter && !active) return;
  if (!filter) {
    filter = document.createElement('div'); filter.id = 'room-filter';
    const input = document.createElement('input'); input.type = 'search';
    const count = document.createElement('span'); count.setAttribute('role','status');
    filter.append(input, count); list.before(filter);
  }
  filter.hidden = !active;
  if (!active) return;
  const [input, count] = filter.children;
  if (input.dataset.incident !== incident) { input.value = ''; input.dataset.incident = incident; }
  input.placeholder = ru ? 'Nach Raumname oder Nummer suchen' : 'Find by room name or number';
  input.setAttribute('aria-label',input.placeholder);
  const normalise = s => s.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
  function apply() {
    const search = normalise(input.value);
    let shown = 0;
    list.querySelectorAll('.room-row').forEach(row => {
      const z=zones[Number(row.dataset.slot)];
      const fields = z ? [z.name, ...(z.aliases || [])] : [];
      row.hidden = !!search && !fields.some(s => normalise(s).includes(search));
      if (!row.hidden) shown++;
    });
    count.textContent = search ? (ru ? 'Treffer: ' : 'Matches: ') + shown : '';
  }
  input.oninput = apply; apply();
}
