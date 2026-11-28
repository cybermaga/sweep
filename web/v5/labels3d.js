// SWEEP · HTML room labels over the 3D view. Strategy chosen from MEASURED fit, never from a fixed canvas size:
//   - a room with facts / assignment / selection gets a detail label (name + state + restrictions);
//   - every other room shows its full name when the name fits inside the room's on-screen footprint;
//   - otherwise it shows its stable room number (slot + 1), which matches the numbered room index in the panel;
//   - a label that still collides is reduced (name → number → hidden); the index always lists every room.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function createLabels(layer, scene, manifest, t) {
  const els = new Map();
  for (const z of manifest.zones) {
    const d = document.createElement('button'); d.className = 'lbl name'; d.dataset.slot = z.slot; d.type = 'button'; d.tabIndex = -1;
    d.addEventListener('pointerenter', () => document.dispatchEvent(new CustomEvent('sweep:room-hover', { detail: z.slot })));
    d.addEventListener('pointerleave', () => document.dispatchEvent(new CustomEvent('sweep:room-hover', { detail: null })));
    layer.append(d); els.set(z.slot, d);
  }
  const archEls = [];
  for (const a2 of (scene.archItems || [])) { const d = document.createElement('span'); d.className = `lbl arch ${a2.kind}`; d.style.pointerEvents = 'none'; d.textContent = a2.kind === 'stair' ? 'Stair' : a2.kind === 'lift' ? 'Lift' : a2.kind === 'void' ? 'Courtyard (void)' : 'Corridor ring'; d.title = a2.label + ' — image-derived, not surveyed'; layer.append(d); archEls.push([a2, d]); }
  let zones = [], extra = {};
  const hasFacts = (z) => z.inspection !== 'NO_REPORT' || z.door === 'LOCKED' || z.smoke || (z.assigned || []).length || extra.selected === z.slot;
  function detail(z) {
    const name = manifest.zones[z.slot].name;
    const flags = [z.door === 'LOCKED' ? t('tags').door : null, z.smoke ? t('tags').smoke : null].filter(Boolean);
    return `<span class="n">${z.slot + 1} · ${esc(name)}</span><span class="s ins-${z.inspection}">${esc(t('insp')[z.inspection])}${flags.length ? ' · ' + esc(flags.join(' · ')) : ''}</span>`
      + ((z.assigned || []).length ? `<span class="a">${esc(t('tags').assigned)}: ${esc(z.assigned.map((a) => a.assignee).join(', '))}</span>` : '');
  }
  const rank = (z) => (extra.selected === z.slot ? 100 : 0) + (z.inspection === 'PERSON_INSIDE' ? 50 : 0) + (z.smoke || z.door === 'LOCKED' ? 20 : 0) + (z.inspection !== 'NO_REPORT' ? 10 : 0);
  const shortName = (n) => { let r = n.replace(/\s+[A-Z]\.\d+(?:-[A-Z]\.\d+)?$/, ''); if (r.length > 14) r = r.split(' ').slice(0, 2).join(' '); return r.length > 16 ? r.slice(0, 15) + '…' : r; };
  const hit = (b, o) => b.x < o.x + o.w + 2 && o.x < b.x + b.w + 2 && b.y < o.y + o.h + 2 && o.y < b.y + b.h + 2;
  function place() {
    const W = layer.clientWidth, H = layer.clientHeight, boxes = [];
    const placeArch = (kinds) => { for (const [a2, d] of archEls) { if (!kinds.includes(a2.kind)) continue; const p = scene.projectPlan(a2.x, a2.z, a2.floor); if (!p) { d.hidden = true; continue; } d.hidden = false;
      const w = d.offsetWidth, h = d.offsetHeight, b = { x: p.x - w / 2, y: p.y - h / 2, w, h };
      if (b.x < 4 || b.y < 4 || b.x + w > W - 4 || b.y + h > H - 4 || (a2.kind !== 'void' && boxes.some((o) => hit(b, o)))) { d.hidden = true; continue; }
      boxes.push({ ...b, slot: -1 }); d.style.transform = `translate(${Math.round(b.x)}px, ${Math.round(b.y)}px)`; } };
    placeArch(['void']);                                          // the courtyard is placed first: it is what makes the plan recognisable
    const order = [...zones].sort((a, b) => rank(b) - rank(a));
    for (const z of order) {
      const el = els.get(z.slot), p = scene.project(z.slot), px = scene.roomPx && scene.roomPx(z.slot), nm = manifest.zones[z.slot].name;
      if (!p || !scene.roomVisible(z.slot)) { el.hidden = true; continue; }
      const modes = hasFacts(z) ? ['detail', 'short', 'num'] : ['name', 'short', 'num'];
      let done = false;
      for (const mode of modes) {
        el.className = `lbl ${mode === 'short' ? 'name' : mode} ins-${z.inspection}${extra.selected === z.slot ? ' sel' : ''}`;
        safeFill(el, mode === 'detail' ? detail(z) : mode === 'name' ? `<span class="n">${esc(nm)}</span>` : mode === 'short' ? `<span class="n">${esc(shortName(nm))}</span>` : `<span class="n">${z.slot + 1}</span>`);
        el.hidden = false;
        const w = el.offsetWidth, h = el.offsetHeight;
        if ((mode === 'name' || mode === 'short') && px && (px.w * 1.5 < w || px.h * 1.2 < h)) continue;   // far too big for this room: try a shorter form
        if (mode === 'short' && shortName(nm) === nm) continue;
        const tries = mode === 'detail' ? [[0, 0], [0, -h - 4], [0, h + 4], [w * 0.6, 0], [-w * 0.6, 0], [0, -2 * h - 8], [0, 2 * h + 8], [w * 0.8, -h - 4], [-w * 0.8, -h - 4], [w * 0.8, h + 4], [-w * 0.8, h + 4], [w * 1.1, 0], [-w * 1.1, 0]] : [[0, 0]];
        for (const [dx, dy] of tries) {
          const b = { x: p.x - w / 2 + dx, y: p.y - h / 2 + dy, w, h };
          if (b.x < 4 || b.y < 4 || b.x + w > W - 4 || b.y + h > H - 4 || boxes.some((o) => hit(b, o))) continue;
          boxes.push({ ...b, slot: z.slot }); el.style.transform = `translate(${Math.round(b.x)}px, ${Math.round(b.y)}px)`; done = true; break;
        }
        if (done) break;
      }
      if (!done) el.hidden = true;
    }
    placeArch(['stair', 'lift', 'corridor_loop']);
  }
  return {
    update(zs, ex = {}) {
      zones = zs; extra = ex;
      for (const z of zs) els.get(z.slot).setAttribute('aria-label', `${z.slot + 1} ${manifest.zones[z.slot].name} — ${t('insp')[z.inspection]}`);
      place();
    },
    place,
    boxes() { return [...els.values()].filter((e) => !e.hidden).map((e) => { const r = e.getBoundingClientRect(); return { slot: +e.dataset.slot, x: r.left, y: r.top, w: r.width, h: r.height, quiet: !e.classList.contains('detail'), text: e.textContent }; }); },
    show(on) { layer.hidden = !on; },
    destroy() { layer.replaceChildren(); },
  };
}
