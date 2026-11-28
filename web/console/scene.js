// SWEEP console 3D scene — studio pipeline (ACES + RoomEnvironment IBL + selective UnrealBloom + OrbitControls).
// Geometry comes only from the venue manifest.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import * as ARCH from '/static/architecture.js';


const quintic = (x) => x * x * x * (x * (6 * x - 15) + 10);   // smootherstep

// Selective bloom: only objects on BLOOM_LAYER glow; everything else renders black in the bloom pass.
const BLOOM_LAYER = 1;
const bloomLayer = new THREE.Layers(); bloomLayer.set(BLOOM_LAYER);
const DARK_MESH = new THREE.MeshBasicMaterial({ color: 0x000000 });
const DARK_LINE = new THREE.LineBasicMaterial({ color: 0x000000 });
const MIX_SHADER = {
  uniforms: { baseTexture: { value: null }, bloomTexture: { value: null } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform sampler2D baseTexture; uniform sampler2D bloomTexture; varying vec2 vUv; void main() { gl_FragColor = texture2D(baseTexture, vUv) + vec4(1.0) * texture2D(bloomTexture, vUv); }',
};
/** Glow rule: HDR colour (>1: ribs, scanner, cage, posts, lock, shaft axes) or additive blending (floor core, rings). Glass walls do not bloom; they are lit from inside. */
function isGlow(o) {
  const m = o.material; if (!m || Array.isArray(m)) return false;
  if (m.colorWrite === false || m.opacity === 0) return false;
  if (m.blending === THREE.AdditiveBlending) return true;
  const c = m.color; return !!(c && Math.max(c.r, c.g, c.b) > 1.0001);
}

const WALL_H = 3.2, GHOST_H = 0.05, CAGE_H = 0.85, RESCUE_H = 1.7;
const GAP = 6.2, SLAB_T = 0.55, PAD = 1.6;
const C = { green: 0x34e6a3, amber: 0xffb44b, ruby: 0xff3b5c, ghost: 0x6b7a8c, slab: 0x1c2229, slabEdge: 0x4a5664, bg: 0x090d13 };
const VIEW_DIR = [0.86, 0.78, 1.0];      // isometric 45° diamond (concept framing)
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

let timeScale = 1;
export function setTimeScale(k) { timeScale = k; }

function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
const hdr = (hex, k) => new THREE.Color(hex).multiplyScalar(k);   // >1 = blooms

function backgroundTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 640;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(512, 330, 40, 512, 330, 620);
  g.addColorStop(0, '#111924'); g.addColorStop(0.55, '#0b1017'); g.addColorStop(1, '#05080c');
  x.fillStyle = g; x.fillRect(0, 0, 1024, 640);
  for (let i = 0; i <= 1024; i += 8) { x.fillStyle = i % 80 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(255,255,255,0.013)'; x.fillRect(i, 0, 1, 640); }
  for (let j = 0; j <= 640; j += 8) { x.fillStyle = j % 80 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(255,255,255,0.013)'; x.fillRect(0, j, 1024, 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function radialSprite(rgb, a0) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 2, 64, 64, 64); g.addColorStop(0, `rgba(${rgb},${a0})`); g.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = g; x.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function textSprite(text, color = 'rgba(230,237,243,0.5)') {
  const c = document.createElement('canvas'); c.width = 128; c.height = 48; const x = c.getContext('2d');
  x.font = '600 30px ui-monospace, Menlo, monospace'; x.fillStyle = color; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 64, 24);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false })); s.scale.set(2.4, 0.9, 1); return s;
}

/** Cinematic camera: quintic-smoothstep dolly/whip between framings + decaying micro-shake. Orientation never changes. */
class DirectorRig {
  constructor(sc) { this.sc = sc; this.tw = null; this.shk = null; this.zoomed = false; }
  engaged() { return !!this.tw || this.zoomed; }
  cancel() { if (this.tw) { const r = this.tw.res; this.tw = null; r(); } this.shk = null; this.zoomed = false; }
  _target() { return this.sc.controls.target.clone(); }
  _dir() { const c = this.sc.camera; return c.position.clone().sub(this.sc.controls.target).normalize(); }
  // target T such that world point P lands at the centre of the (offset) orthographic frustum
  _targetFor(P) {
    const c = this.sc.camera, f = this.sc.frustumC || { x: 0, y: 0 };
    const r = new THREE.Vector3(1, 0, 0).applyQuaternion(c.quaternion), u = new THREE.Vector3(0, 1, 0).applyQuaternion(c.quaternion);
    return P.clone().addScaledVector(r, -f.x).addScaledVector(u, -f.y);
  }
  go(P, zoom, dur = 900, { whip = false } = {}) {
    if (this.tw) { const r = this.tw.res; this.tw = null; r(); }
    const to = { T: this._targetFor(P), zoom };
    return this._tween(to, reduced ? 0 : dur, whip);
  }
  home(dur = 900) {
    if (this.tw) { const r = this.tw.res; this.tw = null; r(); }
    const sc = this.sc; const to = { T: sc.center ? sc.center.clone() : this._target(), zoom: 1, home: true };
    return this._tween(to, reduced ? 0 : dur, false);
  }
  _tween(to, dur, whip) {
    return new Promise((res) => {
      this.tw = { from: { T: this._target(), zoom: this.sc.camera.zoom }, to, t: 0, dur: Math.max(dur, 1), whip, res, dir: this._dir() };
      if (dur <= 1) this.step(1e6);
    });
  }
  shake(amp = 0.5) { if (!reduced) this.shk = { t: 0, dur: 520, amp, dir: this._dir() }; }
  /** Advance one frame (dt already divided by the scene timeScale). Returns true while it owns the camera. */
  step(dt) {
    const sc = this.sc, cam = sc.camera; let own = false;
    if (this.tw) {
      own = true; const w = this.tw; w.t += dt; let k = Math.min(1, w.t / w.dur);
      const e = w.whip ? quintic(Math.min(1, k * 1.15)) : quintic(k);
      const T = w.from.T.clone().lerp(w.to.T, e); const z = w.from.zoom + (w.to.zoom - w.from.zoom) * e;
      cam.position.copy(T).addScaledVector(w.dir, 160); cam.zoom = z; sc.controls.target.copy(T);
      if (k >= 1) {
        if (w.to.home) { cam.zoom = 1; sc.controls.target.copy(w.to.T); cam.position.copy(w.to.T).addScaledVector(w.dir, 160); this.zoomed = false; }
        else this.zoomed = true;
        this.tw = null; cam.updateProjectionMatrix(); sc.controls.update(); w.res();
      }
      cam.updateProjectionMatrix();
    }
    if (this.shk) {
      own = true; const s = this.shk; s.t += dt; const k = s.t / s.dur;
      const base = sc.controls.target.clone().addScaledVector(s.dir, 160);
      if (k >= 1) { this.shk = null; cam.position.copy(base); }
      else {
        const a = s.amp * Math.exp(-5 * k) / Math.max(cam.zoom, 1);
        const r = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), u = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
        cam.position.copy(base).addScaledVector(r, Math.sin(s.t * 0.09) * a).addScaledVector(u, Math.cos(s.t * 0.113) * a * 0.7);
      }
    }
    if (own) cam.updateMatrixWorld();
    return own || this.zoomed;
  }
}

export class SweepScene {
  constructor(canvas, overlay, callouts, { onZoneClick } = {}) {
    this.canvas = canvas; this.overlay = overlay; this.svg = callouts; this.onZoneClick = onZoneClick;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.scene.background = backgroundTexture();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    this.camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 600);
    const key = new THREE.DirectionalLight(0xffffff, 1.1); key.position.set(30, 60, 25); this.scene.add(key);
    this.scene.add(new THREE.HemisphereLight(0xbfd6ff, 0x05080c, 0.35));
    this.root = new THREE.Group(); this.scene.add(this.root);
    this.zones = new Map(); this.anims = []; this.rings = [];
    this.raycaster = new THREE.Raycaster(); this.pointer = new THREE.Vector2();
    // pass 1: bloom-only composer (selected objects on black), pass 2: base scene + mix + output
    this.bloomComposer = new EffectComposer(this.renderer);
    this.bloomComposer.renderToScreen = false;
    this.bloomComposer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.46, 0.38, 0.2);   // selective pass: non-glow is already black, so a low threshold
    this.bloomComposer.addPass(this.bloom);
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.mixPass = new ShaderPass(new THREE.ShaderMaterial({ uniforms: { baseTexture: { value: null }, bloomTexture: { value: this.bloomComposer.renderTarget2.texture } },
      vertexShader: MIX_SHADER.vertexShader, fragmentShader: MIX_SHADER.fragmentShader }), 'baseTexture');
    this.mixPass.needsSwap = true;
    this.composer.addPass(this.mixPass);
    this.composer.addPass(new OutputPass());
    this._saved = new Map(); this._hidden = [];
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08; this.controls.enablePan = false;
    this.controls.minPolarAngle = 0.35; this.controls.maxPolarAngle = 1.2; this.controls.minZoom = 0.6; this.controls.maxZoom = 5;
    this.controls.addEventListener('start', () => { this.userMoved = true; });
    this.drift = false;
    this.director = new DirectorRig(this);
    canvas.addEventListener('click', (e) => this._click(e));
    this._resizeObs = new ResizeObserver(() => this.resize()); this._resizeObs.observe(canvas.parentElement);
    this.callout = null; this.selected = null;
    this._last = performance.now(); this._t0 = this._last;
    this.renderer.setAnimationLoop((t) => this._frame(t));
  }

  _tagGlow(root) { root.traverse((o) => { if (isGlow(o)) o.layers.enable(BLOOM_LAYER); }); }
  glowCount() { let n = 0, all = 0; this.root.traverse((o) => { if (o.material) { all++; if (bloomLayer.test(o.layers)) n++; } }); return { glow: n, all }; }
  _darken() {
    this._bg = this.scene.background; this.scene.background = null;
    this.scene.traverse((o) => {
      if (bloomLayer.test(o.layers)) return;
      if (o.isSprite || (o.material && (o.material.colorWrite === false || o.material.opacity === 0))) { if (o.visible) { o.visible = false; this._hidden.push(o); } return; }
      if (o.isMesh) { this._saved.set(o, o.material); o.material = DARK_MESH; }
      else if (o.isLine || o.isLineSegments) { this._saved.set(o, o.material); o.material = DARK_LINE; }
    });
  }
  _restore() {
    for (const [o, m] of this._saved) o.material = m; this._saved.clear();
    for (const o of this._hidden) o.visible = true; this._hidden.length = 0;
    this.scene.background = this._bg;
  }
  /** Test hook: the locked zone's label does not cover the hologram lock, and floor labels do not cover compass marks. */
  lockLabelClear(slot, detail = false) {
    const el = this.canvas.parentElement; const host = el.getBoundingClientRect(); const zo = this.zones.get(slot); if (!zo) return false;
    const box = new THREE.Box3().setFromObject(zo.holo); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) { const v = new THREE.Vector3(x, y, z).project(this.camera); const px = (v.x + 1) / 2 * el.clientWidth + host.left, py = (1 - v.y) / 2 * el.clientHeight + host.top; x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
    const r = zo.lab.getBoundingClientRect();
    const lockHit = zo.cage.visible && !(r.right <= x0 || r.left >= x1 || r.bottom <= y0 || r.top >= y1);
    const marks = (this.compassLabels || []).map((sp) => { const v = sp.position.clone(); sp.parent.localToWorld(v); v.project(this.camera); return { x: (v.x + 1) / 2 * el.clientWidth + host.left, y: (1 - v.y) / 2 * el.clientHeight + host.top }; });
    const floorHits = [...this.floorInfo.values()].filter((fi) => { const q = fi.label.getBoundingClientRect(); return marks.some((m) => m.x + 18 > q.left && m.x - 18 < q.right && m.y + 9 > q.top && m.y - 9 < q.bottom); }).map((fi) => fi.label.textContent);
    const labelHits = [...this.zones.values()].filter((o) => o !== zo).filter((o) => { const q = o.lab.getBoundingClientRect(); return !(q.right <= r.left || q.left >= r.right || q.bottom <= r.top || q.top >= r.bottom); }).map((o) => o.z.name);
    const ok = !lockHit && floorHits.length === 0 && labelHits.length === 0;
    return detail ? { ok, lock: [Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)], label: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], floorHits, labelHits } : ok;
  }

  /** Fraction of the scene (width, height) covered by the model's projected bounds. */
  modelFill() {
    const b = this.bounds; if (!b) return null; let x0 = 1, x1 = -1, y0 = 1, y1 = -1;
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) { const p = new THREE.Vector3(x, y, z).project(this.camera); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const el = this.canvas.parentElement; const k = el.clientWidth / Math.max(1, el.clientWidth - Math.min(this.insetLeft || 0, el.clientWidth * 0.45));
    return { w: +((x1 - x0) / 2 * k).toFixed(3), h: +((y1 - y0) / 2).toFixed(3), inset: this.insetLeft || 0 };
  }

  setDrift(on) { this.drift = !!on && !reduced; if (!this.drift) this._applyView(0); }

  // ------------------------------------------------------------ build
  load(manifest, states) {
    this.manifest = manifest;
    this.root.clear(); this.zones.clear(); this.anims = []; this.rings = []; this.callout = null; this.userMoved = false;
    this.shells = []; this.stairFeet = new Map(); this.topo = null; this.topoObjs = []; this.arch = { frames: 0, airframe: null };
    if (this.director) this.director.cancel();
    this.overlay.replaceChildren(); this.svg.replaceChildren();
    const floors = manifest.floors.slice().sort((a, b) => a.level - b.level);   // lowest first
    this.floorInfo = new Map();
    const bounds = new THREE.Box3();
    let prev = null;
    floors.forEach((f, rank) => {
      const zs = manifest.zones.filter((z) => z.floor === f.id);
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      zs.forEach((z) => { x0 = Math.min(x0, z.rect[0]); z0 = Math.min(z0, z.rect[1]); x1 = Math.max(x1, z.rect[0] + z.rect[2]); z1 = Math.max(z1, z.rect[1] + z.rect[3]); });
      if (!zs.length) { x0 = z0 = 0; x1 = z1 = 4; }
      const w = x1 - x0, d = z1 - z0, sw = w + 2 * PAD, sd = d + 2 * PAD;
      // compact architectural cascade: each upper floor sits higher, slightly right and deeper,
      // so the lower floor stays fully visible and clickable
      let off = new THREE.Vector3(-x0 + PAD, 0, -z0 + PAD);
      if (prev) off = new THREE.Vector3(prev.off.x + (prev.x0 - x0) + prev.sw * 0.22, rank * GAP, prev.off.z + (prev.z0 - z0) - sd * 0.86);
      const g = new THREE.Group(); g.position.copy(off); this.root.add(g);
      const slabMat = new THREE.MeshPhysicalMaterial({ color: C.slab, roughness: 0.62, metalness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.5 });
      const slab = new THREE.Mesh(new THREE.BoxGeometry(sw, SLAB_T, sd), slabMat);
      slab.position.set(x0 + w / 2, -SLAB_T / 2, z0 + d / 2); slab.userData.slab = f.id; g.add(slab);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(slab.geometry), new THREE.LineBasicMaterial({ color: hdr(0x8fa3b8, 0.9) }));
      edges.position.copy(slab.position); g.add(edges);
      const bevel = new THREE.Mesh(new THREE.BoxGeometry(sw - 0.35, 0.03, sd - 0.35), new THREE.MeshPhysicalMaterial({ color: 0x252d37, roughness: 0.45, metalness: 0.6 }));
      bevel.position.set(x0 + w / 2, 0.012, z0 + d / 2); g.add(bevel);
      g.updateMatrixWorld(true);
      const info = { group: g, rank, x0: x0 - PAD, z0: z0 - PAD, w: sw, d: sd, floor: f, off, sw, sd, zx0: x0, zz0: z0 };
      this.floorInfo.set(f.id, info);
      const bb = new THREE.Box3().setFromObject(slab); bb.max.y += WALL_H; bounds.union(bb);
      const lab = document.createElement('div'); lab.className = 'slabLabel';
      const m = f.level * 4; lab.textContent = `${f.name.toUpperCase()} · ${m < 0 ? '-' : ''}${String(Math.abs(m)).padStart(2, '0')}m`;
      this.overlay.appendChild(lab); info.label = lab;
      if (manifest.site_id === 'a320-mro-12' && rank === floors.length - 1) {
        this._airframeOutline(g);
        const af = ARCH.buildA320(9); g.add(af.group); this.arch.airframe = af; this.arch.frames = af.frames.length;
      } else if (manifest.site_id !== 'a320-mro-12') {
        const sh = ARCH.buildShell(info); g.add(sh.group); this.shells.push(sh);
      }
      if (prev) this._shaftAxes(prev, info);
      prev = { off, sw, sd, x0, z0, info };
    });
    this.bounds = bounds;
    manifest.zones.forEach((z) => this._buildZone(z, states[z.slot]));
    this._buildCompass();
    this._tagGlow(this.root);
    this.setCutaway(this.cutaway ?? 1);
    this._fit(true);
  }

  _shaftAxes(lo, hi) {
    // vertical dashed laser axes where the two slab footprints overlap (stair / lift shafts)
    const a = new THREE.Box2(new THREE.Vector2(lo.off.x + lo.x0 - PAD, lo.off.z + lo.z0 - PAD), new THREE.Vector2(lo.off.x + lo.x0 - PAD + lo.sw, lo.off.z + lo.z0 - PAD + lo.sd));
    const b = new THREE.Box2(new THREE.Vector2(hi.off.x + hi.zx0 - PAD, hi.off.z + hi.zz0 - PAD), new THREE.Vector2(hi.off.x + hi.zx0 - PAD + hi.sw, hi.off.z + hi.zz0 - PAD + hi.sd));
    const o = a.clone().intersect(b); if (o.isEmpty()) return;
    const z = (o.min.y + o.max.y) / 2;
    const xs = o.min.x + (o.max.x - o.min.x) * 0.15, xl = o.max.x - (o.max.x - o.min.x) * 0.15;
    // stair + lift live in the service band along the back edge of the lower slab (outside every zone rect)
    const zb = lo.off.z + lo.z0 - PAD / 2;
    const sx = o.min.x + 0.5, lx = Math.min(o.max.x - 0.9, sx + 4.48 + 1.3);
    const st = ARCH.buildStairLift(sx, lx, zb, lo.off.y + 0.02, hi.off.y - SLAB_T);
    this.root.add(st.group);
    this.stairFeet.set(lo.info.floor.id, st.footA); this.stairFeet.set(hi.floor.id, st.footB);
    for (const x of [xs, xl]) {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, lo.off.y + 0.05, z), new THREE.Vector3(x, hi.off.y - SLAB_T, z)]);
      const line = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: hdr(0x7fd8ff, 1.4), dashSize: 0.28, gapSize: 0.22, transparent: true, opacity: 0.75 }));
      line.computeLineDistances(); this.root.add(line);
      for (const y of [lo.off.y + 0.06, hi.off.y - SLAB_T - 0.02]) {
        const dot = new THREE.Mesh(new THREE.CircleGeometry(0.16, 20), new THREE.MeshBasicMaterial({ color: hdr(0x7fd8ff, 1.6) }));
        dot.rotation.x = -Math.PI / 2; dot.position.set(x, y, z); this.root.add(dot);
      }
    }
  }

  _buildCompass() {
    const b = this.bounds; const c = b.getCenter(new THREE.Vector3()); const s = b.getSize(new THREE.Vector3());
    const R = Math.max(s.x, s.z) * 0.66, y = b.min.y - 0.4;
    const pts = [];
    for (let a = 0; a < 360; a++) {
      const len = a % 30 === 0 ? 1.5 : a % 10 === 0 ? 0.85 : 0.35; const r = (a * Math.PI) / 180;
      pts.push(c.x + R * Math.sin(r), y, c.z - R * Math.cos(r), c.x + (R + len) * Math.sin(r), y, c.z - (R + len) * Math.cos(r));
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const ring = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x9fb0c2, transparent: true, opacity: 0.32 }));
    this.root.add(ring);
    const circle = new THREE.Mesh(new THREE.RingGeometry(R - 0.03, R, 180), new THREE.MeshBasicMaterial({ color: 0x9fb0c2, transparent: true, opacity: 0.22, side: THREE.DoubleSide }));
    circle.rotation.x = -Math.PI / 2; circle.position.set(c.x, y, c.z); this.root.add(circle);
    this.compassLabels = [];
    for (const [a, t] of [[0, '000'], [90, '090'], [180, '180'], [270, '270']]) {
      const sp = textSprite(t); const r = (a * Math.PI) / 180; sp.position.set(c.x + (R + 3.0) * Math.sin(r), y, c.z - (R + 3.0) * Math.cos(r)); this.root.add(sp);
      this.compassLabels.push(sp);
    }
  }

  _airframeOutline(g) {
    const pts = [[9, -0.9], [10.6, 0.5], [11.3, 3], [11.4, 7.1], [18.7, 9.5], [18.7, 11.3], [11.4, 11.7], [11.3, 15], [14.6, 17.5], [14.6, 18.9], [11, 18.7], [9.7, 19.8], [8.3, 19.8], [7, 18.7], [3.4, 18.9], [3.4, 17.5], [6.7, 15], [6.6, 11.7], [-0.7, 11.3], [-0.7, 9.5], [6.6, 7.1], [6.7, 3], [7.4, 0.5], [9, -0.9]];
    const geo = new THREE.BufferGeometry().setFromPoints(pts.map(([x, z]) => new THREE.Vector3(x, 0.05, z)));
    g.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x7f8fa0, transparent: true, opacity: 0.6 })));   // volumetric airframe carries the shape now
  }

  _buildZone(z, st) {
    const fi = this.floorInfo.get(z.floor);
    const [x, zz, w, d] = z.rect; const inset = 0.18;
    const g = new THREE.Group(); g.position.set(x + inset, 0.03, zz + inset); fi.group.add(g);
    const W = w - 2 * inset, D = d - 2 * inset;
    const loop = (y) => [new THREE.Vector3(0, y, 0), new THREE.Vector3(W, y, 0), new THREE.Vector3(W, y, D), new THREE.Vector3(0, y, D), new THREE.Vector3(0, y, 0)];
    // ghost blueprint
    const ghost = new THREE.Line(new THREE.BufferGeometry().setFromPoints(loop(0.03)), new THREE.LineDashedMaterial({ color: 0x7d8da0, dashSize: 0.35, gapSize: 0.25, transparent: true, opacity: 0.8 }));
    ghost.computeLineDistances(); g.add(ghost);
    const trace = new THREE.Mesh(new THREE.BoxGeometry(W, GHOST_H, D), new THREE.MeshStandardMaterial({ color: 0x2a3440, transparent: true, opacity: 0.35 }));
    trace.position.set(W / 2, GHOST_H / 2, D / 2); g.add(trace);
    // frosted internal-lit crystal walls (base anchored at y=0, scaled in y)
    const walls = new THREE.Group(); g.add(walls);
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x18a87c, emissive: C.green, emissiveIntensity: 0.55, roughness: 0.16, metalness: 0.08, transmission: 0.45, thickness: 0.5, clearcoat: 1.0, ior: 1.45, transparent: true, opacity: 0.82, side: THREE.DoubleSide });
    const rim = new THREE.LineBasicMaterial({ color: hdr(0x9fffe0, 1.6) });
    const T = 0.12;
    [[W, T, W / 2, T / 2], [W, T, W / 2, D - T / 2], [T, D, T / 2, D / 2], [T, D, W - T / 2, D / 2]].forEach(([sx, sz, px, pz]) => {
      const geo = new THREE.BoxGeometry(sx, WALL_H, sz); geo.translate(0, WALL_H / 2, 0);
      const m = new THREE.Mesh(geo, glass); m.position.set(px, 0, pz); walls.add(m);
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), rim); e.position.copy(m.position); walls.add(e);
    });
    // thin cross-shaped internal glass partition at half height
    const partMat = new THREE.MeshPhysicalMaterial({ color: 0x1fbf8f, emissive: C.green, emissiveIntensity: 0.35, roughness: 0.2, transmission: 0.5, thickness: 0.2, transparent: true, opacity: 0.55, side: THREE.DoubleSide });
    for (const [sx, sz] of [[W * 0.9, 0.05], [0.05, D * 0.9]]) {
      const geo = new THREE.BoxGeometry(sx, WALL_H * 0.5, sz); geo.translate(W / 2, WALL_H * 0.25, D / 2);
      walls.add(new THREE.Mesh(geo, partMat));
    }
    // top bevel ribs (bloom source)
    const topGeo = new THREE.BufferGeometry().setFromPoints(loop(WALL_H));
    walls.add(new THREE.Line(topGeo, new THREE.LineBasicMaterial({ color: hdr(0xc8fff0, 2.2) })));
    // glowing floor core + internal point light
    const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialSprite('52,230,163', 0.9), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    core.scale.set(W * 1.1, W * 1.1, 1); core.position.set(W / 2, 0.25, D / 2);
    const coreFloor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({ color: hdr(C.green, 0.55), transparent: true, opacity: 0.38, depthWrite: false, blending: THREE.AdditiveBlending }));
    coreFloor.rotation.x = -Math.PI / 2; coreFloor.position.set(W / 2, 0.05, D / 2);
    const light = new THREE.PointLight(0x5fffd2, 2.2, 9); light.position.set(W / 2, WALL_H * 0.45, D / 2);
    const glow = new THREE.Group(); glow.add(core, coreFloor, light); g.add(glow);
    // white laser scanner frame (rides the growing / falling wall front)
    const scan = new THREE.Line(new THREE.BufferGeometry().setFromPoints(loop(0)), new THREE.LineBasicMaterial({ color: hdr(0xffffff, 2.6) }));
    scan.visible = false; g.add(scan);
    // UNCONFIRMED · LOCKED: double-contour amber cage + corner posts + rings + hologram lock
    const cage = new THREE.Group(); g.add(cage);
    const cageMat = new THREE.LineBasicMaterial({ color: hdr(C.amber, 1.25) });
    for (const ins of [0, 0.22]) {
      const box = new THREE.BoxGeometry(W - 2 * ins, CAGE_H - ins * 0.6, D - 2 * ins); box.translate(W / 2, (CAGE_H - ins * 0.6) / 2, D / 2);
      cage.add(new THREE.LineSegments(new THREE.EdgesGeometry(box), ins ? new THREE.LineBasicMaterial({ color: hdr(C.amber, 0.7), transparent: true, opacity: 0.8 }) : cageMat));
    }
    const gridPts = []; const nx = Math.max(2, Math.round(W / 0.55)), nz = Math.max(2, Math.round(D / 0.55));
    for (let i = 1; i < nx; i++) { const px = (W * i) / nx; gridPts.push(px, 0, 0, px, CAGE_H, 0, px, 0, D, px, CAGE_H, D, px, CAGE_H, 0, px, CAGE_H, D); }
    for (let i = 1; i < nz; i++) { const pz = (D * i) / nz; gridPts.push(0, 0, pz, 0, CAGE_H, pz, W, 0, pz, W, CAGE_H, pz, 0, CAGE_H, pz, W, CAGE_H, pz); }
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(gridPts, 3));
    cage.add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: C.amber, transparent: true, opacity: 0.45 })));
    const postMat = new THREE.MeshBasicMaterial({ color: hdr(C.amber, 2.0) });
    for (const [px, pz] of [[0, 0], [W, 0], [0, D], [W, D]]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.1, CAGE_H + 0.1, 0.1), postMat); p.position.set(px, (CAGE_H + 0.1) / 2, pz); cage.add(p); }
    const amberFill = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({ color: C.amber, transparent: true, opacity: 0.09, depthWrite: false }));
    amberFill.rotation.x = -Math.PI / 2; amberFill.position.set(W / 2, 0.05, D / 2); cage.add(amberFill);
    const holo = new THREE.Group(); holo.position.set(W / 2, CAGE_H + 1.05, D / 2); cage.add(holo);
    const holoMat = new THREE.MeshBasicMaterial({ color: hdr(C.amber, 1.9), transparent: true, opacity: 0.9, depthWrite: false });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 0.18), new THREE.MeshBasicMaterial({ color: hdr(C.amber, 0.9), transparent: true, opacity: 0.45, depthWrite: false }));
    holo.add(body); holo.add(new THREE.LineSegments(new THREE.EdgesGeometry(body.geometry), new THREE.LineBasicMaterial({ color: hdr(C.amber, 2.2) })));
    const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.06, 10, 28, Math.PI), holoMat); shackle.position.y = 0.35; holo.add(shackle);
    for (const sx of [-0.3, 0.3]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.2, 0.11), holoMat); leg.position.set(sx, 0.32, 0); holo.add(leg); }
    const keyhole = new THREE.Mesh(new THREE.CircleGeometry(0.09, 16), new THREE.MeshBasicMaterial({ color: 0x1a0f02 })); keyhole.position.z = 0.1; holo.add(keyhole);
    const ringsStatic = new THREE.Group(); ringsStatic.position.set(W / 2, 0.08, D / 2); g.add(ringsStatic);
    const R = Math.max(W, D) * 0.5;
    [0.75, 1.05, 1.35].forEach((k, i) => {
      const ring = new THREE.Mesh(new THREE.RingGeometry(R * k - 0.08, R * k, 72), new THREE.MeshBasicMaterial({ color: hdr(C.amber, 1.3), transparent: true, opacity: 0.7 - i * 0.18, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
      ring.rotation.x = -Math.PI / 2; ring.userData.base = 0.7 - i * 0.18; ring.userData.k = i; ringsStatic.add(ring);
    });
    const outline = new THREE.Line(new THREE.BufferGeometry().setFromPoints(loop(0.07)), new THREE.LineBasicMaterial({ color: hdr(C.amber, 1.2) }));
    g.add(outline);
    // PERSON_INSIDE (Round 10): pulsing ruby rescue beacon — translucent mid-height volume, ruby contour,
    // vertical beacon column and concentric rescue rings (animated in the render loop)
    const rescue = new THREE.Group(); rescue.visible = false; g.add(rescue);
    const vol = new THREE.Mesh(new THREE.BoxGeometry(W - 0.12, RESCUE_H, D - 0.12), new THREE.MeshBasicMaterial({ color: hdr(C.ruby, 0.9), transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending }));
    vol.position.set(W / 2, RESCUE_H / 2, D / 2); rescue.add(vol);
    const volEdge = new THREE.LineSegments(new THREE.EdgesGeometry(vol.geometry), new THREE.LineBasicMaterial({ color: hdr(C.ruby, 2.1) }));
    volEdge.position.copy(vol.position); rescue.add(volEdge);
    const rubyFloor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({ color: hdr(C.ruby, 0.8), transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending }));
    rubyFloor.rotation.x = -Math.PI / 2; rubyFloor.position.set(W / 2, 0.06, D / 2); rescue.add(rubyFloor);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, RESCUE_H + 1.6, 12), new THREE.MeshBasicMaterial({ color: hdr(C.ruby, 2.4), transparent: true, opacity: 0.85, depthWrite: false }));
    column.position.set(W / 2, (RESCUE_H + 1.6) / 2, D / 2); rescue.add(column);
    const beacon = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialSprite('255,77,109', 1), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    beacon.scale.set(1.6, 1.6, 1); beacon.position.set(W / 2, RESCUE_H + 1.7, D / 2); rescue.add(beacon);
    const rescueRings = new THREE.Group(); rescueRings.position.set(W / 2, 0.1, D / 2); rescue.add(rescueRings);
    [0.55, 0.85, 1.15, 1.45].forEach((k, i) => {
      const ring = new THREE.Mesh(new THREE.RingGeometry(R * k - 0.09, R * k, 72), new THREE.MeshBasicMaterial({ color: hdr(C.ruby, 1.6), transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
      ring.rotation.x = -Math.PI / 2; ring.userData.k = i; rescueRings.add(ring);
    });
    const rescueLight = new THREE.PointLight(0xff4d6d, 2.4, 10); rescueLight.position.set(W / 2, RESCUE_H, D / 2); rescue.add(rescueLight);
    rescue.userData = { vol, beacon, rings: rescueRings, light: rescueLight };
    const hit = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }));
    hit.rotation.x = -Math.PI / 2; hit.position.set(W / 2, 0.1, D / 2); hit.userData.slot = z.slot; g.add(hit);
    const lab = document.createElement('button'); lab.className = 'zlabel'; lab.type = 'button'; lab.setAttribute('aria-label', z.name);
    lab.addEventListener('click', () => this.onZoneClick && this.onZoneClick(z.slot)); this.overlay.appendChild(lab);
    const zo = { z, g, W, D, ghost, trace, walls, glow, light, scan, cage, holo, outline, ringsStatic, rescue, hit, lab, h: GHOST_H, st: { ...st } };
    zo.kind = ARCH.zoneKind(z, this.manifest.site_id);
    if (zo.kind === 'nacelle') { zo.nacelle = ARCH.buildNacelle(W, D); g.add(zo.nacelle.group); }
    else if (zo.kind === 'transformer') { zo.machine = ARCH.buildTransformer(W, D); g.add(zo.machine.group); }
    else if (zo.kind === 'turbine' || zo.kind === 'generator') { zo.machine = ARCH.buildTurbine(W, D, zo.kind); g.add(zo.machine.group); }
    else if (zo.kind === 'switchgear') { zo.machine = ARCH.buildSwitchgear(W, D); g.add(zo.machine.group); }
    else if (zo.kind !== 'aircraft') {
      const inter = ARCH.buildInterior(zo.kind, W, D, WALL_H); zo.interior = inter.solid; g.add(inter.solid); glow.add(inter.accents);
    }
    if (zo.kind !== 'nacelle' && zo.kind !== 'aircraft') { zo.door = ARCH.buildDoor(W, D); g.add(zo.door.group); zo.parapet = ARCH.buildParapet(W, D); g.add(zo.parapet); }
    this.zones.set(z.slot, zo);
    this._setHeight(zo, st.inspection_status === 'REPORTED_CLEAR' ? WALL_H : GHOST_H);
    this._applyStyle(zo, st);
  }

  // ------------------------------------------------------------ states
  _setHeight(zo, h) {
    zo.h = h;
    zo.walls.scale.y = Math.max(h, 0.001) / WALL_H;
    zo.walls.visible = h > GHOST_H + 1e-4 || zo.st.inspection_status === 'REPORTED_CLEAR';
    const k = Math.min(1, Math.max(0, (h - GHOST_H) / (WALL_H - GHOST_H)));
    zo.glow.visible = k > 0.02; zo.light.intensity = 2.2 * k;
  }

  _applyStyle(zo, st) {
    zo.st = { ...st };
    const clear = st.inspection_status === 'REPORTED_CLEAR', locked = st.door_access === 'LOCKED', unconf = st.inspection_status === 'UNCONFIRMED';
    const person = st.inspection_status === 'PERSON_INSIDE';
    zo.ghost.visible = st.inspection_status === 'NO_REPORT';
    zo.trace.visible = !clear && !person; zo.cage.visible = locked && !person; zo.ringsStatic.visible = locked && !person; zo.outline.visible = unconf && !locked;
    zo.rescue.visible = person;
    zo.walls.visible = clear || zo.h > GHOST_H + 1e-4;
    let tag = 'UNCHECKED', cls = '';
    if (clear) { tag = st.door_access === 'ACCESSIBLE' ? '✓ CHECKED & CLEAR · DOOR OPEN' : '✓ CHECKED & CLEAR'; cls = 'clear'; }
    else if (unconf) { tag = locked ? '🔒 LOCKED · NOT ENTERED' : st.door_access === 'ACCESSIBLE' ? 'UNCONFIRMED · DOOR OPEN' : 'UNCONFIRMED'; cls = 'amber'; }
    else if (person) { tag = '🚨 PERSON INSIDE · RESCUE' + (locked ? ' · DOOR LOCKED' : st.door_access === 'ACCESSIBLE' ? ' · DOOR OPEN' : ''); cls = 'rescue'; }
    if (this.calm) {               // v4.2 calm console: plain words, no pictograms
      if (person) tag = 'PERSON INSIDE' + (locked ? ' · DOOR LOCKED' : '');
      else if (locked) tag = 'BLOCKED · NO PASSAGE';
      else if (clear) tag = st.door_access === 'ACCESSIBLE' ? 'CHECKED · CLEAR · DOOR OPEN' : 'CHECKED · CLEAR';
      const pv = this.protocol; const sl = zo.z.slot;
      if (pv && !person && !locked && (pv.blocked || []).includes(sl)) { tag = `BLOCKED · ${pv.label.toUpperCase()} PROTOCOL`; cls = 'proto'; }
      else if (pv && !clear && !person && (pv.priority || []).includes(sl)) { tag += ' · SWEEP FIRST'; if (!cls) cls = 'prio'; }
      else if (pv && (pv.caution || []).includes(sl)) { tag += ' · CAUTION'; if (!cls) cls = 'caution'; }
    }
    zo.lab.className = 'zlabel ' + cls + (this.selected === zo.z.slot ? ' sel' : '') + (zo.lab.dataset.tier ? ' ' + zo.lab.dataset.tier : '');
    zo.lab.replaceChildren(); zo.lab.append(document.createTextNode(zo.z.name));
    const sm = document.createElement('small'); sm.textContent = tag; zo.lab.append(sm);
    zo.lab.setAttribute('aria-label', `${zo.z.name}: ${tag}`);
    if (zo.door) {
      zo.door.pivot.rotation.y = st.door_access === 'ACCESSIBLE' ? -65 * Math.PI / 180 : 0;   // ajar 65° / closed in frame
      zo.door.bolt.visible = locked;
    }
    if (zo.interior && locked && !zo.xray) { zo.xray = ARCH.buildXray(zo.interior); zo.g.add(zo.xray); }
    this._applyDetail(zo);
    if (zo.nacelle) {
      zo.nacelle.gridMat.color.copy(locked ? ARCH.hdr(0xffb44b, 1.5) : clear ? ARCH.hdr(0x5fffd2, 1.25) : new THREE.Color(0x9aa6b2));
      zo.nacelle.gridMat.opacity = locked || clear ? 0.95 : 0.55;
      for (const l of zo.nacelle.latches) l.material.color.copy(locked ? ARCH.hdr(0xffb44b, 2.2) : new THREE.Color(0x5b6570));
      zo.spin = clear;
    }
    this._retag(zo.g);
  }

  /** Overview (zoom < 2) shows a clean architectural model; furniture, door frames and machines appear only in macro. */
  _applyDetail(zo) {
    const d = !!this.detail, locked = zo.st.door_access === 'LOCKED';
    if (zo.interior) zo.interior.visible = d && !locked;
    if (zo.xray) zo.xray.visible = d && locked;
    if (zo.door) zo.door.group.visible = d;
    if (zo.machine) zo.machine.group.visible = d;
  }
  detailState() { const zs = [...this.zones.values()]; return { detail: !!this.detail, interiorsShown: zs.filter((z) => z.interior && z.interior.visible).length, doorsShown: zs.filter((z) => z.door && z.door.group.visible).length, parapets: zs.filter((z) => z.parapet).length, machinesShown: zs.filter((z) => z.machine && z.machine.group.visible).length }; }
  setInsetLeft(px) { px = Math.max(0, Math.round(px || 0)); if (px === this.insetLeft) return; this.insetLeft = px; this._calloutDir = null; for (const zo of this.zones.values()) zo._lpos = null; this._fit(false); }

  _retag(root) { root.traverse((o) => { if (!o.material) return; if (isGlow(o)) o.layers.enable(BLOOM_LAYER); else o.layers.disable(BLOOM_LAYER); }); }

  // ------------------------------------------------------------ cutaway / topology / director
  /** Facade cutaway depth: 1 = camera-facing walls removed, 0.55 = cut to 45 % height, 0 = closed shell. */
  setCutaway(depth) {
    this.cutaway = depth;
    for (const sh of this.shells || []) for (const w of sh.front) { w.visible = depth < 0.99; w.scale.y = depth > 0.01 ? 1 - depth : 1; }
    return depth;
  }

  setTopology(topo) {
    for (const o of this.topoObjs || []) { o.parent && o.parent.remove(o); o.geometry && o.geometry.dispose(); }
    this.topoObjs = []; this.topo = topo || null; this.particles = [];
    if (!topo || !this.zones.size) return;
    const center = (slot, y = 0.35) => { const zo = this.zones.get(slot); const v = new THREE.Vector3(zo.W / 2, y, zo.D / 2); zo.g.localToWorld(v); return v; };
    // a) amber micro-particle vortex drifting from an unreported neighbour into the open confirmed room
    for (const d of topo.diffusion || []) {
      if (!this.zones.has(d.from) || !this.zones.has(d.to)) continue;
      const a = center(d.from, 0.5), b = center(d.to, 0.5); const n = 110; const pos = new Float32Array(n * 3);
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: ARCH.hdr(0xffc46b, 1.8), size: 2.6, sizeAttenuation: false, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
      pts.layers.enable(BLOOM_LAYER); pts.visible = !!this.topoVisible; this.root.add(pts); this.topoObjs.push(pts);
      const seeds = Array.from({ length: n }, (_, i) => [Math.random(), Math.random() * Math.PI * 2, 0.25 + Math.random() * 0.6]);
      this.particles.push({ pts, a, b, seeds });
    }
    // b) glowing teal optimal next-sweep path from the stair foot to the recommended zone
    const nxt = topo.next_optimal_slot;
    if (nxt != null && this.zones.has(nxt)) {
      const floor = this.zones.get(nxt).z.floor; const pts = [];
      const foot = this.stairFeet && this.stairFeet.get(floor); if (foot) pts.push(foot.clone().setY(foot.y + 0.12));
      for (const s of topo.route || [nxt]) if (this.zones.has(s) && this.zones.get(s).z.floor === floor) pts.push(center(s, 0.14));
      if (pts.length < 2) pts.unshift(center(nxt, 0.14).add(new THREE.Vector3(0, 0, this.zones.get(nxt).D * 0.9)));
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 0.032, 8), new THREE.MeshBasicMaterial({ color: ARCH.hdr(0x5fffd2, 1.25) }));
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.36, 14), new THREE.MeshBasicMaterial({ color: ARCH.hdr(0x5fffd2, 1.5) }));
      const end = pts[pts.length - 1], dirv = end.clone().sub(curve.getPoint(0.95)).normalize();
      tip.position.copy(end); tip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirv);
      for (const o of [tube, tip]) { o.layers.enable(BLOOM_LAYER); o.visible = !!this.topoVisible; this.root.add(o); this.topoObjs.push(o); }
      this.routeLen = pts.length;
    }
  }

  /** Round 11 · glowing emerald escape ribbon through room centres to the exit (always visible, not a tech-HUD layer). */
  setEscapeRoute(slots, { blocked = [] } = {}) {
    const prevKey = this.escape ? this.escape.key : null;
    for (const o of (this.escape && this.escape.objs) || []) { o.parent && o.parent.remove(o); o.geometry && o.geometry.dispose(); }
    const key = (slots || []).join('>');
    this.escape = { key, objs: [], dots: [], curve: null, route: (slots || []).slice(), flashT: prevKey !== null && prevKey !== key ? 0 : -1 };
    if (!slots || slots.length < 1 || !this.zones.size || !slots.every((s) => this.zones.has(s))) return this.escape.route;
    const center = (slot, y) => { const zo = this.zones.get(slot); const v = new THREE.Vector3(zo.W / 2, y, zo.D / 2); zo.g.localToWorld(v); return v; };
    const pts = slots.map((s) => center(s, 0.42));
    if (pts.length === 1) pts.push(pts[0].clone().add(new THREE.Vector3(0, 0, -1.2)));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.3);
    const mat = new THREE.MeshBasicMaterial({ color: ARCH.hdr(0x34e6a3, 1.7), transparent: true, opacity: 0.95 });
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 96, 0.11, 10), mat);
    const halo = new THREE.Mesh(new THREE.TubeGeometry(curve, 96, 0.3, 10), new THREE.MeshBasicMaterial({ color: ARCH.hdr(0x34e6a3, 0.6), transparent: true, opacity: 0.18, depthWrite: false, blending: THREE.AdditiveBlending }));
    const end = pts[pts.length - 1], dirv = end.clone().sub(curve.getPoint(0.93)).normalize();
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.9, 18), new THREE.MeshBasicMaterial({ color: ARCH.hdr(0x5fffd2, 2.2) }));
    tip.position.copy(end); tip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirv);
    const exitRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.15, 48), new THREE.MeshBasicMaterial({ color: ARCH.hdr(0x34e6a3, 2.0), transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
    exitRing.rotation.x = -Math.PI / 2; exitRing.position.copy(end).setY(0.12);
    const objs = [tube, halo, tip, exitRing];
    for (let i = 0; i < 7; i++) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), new THREE.MeshBasicMaterial({ color: ARCH.hdr(0xe9fff6, 2.6) }));
      dot.userData.phase = i / 7; this.escape.dots.push(dot); objs.push(dot);
    }
    for (const o of objs) { o.layers.enable(BLOOM_LAYER); this.root.add(o); this.escape.objs.push(o); }
    this.escape.curve = curve; this.escape.mat = mat;
    return this.escape.route;
  }
  /** v4.2 · protocol layer: priority / caution rings and protocol-blocked labels (policy, not a reported state). */
  setProtocol(view, calm) {
    this.calm = !!calm; this.protocol = view || null;
    for (const o of this.protoObjs || []) { o.parent && o.parent.remove(o); o.geometry && o.geometry.dispose(); }
    this.protoObjs = [];
    if (view) {
      const ring = (slot, color, dashed, kind) => {
        const zo = this.zones.get(slot); if (!zo) return;
        for (const ins of [0.12, 0.32]) {            // double outline: visible but quiet
          const pts = [[0, 0], [zo.W, 0], [zo.W, zo.D], [0, zo.D], [0, 0]].map(([x, z]) => new THREE.Vector3(x + ins * Math.sign(zo.W / 2 - x), 0.09, z + ins * Math.sign(zo.D / 2 - z)));
          const geo = new THREE.BufferGeometry().setFromPoints(pts);
          const line = dashed ? new THREE.Line(geo, new THREE.LineDashedMaterial({ color: ARCH.hdr(color, 1.4), dashSize: 0.45, gapSize: 0.3, transparent: true, opacity: ins > 0.2 ? 0.55 : 1 }))
            : new THREE.Line(geo, new THREE.LineBasicMaterial({ color: ARCH.hdr(color, 1.4), transparent: true, opacity: ins > 0.2 ? 0.55 : 1 }));
          if (dashed) line.computeLineDistances();
          line.userData.protocolRing = { slot, kind }; zo.g.add(line); this.protoObjs.push(line);
        }
      };
      for (const s of view.priority || []) ring(s, 0xe9f4ff, false, 'priority');
      for (const s of view.caution || []) ring(s, 0xffb44b, true, 'caution');
      for (const s of view.blocked || []) ring(s, 0xff5a6a, true, 'blocked');
    }
    for (const zo of this.zones.values()) this._applyStyle(zo, zo.st);
    return this.protocolState();
  }
  protocolState() { const seen = new Set(); return { protocol: this.protocol && this.protocol.protocol, rings: (this.protoObjs || []).map((o) => o.userData.protocolRing).filter((r) => { const k = r.kind + r.slot; if (seen.has(k)) return false; seen.add(k); return true; }),
    labels: [...this.zones.values()].filter((zo) => /PROTOCOL|SWEEP FIRST|CAUTION/.test(zo.lab.textContent)).map((zo) => zo.lab.textContent) }; }
  escapeState() { const e = this.escape; return e ? { route: e.route.slice(), objs: e.objs.length, dots: e.dots.length, flashing: e.flashT >= 0 } : null; }

  setTopologyVisible(on) { this.topoVisible = !!on; for (const o of this.topoObjs || []) o.visible = this.topoVisible; }
  topologyStats() { return { particles: (this.particles || []).reduce((n, p) => n + p.seeds.length, 0), routeObjs: (this.topoObjs || []).length, next: this.topo ? this.topo.next_optimal_slot : null }; }

  archStats() {
    const kinds = {}; let doors = 0, interiorMeshes = 0; for (const zo of this.zones.values()) { kinds[zo.kind] = (kinds[zo.kind] || 0) + 1; if (zo.door) doors++; if (zo.interior) zo.interior.traverse((o) => { if (o.isMesh) interiorMeshes++; }); }
    const nac = [...this.zones.values()].filter((z) => z.nacelle).map((z) => ({ slot: z.z.slot, blades: z.nacelle.fan.children.length - 1, latches: z.nacelle.latches.length, spin: !!z.spin, lit: z.nacelle.latches[0].material.color.r > 1 }));
    const bushings = [...this.zones.values()].reduce((n, z) => n + (z.machine && z.machine.bushings ? z.machine.bushings.length : 0), 0);
    return { kinds, doors, interiorMeshes, shells: (this.shells || []).length, frames: this.arch.frames, lidar: !!(this.arch.airframe && this.arch.airframe.lidar), nacelles: nac, bushings, cutaway: this.cutaway };
  }
  doorState(slot) { const zo = this.zones.get(slot); if (!zo || !zo.door) return null; const locked = zo.st.door_access === 'LOCKED'; return { angleDeg: Math.round(-zo.door.pivot.rotation.y * 180 / Math.PI), bolt: zo.door.bolt.visible, xray: !!zo.xray && locked, interior: !locked, detailShown: !!this.detail }; }
  fanAngle(slot) { const zo = this.zones.get(slot); return zo && zo.nacelle ? zo.nacelle.fan.rotation.z : null; }

  // world point the camera should frame for a set of zones
  _focusPoint(slots) {
    const v = new THREE.Vector3(); let n = 0;
    for (const s of slots) { const zo = this.zones.get(s); if (!zo) continue; const p = new THREE.Vector3(zo.W / 2, 1.0, zo.D / 2); zo.g.localToWorld(p); v.add(p); n++; }
    return n ? v.multiplyScalar(1 / n) : (this.center ? this.center.clone() : new THREE.Vector3());
  }
  focusZone(slots, zoom = 3.6, dur = 900, opts = {}) { const arr = Array.isArray(slots) ? slots : [slots]; this.focusSlot = arr[arr.length - 1]; return this.director.go(this._focusPoint(arr), zoom, dur, opts); }
  resetView(dur = 900) { this.focusSlot = null; return this.director.home(dur); }

  applyFrame(frame, { animate = true } = {}) {
    const promises = [];
    for (const zs of frame.zones) {
      const zo = this.zones.get(zs.slot); if (!zo) continue;
      const before = zo.st; const after = { inspection_status: zs.inspection_status, door_access: zs.door_access };
      if (before.inspection_status === after.inspection_status && before.door_access === after.door_access) continue;
      const toH = after.inspection_status === 'REPORTED_CLEAR' ? WALL_H : GHOST_H; const fromH = zo.h;
      if (!animate || reduced || fromH === toH) {
        this._setHeight(zo, toH); this._applyStyle(zo, after);
        if (before.inspection_status === 'REPORTED_CLEAR' && after.door_access === 'LOCKED') this._shock(zo);
        continue;
      }
      const growing = toH > fromH;
      if (growing) this._applyStyle(zo, after); else zo.walls.visible = true;
      zo.scan.visible = true;
      promises.push(new Promise((res) => this.anims.push({ zo, fromH, toH, t: 0, dur: growing ? 800 : 760, done: () => {
        this._setHeight(zo, toH); zo.scan.visible = false;
        if (!growing) { this._applyStyle(zo, after); if (after.door_access === 'LOCKED') this._shock(zo); }
        res();
      } })));
    }
    return Promise.all(promises);
  }

  setAll(states) { for (const [slot, zo] of this.zones) { const st = states[slot]; this._setHeight(zo, st.inspection_status === 'REPORTED_CLEAR' ? WALL_H : GHOST_H); this._applyStyle(zo, st); } }

  _shock(zo) {
    if (this.director) this.director.shake(0.55);
    const R = Math.max(zo.W, zo.D) * 0.5;
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(R - 0.1, R, 64), new THREE.MeshBasicMaterial({ color: hdr(C.amber, 1.6), transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
      ring.rotation.x = -Math.PI / 2; ring.position.set(zo.W / 2, 0.09, zo.D / 2); zo.g.add(ring); this._tagGlow(ring);
      this.rings.push({ ring, t: -i * 260, dur: 1500 });
    }
  }

  setCallout(slot, html) { this.callout = slot == null ? null : { slot, html }; if (slot == null) this.svg.replaceChildren(); }
  select(slot) { this.selected = slot; for (const zo of this.zones.values()) this._applyStyle(zo, zo.st); }
  rescueState(slot) { const zo = this.zones.get(slot); return zo ? { visible: zo.rescue.visible, rings: zo.rescue.userData.rings.children.length, tag: zo.lab.textContent } : null; }
  attention(slots, ms = 6000) { const set = new Set(slots || []); for (const [slot, zo] of this.zones) { if (zo.lab) zo.lab.dataset.attn = set.has(slot) ? '1' : ''; } clearTimeout(this._attnT); if (set.size) this._attnT = setTimeout(() => this.attention([]), ms); return set.size; }
  zoneHeight(slot) { return this.zones.get(slot)?.h; }
  zoneScreen(slot) { const zo = this.zones.get(slot); return zo ? this._project(zo, 0) : null; }
  lockVisible(slot) { const zo = this.zones.get(slot); return !!(zo && zo.cage.visible && zo.holo.visible); }
  pipeline() { return { toneMapping: this.renderer.toneMapping === THREE.ACESFilmicToneMapping, bloom: this.bloomComposer.passes.some((p) => p instanceof UnrealBloomPass), selectiveBloom: this.composer.passes.includes(this.mixPass) && this.glowCount().glow > 0 && this.glowCount().glow < this.glowCount().all, environment: !!this.scene.environment, controls: !!this.controls, physicalGlass: [...this.zones.values()][0]?.walls.children[0].material.isMeshPhysicalMaterial === true }; }
  zoneWallBounds(slot) {
    const zo = this.zones.get(slot); if (!zo) return null;
    zo.g.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(zo.g.matrixWorld).invert(); const box = new THREE.Box3();
    zo.walls.children.slice(0, 8).forEach((m) => { if (m.isMesh) { const b = new THREE.Box3().setFromObject(m); b.applyMatrix4(inv); box.union(b); } });
    return { minY: +box.min.y.toFixed(4), maxY: +box.max.y.toFixed(4), visible: zo.walls.visible, scaleY: +zo.walls.scale.y.toFixed(4) };
  }
  /** True when no slab of another floor sits between the camera and the zone's wall-top centre. */
  unoccluded(slot) {
    const zo = this.zones.get(slot); if (!zo) return false;
    const v = new THREE.Vector3(zo.W / 2, Math.max(zo.h, 0.2), zo.D / 2); zo.g.localToWorld(v);
    const dir = new THREE.Vector3(); this.camera.getWorldDirection(dir);
    const origin = v.clone().addScaledVector(dir, -300);
    this.raycaster.set(origin, dir);
    const slabs = []; this.root.traverse((o) => { if (o.isMesh && o.userData.slab && o.userData.slab !== zo.z.floor) slabs.push(o); });
    const hits = this.raycaster.intersectObjects(slabs, false);
    return !hits.some((h) => h.distance < origin.distanceTo(v) - 0.01);
  }

  // ------------------------------------------------------------ camera / loop
  _fit(reset) {
    const el = this.canvas.parentElement; const w = el.clientWidth, h = el.clientHeight; if (!w || !h || !this.bounds) return;
    const b = this.bounds; const center = b.getCenter(new THREE.Vector3());
    this.center = center;
    const dir = new THREE.Vector3(...VIEW_DIR).normalize();
    const engaged = this.director && this.director.engaged();
    if ((reset || !this.userMoved) && !engaged) { this.camera.position.copy(center).addScaledVector(dir, 160); this.camera.zoom = 1; }
    this.camera.up.set(0, 1, 0); this.camera.lookAt(center); this.camera.updateMatrixWorld();
    const inv = this.camera.matrixWorldInverse; let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
      const p = new THREE.Vector3(x, y, z).applyMatrix4(inv); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    // the model fills ~72-90% of the scene; keep the bottom ~13% free for the floating dock
    const dockFrac = Math.min(0.2, 92 / h);
    const L = Math.min(this.insetLeft || 0, w * 0.45), wa = w - L;   // free area right of the guide card
    let vwa = (x1 - x0) / 0.9, vh = (y1 - y0) / (0.9 - dockFrac);
    const aspect = wa / h; if (vwa / vh > aspect) vh = vwa / aspect; else vwa = vh * aspect;
    const vw = vwa * w / wa;
    const left = (x0 + x1) / 2 - vw * (L + wa / 2) / w;
    const cx = left + vw / 2, cy = (y0 + y1) / 2 - vh * (dockFrac / 2) + vh * 0.02;
    Object.assign(this.camera, { left: cx - vw / 2, right: cx + vw / 2, top: cy + vh / 2, bottom: cy - vh / 2 });
    this.camera.updateProjectionMatrix();
    if (!engaged) { this.controls.target.copy(center); this.controls.update(); this.basePos = this.camera.position.clone(); }
    else this.camera.updateProjectionMatrix();
    this.frustumC = { x: cx, y: cy };
  }

  _applyView(angle) {
    if (!this.basePos || !this.center) return;
    const rel = this.basePos.clone().sub(this.center); rel.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
    this.camera.position.copy(this.center).add(rel); this.camera.lookAt(this.center);
  }

  resize() {
    const el = this.canvas.parentElement; const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.composer.setSize(w, h); this.bloomComposer.setSize(w, h);
    this.bloom.resolution.set(w, h);
    this._fit(false);
  }

  _project(zo, y, zFrac = 0.5) {
    const v = new THREE.Vector3(zo.W / 2, y, zo.D * zFrac); zo.g.localToWorld(v); v.project(this.camera);
    const el = this.canvas.parentElement;
    return { x: (v.x + 1) / 2 * el.clientWidth, y: (1 - v.y) / 2 * el.clientHeight };
  }
  /** Locked zone label: pick the candidate spot that touches neither the hologram lock nor any other label. */
  _lockedLabelPos(zo, def, el) {
    zo._lt = (zo._lt || 0) + 1;
    if (zo._lpos && zo._lt % 20 !== 0) return zo._lpos;
    const lw = zo.lab.offsetWidth || 60, lh = zo.lab.offsetHeight || 40;
    const box = new THREE.Box3().setFromObject(zo.holo); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const v = new THREE.Vector3(x, y, z).project(this.camera); const px = (v.x + 1) / 2 * el.clientWidth, py = (1 - v.y) / 2 * el.clientHeight;
      x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
    const lock = { l: x0 - 4, r: x1 + 4, t: y0 - 4, b: y1 + 4 };
    const others = [...this.zones.values()].filter((o) => o !== zo).map((o) => { const q = o.lab.getBoundingClientRect(), h = el.getBoundingClientRect(); return { l: q.left - h.left, r: q.right - h.left, t: q.top - h.top, b: q.bottom - h.top }; });
    const front = this._project(zo, 0, 1.0), back = this._project(zo, 0, 0.0);
    const cand = [def, { x: front.x, y: front.y + lh / 2 + 6 }, { x: (x0 + x1) / 2, y: y0 - lh / 2 - 6 },
      { x: x1 + lw / 2 + 8, y: (y0 + y1) / 2 + 6 }, { x: x0 - lw / 2 - 8, y: (y0 + y1) / 2 + 6 }, { x: back.x, y: back.y - lh / 2 - 6 }];
    const over = (a, b) => !(a.r <= b.l || a.l >= b.r || a.b <= b.t || a.t >= b.b);
    let best = null;
    cand.forEach((c, i) => {
      const r = { l: c.x - lw / 2, r: c.x + lw / 2, t: c.y - lh / 2, b: c.y + lh / 2 };
      let sc = (over(r, lock) ? 100 : 0) + others.filter((o) => over(r, o)).length * 10 + i * 0.1;
      if (r.l < 4 || r.r > el.clientWidth - 4 || r.t < 40 || r.b > el.clientHeight - 80) sc += 50;
      if (!best || sc < best.sc) best = { sc, c };
    });
    zo._lpos = best.c;
    return best.c;
  }

  _projectXZ(zo, x, zFrac) {
    const v = new THREE.Vector3(x, 0, zo.D * zFrac); zo.g.localToWorld(v); v.project(this.camera);
    const el = this.canvas.parentElement;
    return { x: (v.x + 1) / 2 * el.clientWidth, y: (1 - v.y) / 2 * el.clientHeight };
  }

  _frame(t) {
    const dt = Math.min(64, t - this._last) / (timeScale || 1); this._last = t;
    for (const a of this.anims.slice()) {
      a.t += dt; const k = Math.min(1, a.t / a.dur);
      this._setHeight(a.zo, a.fromH + (a.toH - a.fromH) * ease(k));
      a.zo.scan.position.y = a.zo.h; a.zo.scan.scale.set(1, 1, 1);
      if (k >= 1) { this.anims.splice(this.anims.indexOf(a), 1); a.done(); }
    }
    for (const r of this.rings.slice()) {
      r.t += dt; const k = r.t / r.dur;
      if (k < 0) { r.ring.visible = false; continue; }
      r.ring.visible = true; r.ring.scale.setScalar(1 + k * 1.6); r.ring.material.opacity = 0.9 * (1 - k);
      if (k >= 1) { r.ring.parent.remove(r.ring); r.ring.geometry.dispose(); this.rings.splice(this.rings.indexOf(r), 1); }
    }
    const pulse = reduced ? 0 : Math.sin((t - this._t0) / 520);
    if (this.escape && this.escape.curve) {      // escape ribbon: running light dots + reroute flash
      const ph = (t - this._t0) / 2600;
      for (const d of this.escape.dots) d.position.copy(this.escape.curve.getPointAt(((ph + d.userData.phase) % 1 + 1) % 1));
      if (this.escape.flashT >= 0) { this.escape.flashT += dt; const k = Math.min(1, this.escape.flashT / 1400); this.escape.mat.color.copy(ARCH.hdr(0x34e6a3, 1.7 + 2.5 * (1 - k))); if (k >= 1) this.escape.flashT = -1; }
    }
    for (const zo of this.zones.values()) {
      if (zo.rescue.visible) {
        const u = zo.rescue.userData, ph = (t - this._t0) / 1000;
        u.rings.children.forEach((r) => { const f = (ph * 0.6 + r.userData.k / 4) % 1; r.scale.setScalar(0.6 + f * 0.9); r.material.opacity = 0.85 * (1 - f); });
        const pulse = 0.5 + 0.5 * Math.sin(ph * 5.2);
        u.vol.material.opacity = 0.14 + 0.12 * pulse; u.light.intensity = 1.6 + 1.8 * pulse; u.beacon.scale.setScalar(1.2 + 0.8 * pulse);
      }
      if (zo.ringsStatic.visible) zo.ringsStatic.children.forEach((r) => { r.material.opacity = r.userData.base * (0.75 + 0.25 * Math.sin((t - this._t0) / 600 - r.userData.k)); });
      if (zo.cage.visible && !reduced) { zo.holo.rotation.y = Math.sin((t - this._t0) / 1400) * 0.5; zo.holo.position.y = CAGE_H + 1.05 + pulse * 0.06; }
    }
    for (const zo of this.zones.values()) {
      if (zo.nacelle && zo.spin && !reduced) zo.nacelle.fan.rotation.z += dt * 0.0035;     // idle spool on the confirmed engine
      if (zo.nacelle && zo.st.door_access === 'LOCKED') { const k = 1.9 + 0.7 * Math.sin((t - this._t0) / 260); /* stays HDR (>1) so it always blooms */ for (const l of zo.nacelle.latches) l.material.color.copy(ARCH.hdr(0xffb44b, k)); }
    }
    for (const p of this.particles || []) {
      const arr = p.pts.geometry.attributes.position.array; const T = (t - this._t0) / 1000;
      p.seeds.forEach(([u, ph, r], i) => {
        const k = (u + T * 0.18) % 1; const m = p.a.clone().lerp(p.b, 0.15 + k * 0.62);
        const sw = Math.sin(ph + T * 2.2 + k * 6) * r * (1 - k * 0.6);
        arr[i * 3] = m.x + sw; arr[i * 3 + 1] = m.y + Math.cos(ph + T * 1.7) * 0.35 + k * 0.6; arr[i * 3 + 2] = m.z + Math.cos(ph + T * 2.2 + k * 6) * r * (1 - k * 0.6);
      });
      p.pts.geometry.attributes.position.needsUpdate = true;
    }
    const steering = this.director && this.director.step(dt);
    const wantDetail = this.camera.zoom >= 2.0;
    if (wantDetail !== !!this.detail) { this.detail = wantDetail; for (const zo of this.zones.values()) this._applyDetail(zo); }
    if (!steering) {
      if (this.drift && this.basePos && !(this.director && this.director.engaged())) this._applyView((2.5 * Math.PI / 180) * Math.sin((t - this._t0) / 6000));
      else this.controls.update();
    }
    if (this.onView) this.onView({ zoom: this.camera.zoom, slot: this.focusSlot });
    this._darken(); this.bloomComposer.render(); this._restore();   // selective bloom pass
    this.composer.render();
    this._overlay();
  }

  _overlay() {
    if (!this.manifest) return;
    const el = this.canvas.parentElement;
    for (const zo of this.zones.values()) {
      let p = this._project(zo, 0.1, 0.86);
      if (zo.cage.visible) p = this._lockedLabelPos(zo, p, el);
      zo.lab.style.left = p.x + 'px'; zo.lab.style.top = p.y + 'px';
      const a = this._projectXZ(zo, 0, 0.86), b = this._projectXZ(zo, zo.W, 0.86);
      const wpx = Math.hypot(b.x - a.x, b.y - a.y);
      const tier = wpx < 70 ? 'xs' : wpx < 105 ? 'sm' : '';
      if (zo.lab.dataset.tier !== tier) { zo.lab.dataset.tier = tier; zo.lab.classList.toggle('xs', tier === 'xs'); zo.lab.classList.toggle('sm', tier === 'sm'); }
      const mw = Math.max(52, Math.round(wpx - 6));
      if (zo.lab.dataset.mw !== String(mw)) { zo.lab.dataset.mw = String(mw); zo.lab.style.maxWidth = mw + 'px'; }
    }
    const marks = (this.compassLabels || []).map((sp) => { const v = sp.position.clone(); sp.parent.localToWorld(v); v.project(this.camera); return { x: (v.x + 1) / 2 * el.clientWidth, y: (1 - v.y) / 2 * el.clientHeight }; });
    for (const fi of this.floorInfo.values()) {
      const v = new THREE.Vector3(fi.x0, 0, fi.z0 + fi.d * 0.75); fi.group.localToWorld(v); v.project(this.camera);
      const lw = fi.label.offsetWidth, lh = fi.label.offsetHeight || 18;
      const lx = Math.max(lw + 8 + Math.min(this.insetLeft || 0, el.clientWidth * 0.45), (v.x + 1) / 2 * el.clientWidth - 34);
      let ty = (1 - v.y) / 2 * el.clientHeight;
      // label box is [lx - lw, lx] x [ty - lh/2, ty + lh/2]; step it up until no compass mark (≈36x18 px) touches it
      for (let k = 0; k < 6; k++) {
        const hit = marks.some((m) => m.x + 20 > lx - lw && m.x - 20 < lx && m.y + 11 > ty - lh / 2 && m.y - 11 < ty + lh / 2);
        if (!hit) break; ty -= lh + 6;
      }
      fi.label.style.left = lx + 'px'; fi.label.style.top = ty + 'px';
    }
    if (this.callout) {
      const zo = this.zones.get(this.callout.slot); if (!zo) return;
      const a = this._project(zo, CAGE_H);
      const len = Math.min(110, el.clientWidth * 0.08);
      let box = this.overlay.querySelector('.callBox');
      if (!box) { box = document.createElement('div'); box.className = 'callBox'; this.overlay.appendChild(box); }
      if (box.dataset.html !== this.callout.html) { safeFill(box, this.callout.html); box.dataset.html = this.callout.html; this._calloutDir = null; }
      const bw = box.offsetWidth, bh = box.offsetHeight;
      // choose the 45° direction whose plate overlaps the fewest zone labels and stays on screen
      this._calloutTick = (this._calloutTick || 0) + 1;
      const zk = this.camera.zoom.toFixed(2); if (this._calloutZoom !== zk) { this._calloutZoom = zk; this._calloutDir = null; }
      if (!this._calloutDir || this._calloutTick % 30 === 0) {
        const host = el.getBoundingClientRect();
        const labels = [...this.zones.values()].map((z) => z.lab.getBoundingClientRect())   // includes the revoked zone's own label

          .concat(this.floorInfo ? [...this.floorInfo.values()].map((f) => f.label.getBoundingClientRect()) : [])
        ;
        const compass = (this.compassLabels || []).map((sp) => { const v = sp.position.clone(); sp.parent.localToWorld(v); v.project(this.camera); const px = (v.x + 1) / 2 * el.clientWidth + host.left, py = (1 - v.y) / 2 * el.clientHeight + host.top; return { left: px - 18, right: px + 18, top: py - 9, bottom: py + 9 }; });
        let best = null;
        for (const [dx, dy, km] of [[1, -1, 1], [-1, -1, 1], [1, 1, 1], [-1, 1, 1], [1, -1, 1.7], [1, 1, 1.7], [-1, -1, 1.7], [-1, 1, 1.7], [1, -1, 2.4], [1, 1, 2.4], [-1, -1, 2.4], [-1, 1, 2.4], [1, -1, 3.2], [1, 1, 3.2], [-1, 1, 3.2], [-1, -1, 3.2], [1, 0, 1], [-1, 0, 1], [1, 0, 1.7], [-1, 0, 1.7]]) {
          const ex = a.x + dx * len * km, ey = a.y + dy * len * km;
          const lx = dx > 0 ? ex + 16 : ex - 16 - bw, ty = ey - bh / 2;
          const r = { l: lx + host.left, t: ty + host.top, r: lx + bw + host.left, b: ty + bh + host.top };
          const hit = (q) => !(q.right < r.l || q.left > r.r || q.bottom < r.t || q.top > r.b);
          const obst = this.getObstacles ? this.getObstacles() : [];
          let score = labels.filter(hit).length * 10 + compass.filter(hit).length * 2 + obst.filter(hit).length * 200;   // panels/guide are hard obstacles
          if (lx < 6 || lx + bw > el.clientWidth - 6 || ty < 50 || ty + bh > el.clientHeight - 66) score += 100;
          score += (km - 1) * 3 + (dy === 0 ? 4 : 0);   // prefer the short 45° leader; horizontal only as a fallback
          if (this._calloutDir && this._calloutDir[0] === dx && this._calloutDir[1] === dy && this._calloutDir[2] === km) score -= 1;   // hysteresis
          if (!best || score < best.score) best = { score, dx, dy, km };
        }
        this._calloutDir = [best.dx, best.dy, best.km];
      }
      const [dx, dy, km = 1] = this._calloutDir;
      const bb = { x: a.x + dx * len * km, y: a.y + dy * len * km };
      const tail = bb.x + dx * 16;
      safeFill(this.svg, `<circle cx="${a.x}" cy="${a.y}" r="4" fill="#e6edf3"/><line x1="${a.x}" y1="${a.y}" x2="${bb.x}" y2="${bb.y}" stroke="#e6edf3" stroke-opacity="0.8" stroke-width="1.2"/><line x1="${bb.x}" y1="${bb.y}" x2="${tail}" y2="${bb.y}" stroke="#e6edf3" stroke-opacity="0.8" stroke-width="1.2"/>`);
      const left = Math.max(8, Math.min(dx > 0 ? tail : tail - bw, el.clientWidth - bw - 10));
      box.style.left = left + 'px'; box.style.top = (bb.y - bh / 2) + 'px';
    } else { const box = this.overlay.querySelector('.callBox'); if (box) box.remove(); }
  }

  _click(e) {
    const r = this.canvas.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects([...this.zones.values()].map((z) => z.hit));
    if (hits.length && this.onZoneClick) this.onZoneClick(hits[0].object.userData.slot);
  }
}
