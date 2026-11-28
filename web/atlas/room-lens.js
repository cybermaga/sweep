import { roomIdentity } from './room-labels.js';
// A second orthographic view of the same scene. Its camera follows one room and leaves the operator's camera alone.
export function createRoomLens(host, api, invalidate) {
  const toolbar = host.parentElement.querySelector('#mapTools');
  if (host.id !== 'stage' || !toolbar) return null;
  if (!document.getElementById('room-lens-styles')) {
    const style = document.createElement('link');
    style.id = 'room-lens-styles';
    style.rel = 'stylesheet';
    style.href = new URL('./room-lens.css', import.meta.url).href;
    style.addEventListener('load', invalidate, { once: true });
    document.head.append(style);
  }
  const frame = document.createElement('figure');
  frame.className = 'room-lens';
  frame.id = 'room-lens-view';
  frame.hidden = true;
  const optic = document.createElement('div');
  optic.className = 'room-lens-optic';
  const preview = document.createElement('canvas');
  preview.setAttribute('aria-hidden', 'true');
  const ctx = preview.getContext('2d', { alpha: true });
  if (!ctx) return null;
  optic.append(preview);
  const text = document.createElement('figcaption');
  const room = document.createElement('strong');
  const detail = document.createElement('span');
  const code = document.createElement('span');
  code.className = 'lens-room-id';
  text.append(room, code, detail);
  frame.append(optic, text);
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'map-tool room-lens-toggle';
  toggle.setAttribute('aria-controls', frame.id);
  toggle.hidden = true;
  toolbar.insertBefore(toggle, toolbar.querySelector('#expandBtn'));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'room-lens-leader');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(svg.namespaceURI, 'path');
  svg.append(line);
  host.append(svg);
  const camera = api.camera.clone();
  const wide = window.matchMedia('(min-width: 901px)');
  let opened = false, insetLeft = null, currentRoom = null, pending = false;
  function place() {
    if (wide.matches) host.append(frame);
    else host.after(frame);
    invalidate();
  }
  place();
  wide.addEventListener('change', place);
  toggle.onclick = () => {
    if (!currentRoom) return;
    opened = !opened;
    insetLeft = null;
    invalidate();
  };
  function sync(z, proposal) {
    if (currentRoom?.z.slot !== z?.z.slot) insetLeft = null;
    if (!z) opened = false;
    currentRoom = z;
    pending = proposal;
  }
  function render(renderer, scene) {
    const main = renderer.domElement;
    const onBuilding = main.style.visibility !== 'hidden';
    const shown = Boolean(onBuilding && currentRoom && opened);
    toggle.hidden = !onBuilding;
    toggle.disabled = !currentRoom;
    frame.hidden = !shown;
    svg.style.display = shown && wide.matches ? '' : 'none';
    toggle.setAttribute('aria-expanded', String(shown));
    const ru = document.documentElement.lang === 'ru';
    toggle.textContent = ru ? (shown ? 'Скрыть лупу' : 'Лупа ×2') : (shown ? 'Close lens' : 'Lens ×2');
    toggle.title = currentRoom ? toggle.textContent : (ru ? 'Выберите комнату, чтобы увеличить её' : 'Select a room to magnify it');
    if (!shown) return;
    const identity = roomIdentity(currentRoom.z.name);
    room.textContent = identity.name;
    code.textContent = identity.code;
    code.hidden = !identity.code;
    detail.textContent = pending ? (ru ? '×2 · На проверке' : '×2 · Awaiting review') : (ru ? '×2 · Выбранная комната' : '×2 · Selected room');
    const point = api.anchor(currentRoom.z.slot, 0.2);
    const { w, h } = api.size;
    const lensW = Math.min(optic.clientWidth, Math.floor(w));
    const lensH = Math.min(optic.clientHeight, Math.floor(h));
    if (!point || lensW < 2 || lensH < 2 || w < 2 || h < 2) return;
    const mainCam = api.camera;
    const units = (mainCam.top - mainCam.bottom) / (h * mainCam.zoom);
    const midX = (mainCam.left + mainCam.right) / 2 + (point.x - w / 2) * units;
    const midY = (mainCam.top + mainCam.bottom) / 2 + (h / 2 - point.y) * units;
    camera.copy(mainCam);
    camera.zoom = 1;
    camera.left = midX - lensW * units / 4;
    camera.right = midX + lensW * units / 4;
    camera.top = midY + lensH * units / 4;
    camera.bottom = midY - lensH * units / 4;
    camera.updateProjectionMatrix();
    const px = renderer.getPixelRatio(), pw = Math.floor(lensW * px), ph = Math.floor(lensH * px);
    if (preview.width !== pw || preview.height !== ph) { preview.width = pw; preview.height = ph; }
    renderer.setViewport(0, 0, lensW, lensH);
    renderer.setScissor(0, 0, lensW, lensH);
    renderer.setScissorTest(true);
    try {
      renderer.render(scene, camera);
      ctx.clearRect(0, 0, pw, ph);
      ctx.drawImage(main, 0, main.height - ph, pw, ph, 0, 0, pw, ph);
    } finally {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, w, h);
    }
    if (!wide.matches) return;
    // Keep the chosen corner while orbiting. Move only when the selected area reaches that inset.
    const margin = 24;
    const target = api.roomScreen(currentRoom.z.slot);
    if (insetLeft == null) insetLeft = point.x >= w / 2;
    if (target && target.y0 < frame.offsetHeight + margin && target.y1 >= 0) {
      const nearLeft = target.x0 < lensW + margin && target.x1 >= 0;
      const nearRight = target.x1 > w - lensW - margin && target.x0 <= w;
      if (nearLeft && !nearRight) insetLeft = false;
      if (nearRight && !nearLeft) insetLeft = true;
    }
    frame.classList.toggle('room-lens-left', insetLeft);
    const q = optic.getBoundingClientRect(), r = host.getBoundingClientRect();
    const cx = q.left - r.left + q.width / 2, cy = q.top - r.top + q.height / 2;
    const dx = point.x - cx, dy = point.y - cy, distance = Math.hypot(dx,dy);
    // The line joins the optical rim to the selected footprint. Hide it for rooms outside the current main-camera view.
    const start = q.width / 2 + 2;
    const inStage = point.x >= 0 && point.x <= w && point.y >= 0 && point.y <= h;
    line.setAttribute('d', inStage && distance > start ? `M${cx + dx * start / distance},${cy + dy * start / distance} L${point.x},${point.y}` : '');
  }
  return { sync, render, destroy() { wide.removeEventListener('change', place); toggle.remove(); frame.remove(); svg.remove(); } };
}
