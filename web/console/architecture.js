// SWEEP procedural architecture: cutaway shell, doors, micro-interiors, A320 airframe, Power Block plant.
// Pure geometry generators. Nothing here is tagged userData.slab, so the occlusion check stays honest.
import * as THREE from 'three';

const AMBER = 0xffb44b, TEAL = 0x5fffd2, GREEN = 0x34e6a3;
export const hdr = (hex, k) => new THREE.Color(hex).multiplyScalar(k);

// ---------- shared materials (dim, physically lit) ----------
const M = {
  steel: new THREE.MeshStandardMaterial({ color: 0x8b96a3, roughness: 0.45, metalness: 0.7 }),
  graphite: new THREE.MeshStandardMaterial({ color: 0x3a434e, roughness: 0.7, metalness: 0.35 }),
  ceramic: new THREE.MeshStandardMaterial({ color: 0xdfe6ec, roughness: 0.35, metalness: 0.05 }),
  porcelain: new THREE.MeshStandardMaterial({ color: 0xc9b9a6, roughness: 0.3, metalness: 0.05 }),
  copper: new THREE.MeshStandardMaterial({ color: 0xb87333, roughness: 0.35, metalness: 0.85 }),
  partition: new THREE.MeshStandardMaterial({ color: 0x9aa6b2, roughness: 0.5, metalness: 0.3, transparent: true, opacity: 0.9 }),
  furniture: new THREE.MeshStandardMaterial({ color: 0x5c6773, roughness: 0.65, metalness: 0.2 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x6d5a48, roughness: 0.75, metalness: 0.05 }),
  pallet: new THREE.MeshStandardMaterial({ color: 0x8a7155, roughness: 0.8 }),
  door: new THREE.MeshStandardMaterial({ color: 0x2a3038, roughness: 0.55, metalness: 0.45 }),
  frame: new THREE.MeshStandardMaterial({ color: 0x9aa6b2, roughness: 0.4, metalness: 0.6 }),
  skin: new THREE.MeshStandardMaterial({ color: 0xc9d1d9, roughness: 0.35, metalness: 0.55, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
  rib: new THREE.MeshStandardMaterial({ color: 0xaab4be, roughness: 0.4, metalness: 0.7 }),
  uld: new THREE.MeshStandardMaterial({ color: 0xb8c1ca, roughness: 0.5, metalness: 0.5 }),
  tire: new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.9 }),
  facade: new THREE.MeshPhysicalMaterial({ color: 0x506070, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false }),
  mullion: new THREE.MeshStandardMaterial({ color: 0x4a5563, roughness: 0.5, metalness: 0.6 }),
  column: new THREE.MeshStandardMaterial({ color: 0x46505c, roughness: 0.75, metalness: 0.2 }),
  step: new THREE.MeshStandardMaterial({ color: 0x59636e, roughness: 0.6, metalness: 0.3 }),
};
const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); return m; };
const cyl = (r, h, mat, x, y, z, seg = 16, r2 = r) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r2, h, seg), mat); m.position.set(x, y, z); return m; };
const line = (pts, color) => new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p))), new THREE.LineBasicMaterial({ color }));
const rect = (x0, y0, x1, y1, z, color) => line([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], [x0, y0, z]], color);

// ---------- zone kind ----------
export function zoneKind(z, siteId) {
  const t = (z.id + ' ' + z.name + ' ' + z.aliases.join(' ')).toLowerCase();
  if (siteId === 'a320-mro-12') return /engine|cowling/.test(t) ? 'nacelle' : 'aircraft';
  if (/turbine/.test(t)) return 'turbine';
  if (/generator|exciter/.test(t)) return 'generator';
  if (/transformer|xfmr/.test(t)) return 'transformer';
  if (/busbar|bus |switchgear|breaker|relay|scada|cabinet/.test(t)) return 'switchgear';
  if (/restroom|washroom|toilet|\bwc\b|\bwc_|\bloos?\b/.test(t)) return 'restroom';
  if (/meeting|office|studio|lobby|briefing|conference|desk|fishbowl|admin|workshop|hall/.test(t)) return /lobby|desk|front/.test(t) ? 'lobby' : 'office';
  if (/pantry|kitchen|galley|canteen|mess/.test(t)) return 'kitchen';
  if (/laundry|wash room/.test(t)) return 'laundry';
  if (/archive|store|records|supply|stores|cage|shelf|battery/.test(t)) return 'storage';
  if (/plant|mechanical|boiler|heating|pump|condenser|lube|skid|compressor|cooling|diesel|tank|fuel|riser|damper|vent/.test(t)) return 'plant';
  if (/loading|dock|bay|laydown|crane|gate/.test(t)) return 'loading';
  return 'generic';
}

// ---------- doors ----------
/** Door frame + leaf on the camera-facing wall (z = D). Returns {group, pivot, bolt}. */
export function buildDoor(W, D) {
  const g = new THREE.Group();
  const x0 = Math.min(0.55, W * 0.15), dw = Math.min(0.95, W * 0.3), dh = 2.15, t = 0.07;
  g.add(box(t, dh, 0.16, M.frame, x0 - t / 2, dh / 2, D), box(t, dh, 0.16, M.frame, x0 + dw + t / 2, dh / 2, D), box(dw + 2 * t, t, 0.16, M.frame, x0 + dw / 2, dh + t / 2, D));
  const pivot = new THREE.Group(); pivot.position.set(x0, 0, D); g.add(pivot);
  const leaf = box(dw, dh - 0.03, 0.05, M.door, dw / 2, dh / 2, 0); pivot.add(leaf);
  pivot.add(cyl(0.025, 0.18, M.steel, dw - 0.12, 1.05, 0.05, 8));
  // HDR deadbolt bar across the closed door (shown only when LOCKED)
  const bolt = new THREE.Group();
  bolt.add(box(dw + 0.5, 0.11, 0.09, new THREE.MeshBasicMaterial({ color: hdr(AMBER, 2.4) }), x0 + dw / 2, 1.12, D + 0.09));
  for (const sx of [x0 - 0.18, x0 + dw + 0.18]) bolt.add(box(0.12, 0.3, 0.12, new THREE.MeshBasicMaterial({ color: hdr(AMBER, 1.6) }), sx, 1.12, D + 0.07));
  bolt.visible = false; g.add(bolt);
  return { group: g, pivot, bolt };
}

// ---------- low architectural parapet (overview model look) ----------
const PARAPET = new THREE.MeshStandardMaterial({ color: 0x262d36, roughness: 0.62, metalness: 0.35 });
export function buildParapet(W, D) {
  const g = new THREE.Group(); const H = 0.34, T = 0.1;
  const x0 = Math.min(0.55, W * 0.15), dw = Math.min(0.95, W * 0.3);
  const seg = (w, d, x, z) => { const m = box(w, H, d, PARAPET, x, H / 2, z); g.add(m); const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: 0x7d8da0, transparent: true, opacity: 0.75 })); e.position.copy(m.position); g.add(e); };
  seg(W, T, W / 2, T / 2);                          // back
  seg(T, D, T / 2, D / 2); seg(T, D, W - T / 2, D / 2);   // sides
  seg(x0, T, x0 / 2, D - T / 2);                    // front, left of the door gap
  seg(W - x0 - dw, T, x0 + dw + (W - x0 - dw) / 2, D - T / 2);   // front, right of the gap
  return g;
}

// ---------- micro-interiors (zone-local: x 0..W, z 0..D, y up; back wall z=0 faces the camera) ----------
export function buildInterior(kind, W, D, H) {
  const solid = new THREE.Group(), accents = new THREE.Group();
  const add = (...m) => solid.add(...m);
  if (kind === 'restroom') {
    const n = 3, span = Math.min(2.4, W * 0.5), x0 = 0.35;
    for (let i = 0; i < n; i++) {
      const cx = x0 + (i + 0.5) * (span / n);
      add(box(0.55, 0.12, 0.42, M.ceramic, cx, 0.82, 0.3));                         // basin
      add(cyl(0.025, 0.2, M.steel, cx, 0.98, 0.13, 8));                               // tap
      add(cyl(0.03, 0.5, M.steel, cx, 0.52, 0.22, 8));                                // siphon
      add(box(0.5, 0.7, 0.02, M.steel, cx, 1.55, 0.04));                              // mirror
      accents.add(rect(cx - 0.27, 1.19, cx + 0.27, 1.91, 0.06, hdr(0xdffcff, 2.2)));  // lit mirror outline
    }
    const sx0 = x0 + span + 0.25, sw = (W - sx0 - 0.15) / 3;
    for (let i = 0; i <= 3; i++) add(box(0.04, 1.8, 1.25, M.partition, sx0 + i * sw, 1.0, 0.68));
    for (let i = 0; i < 3; i++) { add(box(sw - 0.08, 1.6, 0.04, M.partition, sx0 + (i + 0.5) * sw, 0.98, 1.3)); add(box(0.4, 0.4, 0.55, M.ceramic, sx0 + (i + 0.5) * sw, 0.22, 0.35)); }
    const tile = []; for (let x = 0.4; x < W; x += 0.4) tile.push(x, 0.02, 0, x, 0.02, D); for (let z = 0.4; z < D; z += 0.4) tile.push(0, 0.02, z, W, 0.02, z);
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(tile, 3));
    solid.add(new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ color: 0x55606c, transparent: true, opacity: 0.6 })));
    add(box(W * 0.75, 0.32, 0.42, M.steel, W * 0.45, H - 0.3, 0.45));                 // ceiling vent duct
    for (let i = 0; i < 3; i++) add(box(0.32, 0.22, 0.03, M.graphite, W * 0.2 + i * W * 0.25, H - 0.3, 0.67));
    for (const dx of [0.18, 0.34]) add(cyl(0.06, H - 0.1, M.steel, W - dx, (H - 0.1) / 2, 0.18, 10));   // risers
  } else if (kind === 'office' || kind === 'lobby') {
    if (kind === 'lobby') {
      add(box(W * 0.5, 1.05, 0.55, M.wood, W * 0.45, 0.52, D * 0.55), box(W * 0.52, 0.06, 0.65, M.steel, W * 0.45, 1.08, D * 0.55));
    } else {
      add(box(W * 0.55, 0.06, D * 0.3, M.wood, W * 0.5, 0.75, D * 0.52), cyl(0.06, 0.72, M.steel, W * 0.5, 0.36, D * 0.52, 8));
      const cx = W * 0.5; for (const dx of [-0.32, 0, 0.32]) for (const s of [-1, 1]) add(box(0.36, 0.48, 0.36, M.furniture, cx + dx * W * 0.7, 0.24, D * 0.52 + s * (D * 0.15 + 0.32)));
    }
    add(box(W * 0.45, 0.95, 0.04, M.graphite, W * 0.5, 1.75, 0.05));
    accents.add(rect(W * 0.275, 1.27, W * 0.725, 2.23, 0.08, hdr(0x7fb6ff, 1.8)));
  } else if (kind === 'storage') {
    for (let r = 0; r < 3; r++) {
      const rx = 0.5 + r * (W - 1.0) / 2.5, rw = Math.min(1.1, W * 0.22);
      for (const px of [rx - rw / 2, rx + rw / 2]) for (const pz of [0.15, 0.6]) add(box(0.05, 2.2, 0.05, M.steel, px, 1.1, pz));
      for (let k = 0; k < 4; k++) add(box(rw, 0.04, 0.5, M.graphite, rx, 0.3 + k * 0.6, 0.38));
      const led = []; for (let k = 0; k < 14; k++) led.push(rx - rw / 2 + 0.08 + (k % 7) * (rw - 0.16) / 6, 0.45 + Math.floor(k / 7) * 1.2, 0.65);
      const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(led, 3));
      accents.add(new THREE.Points(pg, new THREE.PointsMaterial({ color: hdr(GREEN, 2.2), size: 3, sizeAttenuation: false })));
    }
  } else if (kind === 'kitchen') {
    add(box(W * 0.8, 0.9, 0.6, M.furniture, W * 0.45, 0.45, 0.35), box(W * 0.82, 0.05, 0.64, M.steel, W * 0.45, 0.92, 0.35));
    add(box(W * 0.8, 0.6, 0.35, M.furniture, W * 0.45, 2.0, 0.2), box(0.5, 0.06, 0.38, M.ceramic, W * 0.3, 0.95, 0.35));
  } else if (kind === 'laundry') {
    for (let i = 0; i < 3; i++) { const cx = 0.7 + i * (W - 1.2) / 2; add(box(0.75, 0.9, 0.7, M.ceramic, cx, 0.45, 0.45)); const d = cyl(0.27, 0.05, M.graphite, cx, 0.48, 0.81, 20); d.rotation.x = Math.PI / 2; add(d); }
  } else if (kind === 'plant') {
    for (let i = 0; i < 2; i++) add(cyl(0.42, 2.1, M.steel, 0.8 + i * 1.1, 1.05, 0.7, 20));
    const man = cyl(0.09, W * 0.8, M.copper, W * 0.5, 2.35, 0.35, 10); man.rotation.z = Math.PI / 2; add(man);
    for (let i = 0; i < 3; i++) { add(cyl(0.06, 1.2, M.copper, W * 0.3 + i * W * 0.2, 1.75, 0.35, 8)); const v = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.025, 6, 16), new THREE.MeshBasicMaterial({ color: hdr(0xff6b6b, 1.4) })); v.position.set(W * 0.3 + i * W * 0.2, 1.4, 0.48); accents.add(v); }
  } else if (kind === 'loading') {
    for (let k = 0; k < 7; k++) add(box(W * 0.6, 0.3, 0.06, M.steel, W * 0.5, 0.2 + k * 0.32, 0.05));
    for (let i = 0; i < 3; i++) { add(box(0.9, 0.14, 0.9, M.pallet, 0.7 + i * 1.1, 0.07, D * 0.6)); add(box(0.75, 0.6, 0.75, M.wood, 0.7 + i * 1.1, 0.44, D * 0.6)); }
  } else if (kind === 'generic') {
    add(box(W * 0.4, 0.75, 0.6, M.furniture, W * 0.4, 0.37, D * 0.4), box(0.6, 0.6, 0.6, M.wood, W * 0.75, 0.3, D * 0.3));
  }
  return { solid, accents };
}

/** Amber X-ray edge copy of an interior (built lazily when a zone first locks). */
export function buildXray(solid) {
  const xr = new THREE.Group(); const mat = new THREE.LineBasicMaterial({ color: hdr(AMBER, 1.5), transparent: true, opacity: 0.9 });
  solid.updateMatrixWorld(true);
  solid.traverse((o) => {
    if (!o.isMesh) return;
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 25), mat);
    e.position.copy(o.position); e.rotation.copy(o.rotation); e.scale.copy(o.scale); xr.add(e);
  });
  return xr;
}

// ---------- domain machines in zone-local space ----------
export function buildNacelle(W, D) {
  const g = new THREE.Group(); const R = Math.min(1.2, W * 0.26), L = Math.min(3.3, D * 0.95), cy = R + 0.2, cx = W / 2, z0 = (D - L) / 2;
  const cowl = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 0.92, L, 36, 1, true, Math.PI * 0.62, Math.PI * 1.55), M.skin);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(R, 0.11, 12, 48), M.steel); lip.position.set(cx, cy, z0); g.add(lip);   // intake ring
  cowl.rotation.x = Math.PI / 2; cowl.position.set(cx, cy, z0 + L / 2); g.add(cowl);
  const grid = []; const th0 = Math.PI * 0.62, th1 = th0 + Math.PI * 1.55;
  for (let k = 0; k <= 9; k++) { const z = z0 + (k / 9) * L; for (let a = 0; a < 30; a++) { const t0 = th0 + (a / 30) * (th1 - th0), t1 = th0 + ((a + 1) / 30) * (th1 - th0); grid.push(cx + R * Math.sin(t0), cy + R * Math.cos(t0), z, cx + R * Math.sin(t1), cy + R * Math.cos(t1), z); } }
  for (let a = 0; a <= 24; a++) { const t = th0 + (a / 24) * (th1 - th0); grid.push(cx + R * Math.sin(t), cy + R * Math.cos(t), z0, cx + R * Math.sin(t), cy + R * Math.cos(t), z0 + L); }
  const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(grid, 3));
  const gridMat = new THREE.LineBasicMaterial({ color: 0x9aa6b2, transparent: true, opacity: 0.55 }); g.add(new THREE.LineSegments(gg, gridMat));
  const fan = new THREE.Group(); fan.position.set(cx, cy, z0 + 0.3); g.add(fan);
  fan.add(new THREE.Mesh(new THREE.SphereGeometry(R * 0.24, 16, 12), M.rib));
  // 18 blades from the spinner hub out to just inside the intake ring (0.26R .. 0.9R)
  for (let i = 0; i < 18; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.05, R * 0.64, 0.14), M.rib); b.position.y = R * 0.58; const piv = new THREE.Group(); piv.rotation.z = (i / 18) * Math.PI * 2; b.rotation.y = 0.45; piv.add(b); fan.add(piv); }
  const spinner = new THREE.Mesh(new THREE.ConeGeometry(R * 0.24, 0.5, 18), M.steel); spinner.rotation.x = -Math.PI / 2; spinner.position.set(cx, cy, z0 + 0.1); g.add(spinner);
  const core = cyl(R * 0.45, L * 0.6, M.graphite, cx, cy, z0 + L * 0.62, 20, R * 0.3); core.rotation.x = Math.PI / 2; g.add(core);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(R * 0.3, 0.7, 18), M.steel); cone.rotation.x = Math.PI / 2; cone.position.set(cx, cy, z0 + L + 0.3); g.add(cone);
  const latches = [];
  for (let i = 0; i < 4; i++) { const m = box(0.16, 0.12, 0.22, new THREE.MeshBasicMaterial({ color: new THREE.Color(0x5b6570) }), cx + 0.15, cy - R - 0.02, z0 + 0.5 + i * (L - 0.9) / 3); g.add(m); latches.push(m); }
  return { group: g, fan, latches, gridMat };
}

export function buildTransformer(W, D) {
  const g = new THREE.Group(); const tw = Math.min(2.6, W * 0.6), td = Math.min(1.7, D * 0.5), th = 1.5, cx = W / 2, cz = D * 0.45;
  g.add(box(tw, th, td, M.graphite, cx, th / 2 + 0.1, cz));
  for (let i = 0; i < 9; i++) g.add(box(0.04, th * 0.85, 0.35, M.steel, cx - tw / 2 + 0.15 + i * (tw - 0.3) / 8, th / 2 + 0.1, cz + td / 2 + 0.17));
  const bushings = [];
  for (let i = 0; i < 3; i++) {
    const b = new THREE.Group(); b.position.set(cx - tw * 0.3 + i * tw * 0.3, th + 0.1, cz);
    for (let k = 0; k < 6; k++) b.add(cyl(0.16 - (k % 2) * 0.04, 0.12, M.porcelain, 0, 0.06 + k * 0.12, 0, 14));
    b.add(cyl(0.05, 0.25, M.copper, 0, 0.85, 0, 8)); g.add(b); bushings.push(b);
  }
  return { group: g, bushings };
}

export function buildTurbine(W, D, kind) {
  const g = new THREE.Group(); const R = Math.min(0.95, D * 0.27), L = W * 0.85;
  const casing = new THREE.Mesh(new THREE.CylinderGeometry(R, R * (kind === 'generator' ? 1 : 0.7), L, 28), M.steel);
  casing.rotation.z = Math.PI / 2; casing.position.set(W / 2, R + 0.15, D * 0.5); g.add(casing);
  for (let i = 0; i < 5; i++) { const ring = new THREE.Mesh(new THREE.TorusGeometry(R * (1 - i * 0.05) + 0.03, 0.03, 6, 28), M.rib); ring.rotation.y = Math.PI / 2; ring.position.set(W * 0.12 + i * L / 5, R + 0.15, D * 0.5); g.add(ring); }
  if (kind === 'turbine') {
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(W * 0.3, R * 2 + 0.1, D * 0.5), new THREE.Vector3(W * 0.3, 2.6, D * 0.5), new THREE.Vector3(W * 0.7, 2.6, D * 0.2), new THREE.Vector3(W * 0.95, 2.4, D * 0.1)]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.12, 10), M.copper));
  }
  return { group: g };
}

export function buildSwitchgear(W, D) {
  const g = new THREE.Group(); const n = Math.max(3, Math.floor(W / 0.8));
  for (let i = 0; i < n; i++) { const x = 0.45 + i * (W - 0.9) / (n - 1); g.add(box(0.7, 2.0, 0.6, M.graphite, x, 1.0, 0.4)); g.add(box(0.5, 0.25, 0.02, M.steel, x, 1.55, 0.71)); }
  for (let k = 0; k < 3; k++) g.add(box(W * 0.92, 0.06, 0.08, M.copper, W / 2, 2.25 + k * 0.14, 0.4));
  return { group: g };
}

// ---------- building shell (floor-group space) ----------
/** Smoky glass facade + mullions + columns around a slab; returns {group, front[]} where front walls face the camera. */
export function buildShell(fi, height = 3.9) {
  const g = new THREE.Group(); g.userData.arch = true;
  const x0 = fi.x0, z0 = fi.z0, x1 = fi.x0 + fi.w, z1 = fi.z0 + fi.d;
  const front = [];
  const wall = (ax, az, bx, bz, isFront) => {
    const len = Math.hypot(bx - ax, bz - az), w = new THREE.Group();
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(len, height), M.facade); pane.position.y = height / 2; w.add(pane);
    for (let s = 0; s <= len + 1e-6; s += 1.5) w.add(box(0.06, height, 0.06, M.mullion, -len / 2 + s, height / 2, 0));
    w.add(box(len, 0.08, 0.1, M.mullion, 0, height, 0));
    w.position.set((ax + bx) / 2, 0, (az + bz) / 2); w.rotation.y = -Math.atan2(bz - az, bx - ax);
    g.add(w); if (isFront) front.push(w);
  };
  wall(x0, z0, x1, z0, false);   // back (min z)
  wall(x0, z0, x0, z1, false);   // left (min x)
  wall(x0, z1, x1, z1, true);    // front (max z) - camera side
  wall(x1, z0, x1, z1, true);    // right (max x) - camera side
  for (const [cx, cz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) g.add(box(0.28, height, 0.28, M.column, cx, height / 2, cz));
  for (let x = x0 + 4; x < x1 - 1; x += 4) g.add(box(0.22, height, 0.22, M.column, x, height / 2, z0 + 0.3));
  return { group: g, front, height };
}

/** Straight stair flight along +x in the service band behind the zones, plus a glass lift shaft (root space). */
export function buildStairLift(xs, xl, z, yLo, yHi) {
  const g = new THREE.Group(); g.userData.arch = true;
  const n = 16, rise = (yHi - yLo) / n, run = 0.28;
  for (let i = 0; i < n; i++) g.add(box(run, rise * 0.9, 1.0, M.step, xs + (i + 0.5) * run, yLo + (i + 0.5) * rise, z));
  const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, Math.hypot(n * run, yHi - yLo), 6), M.steel);
  rail.position.set(xs + (n * run) / 2, (yLo + yHi) / 2 + 0.9, z + 0.5); rail.rotation.z = -Math.atan2(n * run, yHi - yLo); g.add(rail);
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.2, yHi - yLo, 1.2), new THREE.MeshPhysicalMaterial({ color: 0x6fa8c8, transparent: true, opacity: 0.12, roughness: 0.1, side: THREE.DoubleSide, depthWrite: false }));
  shaft.position.set(xl, (yLo + yHi) / 2, z); g.add(shaft);
  const se = new THREE.LineSegments(new THREE.EdgesGeometry(shaft.geometry), new THREE.LineBasicMaterial({ color: hdr(0x7fd8ff, 1.3) })); se.position.copy(shaft.position); g.add(se);
  g.add(box(0.95, 1.1, 0.95, M.frame, xl, yLo + 0.6, z));
  return { group: g, footA: new THREE.Vector3(xs - 0.4, yLo + 0.05, z), footB: new THREE.Vector3(xs + n * run + 0.4, yHi, z), length: n * run };
}

// ---------- A320 airframe (floor-group space of the AIR level) ----------
export function buildA320(cx = 9) {
  const g = new THREE.Group(); g.userData.arch = true;
  const R = 1.5, cy = 2.05, zN = 1.2, zT = 17.6;
  const skin = new THREE.Mesh(new THREE.CylinderGeometry(R, R, zT - zN, 40, 1, true, Math.PI * 0.75, Math.PI * 1.35), M.skin);
  skin.rotation.x = Math.PI / 2; skin.rotation.y = 0; skin.position.set(cx, cy, (zN + zT) / 2); g.add(skin);
  const frames = [];
  for (let i = 0; i < 18; i++) {
    const t = new THREE.Mesh(new THREE.TorusGeometry(R, 0.055, 6, 40, Math.PI * 1.35), M.rib);
    t.rotation.z = Math.PI * 0.82; t.position.set(cx, cy, zN + 0.4 + i * (zT - zN - 0.8) / 17); g.add(t); frames.push(t);
  }
  for (let i = 0; i < 18; i++) g.add(box(2 * R * 0.92, 0.06, 0.08, M.rib, cx, cy - 0.45, zN + 0.4 + i * (zT - zN - 0.8) / 17));
  g.add(box(2 * R * 0.9, 0.04, zT - zN - 0.6, M.graphite, cx, cy - 0.42, (zN + zT) / 2));
  for (const [z0, n] of [[3.2, 4], [12.4, 3]]) for (let i = 0; i < n; i++) g.add(box(1.15, 0.95, 0.95, M.uld, cx, cy - 1.0, z0 + i * 1.05));
  const nose = new THREE.Mesh(new THREE.SphereGeometry(R, 32, 18, 0, Math.PI * 2, 0, Math.PI / 2), M.skin); nose.rotation.x = -Math.PI / 2; nose.scale.set(1, 1.35, 1); nose.position.set(cx, cy, zN); g.add(nose);
  for (const dx of [-0.45, -0.15, 0.15, 0.45]) g.add(box(0.26, 0.17, 0.05, new THREE.MeshBasicMaterial({ color: hdr(0x7fd8ff, 1.2) }), cx + dx, cy + 0.68, zN - 0.95));
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(R, 0.35, 2.4, 32, 1, true), M.skin); tail.rotation.x = Math.PI / 2; tail.position.set(cx, cy + 0.25, zT + 1.2); g.add(tail);
  const apu = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.6, 16), M.steel); apu.rotation.x = Math.PI / 2; apu.position.set(cx, cy + 0.3, zT + 2.65); g.add(apu);
  const fin = new THREE.Shape(); fin.moveTo(0, 0); fin.lineTo(2.6, 3.4); fin.lineTo(3.4, 3.4); fin.lineTo(3.1, 0); fin.lineTo(0, 0);
  const fm = new THREE.Mesh(new THREE.ExtrudeGeometry(fin, { depth: 0.12, bevelEnabled: false }), M.skin); fm.rotation.y = -Math.PI / 2; fm.position.set(cx + 0.06, cy + R - 0.1, zT - 1.6); g.add(fm);
  const wingShape = (s) => { const sh = new THREE.Shape(); sh.moveTo(cx + s * 1.2, 7.4); sh.lineTo(cx + s * 9.0, 9.9); sh.lineTo(cx + s * 9.0, 10.9); sh.lineTo(cx + s * 1.2, 11.6); sh.lineTo(cx + s * 1.2, 7.4); return sh; };
  for (const s of [-1, 1]) {
    const w = new THREE.Mesh(new THREE.ExtrudeGeometry(wingShape(s), { depth: 0.14, bevelEnabled: false }), M.skin); w.rotation.x = Math.PI / 2; w.position.y = cy - 0.55; g.add(w);
    const hs = new THREE.Shape(); hs.moveTo(cx + s * 0.6, zT); hs.lineTo(cx + s * 3.4, zT + 1.3); hs.lineTo(cx + s * 3.4, zT + 1.9); hs.lineTo(cx + s * 0.6, zT + 1.8);
    const hm = new THREE.Mesh(new THREE.ExtrudeGeometry(hs, { depth: 0.08, bevelEnabled: false }), M.skin); hm.rotation.x = Math.PI / 2; hm.position.y = cy + 0.35; g.add(hm);
  }
  // LiDAR point cloud along both leading edges
  const pts = []; for (const s of [-1, 1]) for (let i = 0; i < 420; i++) { const t = Math.random(); pts.push(cx + s * (1.2 + 7.8 * t) + (Math.random() - 0.5) * 0.15, cy - 0.5 + (Math.random() - 0.3) * 0.25, 7.4 + 2.5 * t - Math.random() * 0.25); }
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const lidar = new THREE.Points(pg, new THREE.PointsMaterial({ color: hdr(TEAL, 1.15), size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false })); g.add(lidar);
  const gear = (x, z, twin) => { g.add(cyl(0.06, cy - R + 0.2, M.steel, x, (cy - R + 0.2) / 2, z, 8)); for (const dx of twin ? [-0.16, 0.16] : [0]) { const w = cyl(0.17, 0.13, M.tire, x + dx, 0.17, z, 16); w.rotation.z = Math.PI / 2; g.add(w); } };
  gear(cx, zN + 1.2, true); gear(cx - 1.4, 10.6, true); gear(cx + 1.4, 10.6, true);
  return { group: g, frames, lidar };
}
