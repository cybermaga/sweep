// SWEEP atlas · editable 3D draft for "Prepare a building". A roofless single-floor model built from the operator's
// current outlines. Coordinates are fixed to the rectified drawing (longest side = 80 uncalibrated units), so editing
// one outline rebuilds only that room: adjacent rooms and the camera stay where they are. Wall height is illustrative.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const SPAN = 80;
export const DRAFT_WALL_H = 1.7;            // illustrative, uncalibrated
const T = 0.2, CAP = 0.07;
// Dark slate scene on the editor's obsidian well. Accepted rooms read by their light wall caps, rooms under review by amber caps and
// a dashed amber outline, the selected room by a sapphire floor and caps (the brightest surface in the scene).
const COL = { slab: 0x0E1A2C, slabEdge: 0x4A6485, floor: 0x1B2B42, floorReview: 0x3A311C, floorSel: 0x0A5FD6, wall: 0x33455E,
  capAcc: 0xC9D8EC, capReview: 0xF59E0B, capSel: 0x6CB6FF, court: 0x070D18, courtEdge: 0x5F7797, lift: 0x51647F, stair: 0x3D5070, open: 0x16233A, unkFill: 0x4A3210, unk: 0xFB923C };
const ROOMISH = new Set(['room', 'service']);
const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function area(p) { let a = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1; } return a / 2; }
function centroid(p) { let a = 0, cx = 0, cy = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; const f = x1 * y2 - x2 * y1; a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f; } a /= 2; return Math.abs(a) < 1e-6 ? p[0] : [cx / (6 * a), cy / (6 * a)]; }
export function webglOk() { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } }

export function createDraft3d(host, size, opts = {}) {
  if (!webglOk()) return null;
  const k = SPAN / Math.max(size.w, size.h), cx = size.w * k / 2, cz = size.h * k / 2;
  const U = (p) => p.map(([x, y]) => [x * k, y * k]);                       // drawing px → plan units (fixed for the draft's lifetime)
  const V = (x, y, h = 0) => new THREE.Vector3(x - cx, h, y - cz);
  const shapeOf = (p) => { const q = area(p) > 0 ? p : [...p].reverse(); const s = new THREE.Shape(); q.forEach(([x, y], i) => (i ? s.lineTo(x - cx, -(y - cz)) : s.moveTo(x - cx, -(y - cz)))); s.closePath(); return s; };
  const flat = (geo, y) => { geo.rotateX(-Math.PI / 2); geo.translate(0, y, 0); return geo; };

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0); renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;
  host.querySelectorAll('canvas').forEach((c) => c.remove()); host.prepend(renderer.domElement);
  const el = renderer.domElement; el.style.touchAction = 'none'; el.setAttribute('aria-label', opts.label || '3D draft'); el.tabIndex = -1;
  const scene = new THREE.Scene(); const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 2000);
  scene.add(new THREE.AmbientLight(0xffffff, 2.2));
  const sun = new THREE.DirectionalLight(0xdfeaff, 1.1); sun.position.set(-50, 72, 44); sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 260 }); sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -0.0004; sun.shadow.radius = 3;
  sun.shadow.camera.updateProjectionMatrix(); scene.add(sun);
  const root = new THREE.Group(); scene.add(root);
  const wallMat = new THREE.MeshLambertMaterial({ color: COL.wall });
  const capMats = { acc: new THREE.MeshBasicMaterial({ color: COL.capAcc }), review: new THREE.MeshBasicMaterial({ color: COL.capReview }), sel: new THREE.MeshBasicMaterial({ color: COL.capSel }) };

  // slab: fixed to the outline extent at creation (+ margin); courtyards cut through it. Rebuilt only when a courtyard changes.
  let slab = null, slabKey = '', extent = null;
  function buildSlab(cands) {
    const courts = cands.filter((c) => c.kind === 'courtyard' && c.review !== 'rejected');
    const key = JSON.stringify(courts.map((c) => c.poly));
    if (slab && key === slabKey) return; slabKey = key;
    if (slab) { root.remove(slab); dispose(slab); }
    slab = new THREE.Group(); root.add(slab);
    const [x0, y0, x1, y1] = extent; const m = 1.4;
    const site = [[x0 - m, y0 - m], [x1 + m, y0 - m], [x1 + m, y1 + m], [x0 - m, y1 + m]];
    const s = shapeOf(site); for (const c of courts) s.holes.push(new THREE.Path(shapeOf(U(c.poly)).getPoints()));
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.8, bevelEnabled: false }); g.rotateX(-Math.PI / 2); g.translate(0, -0.8, 0);
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: COL.slab })); mesh.receiveShadow = true; mesh.castShadow = true; slab.add(mesh);
    slab.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(site.map(([x, y]) => V(x, y, 0.01))), new THREE.LineBasicMaterial({ color: COL.slabEdge })));
    for (const c of courts) {
      const ground = new THREE.Mesh(flat(new THREE.ShapeGeometry(shapeOf(U(c.poly))), -1.5), new THREE.MeshLambertMaterial({ color: COL.court, side: THREE.DoubleSide }));
      ground.receiveShadow = true; ground.userData.id = c.id; slab.add(ground); pickables.add(ground);
    }
    renderer.shadowMap.needsUpdate = true;
  }

  // ---------------------------------------------------------------- one group per outline
  const groups = new Map(); const pickables = new Set();
  const sig = (c) => JSON.stringify([c.poly, c.kind, c.review]);
  function dispose(o) { o.traverse((x) => { pickables.delete(x); if (x.geometry) x.geometry.dispose(); if (x.material && !Object.values(capMats).includes(x.material) && x.material !== wallMat) x.material.dispose(); }); }
  function wallsAlong(p, h, g, id) {
    const walls = [];
    for (let i = 0; i < p.length; i++) {
      const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; const len = Math.hypot(x2 - x1, y2 - y1); if (len < 0.05) continue;
      const rotY = -Math.atan2(y2 - y1, x2 - x1), mx = (x1 + x2) / 2 - cx, mz = (y1 + y2) / 2 - cz;
      const w = new THREE.Mesh(new THREE.BoxGeometry(len + T * 0.6, h, T), wallMat); w.position.set(mx, h / 2, mz); w.rotation.y = rotY; w.castShadow = true; w.receiveShadow = true; w.userData.id = id; g.add(w); pickables.add(w);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(len + T * 0.6, CAP, T * 1.05), capMats.acc); cap.position.set(mx, h + CAP / 2, mz); cap.rotation.y = rotY; cap.userData.cap = true; g.add(cap);
      walls.push([[+x1.toFixed(3), +y1.toFixed(3)], [+x2.toFixed(3), +y2.toFixed(3)]]);
    }
    return walls;
  }
  function build(c) {
    const g = new THREE.Group(); g.userData = { id: c.id, sig: sig(c), kind: c.kind, review: c.review };
    const p = U(c.poly); if (p.length < 3) return g;
    g.userData.c = centroid(p); g.userData.p = p; g.userData.walls = [];
    if (ROOMISH.has(c.kind)) {
      const fill = new THREE.Mesh(flat(new THREE.ShapeGeometry(shapeOf(p)), 0.02), new THREE.MeshLambertMaterial({ color: COL.floor, side: THREE.DoubleSide }));
      fill.receiveShadow = true; fill.userData.id = c.id; fill.userData.fill = true; g.add(fill); pickables.add(fill);
      g.userData.walls = wallsAlong(p, DRAFT_WALL_H, g, c.id);
      const dash = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(p.map(([x, y]) => V(x, y, DRAFT_WALL_H + CAP + 0.05))), new THREE.LineDashedMaterial({ color: COL.unk, dashSize: 0.6, gapSize: 0.4 }));
      dash.computeLineDistances(); dash.userData.reviewDash = true; g.add(dash);
    } else if (c.kind === 'lift' || c.kind === 'shaft') {
      const geo = new THREE.ExtrudeGeometry(shapeOf(p), { depth: 2.4, bevelEnabled: false }); geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: COL.lift })); m.castShadow = true; m.userData.id = c.id; g.add(m); pickables.add(m);
    } else if (c.kind === 'stair') {
      const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]); const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); const n = 7, along = (x1 - x0) >= (y1 - y0);
      for (let i = 0; i < n; i++) { const h = 0.12 + i * 0.2, w = along ? (x1 - x0) / n : x1 - x0, d = along ? y1 - y0 : (y1 - y0) / n;
        const m = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, h, d * 0.96), new THREE.MeshLambertMaterial({ color: COL.stair })); m.castShadow = true; m.userData.id = c.id;
        m.position.set((along ? x0 + w * (i + 0.5) : (x0 + x1) / 2) - cx, h / 2, (along ? (y0 + y1) / 2 : y0 + d * (i + 0.5)) - cz); g.add(m); pickables.add(m); }
    } else if (c.kind === 'courtyard') {
      const ln = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(p.map(([x, y]) => V(x, y, 0.03))), new THREE.LineBasicMaterial({ color: COL.courtEdge })); g.add(ln);
    } else {                                                                     // circulation / unidentified: flat, unresolved stays dashed orange
      const fill = new THREE.Mesh(flat(new THREE.ShapeGeometry(shapeOf(p)), 0.015), new THREE.MeshBasicMaterial({ color: c.kind === 'circulation' ? COL.open : COL.unkFill, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
      fill.userData.id = c.id; fill.userData.fill = true; g.add(fill); pickables.add(fill);
      const ln = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(p.map(([x, y]) => V(x, y, 0.06))), new THREE.LineDashedMaterial({ color: COL.unk, dashSize: 0.6, gapSize: 0.4 }));
      ln.computeLineDistances(); g.add(ln);
    }
    return g;
  }
  function style(g, selected) {
    const sel = g.userData.id === selected, review = g.userData.review !== 'accepted';
    g.traverse((o) => {
      if (o.userData.cap) o.material = sel ? capMats.sel : review ? capMats.review : capMats.acc;
      if (o.userData.reviewDash) o.visible = review && !sel;
      if (o.userData.fill && ROOMISH.has(g.userData.kind)) o.material.color.set(sel ? COL.floorSel : review ? COL.floorReview : COL.floor);
    });
  }

  const api = { renderer, camera: cam, groups, stats: { renders: 0, rebuilt: 0 }, selected: null, k };
  let dirty = true; const draw = () => { dirty = true; };
  api.sync = (cands, selected = api.selected) => {
    const live = cands.filter((c) => c.review !== 'rejected' && c.poly && c.poly.length >= 3);
    if (!extent) { const all = live.flatMap((c) => U(c.poly)); extent = all.length ? [Math.min(...all.map((q) => q[0])), Math.min(...all.map((q) => q[1])), Math.max(...all.map((q) => q[0])), Math.max(...all.map((q) => q[1]))] : [0, 0, size.w * k, size.h * k]; }
    buildSlab(live);
    const seen = new Set(); let changed = false;
    for (const c of live) {
      seen.add(c.id); const cur = groups.get(c.id);
      if (cur && cur.userData.sig === sig(c)) continue;
      if (cur) { root.remove(cur); dispose(cur); }
      const g = build(c); root.add(g); groups.set(c.id, g); api.stats.rebuilt++; changed = true;
    }
    for (const [id, g] of groups) if (!seen.has(id)) { root.remove(g); dispose(g); groups.delete(id); changed = true; }
    api.selected = selected; for (const g of groups.values()) style(g, selected);
    if (changed) renderer.shadowMap.needsUpdate = true;
    draw(); opts.onFrame && opts.onFrame();
  };
  api.select = (id) => { api.selected = id; for (const g of groups.values()) style(g, id); draw(); };
  api.walls = (id) => (groups.get(id)?.userData.walls || []);                // plan-unit wall segments (for evidence/tests)
  api.toPlan = (pt) => [+(pt[0] * k).toFixed(3), +(pt[1] * k).toFixed(3)];

  // ---------------------------------------------------------------- camera + orbit (drag anywhere; tap selects)
  const controls = new OrbitControls(cam, el);
  controls.enableDamping = !reduced(); controls.dampingFactor = 0.14;
  controls.minPolarAngle = THREE.MathUtils.degToRad(15); controls.maxPolarAngle = THREE.MathUtils.degToRad(72);
  controls.enablePan = true; controls.screenSpacePanning = true; controls.minZoom = 0.5; controls.maxZoom = 8;
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  controls.addEventListener('change', draw);
  function setSpherical(az, polar, dist = 400) { const t = controls.target; cam.position.set(t.x + dist * Math.sin(polar) * Math.sin(az), t.y + dist * Math.cos(polar), t.z + dist * Math.sin(polar) * Math.cos(az)); cam.lookAt(t); cam.updateMatrixWorld(); controls.update(); }
  api.fit = (keepPose = false) => {
    const r = host.getBoundingClientRect(); const w = Math.max(1, r.width), h = Math.max(1, r.height); renderer.setSize(w, h, false); api.size = { w, h };
    if (!keepPose) { controls.target.set(0, 0, 0); setSpherical(THREE.MathUtils.degToRad(-18), THREE.MathUtils.degToRad(42)); }
    const z = cam.zoom; cam.zoom = 1; cam.updateMatrixWorld(); const inv = cam.matrixWorldInverse;
    const [x0, y0, x1, y1] = extent || [0, 0, size.w * k, size.h * k]; let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) for (const hh of [-0.8, DRAFT_WALL_H]) { const q = V(x, y, hh).applyMatrix4(inv); a = Math.min(a, q.x); b = Math.max(b, q.x); c = Math.min(c, q.y); d = Math.max(d, q.y); }
    const pad = 18, s = Math.max((b - a) / Math.max(40, w - 2 * pad), (d - c) / Math.max(40, h - 2 * pad - 30)) * 1.02;
    const mx = (a + b) / 2, my = (c + d) / 2;
    cam.left = mx - w / 2 * s; cam.right = mx + w / 2 * s; cam.top = my + h / 2 * s; cam.bottom = my - h / 2 * s;
    cam.zoom = keepPose ? z : 1; cam.updateProjectionMatrix(); draw();
  };
  api.resize = () => api.fit(true);
  api.pose = () => ({ az: controls.getAzimuthalAngle(), polar: controls.getPolarAngle(), zoom: cam.zoom, target: controls.target.toArray() });
  api.setPose = (p) => { controls.target.fromArray(p.target); setSpherical(p.az, p.polar); cam.zoom = p.zoom; cam.updateProjectionMatrix(); draw(); };
  api.rotate = (deg) => { setSpherical(controls.getAzimuthalAngle() + THREE.MathUtils.degToRad(deg), controls.getPolarAngle()); draw(); };
  api.tilt = (deg) => { setSpherical(controls.getAzimuthalAngle(), THREE.MathUtils.clamp(controls.getPolarAngle() - THREE.MathUtils.degToRad(deg), controls.minPolarAngle, controls.maxPolarAngle)); draw(); };
  api.zoomBy = (f) => { cam.zoom = THREE.MathUtils.clamp(cam.zoom * f, controls.minZoom, controls.maxZoom); cam.updateProjectionMatrix(); draw(); };
  api.focus = (id) => { const g = groups.get(id); if (!g || !g.userData.c) return false; const to = V(g.userData.c[0], g.userData.c[1], 0); const off = cam.position.clone().sub(controls.target); controls.target.copy(to); cam.position.copy(to).add(off); cam.zoom = Math.max(cam.zoom, 2.2); cam.updateProjectionMatrix(); controls.update(); draw(); return true; };
  api.elevationDeg = () => 90 - THREE.MathUtils.radToDeg(controls.getPolarAngle());
  api.azimuthDeg = () => THREE.MathUtils.radToDeg(controls.getAzimuthalAngle());
  const v3 = new THREE.Vector3();
  api.project = (x, y, h = 0) => { v3.copy(V(x, y, h)).project(cam); return { x: (v3.x + 1) / 2 * api.size.w, y: (1 - v3.y) / 2 * api.size.h }; };
  api.anchor = (id) => { const g = groups.get(id); return g && g.userData.c ? api.project(g.userData.c[0], g.userData.c[1], DRAFT_WALL_H + 0.4) : null; };
  const ray = new THREE.Raycaster();
  api.pickAt = (x, y) => { const r = el.getBoundingClientRect(); ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, -((y - r.top) / r.height) * 2 + 1), cam); const h = ray.intersectObjects([...pickables], false)[0]; return h ? h.object.userData.id : null; };
  let down = null;
  const onDown = (e) => { if (e.isPrimary) down = { x: e.clientX, y: e.clientY, t: performance.now() }; };
  const onUp = (e) => { if (!down || !e.isPrimary) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t; down = null;
    if (moved > 6 || dt > 700) { opts.onOrbit && opts.onOrbit(api.pose()); return; } const id = api.pickAt(e.clientX, e.clientY); if (id) opts.onPick && opts.onPick(id); };
  el.addEventListener('pointerdown', onDown, true); el.addEventListener('pointerup', onUp, true);
  renderer.setAnimationLoop(() => { const moved = controls.update(); if (!dirty && !moved) return; dirty = false; renderer.render(scene, cam); api.stats.renders++; opts.onFrame && opts.onFrame(); });
  api.draw = draw;
  api.destroy = () => { renderer.setAnimationLoop(null); controls.dispose(); el.removeEventListener('pointerdown', onDown, true); el.removeEventListener('pointerup', onUp, true); dispose(root); Object.values(capMats).forEach((m) => m.dispose()); wallMat.dispose(); renderer.dispose(); el.remove(); };
  return api;
}
