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

const FILL = { NO_REPORT: '#30333a', REPORTED_CLEAR: '#1c4933', PERSON_INSIDE: '#632a35' };
const STROKE = { NO_REPORT: '#676c75', REPORTED_CLEAR: '#30d158', UNCONFIRMED: '#ff9f0a', PERSON_INSIDE: '#ff665e' };
const rect = ([x, y, w, h]) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

// A projected cutaway of the same floor polygons. Extrusion is illustrative,
// never a surveyed building height or an invented room/escape topology.
function renderIsometricFloor(host, manifest, geo, zones, opts) {
  const G = geo || {}, proposed = opts.proposed || {};
  const polygon = z => G.rooms?.[z.id] || rect(z.rect);
  const project = ([x,y], height = 0) => [(x-y)*0.8660254, (x+y)*0.5-height];
  const points = p => p.map(([x,y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ');
  const ring = (p,h=0) => p.map(q=>project(q,h));
  const all = manifest.zones.flatMap(polygon).concat(G.site || []);
  if (!all.length) return;
  const span = Math.max(Math.max(...all.map(p=>p[0]))-Math.min(...all.map(p=>p[0])), Math.max(...all.map(p=>p[1]))-Math.min(...all.map(p=>p[1])));
  const depth = span*.018, wall = span*.015;
  const ground = all.flatMap(p=>[project(p,-depth),project(p,wall)]);
  const left = Math.min(...ground.map(p=>p[0])), right = Math.max(...ground.map(p=>p[0]));
  const top = Math.min(...ground.map(p=>p[1])), bottom = Math.max(...ground.map(p=>p[1]));
  const width = right-left, height = bottom-top;
  const pad = Math.max(width*.055,height*.08), labelBand = Math.max(height*.2,width*.065);
  const view = [left-pad,top-labelBand-pad,right-left+2*pad,height+labelBand+2*pad];
  const px = Math.max(.1,Math.min(((host.clientWidth||600)-12)/view[2],Math.max(80,(host.clientHeight||360)-76)/view[3]));
  const font = Math.min(13/px,width*.033), line = font*1.35;
  const face = (a,b,upper,lower,cls) => `<polygon class="${cls}" points="${points([project(a,upper),project(b,upper),project(b,lower),project(a,lower)])}"/>`;
  const facets = (poly,upper,lower,cls) => poly.map((a,i)=>face(a,poly[(i+1)%poly.length],upper,lower,cls)).join('');
  const slab = G.site?.length ? `<g class="iso-slab">${facets(G.site,0,-depth,'iso-facade')}<polygon class="iso-ground" points="${points(ring(G.site))}"/></g>` : '';
  const ordered = [...manifest.zones].sort((a,b)=> {
    const center = z => polygon(z).reduce((sum,p)=>sum+p[0]+p[1],0)/polygon(z).length;
    return center(a)-center(b);
  });
  const rooms = ordered.map(z=>{
    const p = polygon(z), st = zones[z.slot] || {inspection:'NO_REPORT'};
    const color = STROKE[st.inspection] || STROKE.NO_REPORT;
    const fill = st.inspection==='UNCONFIRMED' ? '#78603e' : st.inspection==='NO_REPORT' ? '#505862' : FILL[st.inspection];
    const title = `${z.name}: ${t('states')[st.inspection] || st.inspection}${st.smoke?' · '+t('smoke'):''}${st.door==='LOCKED'?' · '+t('locked'):''}`;
    // Back-facing boundaries stay raised; front edges remain open for the cutaway.
    const walls = p.map((a,i)=>{
      const b=p[(i+1)%p.length], q=project(a), r=project(b);
      return r[0]>q[0] ? face(a,b,wall,0,'iso-wall')+`<path class="iso-wall-edge" d="M${points([project(a,wall)]).replace(',', ' ')} L${points([project(b,wall)]).replace(',', ' ')}"/>` : '';
    }).join('');
    return `<g class="room iso-room" data-slot="${z.slot}" tabindex="0" role="button" aria-label="${esc(title)}"><title>${esc(title)}</title>
      <polygon class="iso-room-floor" points="${points(ring(p))}" fill="${fill}" stroke="${color}" stroke-width="${span*.0018}"/>
      ${walls}${st.smoke?`<polygon class="iso-smoke" points="${points(ring(p))}"/>`:''}
      ${proposed[z.slot]?`<polygon class="iso-proposal" points="${points(ring(p))}"/>`:''}
      ${opts.selected===z.slot?`<polygon class="iso-selected" points="${points(ring(p))}"/>`:''}</g>`;
  }).join('');
  const features = (G.features||[]).map(f=>`<polygon class="iso-feature k-${esc(f.kind)}" points="${points(ring(f.poly))}"/>`).join('');
  const candidates = manifest.zones.filter(z=>opts.selected===z.slot || zones[z.slot]?.inspection==='PERSON_INSIDE' || zones[z.slot]?.smoke || /Babylon/i.test(z.name));
  candidates.sort((a,b)=>{
    const priority=z=>opts.selected===z.slot?0:zones[z.slot]?.inspection==='PERSON_INSIDE'?1:zones[z.slot]?.smoke?2:3;
    return priority(a)-priority(b);
  });
  const labels = candidates.slice(0,(host.clientWidth||600)<420?2:3).map((z,i,array)=>{
    const p=polygon(z), c=project([p.reduce((s,q)=>s+q[0],0)/p.length,p.reduce((s,q)=>s+q[1],0)/p.length]);
    const cx=left+width*(i+.5)/array.length, y=top-labelBand*.6, st=zones[z.slot]||{inspection:'NO_REPORT'};
    const status = proposed[z.slot] ? (lang()==='de'?'Vorschlag · nicht übernommen':'Proposal · not applied') : st.smoke?t('smoke'):st.door==='LOCKED'?t('locked'):t('states')[st.inspection];
    const name=roomIdentity(z.name).name;
    const bw=Math.min(width/array.length*.95,Math.max(name.length,status.length)*font*.56+font*1.5), bh=line*2.45;
    return `<g class="iso-callout" aria-hidden="true"><path d="M${c[0]} ${c[1]} L${cx} ${y+bh/2}"/><circle cx="${c[0]}" cy="${c[1]}" r="${font*.22}" fill="${STROKE[st.inspection]||STROKE.NO_REPORT}"/>
      <rect x="${cx-bw/2}" y="${y-bh/2}" width="${bw}" height="${bh}" rx="${font*.45}"/>
      <text x="${cx}" y="${y-line*.12}" font-size="${font}" text-anchor="middle">${esc(name)}</text><text class="iso-callout-state" x="${cx}" y="${y+line*.9}" font-size="${font*.8}" text-anchor="middle">${esc(status)}</text></g>`;
  }).join('');
  safeFill(host, `<div class="plan-scroll"><svg class="iso-floor" viewBox="${view.join(' ')}" preserveAspectRatio="xMidYMid meet" role="group" aria-label="${lang()==='de'?'Isometrischer Raumplan · schematische Höhe':'Isometric room plan · illustrative height'}"><defs><pattern id="${host.id}-iso-smoke" width="${span*.018}" height="${span*.018}" patternUnits="userSpaceOnUse"><circle cx="${span*.009}" cy="${span*.009}" r="${span*.003}" fill="#ffcf87" opacity=".8"/></pattern></defs>${slab}${features}${rooms}${labels}</svg></div>`);
  host.querySelectorAll('.room').forEach(g=>{
    const go=()=>opts.onRoom?.(+g.dataset.slot);
    g.addEventListener('click',go); g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go();}});
  });
}

export function renderPlan2d(host, manifest, geo, zones, opts = {}) {
  if (host.id === 'dmPlan2d') { renderIsometricFloor(host, manifest, geo, zones, opts); return; }
  const G = geo || {};
  const hatch = host.id + '-recheck';
  const smoke = host.id + '-smoke';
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
      <title>${esc(z.name)}</title><polygon points="${P(p)}" fill="${prop[z.slot] && st.inspection !== 'UNCONFIRMED' ? '#50412c' : st.inspection === 'UNCONFIRMED' ? 'url(#' + hatch + ')' : FILL[st.inspection]}" stroke="${STROKE[st.inspection]}" stroke-width="${st.inspection === 'REPORTED_CLEAR' ? 0.55 : 0.3}"/>
      ${st.smoke ? `<polygon points="${P(p)}" fill="url(#${smoke})" stroke="none"/>` : ''}
      ${prop[z.slot] ? `<polygon points="${P(p)}" fill="none" stroke="#e9d4aa" stroke-width="0.4" stroke-dasharray="1.1 .7"/>` : ''}
      ${sel ? `<polygon points="${P(p)}" fill="none" stroke="#d2dded" stroke-width="0.43"/>` : ''}
      ${st.inspection === 'PERSON_INSIDE' ? `<circle cx="${cx}" cy="${cy - 1.6}" r="0.9" fill="#ff635b"/>` : ''}
      ${labels.get(z.slot) || ''}
    </g>`;
  }).join('');
  const feats = (G.features || []).map((f) => `<polygon class="feat k-${f.kind}" points="${P(f.poly)}"/>${f.kind === 'courtyard' ? `<text class="feat-t" x="${f.poly.reduce((a, q) => a + q[0], 0) / f.poly.length}" y="${f.poly.reduce((a, q) => a + q[1], 0) / f.poly.length}" text-anchor="middle" font-size="1.4">${lang() === 'de' ? 'Innenhof' : 'Courtyard'}</text>` : ''}`).join('');
  safeFill(host, `<div class="plan-scroll"><svg style="width:${100*scale}%;height:${100*scale}%;display:block" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" preserveAspectRatio="xMidYMid meet" role="group" aria-label="${lang() === 'de' ? 'Raumplan' : 'Room plan'}" >
    <defs><pattern id="${hatch}" width="1.4" height="1.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.4" height="1.4" fill="#4a3927"/><line x1="0" y1="0" x2="0" y2="1.4" stroke="#b77e31" stroke-width="0.5"/></pattern>
    <pattern id="${smoke}" width="1.6" height="1.6" patternUnits="userSpaceOnUse"><circle cx=".8" cy=".8" r=".28" fill="#ddd8d1" opacity=".55"/></pattern></defs>
    ${G.site ? `<polygon class="site" points="${P(G.site)}"/>` : ''}${feats}${rooms}</svg></div>`);
  const pane = host.querySelector('.plan-scroll');
  pane.scrollLeft = previous[0]; pane.scrollTop = previous[1];
  host.querySelectorAll('.room').forEach((g) => {
    const go = () => opts.onRoom && opts.onRoom(+g.dataset.slot);
    g.addEventListener('click', go); g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
}
