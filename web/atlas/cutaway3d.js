// SWEEP atlas · roofless single-floor architectural model (vendored Three.js + OrbitControls; no CDN).
// A pure projection of one committed snapshot (plus a separate, dashed proposal layer) onto stable geometry: manifest rooms as
// polygons from the geometry sidecar, the exterior outline with a glazed facade, a sunken courtyard, lift cores and stairs.
// Facts change colour/markers (and the lock shuts a door), never geometry. Three visual worlds: 'apple' (default daylight model),
// 'hologram' (dark glass + bloom), 'twilight'. Heights are illustrative constants in uncalibrated plan units.
// ILLUSTRATIVE ONLY (api.illustrative): door positions are inferred from the plan (a corridor-facing wall), courtyard trees and
// furniture are scale cues. None of them is surveyed or a route; exits and routes are never drawn from these guesses.
import * as THREE from 'three';
import { createRoomLens } from './room-lens.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const C = { clear: 0x16794B, recheck: 0xB86B11, person: 0xC81231, proposal: 0xD9902A, sel: 0x2563EB };
export const WALL_H = 2.3;            // illustrative, uncalibrated
const OPEN_H = 0.25, TERRACE_H = 0.5, DOOR_H = 1.78, DOOR_W = 1.4, T = 0.16, COURT_Y = -1.1, SLAB = 1.15;
export const WORLDS = ['apple', 'hologram', 'twilight'];

const rect = ([x, y, w, h]) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
function area(p) { let a = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1; } return a / 2; }
function centroid(p) { let a = 0, cx = 0, cy = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; const f = x1 * y2 - x2 * y1; a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f; } a /= 2; return Math.abs(a) < 1e-6 ? p[0] : [cx / (6 * a), cy / (6 * a)]; }
function inPoly(x, y, p) { let ins = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const [xi, yi] = p[i], [xj, yj] = p[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) ins = !ins; } return ins; }
function canvasTex(draw, w = 128, h = 128) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; }
const at = (o, x, y, z) => { o.position.set(x, y, z); return o; };
const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// world palettes (hex) — one set of materials, recoloured in place on a world switch
const PAL = {
  apple: { bg: 'linear-gradient(155deg, #d9e3f1 0%, #eef3f9 48%, #dfe7f3 100%)', exposure: 0.98, hemi: [0xf8fafc, 0x94a3b8, 0.8], sun: [0xfff3db, 1.7], rim: [0x93c5fd, 0.4],
    slabTop: 0xeef2f7, slabSide: 0xb8c4d4, corridor: 0xe6ecf4, wall: [0xe4e9f1, 1], cap: 0xffffff, capE: 0x000000, spandrel: 0xcbd5e1, mullion: 0x56657a, glass: [0x7cc3f0, 0.26],
    door: [0xc28e5c, 0x000000, 0], frame: 0x7b8798, furn: [0xd2dae5, 0.95], stair: 0xd2dae5, lift: [0x60a5fa, 0.28], court: 0xc5d8c8, leaf: [0x3d7a54, 0x000000, 0], crown: [0x64748b, 0.55],
    floor: 0xffffff, open: 0xeef2f6, clearF: 0xe2f1e7, personF: 0xf7dcdf, bloom: false, decor: false, shadow: true, ol: [0x94a3b8, C.clear, C.recheck, C.person], olOp: 0.6, tac: false },
  // tactical radar: obsidian ground, matte graphite blind spots with a light wire edge, emerald clear, amber recheck/locked, scarlet person
  hologram: { bg: 'radial-gradient(circle at 50% 44%, #0a1018 0%, #05080d 62%, #020407 100%)', exposure: 0.9, hemi: [0x94a3b8, 0x020407, 0.32], sun: [0xcbd5e1, 0.45], rim: [0x92c353, 0.35],
    slabTop: 0x0b1016, slabSide: 0x05080d, corridor: 0x10161d, wall: [0x222a33, 0.55], cap: 0x46525e, capE: 0x0b1f18, spandrel: 0x141a21, mullion: 0x3c4a57, glass: [0x6bb700, 0.09],
    door: [0x92c353, 0x3f6b00, 0.3], frame: 0x4b5a68, furn: [0x1f2830, 0.5], stair: 0x2a343e, lift: [0x0f3d2e, 0.1], court: 0x06140f, leaf: [0x6bb700, 0x35590a, 0.3], crown: [0xb6c2cf, 0.55],
    floor: 0x161b21, open: 0x12171d, clearF: 0x6bb700, personF: 0x7f1d2d, bloom: true, decor: true, shadow: false, ol: [0xe2e8f0, 0x92c353, 0xf59e0b, 0xf43f5e], olOp: 0.92, tac: true },
  twilight: { bg: 'radial-gradient(circle at 50% 40%, #172030 0%, #0d131d 68%, #090d14 100%)', exposure: 1.06, hemi: [0x93c5fd, 0x0f172a, 0.85], sun: [0xfde68a, 1.4], rim: [0x60a5fa, 0.75],
    slabTop: 0x1e293b, slabSide: 0x0f172a, corridor: 0x243044, wall: [0x3a4a60, 0.9], cap: 0x94a3b8, capE: 0x000000, spandrel: 0x1e293b, mullion: 0x64748b, glass: [0xfde68a, 0.24],
    door: [0xd4a373, 0x000000, 0], frame: 0x64748b, furn: [0x3b495e, 0.82], stair: 0x475569, lift: [0x93c5fd, 0.26], court: 0x1a2e26, leaf: [0x2f6f4e, 0x000000, 0], crown: [0x94a3b8, 0.5],
    floor: 0x2a3547, open: 0x223044, clearF: 0x183a2c, personF: 0x4a1622, bloom: false, decor: false, shadow: true, ol: [0x94a3b8, C.clear, C.recheck, C.person], olOp: 0.6, tac: false },
};
function savedWorld() { try { const w = localStorage.getItem('sweep.atlas.world'); return WORLDS.includes(w) ? w : 'hologram'; } catch { return 'hologram'; } }

export function webglAvailable() {
  return typeof window.WebGL2RenderingContext !== 'undefined' || typeof window.WebGLRenderingContext !== 'undefined';
}

export function createCutaway(host, manifest, geometry, opts = {}) {
  if (!webglAvailable()) return null;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;                 // the building is static: shadows are re-rendered only when a door or world changes
  renderer.shadowMap.needsUpdate = true;
  host.querySelectorAll('canvas').forEach((c) => c.remove());
  host.prepend(renderer.domElement);
  const el = renderer.domElement; el.style.touchAction = 'none'; el.setAttribute('aria-hidden', 'true');
  const scene = new THREE.Scene();
  let environmentTarget = null;
  const studio = new RoomEnvironment();
  let generator;
  try {
    generator = new THREE.PMREMGenerator(renderer);
    environmentTarget = generator.fromScene(studio, 0.04);
    scene.environment = environmentTarget.texture;
  } catch { /* Directional lighting remains available. */ }
  finally { generator?.dispose(); studio.dispose(); }
  const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 2000);
  const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 0.8); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff6e8, 1.7); scene.add(sun);
  const rim = new THREE.DirectionalLight(0x60a5fa, 0.5); scene.add(rim);

  // ---------------------------------------------------------------- geometry inputs (sidecar or manifest rectangles)
  const G = geometry || {};
  const polys = new Map(manifest.zones.map((z) => [z.slot, (G.rooms && G.rooms[z.id]) || rect(z.rect)]));
  const style = (G.room_style) || {};
  const all = [...polys.values()].flat().concat(G.site || []);
  const bx0 = Math.min(...all.map((p) => p[0])), bx1 = Math.max(...all.map((p) => p[0])), by0 = Math.min(...all.map((p) => p[1])), by1 = Math.max(...all.map((p) => p[1]));
  const cx = (bx0 + bx1) / 2, cz = (by0 + by1) / 2;
  const span = Math.max(4, Math.hypot(bx1 - bx0, by1 - by0));
  sun.position.set(-0.72 * span, 0.95 * span, 0.62 * span); rim.position.set(0.9 * span, 0.55 * span, -0.75 * span);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -span / 1.6, right: span / 1.6, top: span / 1.6, bottom: -span / 1.6, near: 0.1, far: 3 * span });
  const shadowResolution = Math.min(2048, renderer.capabilities.maxTextureSize);
  sun.shadow.mapSize.set(shadowResolution, shadowResolution); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
  sun.shadow.camera.updateProjectionMatrix();
  const V = (x, y, h = 0) => new THREE.Vector3(x - cx, h, y - cz);
  const shapeOf = (p) => { const q = area(p) > 0 ? p : [...p].reverse(); const s = new THREE.Shape(); q.forEach(([x, y], i) => (i ? s.lineTo(x - cx, -(y - cz)) : s.moveTo(x - cx, -(y - cz)))); s.closePath(); return s; };
  const flat = (geo, y) => { geo.rotateX(-Math.PI / 2); geo.translate(0, y, 0); return geo; };      // shape (x, -z) → floor plane
  const M = {
    slabTop: new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.06 }), slabSide: new THREE.MeshStandardMaterial({ roughness: 0.65, metalness: 0.1 }),
    corridor: new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.04 }),
    wall: new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.04, transparent: true }), cap: new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.1 }),
    spandrel: new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.16 }), mullion: new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.55 }),
    glass: new THREE.MeshPhysicalMaterial({ roughness: 0.08, metalness: 0.1, transparent: true, clearcoat: 1, depthWrite: false }),
    door: new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.06 }), frame: new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.35 }),
    locked: new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.6, roughness: 0.25 }),
    furn: new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.04, transparent: true }), stair: new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.1 }),
    lift: new THREE.MeshPhysicalMaterial({ roughness: 0.1, metalness: 0.15, transparent: true, clearcoat: 1, depthWrite: false }),
    court: new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.02 }), trunk: new THREE.MeshStandardMaterial({ color: 0x5c4938, roughness: 0.85 }),
    leaf: new THREE.MeshStandardMaterial({ roughness: 0.65, metalness: 0.02, transparent: true }),
    crown: new THREE.LineBasicMaterial({ transparent: true }), arc: new THREE.LineBasicMaterial({ transparent: true, opacity: 0.45 }),
    smokeVol: new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xb45309, emissiveIntensity: 0.4, transparent: true, opacity: 0.22, depthWrite: false, roughness: 0.9 }),
  };
  const SMOKE_PUFF = new THREE.IcosahedronGeometry(1, 2);

  const root = new THREE.Group(); scene.add(root);
  const decor = new THREE.Group(); scene.add(decor);                             // hologram radar rings + grid
  const sitePoly = G.site || rect([bx0 - 1.2, by0 - 1.2, bx1 - bx0 + 2.4, by1 - by0 + 2.4]);
  const courts = (G.features || []).filter((f) => f.kind === 'courtyard');
  // ---------------------------------------------------------------- slab with a sunken courtyard
  const slabShape = shapeOf(sitePoly);
  for (const c of courts) slabShape.holes.push(new THREE.Path(shapeOf(c.poly).getPoints()));
  const slabGeo = new THREE.ExtrudeGeometry(slabShape, { depth: SLAB, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 2 });
  slabGeo.rotateX(-Math.PI / 2); slabGeo.translate(0, -SLAB, 0);
  const slab = new THREE.Mesh(slabGeo, [M.slabTop, M.slabSide]); slab.castShadow = true; slab.receiveShadow = true; root.add(slab);
  const catcher = new THREE.Mesh(new THREE.PlaneGeometry(span * 3, span * 3), new THREE.ShadowMaterial({ opacity: 0.12 }));
  catcher.rotation.x = -Math.PI / 2; catcher.position.y = -SLAB - 0.08; catcher.receiveShadow = true; scene.add(catcher);
  const crownPts = [];
  const box = (len, h, th, mat, x1, y1, x2, y2, y0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, h, th), mat);
    m.position.copy(V((x1 + x2) / 2, (y1 + y2) / 2, y0 + h / 2)); m.rotation.y = -Math.atan2(y2 - y1, x2 - x1); return m;
  };
  const illustrative = new THREE.Group(); root.add(illustrative);               // doors (inferred), trees, furniture
  for (const c of courts) {
    const cg = new THREE.Mesh(flat(new THREE.ShapeGeometry(shapeOf(c.poly)), COURT_Y), M.court); cg.receiveShadow = true; root.add(cg);
    for (let i = 0; i < c.poly.length; i++) {                                     // glazed atrium wall with mullions around the courtyard
      const [x1, y1] = c.poly[i], [x2, y2] = c.poly[(i + 1) % c.poly.length]; const len = Math.hypot(x2 - x1, y2 - y1); if (len < 0.2) continue;
      root.add(box(len, WALL_H, 0.07, M.glass, x1, y1, x2, y2, 0));
      for (const ry of [0, WALL_H - 0.08]) root.add(box(len + 0.1, 0.08, 0.14, M.mullion, x1, y1, x2, y2, ry));
      const n = Math.max(2, Math.round(len / 3.2));
      for (let k = 0; k <= n; k++) { const t = k / n; const px = x1 + (x2 - x1) * t, py = y1 + (y2 - y1) * t; const post = box(0.1, WALL_H, 0.14, M.mullion, px - 0.01, py, px + 0.01, py, 0); post.rotation.y = -Math.atan2(y2 - y1, x2 - x1); post.castShadow = true; root.add(post); }
    }
    const xs = c.poly.map((q) => q[0]), ys = c.poly.map((q) => q[1]); const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const ico = new THREE.IcosahedronGeometry(1, 2);
    for (const [fx, fy, sc] of [[0.25, 0.28, 1.05], [0.75, 0.3, 0.95], [0.28, 0.74, 1], [0.74, 0.72, 1.1], [0.55, 0.5, 0.85]]) {
      const tx = x0 + (x1 - x0) * fx, ty = y0 + (y1 - y0) * fy; if (!inPoly(tx, ty, c.poly)) continue;
      const tg = new THREE.Group(); tg.position.copy(V(tx, ty, COURT_Y));
      const s2 = sc * Math.min(1, (x1 - x0) / 14);
      tg.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.9 * s2, 1 * s2, 0.2, 18), M.spandrel), 0, 0.1, 0));
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1 * s2, 0.14 * s2, 1.5 * s2, 8), M.trunk); trunk.position.y = 0.85 * s2; trunk.castShadow = true; tg.add(trunk);
      for (const [ox, oy, oz, r] of [[0, 1.85, 0, 0.95], [0.5, 1.6, 0.3, 0.68], [-0.45, 1.68, -0.28, 0.72]]) { const cr = new THREE.Mesh(ico, M.leaf); cr.scale.set(r * s2, r * s2 * 0.82, r * s2); cr.position.set(ox * s2, oy * s2, oz * s2); cr.castShadow = true; tg.add(cr); }
      illustrative.add(tg);
    }
  }
  // ---------------------------------------------------------------- exterior facade: spandrel, glazing, mullions, cornice
  const EXT_TOP = WALL_H + 0.12;
  for (let i = 0; i < sitePoly.length; i++) {
    const [x1, y1] = sitePoly[i], [x2, y2] = sitePoly[(i + 1) % sitePoly.length]; const len = Math.hypot(x2 - x1, y2 - y1); if (len < 0.3) continue;
    const base = box(len + 0.2, 0.62, 0.24, M.spandrel, x1, y1, x2, y2, 0); base.castShadow = true; base.receiveShadow = true; root.add(base);
    root.add(box(len, EXT_TOP - 0.62, 0.08, M.glass, x1, y1, x2, y2, 0.62));
    const cap = box(len + 0.26, 0.16, 0.28, M.cap, x1, y1, x2, y2, EXT_TOP); cap.castShadow = true; root.add(cap);
    const n = Math.max(1, Math.round(len / 3.4));
    for (let k = 0; k <= n; k++) { const t = k / n; const px = x1 + (x2 - x1) * t, py = y1 + (y2 - y1) * t; const col = new THREE.Mesh(new THREE.BoxGeometry(0.13, EXT_TOP + 0.16, 0.26), M.mullion); col.position.copy(V(px, py, (EXT_TOP + 0.16) / 2)); col.rotation.y = -Math.atan2(y2 - y1, x2 - x1); col.castShadow = true; root.add(col); }
    crownPts.push(V(x1, y1, EXT_TOP + 0.18), V(x2, y2, EXT_TOP + 0.18));
  }
  const onSite = (mx, my) => { for (let i = 0; i < sitePoly.length; i++) { const [x1, y1] = sitePoly[i], [x2, y2] = sitePoly[(i + 1) % sitePoly.length]; const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2; if (l2 < 1e-4) continue; const t = Math.max(0, Math.min(1, ((mx - x1) * (x2 - x1) + (my - y1) * (y2 - y1)) / l2)); if (Math.hypot(mx - (x1 + t * (x2 - x1)), my - (y1 + t * (y2 - y1))) < 0.6) return true; } return false; };

  // ---------------------------------------------------------------- features: lift cores, stairs, circulation
  for (const f of (G.features || [])) {
    const xs = f.poly.map((q) => q[0]), ys = f.poly.map((q) => q[1]); const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (f.kind === 'lift' || f.kind === 'shaft') {
      const w = x1 - x0, d = y1 - y0, H = WALL_H + 0.9;
      root.add(at(new THREE.Mesh(new THREE.BoxGeometry(w, H, d), M.lift), (x0 + x1) / 2 - cx, H / 2, (y0 + y1) / 2 - cz));
      const cab = new THREE.Mesh(new THREE.BoxGeometry(w * 0.74, 1.6, d * 0.74), M.spandrel); cab.position.copy(V((x0 + x1) / 2, (y0 + y1) / 2, 0.85)); cab.castShadow = true; root.add(cab);
      for (const [px, py] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) root.add(at(new THREE.Mesh(new THREE.BoxGeometry(0.12, H, 0.12), M.mullion), px - cx, H / 2, py - cz));
      root.add(at(new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, 0.1, d + 0.14), M.cap), (x0 + x1) / 2 - cx, H, (y0 + y1) / 2 - cz));
    } else if (f.kind === 'stair') {
      const n = 10, along = (x1 - x0) >= (y1 - y0);
      for (let i = 0; i < n; i++) {
        const h = 0.12 + i * 0.18, w = along ? (x1 - x0) / n : x1 - x0, d = along ? y1 - y0 : (y1 - y0) / n;
        const m = new THREE.Mesh(new THREE.BoxGeometry(w * 0.95, h, d * 0.95), M.stair); m.castShadow = true; m.receiveShadow = true;
        m.position.set((along ? x0 + w * (i + 0.5) : (x0 + x1) / 2) - cx, h / 2, (along ? (y0 + y1) / 2 : y0 + d * (i + 0.5)) - cz); root.add(m);
      }
      for (const side of [-0.44, 0.44]) {
        const a = along ? V(x0, (y0 + y1) / 2 + (y1 - y0) * side, 0.7) : V((x0 + x1) / 2 + (x1 - x0) * side, y0, 0.7);
        const b = along ? V(x1, (y0 + y1) / 2 + (y1 - y0) * side, 2.5) : V((x0 + x1) / 2 + (x1 - x0) * side, y1, 2.5);
        const dir = new THREE.Vector3().subVectors(b, a); const rl = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, dir.length(), 8), M.mullion);
        rl.position.copy(a).add(b).multiplyScalar(0.5); rl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()); root.add(rl);
      }
    } else if (f.kind === 'circulation') {
      const corridor = new THREE.Mesh(flat(new THREE.ShapeGeometry(shapeOf(f.poly)), 0.012), M.corridor); corridor.receiveShadow = true; root.add(corridor);
    } else if (f.kind === 'unidentified') {
      const ln = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(f.poly.map(([x, y]) => V(x, y, 0.05))), new THREE.LineDashedMaterial({ color: 0xE07B1A, dashSize: 0.6, gapSize: 0.4 }));
      ln.computeLineDistances(); root.add(ln);
    }
  }

  // ---------------------------------------------------------------- rooms
  const hatch = (col, bg) => canvasTex((g, w, h) => { g.fillStyle = bg; g.fillRect(0, 0, w, h); g.strokeStyle = col; g.lineWidth = 10; for (let i = -w; i <= 2 * w; i += 30) { g.beginPath(); g.moveTo(i, h); g.lineTo(i + h, 0); g.stroke(); } });
  const recheckTex = hatch('rgba(184,107,17,0.78)', 'rgba(251,236,206,1)');
  const recheckTac = hatch('rgba(245,158,11,0.95)', 'rgba(92,52,4,1)');
  const smokeTex = canvasTex((g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = 'rgba(80,76,70,0.55)'; for (let y = 6; y < h; y += 16) for (let x = (y / 16) % 2 ? 6 : 14; x < w; x += 16) { g.beginPath(); g.arc(x, y, 3.2, 0, Math.PI * 2); g.fill(); } });
  const enclosed = manifest.zones.filter((z) => !style[z.id]).map((z) => polys.get(z.slot));
  const built = new Set();
  const rooms = new Map(); const pick = [];
  for (const z of manifest.zones) {
    const p = polys.get(z.slot); const st = style[z.id];
    const shp = shapeOf(p);
    const fillGeo = flat(new THREE.ShapeGeometry(shp), 0.03);
    const uvScale = 0.35; const pos = fillGeo.attributes.position, uv = fillGeo.attributes.uv; for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) * uvScale, pos.getZ(i) * uvScale);
    const fillMat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.04, side: THREE.DoubleSide });
    const fill = new THREE.Mesh(fillGeo, fillMat); fill.receiveShadow = true; fill.userData.slot = z.slot; root.add(fill); pick.push(fill);
    const smoke = new THREE.Group(); smoke.visible = false; root.add(smoke);           // reported smoke: a floor pattern + a soft amber volume
    smoke.add(at(new THREE.Mesh(fillGeo.clone(), new THREE.MeshBasicMaterial({ map: smokeTex, transparent: true, depthWrite: false, side: THREE.DoubleSide })), 0, 0.015, 0));
    { const c1 = centroid(p), rr = Math.max(0.6, Math.min(1.5, Math.sqrt(Math.abs(area(p))) * 0.22));
      for (const [ox, oy, oz, sc] of [[-0.9, 1.0, -0.5, 1.1], [0.8, 1.25, 0.5, 1.25], [0, 1.55, 0, 1.4]]) {
        const pf = new THREE.Mesh(SMOKE_PUFF, M.smokeVol); pf.position.copy(V(c1[0] + ox * rr, c1[1] + oz * rr, oy)); pf.scale.set(sc * rr * 1.2, sc * rr * 0.55, sc * rr * 1.1); smoke.add(pf); } }
    const wallHeight = st === 'open' ? OPEN_H : st === 'terrace' ? TERRACE_H : WALL_H;
    const c0 = centroid(p);
    // door: a corridor-facing wall (inferred, illustrative) — outside this room, inside the site, not in the courtyard or another room
    let door = null;
    if (!st) {
      const pp = area(p) > 0 ? p : [...p].reverse();
      for (let i = 0; i < pp.length; i++) {
        const [x1, y1] = pp[i], [x2, y2] = pp[(i + 1) % pp.length]; const len = Math.hypot(x2 - x1, y2 - y1); if (len < 1.8) continue;
        const nx = (y2 - y1) / len, ny = -(x2 - x1) / len, mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        const sgn = inPoly(mx + nx * 0.25, my + ny * 0.25, pp) ? -1 : 1; const ox = mx + sgn * nx * 0.55, oy = my + sgn * ny * 0.55;
        if (!inPoly(ox, oy, sitePoly) || courts.some((c) => inPoly(ox, oy, c.poly)) || enclosed.some((q) => q !== p && inPoly(ox, oy, q)) || onSite(mx, my)) continue;
        const score = len;
        if (!door || score > door.score) door = { x1, y1, x2, y2, len, mx, my, inX: -sgn * nx, inY: -sgn * ny, score };
      }
    }
    const wg = new THREE.Group(); root.add(wg);
    const piece = (x1, y1, x2, y2, y0, y1h, th = T, mat = M.wall) => {
      const len = Math.hypot(x2 - x1, y2 - y1); if (len < 0.06) return;
      const b = box(len, y1h - y0, th, mat, x1, y1, x2, y2, y0); b.castShadow = true; b.receiveShadow = true; wg.add(b);
      wg.add(box(len + th * 0.4, 0.06, th + 0.03, M.cap, x1, y1, x2, y2, y1h));
      if (y1h >= WALL_H) crownPts.push(V(x1, y1, y1h + 0.07), V(x2, y2, y1h + 0.07));
    };
    let doorPivot = null, doorWorld = null;
    for (let i = 0; i < p.length; i++) {
      const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; const len = Math.hypot(x2 - x1, y2 - y1); if (len < 0.05) continue;
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      if (!st && onSite(mx, my)) continue;                                          // the glazed facade is this room's outer wall
      const key = [Math.min(x1, x2).toFixed(1), Math.min(y1, y2).toFixed(1), Math.max(x1, x2).toFixed(1), Math.max(y1, y2).toFixed(1)].join(':');
      const isDoor = door && Math.abs(door.mx - mx) < 1e-6 && Math.abs(door.my - my) < 1e-6;
      if (!isDoor && built.has(key)) continue; built.add(key);
      if (st === 'terrace') { wg.add(box(len, 0.9, 0.06, M.glass, x1, y1, x2, y2, 0.05)); wg.add(box(len + 0.06, 0.06, 0.1, M.mullion, x1, y1, x2, y2, 0.95)); continue; }
      if (!isDoor) { piece(x1, y1, x2, y2, 0, wallHeight); continue; }
      const ux = (x2 - x1) / len, uy = (y2 - y1) / len, dw = Math.min(DOOR_W, len * 0.5), s0 = (len - dw) / 2, s1 = (len + dw) / 2;
      const dx0 = x1 + ux * s0, dy0 = y1 + uy * s0, dx1 = x1 + ux * s1, dy1 = y1 + uy * s1;
      piece(x1, y1, dx0, dy0, 0, WALL_H); piece(dx1, dy1, x2, y2, 0, WALL_H); piece(dx0, dy0, dx1, dy1, DOOR_H, WALL_H, T * 0.85);
      for (const [jx, jy] of [[dx0, dy0], [dx1, dy1]]) { const j = new THREE.Mesh(new THREE.BoxGeometry(0.08, DOOR_H, T + 0.05), M.frame); j.position.copy(V(jx, jy, DOOR_H / 2)); j.rotation.y = -Math.atan2(uy, ux); wg.add(j); }
      const ang = -Math.atan2(uy, ux);
      doorPivot = new THREE.Group(); doorPivot.position.copy(V(dx0, dy0, 0));
      const leafW = dw - 0.08; const leaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, DOOR_H - 0.06, 0.06), M.door); leaf.position.set(leafW / 2 + 0.03, (DOOR_H - 0.06) / 2 + 0.03, 0); leaf.castShadow = true; doorPivot.add(leaf);
      const inwardZ = (-uy) * door.inX + ux * door.inY; const open = (inwardZ >= 0 ? -1 : 1) * THREE.MathUtils.degToRad(62);
      doorPivot.userData = { base: ang, open }; doorPivot.rotation.y = ang + open; illustrative.add(doorPivot);
      const arc = []; for (let a = 0; a <= 14; a++) { const tot = ang + (a / 14) * open; arc.push(new THREE.Vector3(dx0 - cx + Math.cos(-tot) * leafW, 0.06, dy0 - cz + Math.sin(-tot) * leafW)); }
      illustrative.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(arc), M.arc));
      doorWorld = { x: mx, y: my, ang, dw };
    }
    if (!st && Math.abs(area(p)) >= 26) {                                           // scale furniture (illustrative)
      const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]); const rw = Math.max(...xs) - Math.min(...xs), rd = Math.max(...ys) - Math.min(...ys), along = rw >= rd;
      const tw = Math.min(3.4, (along ? rw : rd) * 0.4), td = Math.min(1.4, (along ? rd : rw) * 0.3);
      const fg = new THREE.Group(); fg.position.copy(V(c0[0], c0[1], 0));
      const top = new THREE.Mesh(new THREE.BoxGeometry(along ? tw : td, 0.07, along ? td : tw), M.furn); top.position.y = 0.66; top.castShadow = true; fg.add(top);
      fg.add(at(new THREE.Mesh(new THREE.BoxGeometry((along ? tw : td) * 0.5, 0.62, (along ? td : tw) * 0.4), M.furn), 0, 0.31, 0));
      for (const s of [-1, 1]) for (const o of [-0.28, 0.28]) fg.add(at(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.42, 0.4), M.furn), along ? tw * o : (td / 2 + 0.38) * s, 0.21, along ? (td / 2 + 0.38) * s : tw * o));
      illustrative.add(fg);
    }
    const loopAt = (y, inset = 0) => p.map(([x, yy]) => V(x + (c0[0] - x) * inset, yy + (c0[1] - yy) * inset, y));
    const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(loopAt(0.07, 0.04)), new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.6 }));
    root.add(outline);
    const clearRing = new THREE.Group(); root.add(clearRing); clearRing.visible = false;
    for (const ins of [0.06, 0.1]) clearRing.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(loopAt(0.09, ins)), new THREE.LineBasicMaterial({ color: C.clear })));
    const prop = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(loopAt(wallHeight + 0.16)), new THREE.LineDashedMaterial({ color: C.proposal, dashSize: 0.6, gapSize: 0.38 }));
    prop.computeLineDistances(); prop.visible = false; root.add(prop);
    const propFloor = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(loopAt(0.11, 0.16)), new THREE.LineDashedMaterial({ color: 0xE07B1A, dashSize: 0.45, gapSize: 0.3 }));
    propFloor.computeLineDistances(); propFloor.visible = false; root.add(propFloor);
    const sel = new THREE.Group(); sel.visible = false; root.add(sel);
    const selMat = new THREE.MeshBasicMaterial({ color: C.sel, transparent: true, opacity: 0.9, depthTest: false });
    for (const [height, inset, radius] of [[0.13, 0.08, 0.07], [wallHeight + 0.14, 0.01, 0.09]]) {
      const pts = loopAt(height, inset);
      for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; const d = new THREE.Vector3().subVectors(b, a); if (d.length() < 0.05) continue; const rail = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, d.length(), 6), selMat); rail.position.copy(a).add(b).multiplyScalar(0.5); rail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); rail.renderOrder = 3; sel.add(rail); }
    }
    const person = new THREE.Group(); person.position.copy(V(c0[0], c0[1], 0)); person.visible = false; root.add(person);
    // The beacon denotes a reported person; it is not a live location marker.
    const bh = WALL_H + 1.6;
    person.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.05, bh, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xff2d55, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide })), 0, bh / 2, 0));
    person.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, bh, 8), new THREE.MeshBasicMaterial({ color: C.person })), 0, bh / 2, 0));
    person.add(at(new THREE.Mesh(new THREE.OctahedronGeometry(0.32), new THREE.MeshBasicMaterial({ color: C.person })), 0, bh, 0));
    const disc = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.76, 40), new THREE.MeshBasicMaterial({ color: C.person, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide })); disc.rotation.x = -Math.PI / 2; disc.position.y = 0.09; person.add(disc);
    // lock: on the inferred doorway when there is one (the door also swings shut), otherwise above the room
    const lock = new THREE.Group(); lock.visible = false; root.add(lock);
    if (doorWorld) { lock.position.copy(V(doorWorld.x, doorWorld.y, 1.25)); lock.rotation.y = doorWorld.ang; lock.add(at(new THREE.Mesh(new THREE.BoxGeometry(doorWorld.dw * 0.9, 0.1, 0.14), M.locked), 0, -0.3, 0)); }
    else lock.position.copy(V(c0[0], c0[1], WALL_H + 0.7));
    lock.add(new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.46, 0.22), M.locked));
    lock.add(at(new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.055, 10, 22, Math.PI), M.locked), 0, 0.23, 0));
    rooms.set(z.slot, { z, p, c: c0, fill, fillMat, smoke, outline, clearRing, prop, propFloor, sel, person, beaconRing: disc, lock, style: st || 'room', area: Math.abs(area(p)), doorPivot });
  }
  const crowns = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(crownPts), M.crown); root.add(crowns);
  // hologram decor: radar rings + coordinate grid under the model
  { // graduated 360° compass ring: ticks every 5° (long every 15°), bearings every 30°, cardinal 000 · 090 · 180 · 270
    const tex = canvasTex((g, w) => {
      const c = w / 2, R = w * 0.44; g.clearRect(0, 0, w, w); g.translate(c, c);
      g.strokeStyle = 'rgba(146,195,83,0.55)'; g.lineWidth = 3; g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = 'rgba(146,195,83,0.22)'; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, R * 0.9, 0, Math.PI * 2); g.stroke();
      for (let d = 0; d < 360; d += 5) {
        const a = (d - 90) * Math.PI / 180, major = d % 15 === 0, card = d % 90 === 0, L = card ? 46 : major ? 30 : 14;
        g.strokeStyle = card ? 'rgba(190,225,140,0.95)' : major ? 'rgba(146,195,83,0.75)' : 'rgba(146,195,83,0.42)'; g.lineWidth = card ? 5 : major ? 3 : 2;
        g.beginPath(); g.moveTo(Math.cos(a) * R, Math.sin(a) * R); g.lineTo(Math.cos(a) * (R - L), Math.sin(a) * (R - L)); g.stroke();
        if (d % 30 === 0) {
          g.save(); g.translate(Math.cos(a) * (R + (card ? 44 : 34)), Math.sin(a) * (R + (card ? 44 : 34))); g.rotate(a + Math.PI / 2);
          g.fillStyle = card ? 'rgba(205,232,165,0.98)' : 'rgba(146,195,83,0.7)'; g.font = `${card ? 700 : 500} ${card ? 46 : 30}px ui-monospace, Menlo, monospace`;
          g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(d).padStart(3, '0'), 0, 0); g.restore();
        }
      }
    }, 2048, 2048);
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const size = span * 0.57 / 0.44;
    const dial = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    dial.rotation.x = -Math.PI / 2; dial.position.y = -SLAB - 0.02; decor.add(dial);
  }
  { const gp = []; const g = span * 0.75; for (let k = -g; k <= g; k += span / 12) { gp.push(new THREE.Vector3(k, -SLAB - 0.04, -g), new THREE.Vector3(k, -SLAB - 0.04, g), new THREE.Vector3(-g, -SLAB - 0.04, k), new THREE.Vector3(g, -SLAB - 0.04, k)); } decor.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(gp), new THREE.LineBasicMaterial({ color: 0x2c4a0a, transparent: true, opacity: 0.32 }))); }

  // ---------------------------------------------------------------- camera + orbit (drag anywhere, incl. over rooms; tap selects)
  const controls = new OrbitControls(cam, el);
  controls.enableDamping = !reduced(); controls.dampingFactor = 0.14;
  controls.minPolarAngle = THREE.MathUtils.degToRad(15); controls.maxPolarAngle = THREE.MathUtils.degToRad(72);   // elevation 18–75°
  controls.enablePan = true; controls.screenSpacePanning = true; controls.minZoom = 0.6; controls.maxZoom = 6;
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  controls.keys = { LEFT: 'ArrowLeft', UP: 'ArrowUp', RIGHT: 'ArrowRight', BOTTOM: 'ArrowDown' };
  let dirty = true; const draw = () => { dirty = true; };
  controls.addEventListener('change', draw);
  controls.addEventListener('start', () => { anim = null; });
  const api = { renderer, camera: cam, controls, rooms, size: { w: 1, h: 1 }, stats: { renders: 0 }, selected: null, insets: { t: 12, r: 12, b: 16, l: 12 },
    illustrative: { doors: 'inferred from the plan (corridor-facing wall)', trees: 'scale cue', furniture: 'scale cue' } };
  const corners = []; for (const [x, y] of sitePoly) for (const h of [-SLAB, EXT_TOP]) corners.push(V(x, y, h));
  // the hologram's compass dial (decoration, not a surveyed north) belongs to the framed picture: its outer bearings are part of the fit bounds
  const ringPts = []; { const rr = span * 0.57 / 0.44 * 0.478; for (let a = 0; a < 360; a += 15) ringPts.push(new THREE.Vector3(Math.cos(a * Math.PI / 180) * rr, -SLAB, Math.sin(a * Math.PI / 180) * rr)); }
  function setSpherical(az, polar, dist = 400) {
    const t = controls.target; cam.position.set(t.x + dist * Math.sin(polar) * Math.sin(az), t.y + dist * Math.cos(polar), t.z + dist * Math.sin(polar) * Math.cos(az));
    cam.lookAt(t); cam.updateMatrixWorld(); controls.update();
  }
  // ---------------------------------------------------------------- worlds
  let composer = null, bloom = null, world = savedWorld(), current = null;
  function ensureComposer() {
    if (composer) return composer;
    try { composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, cam)); bloom = new UnrealBloomPass(new THREE.Vector2(api.size.w, api.size.h), 0.44, 0.38, 0.84); composer.addPass(bloom); composer.addPass(new OutputPass()); composer.setSize(api.size.w, api.size.h); } catch { composer = null; }
    return composer;
  }
  api.setWorld = (w) => {
    if (!WORLDS.includes(w)) return world; world = w; const P = PAL[w];
    try { localStorage.setItem('sweep.atlas.world', w); } catch { /* */ }
    host.dataset.world = w; host.style.background = P.bg; renderer.toneMappingExposure = P.exposure;
    hemi.color.setHex(P.hemi[0]); hemi.groundColor.setHex(P.hemi[1]); hemi.intensity = P.hemi[2]; sun.color.setHex(P.sun[0]); sun.intensity = P.sun[1]; rim.color.setHex(P.rim[0]); rim.intensity = P.rim[1];
    M.slabTop.color.setHex(P.slabTop); M.slabSide.color.setHex(P.slabSide); M.corridor.color.setHex(P.corridor);
    M.wall.color.setHex(P.wall[0]); M.wall.opacity = P.wall[1]; M.wall.depthWrite = P.wall[1] > 0.95;
    M.cap.color.setHex(P.cap); M.cap.emissive.setHex(P.capE); M.cap.emissiveIntensity = P.capE ? 0.2 : 0;
    M.spandrel.color.setHex(P.spandrel); M.mullion.color.setHex(P.mullion); M.glass.color.setHex(P.glass[0]); M.glass.opacity = P.glass[1];
    M.door.color.setHex(P.door[0]); M.door.emissive.setHex(P.door[1]); M.door.emissiveIntensity = P.door[2]; M.frame.color.setHex(P.frame);
    M.furn.color.setHex(P.furn[0]); M.furn.opacity = P.furn[1]; M.stair.color.setHex(P.stair); M.lift.color.setHex(P.lift[0]); M.lift.opacity = P.lift[1];
    M.court.color.setHex(P.court); M.leaf.color.setHex(P.leaf[0]); M.leaf.emissive.setHex(P.leaf[1]); M.leaf.emissiveIntensity = P.leaf[2];
    M.crown.color.setHex(P.crown[0]); M.crown.opacity = P.crown[1]; M.arc.color.setHex(P.mullion);
    decor.visible = P.decor; catcher.visible = P.shadow;
    for (const r of rooms.values()) { r.person.children.forEach((m, k) => { if (k) m.material.color.setHex(P.ol[3]); }); r.clearRing.children.forEach((l) => l.material.color.setHex(P.ol[1])); r.outline.material.opacity = P.olOp; }
    if (P.bloom) ensureComposer();
    if (current) api.paint(current.zones, current.extra); else for (const r of rooms.values()) r.fillMat.color.setHex(r.style === 'open' ? P.open : P.floor);
    renderer.shadowMap.needsUpdate = true; if (api.size.w > 1) api.fit(true); draw(); return world;
  };
  api.getWorld = () => world;
  api.fit = (keepPose = false) => {
    const r = host.getBoundingClientRect(); api.size = { w: Math.max(1, r.width), h: Math.max(1, r.height) };
    renderer.setSize(api.size.w, api.size.h, false); if (composer) composer.setSize(api.size.w, api.size.h);
    if (!keepPose) { anim = null; controls.target.set(0, 0, 0); setSpherical(THREE.MathUtils.degToRad(-12), THREE.MathUtils.degToRad(55)); }
    const z = cam.zoom; cam.zoom = 1; cam.updateMatrixWorld(); const inv = cam.matrixWorldInverse;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of (PAL[world].decor ? corners.concat(ringPts) : corners)) { const q = c.clone().applyMatrix4(inv); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    const ins = api.insets, aw = Math.max(40, api.size.w - ins.l - ins.r), ah = Math.max(40, api.size.h - ins.t - ins.b);
    const s = Math.max((x1 - x0) / aw, (y1 - y0) / ah) * 1.015;
    const pcx = ins.l + aw / 2, pcy = ins.t + ah / 2, wcx = (x0 + x1) / 2, wcy = (y0 + y1) / 2;
    cam.left = wcx - pcx * s; cam.right = cam.left + api.size.w * s; cam.top = wcy + pcy * s; cam.bottom = cam.top - api.size.h * s;
    cam.zoom = keepPose ? z : 1; cam.updateProjectionMatrix(); draw();
  };
  api.resize = () => api.fit(true);
  api.pose = () => ({ az: controls.getAzimuthalAngle(), polar: controls.getPolarAngle(), zoom: cam.zoom, target: controls.target.toArray() });
  api.setPose = (p) => { controls.target.fromArray(p.target); setSpherical(p.az, p.polar); cam.zoom = p.zoom; cam.updateProjectionMatrix(); draw(); };
  api.elevationDeg = () => 90 - THREE.MathUtils.radToDeg(controls.getPolarAngle());
  api.azimuthDeg = () => THREE.MathUtils.radToDeg(controls.getAzimuthalAngle());
  api.rotate = (deg) => { setSpherical(controls.getAzimuthalAngle() + THREE.MathUtils.degToRad(deg), controls.getPolarAngle()); draw(); };
  api.tilt = (deg) => { const pol = THREE.MathUtils.clamp(controls.getPolarAngle() - THREE.MathUtils.degToRad(deg), controls.minPolarAngle, controls.maxPolarAngle); setSpherical(controls.getAzimuthalAngle(), pol); draw(); };
  api.zoomBy = (f) => { cam.zoom = THREE.MathUtils.clamp(cam.zoom * f, controls.minZoom, controls.maxZoom); cam.updateProjectionMatrix(); draw(); };
  api.focus = (slot) => {
    const r = rooms.get(slot ?? api.selected); if (!r) return false;
    const to = V(r.c[0], r.c[1], 0), from = controls.target.clone(), z0 = cam.zoom, z1 = Math.max(z0, 1.9), t0 = performance.now(), dur = reduced() ? 1 : 650;
    const off = cam.position.clone().sub(controls.target);
    anim = (t) => { const u = Math.min(1, (t - t0) / dur), k = 1 - Math.pow(1 - u, 3); controls.target.lerpVectors(from, to, k); cam.position.copy(controls.target).add(off); cam.zoom = z0 + (z1 - z0) * k; cam.updateProjectionMatrix(); if (u >= 1) anim = null; };
    draw(); return true;
  };
  let anim = null;

  // tap vs drag: movement threshold + duration; OrbitControls holds pointer capture while dragging
  let down = null;
  const pickAt = (cx2, cy2) => { const r = el.getBoundingClientRect(); const ndc = new THREE.Vector2((cx2 - r.left) / r.width * 2 - 1, -((cy2 - r.top) / r.height) * 2 + 1); const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, cam); const h = ray.intersectObjects(pick)[0]; return h ? h.object.userData.slot : null; };
  api.pickAt = pickAt;
  const onDown = (e) => { if (e.isPrimary) down = { x: e.clientX, y: e.clientY, t: performance.now(), az: controls.getAzimuthalAngle(), pol: controls.getPolarAngle() }; };
  const onUp = (e) => {
    if (!down || !e.isPrimary) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t; down = null;
    if (moved > 6 || dt > 700) { opts.onOrbit && opts.onOrbit(api.pose()); return; }
    const s = pickAt(e.clientX, e.clientY); opts.onRoom && opts.onRoom(s);
  };
  el.addEventListener('pointerdown', onDown, true); el.addEventListener('pointerup', onUp, true);

  // ---------------------------------------------------------------- painting: accepted layer + proposal layer + selection
  const lens = createRoomLens(host, api, draw);
  api.paint = (zones, extra = {}) => {
    current = { zones, extra }; const P = PAL[world];
    const prop = extra.proposed || {}; api.selected = extra.selected ?? null;
    const proposals = Object.keys(prop);
    const focal = api.selected ?? (proposals.length === 1 ? Number(proposals[0]) : null);
    lens?.sync(rooms.get(focal), Object.prototype.hasOwnProperty.call(prop, focal));
    let doorsMoved = false;
    for (const z of zones) {
      const r = rooms.get(z.slot); if (!r) continue;
      const ins = z.inspection;
      const map = ins === 'UNCONFIRMED' ? (P.tac ? recheckTac : recheckTex) : null;
      if (r.fillMat.map !== map) { r.fillMat.map = map; r.fillMat.needsUpdate = true; }
      r.fillMat.color.setHex(ins === 'PERSON_INSIDE' ? P.personF : ins === 'REPORTED_CLEAR' ? P.clearF : ins === 'UNCONFIRMED' ? 0xffffff : (r.style === 'open' ? P.open : P.floor));
      r.outline.material.color.setHex(ins === 'REPORTED_CLEAR' ? P.ol[1] : ins === 'PERSON_INSIDE' ? P.ol[3] : ins === 'NO_REPORT' ? P.ol[0] : P.ol[2]);
      r.clearRing.visible = ins === 'REPORTED_CLEAR';
      r.person.visible = ins === 'PERSON_INSIDE';
      const locked = z.door === 'LOCKED';                                             // only a committed fact shuts the door
      r.lock.visible = locked;
      if (r.doorPivot) { const want = r.doorPivot.userData.base + (locked ? 0 : r.doorPivot.userData.open); if (r.doorPivot.rotation.y !== want) { r.doorPivot.rotation.y = want; doorsMoved = true; } }
      r.smoke.visible = !!z.smoke;
      const has = Object.prototype.hasOwnProperty.call(prop, z.slot);
      r.prop.visible = has; r.propFloor.visible = has;
      r.sel.visible = api.selected === z.slot;
    }
    if (doorsMoved) renderer.shadowMap.needsUpdate = true;
    draw();
  };
  api.select = (slot) => { api.selected = slot; for (const [k, r] of rooms) r.sel.visible = k === slot; draw(); };

  // ---------------------------------------------------------------- projection for HTML labels and the leader line
  const v3 = new THREE.Vector3();
  api.project = (x, y, h = 0) => { v3.copy(V(x, y, h)).project(cam); return { x: (v3.x + 1) / 2 * api.size.w, y: (1 - v3.y) / 2 * api.size.h, vis: v3.z < 1 }; };
  api.anchor = (slot, h = WALL_H) => { const r = rooms.get(slot); return r ? api.project(r.c[0], r.c[1], h) : null; };
  api.roomScreen = (slot) => { const r = rooms.get(slot); if (!r) return null; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of r.p) { const q = api.project(x, y, 0); x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); } return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 }; };
  api.features = (G.features || []).map((f) => ({ ...f, c: centroid(f.poly) }));
  api.ringScreen = () => ringPts.map((q) => { v3.copy(q).project(cam); return { x: (v3.x + 1) / 2 * api.size.w, y: (1 - v3.y) / 2 * api.size.h }; });   // compass ring on screen (layout checks)

  // ---------------------------------------------------------------- render only when dirty
  renderer.setAnimationLoop((t) => {
    if (document.hidden || opts.isVisible?.() === false) return;
    if (anim) anim(t);
    const moved = controls.update();
    if (!reduced() && !document.hidden) {
      for (const room of rooms.values()) {
        if (room.sel.visible) { const k = 0.78 + 0.2 * ((Math.sin(t / 1000) + 1) / 2); for (const line of room.sel.children) line.material.opacity = k; dirty = true; }
        if (!room.person.visible) continue;
        const phase = (Math.sin(t / 800) + 1) / 2; room.beaconRing.scale.setScalar(1 + phase * 0.18); room.beaconRing.material.opacity = 0.45 + phase * 0.3; dirty = true;
      }
    }
    if (!dirty && !moved && !anim) return;
    dirty = false;
    lens?.render(renderer, scene);
    if (PAL[world].bloom && composer) composer.render(); else renderer.render(scene, cam);
    api.stats.renders++;
    opts.onFrame && opts.onFrame();
  });
  api.draw = draw;
  let destroyed = false;
  const contextLost = (event) => {
    event.preventDefault();
    if (!destroyed) opts.onContextLost?.(api);
  };
  el.addEventListener('webglcontextlost', contextLost);
  api.destroy = () => {
    if (destroyed) return;
    destroyed = true;
    el.removeEventListener('webglcontextlost', contextLost);
    renderer.setAnimationLoop(null); lens?.destroy(); controls.dispose(); el.removeEventListener('pointerdown', onDown, true); el.removeEventListener('pointerup', onUp, true);
    scene.traverse((o) => { o.geometry && o.geometry.dispose(); if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.map && m.map.dispose(); m.dispose(); }); });
    environmentTarget?.dispose();
    sun.shadow.dispose();
    composer?.passes.forEach(pass => pass.dispose?.());
    try { composer && composer.dispose(); } catch { /* */ }
    const gl = renderer.getContext();
    renderer.dispose();
    if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    el.remove();
  };
  api.fit(false);
  api.setWorld(world);
  return api;
}
