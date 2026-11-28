import { portableIntake } from '/atlas/optical-intake.js';
// SWEEP atlas · task sheets. Every number shown here comes from an operational call; nothing is a browser-local fixture.
import qrcode from '/vendor/qrcode.mjs';
import { t, esc, lang, localTime } from '/atlas/i18n.js';

const ru = () => lang() === 'ru';
const L = (en, rus) => (ru() ? rus : en);
let audioMod = null;
// The acoustic transport (ConsoleAudio) expects the vendored ggwave WASM loader as a global; Atlas loads it on first use.
let ggwaveLoad = null;
function loadGgwave() {
  if (window.ggwave_factory) return Promise.resolve();
  ggwaveLoad ??= new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = '/vendor/ggwave.js'; s.onload = () => (window.ggwave_factory ? resolve() : reject(new Error('ggwave loader missing'))); s.onerror = () => { ggwaveLoad = null; reject(new Error('ggwave unavailable')); }; document.head.append(s); });
  return ggwaveLoad;
}
const LINKS = [];                                     // field links issued in this browser session (tokens live only in server memory)

export function qrSvg(text, cls = '') {
  const q = qrcode(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount(); let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
  return `<svg class="qr ${cls}" viewBox="0 0 ${n + 8} ${n + 8}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${n + 8}" height="${n + 8}" fill="#fff"/><path d="${d}" fill="#111"/></svg>`;
}

function frame(ctx, title, body, cls = '') {
  const el = document.getElementById('sheet');
  const opener = document.activeElement;
  el.hidden = false;
  el.innerHTML = `<div class="sheet-scrim" data-close></div><section class="paper-sheet ${cls}" role="dialog" aria-modal="true" aria-labelledby="shH"><header><span class="section-tag"><i>/</i> SWEEP · ${esc(ctx.S.manifest ? ctx.S.manifest.name.split('—')[0].trim() : '')}</span><button class="x" data-close type="button" aria-label="${esc(L('Back to floor', 'Назад к этажу'))}">← ${esc(L('Back to floor', 'Назад к этажу'))}</button></header><h2 id="shH">${title}</h2><div class="sh-body">${body}</div></section>`;
  const close = () => { el.hidden = true; el.innerHTML = ''; document.removeEventListener('keydown', esc_); ctx.S.sheet = null; if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  const esc_ = (e) => { if (e.key === 'Escape') close(); };
  el.querySelectorAll('[data-close]').forEach((b) => { b.onclick = close; });
  document.addEventListener('keydown', esc_);
  const f = el.querySelector('.sh-body button, .sh-body input, .sh-body textarea, .sh-body select'); if (f) f.focus({ preventScroll: true });
  return { el, close, q: (s) => el.querySelector(s) };
}

export function open(ctx, name, arg = {}) {
  ctx.S.sheet = name;
  return ({ radio, instructions, ai, share, record, team, tech, finish })[name](ctx, arg);
}

// ------------------------------------------------------------------ Radio / Рация
async function issueLink(ctx, role, callsign) {
  const tok = await ctx.api('/api/field/tokens', { method: 'POST', body: JSON.stringify({ session_uuid: ctx.S.u, role, callsign, ttl_s: 4 * 3600 }) });
  const setup = await ctx.api('/api/setup').catch(() => ({}));
  const base = (setup.receiver_url || '').replace(/\/receive$/, '');
  const link = { ...tok, url: base ? `${base}/ptt#t=${tok.token}` : null, base, reachable: setup.reachable_from_this_mac, session: ctx.S.u };
  LINKS.unshift(link); return link;
}
// The coordinator tab may redisplay its entrance poster. The server checks admission on each phone.
const visitorPosters = new Map();
function visitorEntrance(ctx, host) {
  const session = ctx.S.u;
  const cacheKey = 'sweep.atlas.visitor.' + session;
  let poster = visitorPosters.get(session);
  if (!poster) try { poster = JSON.parse(sessionStorage.getItem(cacheKey)); } catch { /* private browsing */ }
  function remember(value) {
    poster = value;
    if (value) visitorPosters.set(session, value); else visitorPosters.delete(session);
    try {
      if (value) sessionStorage.setItem(cacheKey, JSON.stringify(value));
      else sessionStorage.removeItem(cacheKey);
    } catch { /* keep the current tab usable */ }
  }
  async function create() {
    const setup = await ctx.api('/api/setup');
    if (!setup?.receiver_url) throw new Error(L('Connect the Mac to a local network before creating the entrance QR.', 'Перед выпуском кода подключите Mac к локальной сети.'));
    const url = new URL('/ptt', setup.receiver_url);
    const entry = await ctx.api('/api/field/visitor-links', {method: 'POST', body: JSON.stringify({session_uuid: session, ttl_s: 3600})});
    url.hash = 'join=' + encodeURIComponent(entry.entry_token);
    remember({url: url.href, id: entry.entry_id, expires: entry.expires_at, capacity: entry.capacity});
  }
  async function revoke() {
    const ok = window.confirm(L('Close this visitor entrance and disconnect every radio issued from this poster?', 'Закрыть вход и отключить все рации, выданные по этому плакату?'));
    if (!ok) return;
    try {
      await ctx.api('/api/field/visitor-links/' + encodeURIComponent(poster.id) + '/revoke', {method: 'POST', body: JSON.stringify({session_uuid: session})});
    } catch (error) { if (error.status !== 404) throw error; }
    remember(null);
  }
  function render() {
    if (!host.isConnected) return;
    if (poster && !(Number(poster.expires) * 1000 > Date.now())) remember(null);
    const title = L('Visitor entrance · shared QR', 'Вход для посетителей · общий QR');
    const hint = L('Display at the entrance. Connect to the venue Wi-Fi and open the trusted HTTPS address. Each phone gets its own visitor radio. Reports go to the coordinator. For the responder map, use its setup code in Share.', 'Покажите код у входа. Подключите телефон к Wi-Fi здания и откройте доверенный HTTPS-адрес. Каждый посетитель получит отдельную рацию для докладов координатору. Для карты спасателя используйте код подготовки в разделе «Передать».');
    const action = poster ? L('Close visitor entrance', 'Закрыть вход для посетителей') : L('Create entrance QR', 'Создать QR для входа');
    const content = poster ? qrBlock('field', title, qrSvg(poster.url,'q-visitors'), poster.url, hint) +
      '<p class="small">' + esc(L('Issued until ', 'Выдан до ')) + esc(localTime(poster.expires * 1000)) + ' · ' +
      esc(L('Device limit ', 'Лимит устройств ')) + esc(poster.capacity) + '</p>' : '<p class="small">' + esc(hint) + '</p>';
    const refresh = poster ? '<button type="button" class="small-action" id="rVisitorRefresh">' + esc(L('Get current entrance code', 'Получить актуальный код')) + '</button>' : '';
    host.innerHTML = '<h3>' + esc(title) + '</h3>' + content + '<button type="button" class="action-ink" id="rVisitorAction">' + esc(action) + '</button> ' + refresh + '<p role="status" class="small" id="rVisitorStatus"></p>';
    const button = host.querySelector('#rVisitorAction'), renew = host.querySelector('#rVisitorRefresh');
    const run = async task => {
      if (button.disabled) return;
      button.disabled = true;
      if (renew) renew.disabled = true;
      try { await task(); render(); }
      catch (error) {
        if (host.isConnected) host.querySelector('[role="status"]').textContent = error.message;
      } finally { button.disabled = false; if (renew) renew.disabled = false; }
    };
    button.onclick = () => run(poster ? revoke : create);
    if (renew) renew.onclick = () => run(create);
  }
  render();
  // A cached poster keeps the address it was issued on. After a Wi-Fi change, move it to the receiver's current origin
  // (same path and entry token) so the QR on screen never points at an address the Mac no longer has.
  if (poster) ctx.api('/api/setup', {cache: 'no-store'}).then((setup) => {
    if (!poster || !setup?.receiver_url) return;
    const now = new URL(setup.receiver_url), old = new URL(poster.url);
    if (old.origin === now.origin) return;
    old.protocol = now.protocol; old.host = now.host;
    remember({...poster, url: old.href});
    render();
  }).catch(() => { /* keep the cached poster; the preflight banner reports the network problem */ });
}
function radio(ctx) {
  const steps = t('radioSteps').map((s) => `<li>${esc(s)}</li>`).join('');
  const sh = frame(ctx, `${esc(L('Radio', 'Рация'))} <small>/ ${esc(L('Рация', 'Radio'))}</small>`, `
    <p>${esc(L('Field phones report over the local Wi-Fi or a local hotspot to this Mac. Internet and cellular may be off. There is no shared live audio channel: each report reaches only the coordinator, who reviews it before anything changes.', 'Телефоны на месте передают доклады по локальной Wi-Fi или точке доступа на этот Mac. Интернет и сотовая связь могут быть выключены. Общего живого аудиоканала нет: каждый доклад видит только координатор и проверяет его до любых изменений.'))}</p>
    <div id="rPreflight" role="status"></div>
    <ol class="steps big">${steps}</ol>
    <p class="small warn">${esc(L('Speech recognition here is tested for English only. Russian speech was tested with a synthesized voice and was not understood reliably, so it is not offered: ask Russian speakers to type their report in Russian (typed Russian works for named rooms).', 'Распознавание речи проверено только для английского. Русская речь (проверка синтезированным голосом) распознаётся ненадёжно, поэтому не предлагается: пусть русскоязычные дежурные пишут доклад текстом по-русски (для названных комнат это работает).'))}</p>
    <section id="rDoors"><h3>${esc(L('Door labels', 'Наклейки на двери'))}</h3>
      <p class="small">${esc(L('Open the floor’s printable labels. Each door code names a room. The visitor chooses whether to report from there.', 'На каждой наклейке указана комната. После сканирования посетитель сам решает, отправлять ли доклад из этого места.'))}</p>
      <p class="small" id="rDoorStatus" role="status">${esc(L('Checking the door entrance…','Проверяем дверной вход…'))}</p><a hidden class="small-action" id="rDoorPrint" target="_blank" rel="noopener">${esc(L('View and print door labels', 'Посмотреть и распечатать наклейки'))} ↗</a></section>
    <section id="rVisitors"></section>
    <section id="rPortable"></section>
    <h3>${esc(L('Individual radio · one phone', 'Личная рация · один телефон'))}</h3>
    <div class="form-row"><label>${esc(L('Role', 'Роль'))} <select id="rRole"><option value="warden">${esc(L('Warden', 'Дежурный'))}</option><option value="occupant">${esc(L('Occupant', 'Посетитель'))}</option></select></label>
      <label>${esc(L('Callsign', 'Позывной'))} <input id="rCs" maxlength="24" value="Alpha" pattern="[A-Za-z0-9 _-]{1,24}"></label>
      <button class="action-red" id="rMake" type="button">${esc(L('Create field radio link', 'Создать ссылку для рации'))}</button></div>
    <div id="rOut"></div>
    <h3>${esc(L('Links issued here', 'Выданные ссылки'))}</h3><div id="rList"></div>
    <p class="small muted">${esc(L('The phone asks for microphone permission itself. Wi-Fi reachability, internet availability and microphone permission are three separate things; the phone shows each.', 'Телефон сам запрашивает доступ к микрофону. Доступность Wi-Fi, наличие интернета и разрешение микрофона — три разные вещи; телефон показывает каждую.'))}</p>`, 'sheet-radio');
  portableIntake(ctx, sh.q('#rPortable'), () => { sh.close(); record(ctx); });
  visitorEntrance(ctx, sh.q('#rVisitors'));
  ctx.api('/api/setup', {cache: 'no-store'}).then((setup) => {           // preflight: say exactly what to fix before any QR is trusted
    const box = sh.q('#rPreflight'); if (!box || !box.isConnected) return;
    box.innerHTML = setup.problem
      ? `<p class="warn preflight-bad"><b>${esc(L('Phones cannot connect yet.', 'Телефоны пока не подключатся.'))}</b> ${esc(setup.action || '')}</p>`
      : `<p class="small preflight-ok">✓ ${esc(L('Phone link checked from this Mac', 'Ссылка для телефона проверена с этого Mac'))}: ${esc((setup.receiver_url || '').replace(/\/receive$/, ''))} · ${esc(L('the phone must trust the SWEEP CA once', 'телефон должен один раз доверять SWEEP CA'))}</p>`;
  }).catch(() => {});
  const doorLink = sh.q('#rDoorPrint'), doorStatus = sh.q('#rDoorStatus');
  const active = ctx.S.u, floor = ctx.S.sess?.sha;
  ctx.api('/api/setup', {cache:'no-store'}).then(setup => {
    if (!doorLink.isConnected || ctx.S.u !== active) return;
    if (setup.door_status === 'ready' && setup.door_incident === active && setup.door_manifest_sha256 === floor) {
      doorLink.href = '/atlas/door-print.html?' + new URLSearchParams({session:active,lang:ru()?'ru':'en',kind:setup.receiver_url?'radio':'http'});
      doorLink.hidden = false; doorStatus.hidden = true; return;
    }
    if (setup.receiver_url) {                           // voice-first door labels: HTTPS radio + shared visitor entrance + room preselected
      doorLink.href = '/atlas/door-print.html?' + new URLSearchParams({session:active,lang:ru()?'ru':'en'});
      doorLink.hidden = false; doorStatus.hidden = true; return;
    }
    doorStatus.textContent = setup.door_incident && setup.door_incident !== active ?
      L('The door entrance is linked to another drill.','Дверной вход связан с другими учениями.') :
      L('Door labels are unavailable for this floor until its entrance is connected.','Наклейки станут доступны после подключения дверного входа к этому этажу.');
  }).catch(() => { doorStatus.textContent = L('Could not check the door entrance.', 'Не удалось проверить дверной вход.'); });
  const list = () => { sh.q('#rList').innerHTML = LINKS.filter((l) => l.session === ctx.S.u).map((l) => `<div class="link-row"><b>${esc(l.callsign)}</b> · ${esc(l.role)} · ${esc(L('expires', 'до'))} ${localTime(l.expires_at * 1000)}</div>`).join('') || `<p class="muted small">${esc(L('None yet.', 'Пока нет.'))}</p>`; };
  list();
  sh.q('#rMake').onclick = async () => {
    try {
      const l = await issueLink(ctx, sh.q('#rRole').value, sh.q('#rCs').value.trim() || null);
      sh.q('#rOut').innerHTML = l.url ? qrBlock('field', L('FIELD RADIO JOIN QR', 'QR ДЛЯ РАЦИИ'), qrSvg(l.url, 'q-field'), l.url, L('Open with the phone camera while on the same Wi-Fi. It opens the radio for this incident and role only.', 'Откройте камерой телефона в той же Wi-Fi. Откроется рация только для этого инцидента и роли.'), l.reachable === false ? L('This Mac could not reach its own receiver address — check the receiver is running.', 'Mac не достучался до своего приёмника — проверьте, что он запущен.') : '') : `<p class="warn">${esc(L('No LAN address found for the receiver.', 'Не найден адрес приёмника в локальной сети.'))}</p>`;
      list();
    } catch (e) { ctx.toast(e.message, 'err'); }
  };
}
function qrBlock(kind, badge, svg, line, hint, warn = '') {
  return `<figure class="qr-block k-${kind}"><figcaption><span class="qr-badge">${esc(badge)}</span></figcaption>${svg}<code class="qr-line">${esc(line)}</code><p class="small">${esc(hint)}</p>${warn ? `<p class="small warn">${esc(warn)}</p>` : ''}</figure>`;
}

// ------------------------------------------------------------------ Instructions / Инструкции (contextual)
function instructions(ctx) {
  const S = ctx.S; const pending = (S.inbox || []).some((x) => x.status === 'PROPOSAL_READY');
  const cur = !S.u ? 'prepare' : pending ? 'review' : S.live && S.live.mode !== 'none' ? 'mode' : 'radio';
  const sec = (id, h, body) => `<details ${id === cur ? 'open' : ''} class="ins"><summary>${esc(h)}</summary>${body}</details>`;
  const pol = (S.live && S.live.policy) || {};
  frame(ctx, `${esc(L('Instructions', 'Инструкции'))} <small>/ ${esc(L('Инструкции', 'Instructions'))}</small>`, [
    sec('prepare', L('Prepare a building', 'Подготовка здания'), `<ol><li>${L('Photograph the whole plan straight on, in even light; avoid glare. A posted escape plan and a room-name plan can both be used.', 'Снимите план целиком, прямо и при ровном свете, без бликов. Можно использовать и план эвакуации, и план с названиями комнат.')}</li><li>${L('Drag the four corners to the edge of the drawing; rotate until text reads upright.', 'Перетащите четыре угла к краю чертежа; поверните, чтобы текст читался.')}</li><li>${L('Accept, rename, merge, split or remove the traced outlines. Unidentified shapes stay orange until you decide.', 'Примите, переименуйте, объедините, разделите или удалите контуры. Неопознанные формы остаются оранжевыми, пока вы не решите.')}</li><li>${L('Approve the floor model. Only an approved version can be used by an incident. Approval of names and outlines does not establish safe routes.', 'Утвердите модель. Инцидент может использовать только утверждённую версию. Утверждение названий и контуров не означает безопасных маршрутов.')}</li></ol>`),
    sec('radio', L('Radio', 'Рация'), `<ol class="steps">${t('radioSteps').map((s) => `<li>${esc(s)}</li>`).join('')}</ol><p class="small">${L('Hold to talk on the phone, release to review, listen, then send. If recording is denied, type the report.', 'На телефоне удерживайте кнопку и говорите, отпустите для проверки, прослушайте и отправьте. Если микрофон запрещён — напишите доклад текстом.')}</p>`),
    sec('review', L('Review a report', 'Проверка доклада'), `<p>${L('A proposal is drawn with a dashed outline and “Awaiting review”. The building, counters and revision show only committed facts. Apply commits the proposal as one revision; Request clarification and Keep unverified change nothing on the map.', 'Предложение показано пунктирным контуром с подписью «Ждёт проверки». Здание, счётчики и ревизия показывают только принятые факты. «Применить» фиксирует предложение одной ревизией; «Уточнить» и «Оставить непроверенным» карту не меняют.')}</p>`),
    sec('transfer', L('Share with a responder', 'Передача спасателю'), `<ol><li>${L('SETUP QR (blue) opens the receiver on a phone while it can reach this Mac over local Wi-Fi. Use the phone camera. It carries no incident data.', 'SETUP QR (синий) открывает приёмник на телефоне, пока он видит этот Mac по локальной Wi-Fi. Сканируйте камерой. Данных инцидента в нём нет.')}</li><li>${L('Wait until the phone says it is ready offline. Then every radio on that phone can be off.', 'Дождитесь, пока телефон покажет готовность офлайн. После этого все радиомодули телефона можно выключить.')}</li><li>${L('SIGNED DATA QR (green) is scanned inside the prepared receiver with its own “Scan Data-QR” button — not with the camera app. Sound sends the same signed status.', 'SIGNED DATA QR (зелёный) сканируется внутри подготовленного приёмника кнопкой «Scan Data-QR» — не камерой. Звук передаёт тот же подписанный статус.')}</li><li>${L('Only the receiving phone can show that the signature verified. A signature proves who issued the snapshot, not that the observations are true.', 'Только принимающий телефон может показать проверку подписи. Подпись доказывает, кто выдал снимок, а не то, что наблюдения верны.')}</li></ol>`),
    sec('mode', L('Incident mode guidance', 'Режим инцидента'), `<p>${L('Current mode', 'Текущий режим')}: <b>${esc(t('modes')[(S.live || {}).mode || 'none'])}</b>. ${L('Policy source', 'Источник политики')}: <span class="mono">${esc(pol.provenance || '—')} · ${esc(pol.review || '—')} · ${esc(pol.policy_version || '')}</span>.</p><p class="small">${L('Operational instructions about a real building must come from an approved plan or the official on-site instructions. This venue profile is a demo assumption and is not venue-reviewed.', 'Указания по реальному зданию должны исходить из утверждённого плана или официальных инструкций на месте. Профиль этого здания — демонстрационное допущение, не проверен владельцем.')}</p>`),
  ].join(''));
}

// ------------------------------------------------------------------ Offline AI / Офлайн-ИИ
function ai(ctx) {
  const S = ctx.S; const babylon = S.manifest && S.manifest.zones.find((z) => /babylon/i.test(z.name));
  const pendRoom = (() => { const it = (S.inbox || []).find((x) => x.proposal && (x.proposal.items || []).length); return it ? S.manifest.zones[it.proposal.items[0].slot].name.replace(/\s*\(.*\)$/, '') : null; })();
  const roomQ = (babylon ? 'Babylon' : pendRoom) || (S.selRoom != null ? S.manifest.zones[S.selRoom].name : 'this room');
  const n = Math.max(0, ((S.replay ?? (S.live || {}).op_rev) || 1) - 1);
  const sh = frame(ctx, `${esc(L('Offline AI', 'Офлайн-ИИ'))} <small>/ ${esc(L('Офлайн-ИИ', 'Offline AI'))}</small>`, `
    <div id="aiState" class="ai-state mono small">${esc(L('checking local models…', 'проверяю локальные модели…'))}</div>
    <div class="guide-asks"><button type="button" data-q="${esc(t('q1'))}">${esc(t('q1'))}</button><button type="button" data-q="${esc(t('q2', roomQ))}">${esc(t('q2', roomQ))}</button><button type="button" data-q="${esc(t('q3', n))}">${esc(t('q3', n))}</button></div>
    <div class="ask-row"><textarea id="aiQ" rows="2" maxlength="600" placeholder="${esc(L('Ask about the current incident…', 'Спросите о текущем инциденте…'))}"></textarea>
      <div class="ask-btns"><button class="action-paper" id="aiAsk" type="button">${esc(t('ask'))}</button><button class="small-action" id="aiFile" type="button">${esc(t('fileReport'))} →</button></div></div>
    <p class="small muted">${esc(t('askHint'))}${S.replay != null ? ' · ' + esc(L(`Answers use historical revision op ${S.replay}.`, `Ответы по исторической ревизии op ${S.replay}.`)) : ''}</p>
    <div id="aiOut" aria-live="polite"></div>`, 'sheet-ai');
  ctx.api('/api/assistant/status').then((st) => {
    if (!sh.q('#aiState')) return;
    sh.q('#aiState').innerHTML = `${esc(L('Local model available', 'Локальная модель'))}: <b>${esc(st.qwen.engine)}</b> — ${esc(st.qwen.state)} · Distil: <b>${esc(st.distil.state)}</b>${st.distil.artifact ? ' · ' + esc(st.distil.artifact) : ''} · ${esc(L('rules/templates always available', 'правила/шаблоны доступны всегда'))}`;
  }).catch(() => { if (sh.q('#aiState')) sh.q('#aiState').textContent = L('assistant status unavailable', 'статус ассистента недоступен'); });
  const ask = async (q) => {
    sh.q('#aiOut').innerHTML = `<p class="muted">${esc(L('Thinking locally…', 'Думаю локально…'))}</p>`;
    try {
      const r = await ctx.api('/api/assistant', { method: 'POST', body: JSON.stringify({ session_uuid: S.u, question: q, lang: lang(), ...(S.replay != null ? { at: S.replay } : {}) }) });
      sh.q('#aiOut').innerHTML = `<blockquote>${esc(r.answer)}</blockquote>
        <div class="ai-rooms">${(r.linked_rooms || []).map((z) => `<button type="button" class="chip s-${z.state}" data-slot="${z.slot}">${esc(z.name)} · ${esc(t('states')[z.state])}${z.door === 'LOCKED' ? ' · ' + esc(t('locked')) : ''}${z.smoke ? ' · ' + esc(t('smoke')) : ''}</button>`).join('')}</div>
        ${(r.linked_rooms || []).flatMap((z) => z.quotes.map((qq) => `<p class="small">“${esc(qq.quote)}” <span class="muted mono">${esc(qq.callsign || '')} · ${esc(localTime(qq.at))}</span></p>`)).join('')}
        <p class="small muted mono">${esc(r.source)} · ${esc(r.model)} · op ${r.op_rev}${r.replay ? ' (' + esc(t('historical')) + ')' : ''}${r.stale ? ' · ' + esc(L('stale: the incident changed meanwhile', 'устарело: инцидент изменился')) : ''} · ${r.ms} ms · ${esc(L('read-only', 'только чтение'))}</p>
        ${r.cta && typeof r.cta.slot === 'number' ? `<button class="small-action" id="aiCta" type="button">${esc(L('Open', 'Открыть'))}: ${esc(S.manifest.zones[r.cta.slot].name)} →</button><span class="small muted"> ${esc(r.cta.text)}</span>` : `<p class="small">${esc((r.cta || {}).text || '')}</p>`}`;
      sh.q('#aiOut').querySelectorAll('[data-slot]').forEach((b) => { b.onclick = () => { sh.close(); ctx.selectRoom(+b.dataset.slot, true); }; });
      if (sh.q('#aiCta')) sh.q('#aiCta').onclick = () => { sh.close(); ctx.selectRoom(r.cta.slot, true); };
    } catch (e) { sh.q('#aiOut').innerHTML = `<p class="warn">${esc(e.message)}</p>`; }
  };
  sh.el.querySelectorAll('[data-q]').forEach((b) => { b.onclick = () => { sh.q('#aiQ').value = b.dataset.q; ask(b.dataset.q); }; });
  sh.q('#aiAsk').onclick = () => { const q = sh.q('#aiQ').value.trim(); if (q) ask(q); };
  sh.q('#aiFile').onclick = () => { const q = sh.q('#aiQ').value.trim(); sh.close(); open(ctx, 'record', { text: q }); };
}

// ------------------------------------------------------------------ Share with responder · three QR purposes
async function share(ctx) {
  const S = ctx.S;
  const sh = frame(ctx, esc(L('Share with responder', 'Передать спасателю')), `
    <p class="lead">${esc(L('Choose the phone’s task. Field reporters use code 1. Responders prepare with code 2, then receive the current floor with code 3.', 'Выберите задачу телефона. Дежурному нужен код 1. Спасатель сначала открывает приёмник кодом 2, затем получает обстановку кодом 3.'))}</p>
    <div class="qr3">
      <div><p class="camera-key">${esc(L('Field reporter · Camera app · local Wi-Fi','Дежурный · Камера iPhone · общий Wi-Fi'))}</p><div id="qField"></div></div><div><p class="camera-key">${esc(L('Responder · Camera app · local Wi-Fi','Спасатель · Камера iPhone · общий Wi-Fi'))}</p><div id="qSetup"></div></div><div><p class="camera-key">${esc(L('Responder · scan inside the receiver · offline','Спасатель · сканер внутри приёмника · офлайн'))}</p><div id="qData"></div></div>
    </div>`, 'sheet-share wide');
  // 1 · field radio join
  const lastLink = LINKS.find((l) => l.session === S.u);
  const fieldBlock = (l) => qrBlock('field', L('1 · Join field radio', '1 · Подключить рацию'), qrSvg(l.url, 'q-field'), `${l.callsign} · ${l.role} · ${l.url.replace(/#t=.*/, '#t=…')}`, L('Input channel. Opens hold-to-talk for this incident on a phone on the same Wi-Fi.', 'Канал ввода. Открывает рацию для этого инцидента на телефоне в той же Wi-Fi.'));
  sh.q('#qField').innerHTML = lastLink && lastLink.url ? fieldBlock(lastLink) : `<figure class="qr-block k-field"><figcaption><span class="qr-badge">${esc(L('1 · Join field radio', '1 · Подключить рацию'))}</span></figcaption><button class="action-paper" id="mkField" type="button">${esc(L('Create a warden link', 'Создать ссылку дежурного'))}</button><p class="small">${esc(L('Input channel: one phone privately sends real reports to this Mac.', 'Канал ввода: телефон отправляет доклады только на этот Mac.'))}</p></figure>`;
  if (sh.q('#mkField')) sh.q('#mkField').onclick = async () => { const l = await issueLink(ctx, 'warden', 'Alpha'); sh.q('#qField').innerHTML = l.url ? fieldBlock(l) : '—'; };
  // 2 · responder setup
  const setup = await ctx.api('/api/setup').catch(() => ({}));
  sh.q('#qSetup').innerHTML = setup.receiver_url ? qrBlock('setup', L('2 · Prepare responder', '2 · Подготовить приёмник'), qrSvg(setup.receiver_url, 'q-setup'), setup.receiver_url,
    L('Open with the phone’s Camera app on the same Wi-Fi. Wait for OFFLINE READY before switching off Wi-Fi and cellular data.', 'Откройте обычной камерой телефона в общей Wi-Fi сети. Дождитесь OFFLINE READY, затем можно отключить Wi-Fi и сотовые данные.'),
    setup.reachable_from_this_mac ? '' : L('This Mac could not open its own receiver address just now.', 'Mac сейчас не открыл адрес своего приёмника.')) : `<p class="warn">${esc(L('No LAN address for the receiver.', 'Нет адреса приёмника в сети.'))}</p>`;
  // 3 · signed data
  const D = { r: null, view: 'groups', sound: null };
  const draw = () => {
    const r = D.r; const box = sh.q('#qData');
    if (!r) { box.innerHTML = `<figure class="qr-block k-data"><figcaption><span class="qr-badge">${esc(L('3 · Update floor', '3 · Получить обстановку'))}</span></figcaption><button class="action-red" id="mkData" type="button">${esc(L('Prepare signed snapshot', 'Подготовить подписанный снимок'))} · op ${S.live.op_rev}</button><p class="small">${esc(L('Signs the current committed revision now (Ed25519, 15 minutes).', 'Подписывает текущую ревизию (Ed25519, 15 минут).'))}</p></figure>`; box.querySelector('#mkData').onclick = prep; return; }
    const cur = D.view === 'floor' && r.floor && r.floor.payload ? r.floor : (r.groups && r.groups.payload ? r.groups : (r.status || r.floor));
    if (!cur || !cur.payload) { box.innerHTML = `<p class="warn">${esc(r.limit || L('No supported transfer for this venue.', 'Для этого здания нет поддерживаемой передачи.'))}</p>`; return; }
    S.atlasSigned ??= new Map(); S.atlasSigned.set(S.u, r.op_rev ?? cur.op_rev ?? null);
    const left = cur.expires_at ? Math.max(0, cur.expires_at - Math.floor(Date.now() / 1000)) : null;
    const kind = cur === r.groups ? L('16 logical sectors · compact 0x05', '16 логических секторов · компактный 0x05') : cur === r.floor ? L('full floor · signed v1', 'весь этаж · подписанный v1') : L('compact 0x05 status', 'компактный статус 0x05');
    box.innerHTML = `<figure class="qr-block k-data"><figcaption><span class="qr-badge">${esc(L('3 · Update floor', '3 · Получить обстановку'))}</span>${r.groups && r.floor ? `<span class="seg"><button type="button" data-v="groups" aria-pressed="${D.view === 'groups'}">16</button><button type="button" data-v="floor" aria-pressed="${D.view === 'floor'}">${esc(L('full', 'весь'))}</button></span>` : ''}</figcaption>${qrSvg(cur.payload, 'q-data')}
      <code class="qr-line">${esc(kind)} · op ${r.op_rev} · ${cur.chars || cur.payload.length} chars${left != null ? ` · ${L('valid', 'действует')} ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : ''}</code>
      <p class="small">${esc(L('Scan inside the prepared receiver with “Scan Data-QR” (works in airplane mode). Showing this code is not proof of receipt; only the phone can verify the signature.', 'Сканируйте внутри приёмника кнопкой «Scan Data-QR» (работает в авиарежиме). Показ кода не доказывает получение; подпись проверяет только телефон.'))}</p>
      ${cur === r.groups ? `<p class="small warn">${esc(L('16 sectors are a conservative abstraction of the 39 rooms: a person in one room means “person somewhere in this sector”; mixed sectors stay unresolved; exact rooms, all flags and the incident mode are not transmitted.', '16 секторов — осторожное обобщение 39 комнат: человек в одной комнате = «человек где-то в секторе»; смешанные секторы остаются нерешёнными; точные комнаты, все флаги и режим не передаются.'))}</p>` : ''}
      <div class="row"><span class="sender-state mono">${esc(D.sound === 'playing' ? L('sender: sound playing', 'отправитель: звук идёт') : D.sound === 'emitted' ? L('sender: sound played once — receipt unknown', 'отправитель: звук проигран — приём неизвестен') : D.sound === 'failed' ? L('sound failed', 'звук не удался') : L('SWEEP · Ed25519 signed · awaiting receiver verification', 'Подпись SWEEP · Ed25519 · проверка на телефоне'))}</span>
      <button class="small-action" id="sound" type="button" ${cur === r.floor ? 'disabled' : ''}>♪ ${esc(L('Play sound (status only)', 'Звук (только статус)'))}</button><button class="small-action" id="reprep" type="button">${esc(L('Prepare again', 'Подготовить заново'))}</button></div></figure>`;
    box.querySelectorAll('[data-v]').forEach((b) => { b.onclick = () => { D.view = b.dataset.v; draw(); }; });
    box.querySelector('#reprep').onclick = prep;
    box.querySelector('#sound').onclick = async () => {
      if (D.sound === 'playing') return; D.sound = 'playing'; draw();
      try { await loadGgwave(); if (!audioMod) { const m = await import('/static/audio.js'); audioMod = new m.ConsoleAudio({}); } await Promise.race([audioMod.playPacket(cur.payload, 'GGWAVE_PROTOCOL_AUDIBLE_FAST'), new Promise((_, j) => setTimeout(() => j(new Error('timeout')), 15000))]); D.sound = 'emitted'; } catch { D.sound = 'failed'; }
      draw();
    };
  };
  const prep = async () => {
    try { D.r = await ctx.api(`/api/sessions/${S.u}/transfer`, { method: 'POST', body: JSON.stringify({ expected_op_rev: S.live.op_rev }) }); D.sound = null; draw(); }
    catch (e) { ctx.toast(e.message, 'err'); }
  };
  draw();
  const tick = setInterval(() => { if (!document.body.contains(sh.el.querySelector('.qr3'))) { clearInterval(tick); return; } if (D.r && D.sound !== 'playing') draw(); }, 1000);
}

// ------------------------------------------------------------------ Record report (coordinator typed) → proposal → Apply
function record(ctx, arg = {}) {
  const S = ctx.S;
  const draftKey = S.u + '/' + (arg.slot ?? '');
  S.reportDrafts ??= new Map();
  const draftText = arg.text ?? S.reportDrafts.get(draftKey) ?? (arg.slot != null ? S.manifest.zones[arg.slot].name + ' ' : '');
  const sh = frame(ctx, esc(t('record')), `<p class="small">${esc(L('Type what a person reported, naming the room. You will see the proposal first; nothing changes until Apply.', 'Напишите, что сообщили, назвав комнату. Сначала будет предложение; ничего не изменится до «Применить».'))}</p>
    <textarea id="recT" rows="3" maxlength="1000">${esc(draftText)}</textarea>
    <div class="row"><button class="action-paper" id="recGo" type="button">${esc(L('Show proposal', 'Показать предложение'))}</button></div><div id="recOut"></div>`);
  sh.q('#recT').oninput = (e) => { S.reportDrafts.set(draftKey, e.target.value); };
  sh.q('#recGo').onclick = async () => {
    const text = sh.q('#recT').value.trim(); if (!text) return;
    try {
      const p = await ctx.api('/api/reports/analyze', { method: 'POST', body: JSON.stringify({ session_uuid: S.u, request_id: 'an-' + Math.random().toString(36).slice(2, 14), source: 'typed', engine: 'rules', transcript: text, expected_op_rev: S.live.op_rev, callsign: 'Coordinator' }) });
      const rows = (p.items || []).map((x) => `<div class="pc-row"><b>${esc(S.manifest.zones[x.slot].name)}</b><span class="was">${esc(t('before'))}: ${esc(t('states')[x.before.inspection])}${x.before.door === 'LOCKED' ? ' + ' + esc(t('locked')) : ''}${x.before.smoke ? ' + ' + esc(t('smoke')) : ''}</span><span class="arrow">→</span><span class="now">${esc(t('states')[x.after.inspection])}${x.after.door === 'LOCKED' ? ' + ' + esc(t('locked')) : ''}${x.after.smoke ? ' + ' + esc(t('smoke')) : ''}</span></div>`).join('');
      sh.q('#recOut').innerHTML = `<div class="proposal">${rows || `<p>${esc(p.issue || p.reason || L('No room change proposed.', 'Изменений не предложено.'))}</p>`}</div>${p.status === 'READY_TO_APPLY' ? `<button class="apply-report" id="recApply" type="button">${esc(t('apply'))} →</button>` : `<p class="small muted">${esc(p.status)}</p>`}`;
      if (sh.q('#recApply')) sh.q('#recApply').onclick = async () => {
        try { await ctx.api('/api/reports/commit', { method: 'POST', body: JSON.stringify({ session_uuid: S.u, proposal_id: p.proposal_id, expected_op_rev: S.live.op_rev, request_id: 'cm-' + Math.random().toString(36).slice(2, 14) }) }); S.reportDrafts.delete(draftKey); sh.close(); await ctx.refresh(); ctx.toast(t('applied'), 'ok'); }
        catch (e) { ctx.toast(e.message, 'err'); }
      };
    } catch (e) { sh.q('#recOut').innerHTML = `<p class="warn">${esc(e.message)}</p>`; }
  };
}

// ------------------------------------------------------------------ Team & roles
function team(ctx, arg = {}) {
  const S = ctx.S; const v = S.live;
  const tasks = { inspect: L('inspect', 'осмотреть'), recheck: L('recheck', 'перепроверить'), check_access: L('check access', 'проверить доступ'), check_power: L('check power', 'проверить питание'), escort: L('escort', 'сопроводить') };
  const sh = frame(ctx, esc(t('team')), `
    <table class="roles"><thead><tr><th>${esc(L('Role', 'Роль'))}</th><th>${esc(L('Sees', 'Видит'))}</th><th>${esc(L('Can do', 'Может'))}</th></tr></thead><tbody>
    <tr><td><b>${esc(L('Warden · field phone', 'Дежурный · телефон'))}</b></td><td>${esc(L('own callsign, own drafts and delivery receipts, approved summary', 'свой позывной, свои черновики и квитанции, утверждённую сводку'))}</td><td>${esc(L('hold-to-talk, review, send, retry, type, request help', 'рация, проверка, отправка, повтор, текст, запрос помощи'))}</td></tr>
    <tr><td><b>${esc(L('Coordinator · this Mac', 'Координатор · этот Mac'))}</b></td><td>${esc(L('original audio, full transcripts, proposals, queue, team, assistant', 'исходное аудио, расшифровки, предложения, очередь, команда, ассистент'))}</td><td>${esc(L('review, clarify, keep unverified, Apply, assign checks, hand off a revision, confirm returns', 'проверить, уточнить, оставить непроверенным, применить, поручить, передать ревизию, подтвердить возврат'))}</td></tr>
    <tr><td><b>${esc(L('Responder · prepared iPhone', 'Спасатель · подготовленный iPhone'))}</b></td><td>${esc(L('last verified snapshot: venue, revision, age, expiry, sectors', 'последний проверенный снимок: здание, ревизия, возраст, срок, секторы'))}</td><td>${esc(L('scan data QR or receive sound, inspect sectors, send a return for coordinator review', 'сканировать QR или принять звук, смотреть секторы, отправить возврат на проверку'))}</td></tr></tbody></table>
    <h3>${esc(L('Assign a check', 'Поручить проверку'))}</h3><p class="small muted">${esc(L('A duty assignment never changes a room fact.', 'Поручение никогда не меняет факт о комнате.'))}</p>
    <div class="form-row"><label>${esc(L('Room', 'Комната'))} <select id="aSlot">${S.manifest.zones.map((z) => `<option value="${z.slot}" ${arg.slot === z.slot ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}</select></label>
    <label>${esc(L('Task', 'Задача'))} <select id="aTask">${Object.entries(tasks).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
    <label>${esc(L('Callsign', 'Позывной'))} <input id="aWho" maxlength="24" value="Alpha"></label><button class="action-paper" id="aGo" type="button">${esc(L('Assign', 'Поручить'))}</button></div>
    <h3>${esc(L('Assignments', 'Поручения'))}</h3><div id="aList">${(v.assignments || []).map((a) => `<div class="link-row">${esc(a.assignee)} · ${esc(tasks[a.task] || a.task)} · ${esc(S.manifest.zones[a.slot].name)} · <span class="mono">${esc(a.state)} · op ${a.op_rev}</span></div>`).join('') || `<p class="muted small">${esc(L('None yet.', 'Пока нет.'))}</p>`}</div>`);
  sh.q('#aGo').onclick = async () => {
    try { await ctx.api(`/api/sessions/${S.u}/assignments`, { method: 'POST', body: JSON.stringify({ request_id: 'as-' + Math.random().toString(36).slice(2, 14), expected_op_rev: S.live.op_rev, slot: +sh.q('#aSlot').value, task: sh.q('#aTask').value, assignee: sh.q('#aWho').value.trim() }) }); await ctx.refresh(); sh.close(); open(ctx, 'team'); }
    catch (e) { ctx.toast(e.message, 'err'); }
  };
}

// Technology by phase. A component health check establishes availability; a report or receipt establishes use.
async function tech(ctx) {
  const sh = frame(ctx, esc(L('How it works · technologies', 'Технологии по этапам')), '<div id="techStages" aria-live="polite"></div>', 'wide stage-technology');
  const panel = sh.q('#techStages');
  panel.textContent = L('Checking this Mac…', 'Проверяю компоненты на этом Mac…');
  const { S } = ctx;
  const id = S.u;
  const draftId = S.geo?.source?.draft;
  const [h, model, photo] = await Promise.all([
    ctx.api('/api/health').catch(() => ({})),
    ctx.api('/api/assistant/status').catch(() => ({})),
    draftId ? ctx.api('/api/plan/drafts/' + encodeURIComponent(draftId)).catch(() => null) : null,
  ]);
  if (!panel.isConnected || S.u !== id) return;
  const state = k => {
    const v = h[k]?.state;
    return ({ready: L('ready on this Mac','готов на этом Mac'), off: L('off','выключен'), error: L('unavailable','недоступен')})[v] || v || L('status unavailable','статус недоступен');
  };
  const reports = S.inbox || [];
  const asr = reports.filter(r => r.transcription?.status === 'DONE' && /whisper/i.test(r.transcription.engine || ''));
  const qwen = reports.filter(r => r.proposal?.engine === 'qwen');
  const applied = reports.filter(r => r.applied_op_rev != null).length;
  const rev = S.live?.op_rev;
  const signed = S.atlasSigned?.get(id);
  const voice = S.atlasVoice?.get(id);
  const block = (phase, title, text, proof='') => `<section class="tech-step"><span class="tech-phase">${esc(phase)}</span><h3>${esc(title)}</h3><p>${esc(text)}</p>${proof ? `<small class="tech-proof">${esc(proof)}</small>` : ''}</section>`;
  const before = L('Before the incident','До инцидента'), during = L('During the incident','Во время инцидента'), after = L('After the incident','После инцидента');
  const planOrigin = photo?.ocr?.engine ? L('Current draft · ','Движок текущего черновика · ') + photo.ocr.engine :
    S.geo?.template ? L('Current floor · prepared KALLE geometry traced from photographs.','Текущий этаж · подготовленная модель KALLE, обведённая по фотографиям.') : L('The current floor has no recorded OCR engine.','Для текущего этажа движок распознавания не указан.');
  const student = model.distil?.state === 'training planned' ? L('training planned; no checkpoint loaded','обучение запланировано, модель ещё не загружена') : model.distil?.state || L('status unavailable','статус недоступен');
  const counts = S.live?.counts;
  const allowVoice = id && counts && h.Phonon?.state === 'ready' && h.egress_policy === 'LOCAL_ONLY';
  panel.innerHTML = `<div class="tech-stages">${[
    block(before,L('Turn a plan into rooms','Подготовить план'), L('The local importer reads names and traces candidate outlines. A coordinator reviews the draft. Google Gemini is a separate optional connected import.','Локальный импорт читает названия и предлагает контуры. Координатор проверяет черновик. Google Gemini доступен отдельно при подготовке с интернетом.'),planOrigin),
    block(during,L('Hear the field report','Принять доклад'),L('The field phone sends its recording to the Mac over local Wi-Fi. Whisper transcribes English speech on the Mac.','Телефон отправляет запись по общей Wi-Fi сети. Whisper распознаёт английскую речь на Mac.'),L('Whisper · ','Whisper · ')+state('Whisper')+' · '+L(`completed transcripts in this inbox: ${asr.length}`,`готовых расшифровок Whisper в этой очереди: ${asr.length}`)),
    block(during,L('Check the correction','Разобрать поправку'),L('Qwen or the rules propose the room and status. The verifier checks the quotation. The coordinator chooses Apply.','Qwen или правила предлагают комнату и статус. Проверяющий модуль сверяет цитату. Координатор нажимает «Применить».'),L(`Qwen proposals in this inbox: ${qwen.length}. Distil Labs · ${student}.`,`Предложений Qwen в этой очереди: ${qwen.length}. Distil Labs · ${student}.`)),
    block(during,L('Record the decision','Сохранить решение'),L('ClickHouse chDB stores reports and decisions on this Mac. The map shows the committed revision.','ClickHouse chDB хранит доклады и решения на этом Mac. На плане видна подтверждённая ревизия.'),`chDB · ${state('chDB')} · ${L('Current revision','Текущая ревизия')} ${rev ?? '—'} · ${L('Applied inbox reports','Применено из очереди')}: ${applied}`),
    block(during,L('Read the counts aloud','Озвучить сводку'),L('Gradium Phonon reads the approved counts aloud in English. The coordinator can generate a local recording below.','Gradium Phonon озвучивает подтверждённые показатели на английском. Запись для прослушивания можно подготовить ниже.'),`Gradium Phonon · ${state('Phonon')}${voice ? ' · '+L('Audio prepared in this tab','Запись подготовлена в этой вкладке')+' · op '+voice.rev : ''}`),
    block(during,L('Hand the floor to the responder','Передать этаж спасателю'),L('SWEEP signs the snapshot with Ed25519. The prepared phone reads the QR or receives the compact status by ggwave sound. Verification happens on that phone.','SWEEP подписывает снимок с помощью Ed25519. Подготовленный телефон считывает QR либо принимает компактный статус звуком ggwave. Подпись проверяется на телефоне.'), signed != null ? L('Signed in this tab · op ','Подписано в этой вкладке · op ')+signed : L('Receipt is confirmed on the responder phone.','Подтверждение приёма видно на телефоне спасателя.')),
    block(after,L('Export the drill journal','Экспортировать журнал'),L('ClickHouse Cloud offers an optional connected export after the incident. The local workflow uses chDB.','После инцидента журнал можно отдельно выгрузить в ClickHouse Cloud. Во время работы используется локальный chDB.'),`ClickHouse Cloud · ${state('ClickHouseCloud')}`),
  ].join('')}</div>
    ${allowVoice ? `<button class="small-action" id="techVoice" type="button">${esc(L('Prepare English audio briefing · Phonon', 'Подготовить аудиосводку EN · Phonon'))}</button><div id="techVoiceStatus" role="status"></div>` : ''}
    <details><summary>${esc(L('Partner evidence and scope','Что подтверждено по партнёрам'))}</summary><p>${esc(L('Aikido and Cortea have no connected vendor report in this build. F13 has no recorded integration. SWEEP implements its own signature checks. Distil Labs needs a trained checkpoint and a measured local run.','В этой сборке нет подключённого отчёта Aikido или Cortea и зафиксированной интеграции F13. Подпись проверяет SWEEP. Для подтверждения участия Distil Labs нужны обученная модель и измеренный локальный прогон.'))}</p></details>`;
  if (!allowVoice) return;
  const button = sh.q('#techVoice'), status = sh.q('#techVoiceStatus');
  button.onclick = async () => {
    button.disabled = true;
    status.textContent = L('Preparing audio on the Mac…','Готовлю запись на Mac…');
    try {
      const text = `Revision ${rev}. Person reported in ${counts.PERSON_INSIDE} rooms. Recheck ${counts.UNCONFIRMED}. Reported clear ${counts.REPORTED_CLEAR}. No report ${counts.NO_REPORT}.`;
      const job = await ctx.api('/api/dispatch-tts',{method:'POST',body:JSON.stringify({text})});
      if (!/^\/api\/tts\/[\w-]+\.wav$/.test(job.tts_url || '')) throw new Error(L('No local audio URL','Нет локальной записи'));
      const end = Date.now() + 25000;
      while (panel.isConnected && Date.now() < end) {
        const res = await fetch(job.tts_url, {cache:'no-store'});
        if (res.status === 202) { await new Promise(resolve=>setTimeout(resolve,700)); continue; }
        if (!res.ok || !res.headers.get('content-type')?.includes('audio/wav')) throw new Error('HTTP '+res.status);
        const wav = await res.blob();
        if (wav.size <= 44) throw new Error(L('The audio is empty','Запись пуста'));
        if (!panel.isConnected) return;
        S.atlasVoice ??= new Map(); S.atlasVoice.set(id,{rev});
        status.textContent = L('Audio ready · op ','Запись готова · op ')+rev;
        const player=document.createElement('audio'); player.controls=true; player.src=job.tts_url; status.append(player);
        return;
      }
      throw new Error(L('No audio returned yet','Запись ещё не готова'));
    } catch (err) { if (panel.isConnected) status.textContent=String(err.message); }
    finally { button.disabled=false; }
  };
}

// ------------------------------------------------------------------ Review & finish (closure policy; exceptions need a written reason)
async function finish(ctx) {
  const S = ctx.S; const c = await ctx.api(`/api/sessions/${S.u}/closure`);
  const nm = (xs) => (xs || []).map((i) => (typeof i === 'number' ? S.manifest.zones[i].name : (i.name || i))).join(', ');
  const rows = [['unchecked', L('No report', 'Нет доклада')], ['unconfirmed', L('Recheck required', 'Нужна перепроверка')], ['locked', L('Door locked / no access', 'Дверь заперта / нет доступа')], ['person_inside', L('Person reported', 'Есть человек')], ['prevention', L('Mandatory tasks not ticked', 'Не отмечены обязательные задачи')], ['pending_responders', L('Unreviewed responder returns', 'Непроверенные возвраты спасателей')]]
    .filter(([k]) => (c[k] || []).length).map(([k, l]) => `<tr><td><b>${esc(l)}</b></td><td class="mono">${(c[k] || []).length}</td><td class="small">${esc(nm(c[k]).slice(0, 400))}</td></tr>`).join('');
  const sh = frame(ctx, esc(L('Review & finish', 'Проверить и завершить')), `
    ${c.clean ? `<p>${esc(L('Every room has an accepted clear report and nothing is open.', 'У всех комнат есть принятый доклад «чисто», открытых вопросов нет.'))}</p>` : `<p class="warn">${esc(L('The sweep is not clean. These exceptions stay visible in any record:', 'Обход не завершён чисто. Эти исключения останутся в любой записи:'))}</p><table class="tech"><tbody>${rows}</tbody></table>`}
    <p class="small muted">${esc(c.scope_notice || '')}</p>
    ${c.clean ? '' : `<label class="small">${esc(L('Written reason to sign off with exceptions (at least 6 characters)', 'Письменная причина для завершения с исключениями (не менее 6 символов)'))}<textarea id="fReason" rows="2" maxlength="300"></textarea></label>`}
    <div class="row"><button class="action-paper" id="fKeep" type="button">${esc(L('Keep the sweep open', 'Оставить обход открытым'))}</button><button class="action-red" id="fSign" type="button">${esc(c.clean ? L('Sign the clearance', 'Подписать завершение') : L('Sign off with exceptions', 'Завершить с исключениями'))}</button></div><div id="fOut"></div>`);
  sh.q('#fKeep').onclick = sh.close;
  sh.q('#fSign').onclick = async () => {
    const reason = sh.q('#fReason') ? sh.q('#fReason').value.trim() : null;
    if (!c.clean && (!reason || reason.length < 6)) { sh.q('#fOut').innerHTML = `<p class="warn">${esc(L('A written reason is required.', 'Нужна письменная причина.'))}</p>`; return; }
    try { const r = await ctx.api(`/api/sessions/${S.u}/signoff`, { method: 'POST', body: JSON.stringify(reason ? { reason } : {}) }); sh.q('#fOut').innerHTML = `<p><b>${esc(r.title || r.decision)}</b> · ${esc(r.decision)}</p>`; }
    catch (e) { sh.q('#fOut').innerHTML = `<p class="warn">${esc((e.body && (e.body.title || e.body.decision)) || e.message)}</p>`; }
  };
}
