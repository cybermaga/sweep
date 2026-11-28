// SWEEP atlas · top-down named plan (Rooms view, and the functional fallback when WebGL is unavailable). Same polygons, same facts.
import { t, esc, lang } from '/atlas/i18n.js';
import { roomIdentity, labelWidth, overlaps } from './room-labels.js';


export function setPlanScale(host, action, selected, repaint) {
  const pane = host.querySelector('.plan-scroll');
  if (!pane) return;
  const old = Number(host.dataset.planScale || 1);
  const next = action === 'fit' ? 1 : Math.max(1, Math.min(5, old * (action === 'in' ? 1.4 : 1/1.4)));
  const marker = selected == null ? null : host.querySelector('g[data-slot="' + selected + '"] polygon')?.getBoundingClientRect();
  const view = pane.getBoundingClientRect();
  const x = marker ? marker.left + marker.width/2 - view.left : pane.clientWidth/2;
  const y = marker ? marker.top + marker.height/2 - view.top : pane.clientHeight/2;
  const focusX = (pane.scrollLeft + x) * next / old, focusY = (pane.scrollTop + y) * next / old;
  host.dataset.planScale = String(next);
  repaint();
  const updated = host.querySelector('.plan-scroll');
  updated.scrollLeft = next === 1 ? 0 : focusX - updated.clientWidth/2;
  updated.scrollTop = next === 1 ? 0 : focusY - updated.clientHeight/2;
}

const FILL = { NO_REPORT: '#fbf8f1', REPORTED_CLEAR: '#e7f2e8', UNCONFIRMED: 'url(#hatch)', PERSON_INSIDE: '#f6d9d9' };
const STROKE = { NO_REPORT: '#8c8478', REPORTED_CLEAR: '#23824f', UNCONFIRMED: '#c27a12', PERSON_INSIDE: '#c81231' };
const rect = ([x, y, w, h]) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

export function renderPlan2d(host, manifest, geo, zones, opts = {}) {
  const G = geo || {};
  const poly = (z) => (G.rooms && G.rooms[z.id]) || rect(z.rect);
  const all = manifest.zones.flatMap(poly).concat(G.site || []);
  const x0 = Math.min(...all.map((p) => p[0])) - 1, y0 = Math.min(...all.map((p) => p[1])) - 1, x1 = Math.max(...all.map((p) => p[0])) + 1, y1 = Math.max(...all.map((p) => p[1])) + 1;
  const P = (p) => p.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  const prop = opts.proposed || {};
  const layout = host.querySelector('.plan-scroll');
  const previous = [layout?.scrollLeft || 0, layout?.scrollTop || 0];
  const scale = Number(host.dataset.planScale || 1);
  const pixels = Math.max(1, Math.min(host.clientWidth/(x1-x0), host.clientHeight/(y1-y0)) * scale);
  const boxes = [];
  const ordered = [...manifest.zones].sort((a,b) => {
    const priority = z => opts.selected === z.slot ? 0 : prop[z.slot] ? 1 : zones[z.slot]?.inspection === 'PERSON_INSIDE' ? 2 : 3;
    return priority(a)-priority(b) || b.rect[2]*b.rect[3]-a.rect[2]*a.rect[3];
  });
  const labels = new Map();
  for (const z of ordered) {
    const p = poly(z), xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    const l=Math.min(...xs), r=Math.max(...xs), top=Math.min(...ys), bottom=Math.max(...ys);
    const cx = p.reduce((a,q) => a+q[0],0)/p.length, cy = p.reduce((a,q) => a+q[1],0)/p.length;
    const {name,code} = roomIdentity(z.name), selected = opts.selected === z.slot || !!prop[z.slot];
    const hasPerson = zones[z.slot]?.inspection === 'PERSON_INSIDE';
    const availableWidth = Math.max(0,(r-l)*pixels-4);
    const fontPx = selected ? 14 : 12, nameW = labelWidth(name, fontPx+'px Georgia');
    const showName = selected || nameW <= availableWidth;
    const title = showName ? name : code;
    if (!title) continue;
    const addId = showName && code && (selected || (bottom-top)*pixels > 29);
    const titleW = showName ? nameW : labelWidth(title,'10px Arial');
    if (!selected && ((bottom-top)*pixels < 13 || titleW>availableWidth)) continue;
    const flags = [hasPerson ? t('states').PERSON_INSIDE : '', zones[z.slot]?.door === 'LOCKED' ? t('locked') : '', zones[z.slot]?.smoke ? t('smoke') : ''].filter(Boolean).join(' · ');
    const flagW = labelWidth(flags,'10px Arial');
    const showFlags = flags && (selected || flagW <= availableWidth && (bottom-top)*pixels > 34);
    const width = Math.max(titleW,addId ? labelWidth(code,'10px Arial') : 0,showFlags ? flagW : 0)+5;
    const height = fontPx+2+(addId?11:0)+(showFlags?12:0);
    const x = cx*pixels, y = cy*pixels, bx={x0:x-width/2,x1:x+width/2,y0:y-height/2,y1:y+height/2};
    if (boxes.some(q=>overlaps(bx,q))) continue;
    boxes.push(bx);
    const yText=cy + (fontPx*.78-height/2)/pixels;
    const text=(value,y2,size,cls) => `<text x="${cx}" y="${y2}" font-size="${size/pixels}" text-anchor="middle" class="${cls}">${esc(value)}</text>`;
    const below=yText+12/pixels;
    labels.set(z.slot, text(title,yText,showName?fontPx:10,showName?'name':'id')+(addId?text(code,below,10,'id'):'')+(showFlags?text(flags,below+(addId?11/pixels:0),10,hasPerson?'flag person-note':'flag'):''));
  }
  const rooms = manifest.zones.map((z) => {
    const st = zones[z.slot] || { inspection: 'NO_REPORT' }; const p = poly(z);
    const cx = p.reduce((a, q) => a + q[0], 0) / p.length, cy = p.reduce((a, q) => a + q[1], 0) / p.length;
    const sel = opts.selected === z.slot;
    return `<g class="room" data-slot="${z.slot}" tabindex="0" role="button" aria-label="${esc(z.name)}: ${esc(t('states')[st.inspection])}${st.door === 'LOCKED' ? ', ' + esc(t('locked')) : ''}${st.smoke ? ', ' + esc(t('smoke')) : ''}">
      <title>${esc(z.name)}</title><polygon points="${P(p)}" fill="${prop[z.slot] && st.inspection !== 'UNCONFIRMED' ? '#f8ddb0' : FILL[st.inspection]}" stroke="${STROKE[st.inspection]}" stroke-width="${st.inspection === 'REPORTED_CLEAR' ? 0.55 : 0.3}"/>
      ${st.smoke ? `<polygon points="${P(p)}" fill="url(#smoke)" stroke="none"/>` : ''}
      ${prop[z.slot] ? `<polygon points="${P(p)}" fill="none" stroke="#211e1a" stroke-width="0.4" stroke-dasharray="1.1 .7"/>` : ''}
      ${sel ? `<polygon points="${P(p)}" fill="none" stroke="#9b702e" stroke-width="0.43"/>` : ''}
      ${st.inspection === 'PERSON_INSIDE' ? `<circle cx="${cx}" cy="${cy - 1.6}" r="0.9" fill="#c81231"/>` : ''}
      ${labels.get(z.slot) || ''}
    </g>`;
  }).join('');
  const feats = (G.features || []).map((f) => `<polygon class="feat k-${f.kind}" points="${P(f.poly)}"/>${f.kind === 'courtyard' ? `<text class="feat-t" x="${f.poly.reduce((a, q) => a + q[0], 0) / f.poly.length}" y="${f.poly.reduce((a, q) => a + q[1], 0) / f.poly.length}" text-anchor="middle" font-size="1.4">${lang() === 'ru' ? 'Двор' : 'Courtyard'}</text>` : ''}`).join('');
  safeFill(host, `<div class="plan-scroll"><svg style="width:${100*scale}%;height:${100*scale}%;display:block" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" preserveAspectRatio="xMidYMid meet" role="group" aria-label="${lang() === 'ru' ? 'План помещений' : 'Room plan'}" >
    <defs><pattern id="hatch" width="1.4" height="1.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.4" height="1.4" fill="#faecce"/><line x1="0" y1="0" x2="0" y2="1.4" stroke="#c27a12" stroke-width="0.5"/></pattern>
    <pattern id="smoke" width="1.6" height="1.6" patternUnits="userSpaceOnUse"><circle cx=".8" cy=".8" r=".28" fill="#5f5a52" opacity=".55"/></pattern></defs>
    ${G.site ? `<polygon class="site" points="${P(G.site)}"/>` : ''}${feats}${rooms}</svg></div>`);
  const pane = host.querySelector('.plan-scroll');
  pane.scrollLeft = previous[0]; pane.scrollTop = previous[1];
  host.querySelectorAll('.room').forEach((g) => {
    const go = () => opts.onRoom && opts.onRoom(+g.dataset.slot);
    g.addEventListener('click', go); g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
}
