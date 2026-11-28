// SWEEP · persistent, searchable, numbered index of EVERY room in the manifest. It lives in its own rail under the contextual
// panel, so it stays visible while the panel switches between overview / room / report / share / team. Numbers match the plan.

const flagsOf = (z, t) => [z.door === 'LOCKED' ? t('tags').door : null, z.smoke ? t('tags').smoke : null, (z.assigned || []).length ? t('tags').assigned : null].filter(Boolean);
let query = '';

export function mountRoomIndex(ctx) {
  const rail = document.getElementById('roomRail'), list = document.getElementById('riList'), q = document.getElementById('riQ'), tog = document.getElementById('railToggle');
  if (!rail || rail.dataset.mounted) return;
  rail.dataset.mounted = '1';
  q.addEventListener('input', () => { query = q.value; renderRoomIndex(ctx); });
  tog.addEventListener('click', () => { const open = rail.dataset.open !== '0'; rail.dataset.open = open ? '0' : '1'; tog.setAttribute('aria-expanded', String(!open)); });
  list.addEventListener('click', (e) => { const b = e.target.closest('.riRow'); if (b) ctx.nav('room', { slot: +b.dataset.slot }); });
  const hi = (slot) => { if (ctx.ui.map && ctx.ui.map.highlight) ctx.ui.map.highlight(slot); };
  list.addEventListener('pointerover', (e) => { const b = e.target.closest('.riRow'); if (b) hi(+b.dataset.slot); });
  list.addEventListener('pointerleave', () => hi(null));
  list.addEventListener('focusin', (e) => { const b = e.target.closest('.riRow'); if (b) hi(+b.dataset.slot); });
  list.addEventListener('focusout', () => hi(null));
  document.addEventListener('sweep:room-hover', (ev) => list.querySelectorAll('.riRow').forEach((r) => r.classList.toggle('hot', ev.detail != null && +r.dataset.slot === ev.detail)));
}

export function renderRoomIndex(ctx) {
  const { t, esc, store } = ctx; const v = store.view(); const list = document.getElementById('riList'); if (!v || !list) return;
  const head = document.getElementById('railToggle'); head.textContent = `${t('roomIndex')} · ${v.zones.length}`;
  document.getElementById('riQ').placeholder = t('roomSearch'); document.getElementById('riQ').setAttribute('aria-label', t('roomSearch'));
  const f = query.trim().toLowerCase();
  const rows = v.zones.filter((z) => !f || String(z.slot + 1) === f || ctx.zname(z.slot).toLowerCase().includes(f));
  const sig = JSON.stringify([f, ctx.ui.selected, rows.map((z) => [z.slot, z.inspection, z.door, z.smoke, (z.assigned || []).length])]);
  if (list.dataset.sig === sig) return; list.dataset.sig = sig;
  safeFill(list, rows.length ? rows.map((z) => { const fl = flagsOf(z, t); return `<li><button type="button" class="riRow ins-${z.inspection}${ctx.ui.selected === z.slot ? ' on' : ''}" data-slot="${z.slot}" aria-current="${ctx.ui.selected === z.slot}">
      <span class="riN mono">${z.slot + 1}</span><span class="riName">${esc(ctx.zname(z.slot))}</span><span class="riS st ins-${z.inspection}">${esc(t('insp')[z.inspection])}</span>${fl.length ? `<span class="riF">${esc(fl.join(' · '))}</span>` : ''}</button></li>`; }).join('')
    : `<li class="muted small">${esc(t('noRooms'))}</li>`);
  const on = list.querySelector('.riRow.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
  const live = document.getElementById('riLive'); if (live) live.textContent = ctx.ui.selected != null ? `${ctx.ui.selected + 1} ${ctx.zname(ctx.ui.selected)}` : '';
}
