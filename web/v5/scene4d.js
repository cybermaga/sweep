// SWEEP v10 · 3D building view: a pure projection of ONE committed operational snapshot onto explicit geometry.
// Geometry = manifest rooms / floors (+ declared illustrative wall height). Topology = operational profile doors, exits, stairs.
// Observations = committed facts. No furniture, no decorative core / arcs / starfield, no animated smoke physics; the only
// motion is a 1–2 s spotlight after an accepted change and camera moves the coordinator asks for. Renders only when dirty.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as ARCH from '/static/architecture.js';


const SAGE = 0x6F8A7C, EMERALD = 0x2E9E6B, TEAL = 0x1B8F86, AMBER = 0xB9770E, RED = 0xD43135, SLATE = 0x8A948F, WHITE = 0xFFFFFF, INK = 0x161A19;
const FLOOR_COL = { NO_REPORT: 0xF1F2F0, UNCONFIRMED: 0xF7E3B5, REPORTED_CLEAR: 0xCBE9DA, PERSON_INSIDE: 0xF2C3C4 };   // solid room floors: state = colour + text, never geometry
const PRISM = 2.85, LOW = 0.08, WALL = 1.0, SLAB = 0.6, PAD = 1.8, FLOOR_DY = 5.2, FLOOR_STEP = 1.5, ROUTE_Y = 0.45;
const ELEV = 38 * Math.PI / 180, AZ = 32 * Math.PI / 180;
export const ILLUSTRATIVE_WALL_HEIGHT = WALL;            // render constant, not a surveyed wall height
const INSP_COL = { NO_REPORT: SLATE, UNCONFIRMED: AMBER, REPORTED_CLEAR: EMERALD, PERSON_INSIDE: RED };
const ease3 = (t) => 1 - Math.pow(1 - t, 3);
const quint = (t) => (t < 0.5 ? 16 * t ** 5 : 1 - Math.pow(-2 * t + 2, 5) / 2);
const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function loop(pts, mat) { return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), mat); }
function rectPts(x0, z0, x1, z1, y) { return [new THREE.Vector3(x0, y, z0), new THREE.Vector3(x1, y, z0), new THREE.Vector3(x1, y, z1), new THREE.Vector3(x0, y, z1)]; }
function canvasTex(draw, w = 128, h = 128) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }

export async function createScene4d(host, manifest, opts = {}) {
  const probe = document.createElement('canvas');
  if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) return null;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(1.75, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.replaceChildren(); host.append(renderer.domElement);
  renderer.domElement.style.touchAction = 'none';
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 900);
  scene.add(new THREE.AmbientLight(0xffffff, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 1.1); key.position.set(-30, 50, 20); scene.add(key);

  const api = { renderer, camera: cam, scene, rooms: new Map(), insets: { t: 12, b: 12, l: 12, r: 12 }, size: { w: 1, h: 1 }, stats: { renders: 0 }, floor: 'all', mode: '3d' };
  const anims = new Set();
  let dirty = true;
  const prof = opts.profile || null;

  // ------------------------------------------------------------------ floors: compact vertical stack (lowest level at y = 0)
  const floors = [...manifest.floors].sort((a, b) => a.level - b.level);
  const byFloor = new Map(floors.map((f) => [f.id, []]));
  for (const z of manifest.zones) (byFloor.get(z.floor) || byFloor.set(z.floor, []).get(z.floor)).push(z);
  const fb = (zs) => ({ x0: Math.min(...zs.map((z) => z.rect[0])), y0: Math.min(...zs.map((z) => z.rect[1])), x1: Math.max(...zs.map((z) => z.rect[0] + z.rect[2])), y1: Math.max(...zs.map((z) => z.rect[1] + z.rect[3])) });
  const main = fb(manifest.zones);
  const cx = (main.x0 + main.x1) / 2, cz = (main.y0 + main.y1) / 2;
  const building = new THREE.Group(); scene.add(building);
  const floorInfo = [];
  floors.forEach((f) => {
    const zs = byFloor.get(f.id) || []; if (!zs.length) return;
    const k = floorInfo.length;
    const g = new THREE.Group(); g.position.set(k * FLOOR_STEP, k * FLOOR_DY, -k * FLOOR_STEP); building.add(g);
    floorInfo.push({ f, g, b: fb(zs), k, zs, corners: [] });
  });
  const fiOf = (id) => floorInfo.find((x) => x.f.id === id);
  const multi = floorInfo.length > 1;
  for (const fi of floorInfo) {
    const { g, b, k } = fi;
    const W = b.x1 - b.x0 + 2 * PAD, D = b.y1 - b.y0 + 2 * PAD, mx = (b.x0 + b.x1) / 2 - cx, mz = (b.y0 + b.y1) / 2 - cz;
    const upper = multi && k > 0;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(W, SLAB, D), new THREE.MeshBasicMaterial({ color: 0xDADFDC, transparent: upper, opacity: upper ? 0.5 : 1, depthWrite: !upper }));
    slab.position.set(mx, -SLAB / 2, mz); g.add(slab);
    if (k === 0) {                                                // one soft, shallow ground shadow: grounds the model without fake glare
      const tex = canvasTex((c2, w, h) => { const gr = c2.createRadialGradient(w / 2, h / 2, w * 0.18, w / 2, h / 2, w * 0.5); gr.addColorStop(0, 'rgba(30,45,38,0.28)'); gr.addColorStop(1, 'rgba(30,45,38,0)'); c2.fillStyle = gr; c2.fillRect(0, 0, w, h); }, 256, 256);
      const sh = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.28, D * 1.28), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
      sh.rotation.x = -Math.PI / 2; sh.position.set(mx + 1.2, -SLAB - 0.04, mz + 1.6); g.add(sh);
    }
    g.add(loop(rectPts(mx - W / 2, mz - D / 2, mx + W / 2, mz + D / 2, 0.005), new THREE.LineBasicMaterial({ color: 0x9AA39F })));
    for (const sx of [-W / 2, W / 2]) for (const sz of [-D / 2, D / 2]) for (const sy of [-SLAB, WALL]) fi.corners.push(new THREE.Vector3(mx + sx, sy, mz + sz));
    const shell = ARCH.buildShell({ x0: mx - W / 2 + 0.3, z0: mz - D / 2 + 0.3, w: W - 0.6, d: D - 0.6 }, 1.6);   // declared illustrative height
    fi.shell = shell; g.add(shell.group);
  }

  // ------------------------------------------------------------------ rooms: permanent outline + walls + inspection prism
  const hatchTex = canvasTex((g2, w, h) => { g2.fillStyle = 'rgba(124,135,130,0.18)'; g2.fillRect(0, 0, w, h); g2.strokeStyle = 'rgba(234,179,84,0.8)'; g2.lineWidth = 14; for (let i = -w; i <= 2 * w; i += 40) { g2.beginPath(); g2.moveTo(i, h); g2.lineTo(i + h, 0); g2.stroke(); } });
  hatchTex.wrapS = hatchTex.wrapT = THREE.RepeatWrapping;
  const pick = [];
  for (const fi of floorInfo) for (const z of fi.zs) {
    const [x, y, w, h] = z.rect; const W = w - 0.24, D = h - 0.24;
    const g = new THREE.Group(); g.position.set(x + 0.12 - cx, 0, y + 0.12 - cz); fi.g.add(g);
    const c = { x: W / 2, z: D / 2 };
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({ color: FLOOR_COL.NO_REPORT, transparent: false }));
    fill.rotation.x = -Math.PI / 2; fill.position.set(c.x, 0.02, c.z); fill.userData.slot = z.slot; fill.userData.fi = fi; g.add(fill); pick.push(fill);
    const outline = loop(rectPts(0, 0, W, D, 0.03), new THREE.LineBasicMaterial({ color: 0x59635F })); g.add(outline);
    const walls = new THREE.Group(); const WM = new THREE.MeshBasicMaterial({ color: 0x3B4541 }), T = 0.07;
    for (const [bw, bd, bx, bz] of [[W, T, W / 2, T / 2], [W, T, W / 2, D - T / 2], [T, D, T / 2, D / 2], [T, D, W - T / 2, D / 2]]) { const m = new THREE.Mesh(new THREE.BoxGeometry(bw, WALL, bd), WM); m.position.set(bx, WALL / 2, bz); walls.add(m); }
    g.add(walls);
    const pw = Math.max(0.6, W * 0.84), pd = Math.max(0.6, D * 0.84);
    const prismMat = new THREE.MeshStandardMaterial({ color: EMERALD, emissive: EMERALD, emissiveIntensity: 0.25, roughness: 0.4, transparent: true, opacity: 0.32, depthWrite: false });
    const prism = new THREE.Mesh(new THREE.BoxGeometry(pw, 1, pd), prismMat); prism.position.set(c.x, 0.5, c.z);
    const prismG = new THREE.Group(); prismG.add(prism); prismG.scale.y = LOW; prismG.visible = false; g.add(prismG);
    const stripes = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({ map: (() => { const t = hatchTex.clone(); t.repeat.set(W / 2, D / 2); t.needsUpdate = true; return t; })(), transparent: true, depthWrite: false }));
    stripes.rotation.x = -Math.PI / 2; stripes.position.set(c.x, 0.035, c.z); stripes.visible = false; g.add(stripes);
    const lock = new THREE.Group(); lock.position.set(c.x, 1.25, c.z);
    const lmat = new THREE.MeshBasicMaterial({ color: AMBER });
    lock.add(new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.5, 0.2), lmat));
    const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.055, 8, 24, Math.PI), lmat); shackle.position.y = 0.25; lock.add(shackle);
    lock.visible = false; g.add(lock);
    const person = new THREE.Group(); person.position.set(c.x, 0, c.z); person.visible = false; g.add(person);
    const pr = Math.max(0.45, Math.min(W, D) * 0.2);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(pr, pr, 2.2, 28, 1, true), new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false }));
    col.position.y = 1.1; person.add(col);
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.6, 8), new THREE.MeshBasicMaterial({ color: RED })); pin.position.y = 1.8; person.add(pin);
    const dome = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.SphereGeometry(Math.min(W, D) * 0.44, 14, 5, 0, Math.PI * 2, 0, Math.PI / 2)), new THREE.LineBasicMaterial({ color: TEAL, transparent: true, opacity: 0.7 }));
    dome.position.set(c.x, 0.02, c.z); dome.scale.y = 0.7; dome.visible = false; g.add(dome);
    const expo = loop(rectPts(0.08, 0.08, W - 0.08, D - 0.08, 0.06), new THREE.LineDashedMaterial({ color: AMBER, dashSize: 0.5, gapSize: 0.35 })); expo.computeLineDistances(); expo.visible = false; g.add(expo);
    const xg = new THREE.Group(); const xm = new THREE.LineBasicMaterial({ color: AMBER });
    xg.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0.3, 0.07, 0.3), new THREE.Vector3(W - 0.3, 0.07, D - 0.3)]), xm));
    xg.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(W - 0.3, 0.07, 0.3), new THREE.Vector3(0.3, 0.07, D - 0.3)]), xm));
    xg.visible = false; g.add(xg);
    const shield = new THREE.Mesh(new THREE.SphereGeometry(Math.min(W, D) * 0.3, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: SAGE, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
    shield.position.set(c.x, 0.03, c.z); shield.scale.y = 0.55; shield.visible = false; g.add(shield);
    const sel = loop(rectPts(-0.08, -0.08, W + 0.08, D + 0.08, 0.09), new THREE.LineBasicMaterial({ color: INK })); sel.visible = false; g.add(sel);
    const prop = loop(rectPts(0.2, 0.2, W - 0.2, D - 0.2, 0.1), new THREE.LineDashedMaterial({ color: INK, dashSize: 0.35, gapSize: 0.3 })); prop.computeLineDistances(); prop.visible = false; g.add(prop);
    api.rooms.set(z.slot, { z, g, fi, fill, outline, walls, prismG, prismMat, stripes, lock, person, col, dome, expo, xg, shield, sel, prop, W, D, c, h: LOW, insp: 'NO_REPORT',
      center: () => new THREE.Vector3(c.x, 0, c.z).applyMatrix4(g.matrixWorld) });
  }

  // ------------------------------------------------------------------ image-derived plan elements (NOT rooms): courtyard void, corridor ring, stairs, lifts
  api.archItems = [];
  if (prof && Array.isArray(prof.architecture) && floorInfo.length) {
    const fi0 = floorInfo[0]; const lp = (x, z, y) => new THREE.Vector3(x - cx, y, z - cz);
    for (const a2 of prof.architecture) {
      if (a2.rect) {
        const [rx, rz, rw, rd] = a2.rect, mx2 = rx + rw / 2, mz2 = rz + rd / 2;
        if (a2.kind === 'void') {
          const pl = new THREE.Mesh(new THREE.PlaneGeometry(rw, rd), new THREE.MeshBasicMaterial({ color: 0xFBFCFB })); pl.rotation.x = -Math.PI / 2; pl.position.copy(lp(mx2, mz2, 0.04)); fi0.g.add(pl);
          const ln = loop([lp(rx, rz, 0.06), lp(rx + rw, rz, 0.06), lp(rx + rw, rz + rd, 0.06), lp(rx, rz + rd, 0.06)], new THREE.LineDashedMaterial({ color: 0x59635F, dashSize: 0.8, gapSize: 0.5 })); ln.computeLineDistances(); fi0.g.add(ln);
        } else if (a2.kind === 'corridor_loop') {
          const ln = loop([lp(rx, rz, 0.07), lp(rx + rw, rz, 0.07), lp(rx + rw, rz + rd, 0.07), lp(rx, rz + rd, 0.07)], new THREE.LineDashedMaterial({ color: 0x2F7A58, dashSize: 1.2, gapSize: 0.8 })); ln.computeLineDistances(); fi0.g.add(ln);
        } else if (a2.kind === 'lift') {
          const m3 = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.18, rd), new THREE.MeshBasicMaterial({ color: 0xE9B96E })); m3.position.copy(lp(mx2, mz2, 0.1)); fi0.g.add(m3);
        }
        api.archItems.push({ kind: a2.kind, label: a2.label, x: mx2, z: mz2 - (a2.kind === 'corridor_loop' ? rd / 2 : 0), floor: fi0.f.id });
      } else if (a2.at) {
        const m3 = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 2.2), new THREE.MeshBasicMaterial({ color: 0xB9A07A })); m3.position.copy(lp(a2.at[0], a2.at[1], 0.1)); fi0.g.add(m3);
        api.archItems.push({ kind: a2.kind, label: a2.label, x: a2.at[0], z: a2.at[1], floor: fi0.f.id });
      }
    }
  }

  // ------------------------------------------------------------------ explicit topology from the operational profile
  const topo = new THREE.Group(); building.add(topo);
  const localPt = (x, z, floor, y = 0.06) => { const fi = fiOf(floor); const v = new THREE.Vector3(x - cx, y, z - cz); if (fi) v.applyMatrix4(fi.g.matrix); return v; };
  if (prof) {
    for (const c of prof.connectors) {
      if (c.kind === 'stair') {
        const a = localPt(c.at[0], c.at[1], c.floor, 0.1), b = localPt(c.at_b[0], c.at_b[1], c.floor_b, 0.1);
        const m = new THREE.LineDashedMaterial({ color: SAGE, dashSize: 0.4, gapSize: 0.3 });
        const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), m); l.computeLineDistances(); l.userData.stair = c; topo.add(l);
        continue;
      }
      const za = manifest.zones[c.a]; const [rx, , rw] = za.rect;
      const onX = Math.abs(c.at[0] - rx) < 0.6 || Math.abs(c.at[0] - (rx + rw)) < 0.6;       // door in a wall running along z
      const geo = new THREE.BoxGeometry(onX ? 0.32 : 1.3, WALL + 0.06, onX ? 1.3 : 0.32);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: c.kind === 'exit_door' ? EMERALD : 0xFFFFFF }));
      const p = localPt(c.at[0], c.at[1], c.floor, (WALL + 0.06) / 2); m.position.copy(p); m.userData.floor = c.floor; topo.add(m);
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: c.kind === 'exit_door' ? EMERALD : 0x59635F }));
      e.position.copy(p); e.userData.floor = c.floor; topo.add(e);
    }
    for (const x of prof.exits) {
      const p = localPt(x.at[0], x.at[1], x.floor, 0.05);
      const r = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.75, 32), new THREE.MeshBasicMaterial({ color: EMERALD, side: THREE.DoubleSide }));
      r.rotation.x = -Math.PI / 2; r.position.copy(p); r.userData.floor = x.floor; topo.add(r);
    }
  }

  // ------------------------------------------------------------------ one selected route through explicit waypoints
  const routeG = new THREE.Group(); scene.add(routeG);
  let lastRoute = null;
  api.setRoute = (route, flash = false) => {
    lastRoute = route;
    for (const c of [...routeG.children]) { routeG.remove(c); c.traverse((o) => o.geometry && o.geometry.dispose()); }
    api.stats.route = null;
    if (!route || !route.waypoints || route.waypoints.length < 2) { draw(); return; }
    building.updateMatrixWorld(true);
    const vis = (fl) => api.floor === 'all' || api.floor === fl;
    const pts = route.waypoints.map(([x, z, fl]) => ({ v: localPt(x, z, fl, ROUTE_Y).applyMatrix4(building.matrixWorld), fl }));
    const col = route.kind === 'shelter' ? TEAL : route.status === 'STALE_CONTEXT' ? AMBER : EMERALD;
    const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.95, depthWrite: false });
    let segs = 0, offFloor = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      if (!vis(a.fl) || !vis(b.fl)) { offFloor++; continue; }
      const curve = new THREE.LineCurve3(a.v, b.v);
      routeG.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 2, 0.12, 8, false), mat));
      if (a.v.distanceTo(b.v) > 1.6) {
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.62, 14), new THREE.MeshBasicMaterial({ color: col }));
        cone.position.copy(curve.getPointAt(0.55)); cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.v.clone().sub(a.v).normalize()); routeG.add(cone);
      }
      segs++;
    }
    if (vis(pts[0].fl)) { const s0 = new THREE.Mesh(new THREE.SphereGeometry(0.26, 16, 10), new THREE.MeshBasicMaterial({ color: INK })); s0.position.copy(pts[0].v); routeG.add(s0); }
    api.stats.route = { segments: segs, offFloor, waypoints: pts.length, connectors: route.connectors || [] };
    if (flash && !reduced()) { const t0 = performance.now(); anims.add((t) => { const u = (t - t0) / 1400; if (u >= 1) { mat.opacity = 0.95; return false; } mat.opacity = 0.35 + 0.6 * Math.abs(Math.sin(u * Math.PI * 3)); return true; }); api.stats.reroutes = (api.stats.reroutes || 0) + 1; }
    draw();
  };

  // ------------------------------------------------------------------ camera
  const dir = new THREE.Vector3(-Math.cos(ELEV) * Math.sin(AZ), Math.sin(ELEV), Math.cos(ELEV) * Math.cos(AZ)).normalize();   // viewed from the south-west so the plan reads like the photographed plan (north = far side)
  const fitPts = () => { const p = []; for (const fi of floorInfo) if (fi.g.visible) { fi.g.updateMatrixWorld(true); for (const c of fi.corners) p.push(c.clone().applyMatrix4(fi.g.matrixWorld)); } return p; };
  const homeTarget = () => { building.updateMatrixWorld(true); const pts = fitPts(); if (!pts.length) return new THREE.Vector3(); return new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3()); };
  const controls = new OrbitControls(cam, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.12; controls.minPolarAngle = 0.28; controls.maxPolarAngle = 1.28;
  controls.minZoom = 0.68; controls.maxZoom = 4.5; controls.enablePan = false;
  controls.addEventListener('change', () => { dirty = true; });
  api.controls = controls;
  function aimHome() { const t = homeTarget(); controls.target.copy(t); cam.position.copy(t).addScaledVector(dir, 300); cam.lookAt(t); cam.updateMatrixWorld(); controls.update(); }
  aimHome();
  api.fitFraction = 0.84;                                    // structure fills ~70 % of the limiting canvas dimension
  api.fit = () => {
    const r = host.getBoundingClientRect(); api.size = { w: Math.max(1, r.width), h: Math.max(1, r.height) };
    renderer.setSize(api.size.w, api.size.h, false);
    cam.zoom = 1; cam.updateMatrixWorld(); const inv = cam.matrixWorldInverse;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of fitPts()) { const p = c.applyMatrix4(inv); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const ins = api.insets; const aw = Math.max(40, api.size.w - ins.l - ins.r), ah = Math.max(40, api.size.h - ins.t - ins.b);
    const s = Math.max((x1 - x0) / (aw * api.fitFraction), (y1 - y0) / (ah * api.fitFraction));
    const pcx = ins.l + aw / 2, pcy = ins.t + ah / 2, wcx = (x0 + x1) / 2, wcy = (y0 + y1) / 2;
    cam.left = wcx - pcx * s; cam.right = cam.left + api.size.w * s; cam.top = wcy + pcy * s; cam.bottom = cam.top - api.size.h * s;
    cam.updateProjectionMatrix(); api.fitScale = s;
    if (lastRoute) api.setRoute(lastRoute);
    draw();
  };
  const rig = { active: null };
  api.go = (point, zoom, dur = 800) => new Promise((res) => {
    if (reduced()) dur = 1;
    const fromT = controls.target.clone(), fromZ = cam.zoom, off = cam.position.clone().sub(controls.target), t0 = performance.now();
    rig.active = (t) => { const u = Math.min(1, (t - t0) / dur), k = quint(u); controls.target.lerpVectors(fromT, point, k); cam.position.copy(controls.target).add(off); cam.zoom = fromZ + (zoom - fromZ) * k; cam.updateProjectionMatrix(); if (u >= 1) { rig.active = null; res(); } };
    draw();
  });
  api.overview = (dur = 800) => {
    const p = api.go(homeTarget(), 1, dur);
    const fromDir = cam.position.clone().sub(controls.target).normalize(), t0 = performance.now();
    const prev = rig.active; rig.active = (t) => { prev(t); const u = Math.min(1, (t - t0) / Math.max(1, dur)), k = quint(u); const d = fromDir.clone().lerp(dir, k).normalize(); cam.position.copy(controls.target).addScaledVector(d, 300); cam.lookAt(controls.target); };
    return p;
  };
  api.focusRoom = (slot) => { const r = api.rooms.get(slot); if (!r) return null; if (!r.fi.g.visible) api.setFloor(r.fi.f.id); building.updateMatrixWorld(true); return api.go(r.center(), 1.6, 800); };
  api.cutaway = (on) => { api.cutawayOn = on; for (const fi of floorInfo) { fi.shell.group.traverse((o) => { if (o.material && o.material.transparent !== undefined) { o.material = o.userData.own || (o.userData.own = o.material.clone()); o.material.transparent = true; o.material.opacity = (o.userData.baseOp ??= (o.material.opacity ?? 1)) * (on ? 0.2 : 1); } }); for (const w of fi.shell.front) w.visible = !on; } draw(); };
  api.cutaway(true);
  api.floors = () => floorInfo.map((f) => ({ id: f.f.id, name: f.f.name, level: f.f.level }));
  api.setFloor = (id) => {
    api.floor = id || 'all';
    for (const fi of floorInfo) fi.g.visible = api.floor === 'all' || fi.f.id === api.floor;
    for (const l of topo.children) l.visible = l.userData.stair ? api.floor === 'all' : (api.floor === 'all' || l.userData.floor === api.floor);
    aimHome(); api.fit();
  };
  api.roomVisible = (slot) => { const r = api.rooms.get(slot); return !!(r && r.fi.g.visible); };

  // ------------------------------------------------------------------ painting one committed snapshot
  api.paint = (zones, extra = {}) => {
    const tg = new Set(extra.targets || []), bt = new Set(extra.blocked_targets || []), ex = new Set(extra.exposed || []), hold = !!extra.hold;
    const prop = extra.proposed || {};
    api.selected = extra.selected;
    for (const z of zones) {
      const r = api.rooms.get(z.slot); if (!r) continue;
      r.insp = z.inspection;
      r.fill.material.color.set(FLOOR_COL[z.inspection]);
      r.outline.material.color.set(z.inspection === 'NO_REPORT' ? 0x59635F : INSP_COL[z.inspection]);
      const wantH = LOW;                                  // geometry is stable: no volume rises or falls with status
      if (Math.abs(wantH - r.h) > 0.01) animatePrism(r, wantH);
      r.stripes.visible = !!z.smoke;
      r.lock.visible = z.door === 'LOCKED';
      r.person.visible = z.inspection === 'PERSON_INSIDE';
      r.dome.visible = tg.has(z.slot); r.xg.visible = bt.has(z.slot); r.expo.visible = ex.has(z.slot) && !tg.has(z.slot);
      r.shield.visible = hold && z.inspection !== 'PERSON_INSIDE';
      r.sel.visible = extra.selected === z.slot;
      r.prop.visible = Object.prototype.hasOwnProperty.call(prop, z.slot);
    }
    draw();
  };
  function animatePrism(r, to) {
    const from = r.h, t0 = performance.now(), dur = reduced() ? 1 : 700;
    r.prismG.visible = true;
    anims.add((t) => {
      const u = Math.min(1, (t - t0) / dur), h = from + (to - from) * ease3(u); r.h = h; r.prismG.scale.y = h;
      if (u >= 1) { r.prismG.visible = to > LOW + 0.01; r.h = to; return false; }
      return true;
    });
    draw();
  }
  api.spotlight = (slot) => {                                   // 1.5 s event spotlight after an accepted change, then stable
    const r = api.rooms.get(slot); if (!r) return; const t0 = performance.now();
    r.sel.visible = true; const m = r.sel.material;
    api.stats.spotlights = (api.stats.spotlights || 0) + 1;
    if (reduced()) { setTimeout(() => { r.sel.visible = api.selected === slot; draw(); }, 1500); draw(); return; }
    anims.add((t) => { const u = (t - t0) / 1500; if (u >= 1) { m.color.set(INK); r.sel.visible = api.selected === slot; return false; } m.color.set(INK).lerp(new THREE.Color(INSP_COL[r.insp]), Math.abs(Math.sin(u * Math.PI * 2))); return true; });
    draw();
  };

  // ------------------------------------------------------------------ projection, picking
  const v3 = new THREE.Vector3();
  api.project = (slot) => {
    const r = api.rooms.get(slot); if (!r) return null; building.updateMatrixWorld(true);
    v3.copy(r.center()).project(cam);
    return { x: (v3.x + 1) / 2 * api.size.w, y: (1 - v3.y) / 2 * api.size.h };
  };
  api.roomPx = (slot) => {                                       // on-screen bounding box of a room floor (used to decide name vs number label)
    const r = api.rooms.get(slot); if (!r) return null; building.updateMatrixWorld(true);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const [px, pz] of [[0, 0], [r.W, 0], [r.W, r.D], [0, r.D]]) { v3.set(px, 0.05, pz).applyMatrix4(r.g.matrixWorld).project(cam); const x = (v3.x + 1) / 2 * api.size.w, y = (1 - v3.y) / 2 * api.size.h; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  };
  api.highlight = (slot) => {                                    // transient hover/cross-highlight from the room index; never changes state
    for (const [k, r] of api.rooms) r.sel.visible = k === api.selected || k === slot; draw();
  };
  api.projectPlan = (x, z, floor) => { building.updateMatrixWorld(true); const v = localPt(x, z, floor, 0.1).applyMatrix4(building.matrixWorld).project(cam); return { x: (v.x + 1) / 2 * api.size.w, y: (1 - v.y) / 2 * api.size.h }; };
  api.floorScreenBox = () => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of fitPts()) { const p = c.project(cam); const px = (p.x + 1) / 2 * api.size.w, py = (1 - p.y) / 2 * api.size.h; x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
    return { x0, x1, y0, y1, w: api.size.w, h: api.size.h };
  };
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let down = null;
  const el = renderer.domElement;
  const pickAt = (e) => { const r = el.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, cam); return ray.intersectObjects(pick.filter((p) => p.userData.fi.g.visible))[0]; };
  const onDown = (e) => { down = { x: e.clientX, y: e.clientY }; };
  const onUp = (e) => {
    if (!down) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y); down = null;
    if (moved >= 5) return;
    const hit = pickAt(e); if (hit) opts.onRoom && opts.onRoom(hit.object.userData.slot); else opts.onEmpty && opts.onEmpty();
  };
  el.addEventListener('pointerdown', onDown); el.addEventListener('pointerup', onUp);

  // ------------------------------------------------------------------ render loop: only when something changed
  function draw() { dirty = true; }
  let frames = 0, fpsT = performance.now(); api.fps = null;
  renderer.setAnimationLoop((t) => {
    if (rig.active) rig.active(t);
    const moved = controls.update();
    if (!dirty && !moved && !anims.size && !rig.active) return;
    dirty = false;
    for (const f of [...anims]) if (f(t) === false) anims.delete(f);
    renderer.render(scene, cam); api.stats.renders++;
    frames++; if (t - fpsT > 1000) { api.fps = Math.round(frames * 1000 / (t - fpsT)); frames = 0; fpsT = t; }
    if (opts.onFrame) opts.onFrame();
  });
  api.draw = draw;
  api.info = () => ({ floors: floorInfo.length, rooms: api.rooms.size, doors: prof ? prof.connectors.filter((c) => c.kind !== 'stair').length : 0,
    exits: prof ? prof.exits.length : 0, route: api.stats.route, reroutes: api.stats.reroutes || 0, spotlights: api.stats.spotlights || 0,
    wallHeight: WALL, heights: [...api.rooms.values()].map((r) => +r.h.toFixed(2)), renders: api.stats.renders, decorativeCore: false });
  api.canvasPixels = () => {
    const gl = renderer.getContext(); const px = new Uint8Array(4 * 64); let n = 0;
    const W2 = gl.drawingBufferWidth, H2 = gl.drawingBufferHeight;
    for (let i = 0; i < 64; i++) gl.readPixels(Math.floor(W2 * (0.2 + 0.6 * (i % 8) / 7)), Math.floor(H2 * (0.25 + 0.5 * Math.floor(i / 8) / 7)), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px.subarray(i * 4, i * 4 + 4));
    for (let i = 0; i < 64; i++) if (px[i * 4 + 3] > 0) n++;
    return n;
  };
  api.destroy = () => {
    renderer.setAnimationLoop(null); controls.dispose();
    el.removeEventListener('pointerdown', onDown); el.removeEventListener('pointerup', onUp);
    scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); }); } });
    renderer.dispose(); if (renderer.forceContextLoss) renderer.forceContextLoss(); host.replaceChildren();
  };
  return api;
}
