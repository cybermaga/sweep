// SWEEP v10 · exact 2D plan: the same committed snapshot as the 3D view, fully operable by mouse and keyboard.
// Rooms are the manifest rects (schematic units); doors / exits / stairs come from the operational profile only.

const NS = 'http://www.w3.org/2000/svg';
const GAP = 5;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function createPlan2d(host, manifest, profile, opts = {}) {
  const floors = [...manifest.floors].sort((a, b) => b.level - a.level);
  const api = { mode: '2d', floor: 'all', zones: [], extra: {}, route: null, t: opts.t || ((k) => k) };
  const svg = document.createElementNS(NS, 'svg'); svg.id = 'plan2d'; svg.setAttribute('role', 'group');
  host.replaceChildren(); host.append(svg);
  const bounds = (zs) => ({ x0: Math.min(...zs.map((z) => z.rect[0])), y0: Math.min(...zs.map((z) => z.rect[1])), x1: Math.max(...zs.map((z) => z.rect[0] + z.rect[2])), y1: Math.max(...zs.map((z) => z.rect[1] + z.rect[3])) });
  let layout = [];
  function computeLayout() {
    layout = []; let ox = 0;
    for (const f of floors) {
      if (api.floor !== 'all' && f.id !== api.floor) continue;
      const zs = manifest.zones.filter((z) => z.floor === f.id); if (!zs.length) continue;
      const b = bounds(zs); layout.push({ f, b, ox: ox - b.x0 + 1, oy: -b.y0 + 3 }); ox += b.x1 - b.x0 + GAP;
    }
    const H = Math.max(...layout.map((l) => l.b.y1 - l.b.y0)) + 5;
    return { W: Math.max(ox - GAP + 2, 10), H };
  }
  const L = (floor) => layout.find((l) => l.f.id === floor);
  const P = (x, y, floor) => { const l = L(floor); return l ? [x + l.ox, y + l.oy] : null; };
  api.ppu = 20;

  function render() {
    const { W, H } = computeLayout();
    const r = host.getBoundingClientRect();
    const ppu = Math.max(4, Math.min(r.width / (W / 0.86), r.height / (H / 0.86)));
    api.ppu = ppu;
    const FIT = 0.86;                                   // same framing rule as the 3D view: structure ≈ 74 % of the limiting dimension
    const VW = W / FIT, VH = H / FIT;
    svg.setAttribute('viewBox', `${-(VW - W) / 2} ${-(VH - H) / 2} ${VW} ${VH}`); svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    const fs = (px) => (px / ppu).toFixed(3);
    const byZ = new Map(api.zones.map((z) => [z.slot, z]));
    const ex = api.extra;
    const tg = new Set(ex.targets || []), bt = new Set(ex.blocked_targets || []), xp = new Set(ex.exposed || []);
    let h = `<defs><pattern id="p2hatch" width="0.9" height="0.9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" x2="0" y1="0" y2="0.9" stroke="#EAB354" stroke-width="0.16" opacity=".6"/></pattern>
      <marker id="p2arrow" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#4ADE9B"/></marker></defs>`;
    for (const l of layout) {
      h += `<text class="floorName" x="${l.b.x0 + l.ox}" y="${(l.oy + l.b.y0 - 1.1).toFixed(2)}" font-size="${fs(12)}">${esc(l.f.name)}</text>`;
      h += `<rect class="slabRect" x="${l.b.x0 + l.ox - 0.6}" y="${l.b.y0 + l.oy - 0.6}" width="${l.b.x1 - l.b.x0 + 1.2}" height="${l.b.y1 - l.b.y0 + 1.2}" rx="0.3"/>`;
    }
    if (profile && Array.isArray(profile.architecture)) {              // image-derived plan elements, drawn UNDER the rooms; none of them is a room, exit or safe path
      const fl = manifest.floors[0].id;
      for (const a2 of profile.architecture) {
        if (a2.rect) { const p0 = P(a2.rect[0], a2.rect[1], fl); if (!p0) continue; const [x, y] = p0, w = a2.rect[2], d = a2.rect[3];
          h += `<rect class="ar ${a2.kind}" x="${x}" y="${y}" width="${w}" height="${d}"/>`;
          h += `<text class="arT" x="${x + w / 2}" y="${(a2.kind === 'corridor_loop' ? y - 0.4 : y + d / 2 + 0.3).toFixed(2)}" font-size="${fs(a2.kind === 'void' ? 12 : 10)}" text-anchor="middle">${esc(a2.kind === 'void' ? 'Courtyard (void)' : a2.kind === 'lift' ? 'Lift' : 'Corridor ring')}</text>`; }
        else if (a2.at) { const p0 = P(a2.at[0], a2.at[1], fl); if (!p0) continue; h += `<rect class="ar stair" x="${p0[0] - 1}" y="${p0[1] - 1}" width="2" height="2"/><text class="arT" x="${p0[0]}" y="${(p0[1] + 0.45).toFixed(2)}" font-size="${fs(10)}" text-anchor="middle">Stair</text>`; }
      }
    }
    for (const z of manifest.zones) {
      const p = P(z.rect[0], z.rect[1], z.floor); if (!p) continue;
      const s = byZ.get(z.slot) || { inspection: 'NO_REPORT' };
      const [x, y] = p, w = z.rect[2], d = z.rect[3];
      const cls = ['room', `ins-${s.inspection}`, ex.selected === z.slot ? 'selected' : '', Object.prototype.hasOwnProperty.call(ex.proposed || {}, z.slot) ? 'proposed' : ''].join(' ');
      const flags = [s.door === 'LOCKED' ? api.t('tags').door : null, s.smoke ? api.t('tags').smoke : null].filter(Boolean);
      const ins = api.t('insp')[s.inspection];
      const label = api.t('a11y').room(z.name, [ins, ...flags].join(', '));
      const wpx = (w - 0.4) * ppu;                                         // fit every line into the room width; narrow rooms use short tags
      const fitFs = (len) => (wpx / Math.max(6, len)) * 1.75;
      let insTxt = ins, flagTxt = flags.join(' · ');
      if (fitFs(Math.max(insTxt.length, flagTxt.length)) < 10) { insTxt = api.t('inspShort')[s.inspection]; flagTxt = [s.door === 'LOCKED' ? api.t('tagsShort').door : null, s.smoke ? api.t('tagsShort').smoke : null].filter(Boolean).join('+'); }
      const nameFs = Math.max(10, Math.min(13, fitFs(Math.max(z.name.length, insTxt.length, flagTxt.length)), Math.min(w, d) * ppu / 6));
      const tight = wpx < Math.min(z.name.length * 6.6, 150) || d * ppu < 40;      // name cannot fit: stable room number on the plan, full name in the index/tooltip
      const showAsg = !tight && (s.assigned || []).length && fitFs(14) >= 10;
      h += `<g class="${cls}" data-slot="${z.slot}" tabindex="0" role="button" aria-label="${esc(label)}"><title>${esc(z.slot + 1 + ' · ' + z.name + ' — ' + [ins, ...flags].join(', '))}</title>
        <rect class="floor" x="${x + 0.12}" y="${y + 0.12}" width="${w - 0.24}" height="${d - 0.24}" rx="0.25"/>
        ${s.smoke ? `<rect x="${x + 0.12}" y="${y + 0.12}" width="${w - 0.24}" height="${d - 0.24}" fill="url(#p2hatch)" pointer-events="none"/>` : ''}
        ${xp.has(z.slot) ? `<rect class="exposed" x="${x + 0.4}" y="${y + 0.4}" width="${w - 0.8}" height="${d - 0.8}"/>` : ''}
        ${tg.has(z.slot) ? `<rect class="target" x="${x + 0.5}" y="${y + 0.5}" width="${w - 1}" height="${d - 1}" rx="0.4"/>` : ''}
        ${bt.has(z.slot) ? `<path class="xmark" d="M${x + 0.6} ${y + 0.6}L${x + w - 0.6} ${y + d - 0.6}M${x + w - 0.6} ${y + 0.6}L${x + 0.6} ${y + d - 0.6}"/>` : ''}
        ${tight ? `<circle class="rnum" cx="${x + w / 2}" cy="${y + d / 2}" r="${(Math.min(12, Math.max(7, Math.min(w, d) * ppu * 0.32)) / ppu).toFixed(3)}"/><text class="rnt" x="${x + w / 2}" y="${(y + d / 2 + 4 / ppu).toFixed(3)}" font-size="${fs(11)}" text-anchor="middle">${z.slot + 1}</text>` : `
        <text class="rn" x="${x + w / 2}" y="${(y + d / 2 - (flags.length ? 0.55 : 0.2) * nameFs / ppu * 1.6).toFixed(2)}" font-size="${fs(nameFs)}" text-anchor="middle">${esc(z.name)}</text>
        <text class="rs" x="${x + w / 2}" y="${(y + d / 2 + 0.9 * nameFs / ppu).toFixed(2)}" font-size="${fs(Math.max(9, nameFs - 3))}" text-anchor="middle">${esc(insTxt.toUpperCase())}</text>
        ${flags.length ? `<text class="rf" x="${x + w / 2}" y="${(y + d / 2 + 2.1 * nameFs / ppu).toFixed(2)}" font-size="${fs(Math.max(9, nameFs - 3))}" text-anchor="middle">${esc(flagTxt)}</text>` : ''}
        ${showAsg ? `<text class="ra" x="${x + 0.4}" y="${(y + 0.4 + 11 / ppu).toFixed(2)}" font-size="${fs(10)}">${esc(api.t('tags').assigned + ': ' + s.assigned.map((a) => a.assignee).join(', '))}</text>` : ''}
        `}
      </g>`;
    }
    if (profile) {
      for (const c of profile.connectors) {
        if (c.kind === 'stair') {
          for (const [at, fl, other] of [[c.at, c.floor, c.floor_b], [c.at_b, c.floor_b, c.floor]]) {
            const p = P(at[0], at[1], fl); if (!p) continue;
            const of = manifest.floors.find((f) => f.id === other);
            h += `<g class="stair"><circle cx="${p[0]}" cy="${p[1]}" r="0.55"/><text x="${p[0] + 0.8}" y="${p[1] + 0.3}" font-size="${fs(10)}">${esc('↕ ' + (of ? of.name : other))}</text></g>`;
          }
          continue;
        }
        const p = P(c.at[0], c.at[1], c.floor); if (!p) continue;
        const z = manifest.zones[c.a]; const onX = Math.abs(c.at[0] - z.rect[0]) < 0.6 || Math.abs(c.at[0] - (z.rect[0] + z.rect[2])) < 0.6;
        h += `<rect class="door ${c.kind}" data-conn="${c.id}" x="${p[0] - (onX ? 0.18 : 0.65)}" y="${p[1] - (onX ? 0.65 : 0.18)}" width="${onX ? 0.36 : 1.3}" height="${onX ? 1.3 : 0.36}"/>`;
      }
      for (const x of profile.exits) {
        const p = P(x.at[0], x.at[1], x.floor); if (!p) continue;
        h += `<g class="exitTag"><circle cx="${p[0]}" cy="${p[1]}" r="0.7"/><text x="${p[0]}" y="${(p[1] - 1.1).toFixed(2)}" font-size="${fs(10)}" text-anchor="middle">${esc(x.label)}</text></g>`;
      }
    }
    const r2 = api.route;
    if (r2 && r2.waypoints) {
      const segs = []; let cur = [];
      for (const [x, y, fl] of r2.waypoints) { const p = P(x, y, fl); if (p) cur.push(p); else if (cur.length) { segs.push(cur); cur = []; } }
      if (cur.length) segs.push(cur);
      for (const s of segs) if (s.length > 1) h += `<polyline class="route ${r2.kind === 'shelter' ? 'shelter' : ''} ${r2.status === 'STALE_CONTEXT' ? 'stale' : ''}" points="${s.map((p) => p.join(',')).join(' ')}" marker-mid="url(#p2arrow)" marker-end="url(#p2arrow)"/>`;
      const p0 = r2.waypoints[0] && P(r2.waypoints[0][0], r2.waypoints[0][1], r2.waypoints[0][2]); if (p0) h += `<circle class="routeStart" cx="${p0[0]}" cy="${p0[1]}" r="0.45"/>`;
    }
    safeFill(svg, h);
    for (const sl of api.spot || []) { const g = svg.querySelector(`.room[data-slot="${sl}"]`); if (g) g.classList.add('changed'); }
  }
  svg.addEventListener('click', (e) => { const g = e.target.closest('.room'); if (g) opts.onRoom && opts.onRoom(+g.dataset.slot); else opts.onEmpty && opts.onEmpty(); });
  svg.addEventListener('keydown', (e) => { const g = e.target.closest('.room'); if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); opts.onRoom && opts.onRoom(+g.dataset.slot); } });
  api.paint = (zones, extra = {}) => { api.zones = zones; api.extra = extra; render(); };
  api.setRoute = (route) => { api.route = route; render(); };
  api.setFloor = (id) => { api.floor = id || 'all'; render(); };
  api.fit = () => render();
  api.spotlight = (slot) => { api.spot = [...(api.spot || []), slot]; render(); setTimeout(() => { api.spot = (api.spot || []).filter((s) => s !== slot); const g = svg.querySelector(`.room[data-slot="${slot}"]`); if (g) g.classList.remove('changed'); }, 1600); };
  api.focusRoom = (slot) => { const z = manifest.zones[slot]; if (api.floor !== 'all' && z.floor !== api.floor) api.setFloor(z.floor); const g = svg.querySelector(`.room[data-slot="${slot}"]`); if (g) g.focus({ preventScroll: true }); };
  api.overview = () => { api.setFloor('all'); };
  api.roomVisible = (slot) => !!svg.querySelector(`.room[data-slot="${slot}"]`);
  api.roomBox = (slot) => { const g = svg.querySelector(`.room[data-slot="${slot}"] .floor`); return g ? g.getBoundingClientRect() : null; };
  api.floorScreenBox = () => { const b = svg.querySelector('.slabRect') ? [...svg.querySelectorAll('.slabRect')].map((r) => r.getBoundingClientRect()) : []; const hb = host.getBoundingClientRect();
    return { x0: Math.min(...b.map((r) => r.left)) - hb.left, x1: Math.max(...b.map((r) => r.right)) - hb.left, y0: Math.min(...b.map((r) => r.top)) - hb.top, y1: Math.max(...b.map((r) => r.bottom)) - hb.top, w: hb.width, h: hb.height }; };
  api.floors = () => manifest.floors.map((f) => ({ id: f.id, name: f.name, level: f.level }));
  api.info = () => ({ floors: layout.length, rooms: svg.querySelectorAll('.room').length, doors: svg.querySelectorAll('.door').length, exits: svg.querySelectorAll('.exitTag').length, route: !!svg.querySelector('.route') });
  api.destroy = () => { host.replaceChildren(); };
  api.cutaway = () => {};
  api.canvasPixels = () => svg.querySelectorAll('.room').length;
  return api;
}
