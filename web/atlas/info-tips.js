// "i" badges + partner popovers for the console, "Prepare a building", the recorded demo and the evidence page.
// One registry, one renderer. Opens on hover and keyboard focus, toggles on tap; stays open while the pointer is over the
// badge or the popover; closes on Escape, outside interaction or leaving both. Every status line comes from /api/health and
// /api/stack at the moment it opens: missing evidence is shown as missing, never as green.
const ru = () => document.documentElement.lang === 'ru';
const T = (en, r) => (ru() ? r : en);
let live = { t: 0, h: {}, s: {} };
async function evidence() {
  if (Date.now() - live.t < 20000) return live;
  const get = (p) => fetch(p, { cache: 'no-store', credentials: 'same-origin', redirect: 'error' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const [h, s] = await Promise.all([get('/api/health'), get('/api/stack')]);
  live = { t: Date.now(), h, s }; return live;
}
const st = (x) => (x && x.state) || 'off';
const model = (h) => ((h.Qwen || {}).detail || '').replace(/^model /, '').replace(/\.gguf$/, '');
const gemModel = (s) => (((s.gemini || {}).detail || '').split(' ')[0]) || 'Gemini';

// partner → strip (target attribution) and the measured status [active?, text]
const PARTNERS = {
  distil: {
    strip: () => T('Powered by Distil Labs · Offline Fine-Tuned SLM (0 cloud calls)', 'Distil Labs · офлайн дообученная SLM (0 облачных вызовов)'),
    status: ({ h, s }) => /distil/i.test(model(h))
      ? [true, T(`Active on this Mac: ${model(h)}`, `Работает на этом Mac: ${model(h)}`) + ((s.distil || {}).measured ? ` · ${((s.distil.measured.f1) * 100).toFixed(1)}% F1 vs ${((s.distil.measured.base_f1) * 100).toFixed(1)}% ${T('base', 'база')} (${s.distil.measured.set})` : '')]
      : (s.distil || {}).state === 'measured' ? [false, (s.distil || {}).detail]
      : [false, T(`Fine-tuned student not active in this build — the base ${model(h) || 'local model'} answers on this Mac (0 cloud calls).`, `Дообученная модель в этой сборке не активна — отвечает базовая ${model(h) || 'локальная модель'} на этом Mac (0 облачных вызовов).`)],
  },
  gradium: {
    strip: () => T('Powered by Gradium · Phonon 31M Local Voice Read-Back', 'Gradium · Phonon 31M, локальная озвучка переспроса'),
    status: ({ h }) => st(h.Phonon) === 'ready' ? [true, T(`Active on this Mac: ${(h.Phonon || {}).detail}`, `Работает на этом Mac: ${(h.Phonon || {}).detail}`)]
      : [false, T(`Not active: ${(h.Phonon || {}).detail || 'off'} — captions only`, `Не активно: ${(h.Phonon || {}).detail || 'выкл.'} — только субтитры`)],
  },
  clickhouse: {
    strip: () => T('Powered by ClickHouse · Embedded chDB · Append-Only Audit Journal', 'ClickHouse · встроенный chDB · журнал только на добавление'),
    status: ({ h }) => st(h.chDB) === 'ready'
      ? [true, T('Active: embedded chDB journal on this Mac. Append-only by design, not an immutability guarantee; signed exports use SWEEP\'s own Ed25519 key.', 'Работает: встроенный журнал chDB на этом Mac. Только добавление по устройству, не гарантия неизменности; выгрузки подписывает собственный ключ Ed25519 SWEEP.')]
      : [false, T('Journal not available', 'Журнал недоступен')],
  },
  gemini: {
    strip: ({ s }) => T(`Powered by Google DeepMind · ${gemModel(s)} (Day-0 & Post-Drill, 0 calls during incident)`, `Google DeepMind · ${gemModel(s)} (подготовка и разбор, 0 вызовов во время инцидента)`),
    status: ({ s, h }) => st(s.gemini) === 'ready'
      ? [true, T(`Configured: ${(s.gemini || {}).detail}. Needs an explicit internet confirmation; refused during an incident (${h.egress_policy || 'policy unknown'}).`, `Настроено: ${(s.gemini || {}).detail}. Нужно явное подтверждение выхода в интернет; во время инцидента запрещено (${h.egress_policy || 'политика неизвестна'}).`)]
      : [false, T('Not configured on this Mac (no GEMINI_API_KEY)', 'Не настроено на этом Mac (нет GEMINI_API_KEY)')],
  },
  aikido: {
    strip: ({ h }) => ((h.Aikido || {}).state === 'verified' && (h.Aikido || {}).open_issues === 0 && (h.Aikido || {}).sast_and_dependencies)
      ? T('Secured by Aikido Security · SAST & Dependency Verified', 'Aikido Security · проверены SAST и зависимости') : T('Aikido Security · repository scan', 'Aikido Security · скан репозитория'),
    status: ({ h }) => { const a = h.Aikido || {}; return [a.state === 'verified' && a.open_issues === 0, a.detail || T('No Aikido result on this Mac', 'Нет результата Aikido на этом Mac')]; },
  },
  f13: {
    strip: () => T('Powered by F13 · Deterministic Vector Floor Sheet (.svg)', 'F13 · детерминированная векторная схема этажа (.svg)'),
    status: ({ h }) => (h.F13 || {}).state === 'used' ? [true, (h.F13 || {}).detail]
      : [false, T('Drawn by SWEEP\'s local deterministic renderer; the F13 API has not been verified by a real response in this build.', 'Рисует локальный детерминированный рендерер SWEEP; API F13 в этой сборке не подтверждён реальным ответом.')],
  },
};

// [selector, title EN, title RU, text EN, text RU, partner?, inline?]
const TIPS = [
  ['#netBadge', 'Network', 'Сеть', 'Speech, report understanding, voice and the journal run on this Mac; no cloud AI service is called during an incident. With the public HTTPS bridge on, phone traffic reaches this Mac through a tunnel and leaves the building network.', 'Речь, разбор докладов, голос и журнал работают на этом Mac; облачные ИИ-сервисы во время инцидента не вызываются. С публичным HTTPS-мостом трафик телефонов идёт через туннель и выходит из сети здания.', 'aikido'],
  ['#toolRadio', 'iPhone radio', 'Рация на iPhone', 'Phones join by QR, hold to talk, release to send. The Mac reads the report back; a “No” blocks Apply for that reading.', 'Телефоны подключаются по QR: удерживайте и говорите, отпустите — отправлено. Mac переспрашивает; «Нет» блокирует применение.', 'gradium'],
  ['#toolAI', 'Offline AI', 'Офлайн-ИИ', 'Answers from current reports with quotes; retracted statements are shown as changed, never as current.', 'Отвечает по текущим докладам с цитатами; отменённое показывается как изменённое.', 'distil'],
  ['#pGeminiLbl', 'Scan with Gemini Vision', 'Распознать в Gemini Vision', 'Day 0, connected: a photo of the posted plan becomes a validated venue model that you review; then everything runs offline.', 'Подготовка, с интернетом: фото плана превращается в проверенную модель здания, которую вы проверяете; дальше всё офлайн.', 'gemini'],
  ['#gemAnalyze', 'Analyze Drill with Gemini', 'Разбор учения в Gemini', 'After the drill: neutral room codes and timings only; names stay on this Mac.', 'После учения: только коды комнат и тайминги; названия остаются на Mac.', 'gemini'],
  ['#dlSvg', 'Floor report (.svg)', 'Схема этажа (.svg)', 'Vector sheet of the applied revision: outlines, statuses, locked doors, legend, plan hash.', 'Векторная схема применённой ревизии: контуры, статусы, запертые двери, легенда, хеш плана.', 'f13'],
  ['#dmCap', 'Narration', 'Озвучка', 'Spoken lines and the read-back in the recorded demo.', 'Голос и переспрос в записанном демо.', 'gradium'],
  ['#vReplay', 'Replay', 'Повтор', 'Replays earlier revisions from the journal; live data is unchanged.', 'Показывает прежние ревизии из журнала; живые данные не меняются.', 'clickhouse'],
  ['#techStrip [data-partner="distil"]', 'Report understanding', 'Разбор докладов', 'A small local model turns the transcript into a proposed room change; a rule verifier checks it.', 'Небольшая локальная модель превращает расшифровку в предложение; правило-верификатор его проверяет.', 'distil', true],
  ['#techStrip [data-partner="gemini"]', 'Gemini', 'Gemini', 'Day-0 plan photo import and post-drill review, both outside incidents.', 'Импорт фото плана в День 0 и разбор после учения — оба вне происшествия.', 'gemini', true],
  ['#techStrip [data-partner="clickhouse"]', 'Journal & replay', 'Журнал и повтор', 'Every applied change is a journal event; Replay reads it back.', 'Каждое применённое изменение — событие журнала; «Повтор» читает его.', 'clickhouse', true],
  ['#techStrip [data-partner="gradium"]', 'Spoken read-back', 'Голосовой переспрос', 'Local voice for read-back and narration.', 'Локальный голос для переспроса и озвучки.', 'gradium', true],
  ['#techStrip [data-partner="f13"]', 'Floor report (.svg)', 'Схема этажа (.svg)', 'Vector sheet of the applied revision for the drill record.', 'Векторная схема применённой ревизии для записи учения.', 'f13', true],
  ['#techStrip [data-partner="aikido"]', 'Security scan', 'Скан безопасности', 'Repository scan for SAST and dependency issues.', 'Скан репозитория: SAST и зависимости.', 'aikido', true],
];

let pop = null, openFor = null, openTip = null, hideTimer = 0;
function ensurePop() {
  if (pop) return pop;
  pop = document.createElement('div'); pop.id = 'infoPop'; pop.setAttribute('role', 'tooltip'); pop.hidden = true;
  pop.addEventListener('mouseenter', () => clearTimeout(hideTimer));
  pop.addEventListener('mouseleave', () => scheduleHide());
  document.body.append(pop);
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('.info-tip')) close(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  addEventListener('resize', close);
  new MutationObserver(() => { if (!pop.hidden && openTip) void render(openTip); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  return pop;
}
function close() { clearTimeout(hideTimer); if (pop) pop.hidden = true; if (openFor) openFor.setAttribute('aria-expanded', 'false'); openFor = null; openTip = null; }
function scheduleHide() { clearTimeout(hideTimer); hideTimer = setTimeout(close, 220); }
async function render(tip) {
  const p = ensurePop(); const [, en, r, enT, ruT, partner] = tip;
  if (partner && Date.now() - live.t > 20000) await evidence();
  if (openTip !== tip) return;
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; n.textContent = text; return n; };
  const parts = [];
  if (partner) parts.push(mk('div', 'ip-strip', PARTNERS[partner].strip(live)));
  parts.push(mk('b', '', T(en, r)), mk('p', '', T(enT, ruT)));
  if (partner) { const [ok, text] = PARTNERS[partner].status(live); parts.push(mk('p', 'ip-status ' + (ok ? 'ok' : 'pending'), (ok ? '● ' : '○ ') + text)); }
  p.replaceChildren(...parts);
}
function place(badge) {
  const a = badge.getBoundingClientRect(), w = pop.offsetWidth, ht = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, a.left + a.width / 2 - w / 2)) + 'px';
  pop.style.top = (a.bottom + 8 + ht < innerHeight ? a.bottom + 8 : Math.max(8, a.top - ht - 8)) + 'px';
}
async function open(badge, tip) {
  clearTimeout(hideTimer);
  ensurePop();
  if (openFor === badge && !pop.hidden) return;                         // idempotent: focus after mouseenter keeps it open
  if (openFor) openFor.setAttribute('aria-expanded', 'false');
  openFor = badge; openTip = tip; badge.setAttribute('aria-expanded', 'true');
  pop.hidden = false; place(badge);
  await render(tip); if (openFor === badge) place(badge);
}
function badgeFor(tip, key) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'info-tip'; b.textContent = 'i'; b.dataset.tipFor = tip[0]; b.dataset.tipKey = key;
  b.setAttribute('aria-label', T('What is this: ' + tip[1], 'Что это: ' + tip[2])); b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-describedby', 'infoPop');
  b.addEventListener('mouseenter', () => open(b, tip));
  b.addEventListener('mouseleave', () => scheduleHide());
  b.addEventListener('focus', () => open(b, tip));
  b.addEventListener('blur', () => scheduleHide());
  let wasOpen = false;                                                  // state before the gesture (touch also fires mouseenter/focus)
  b.addEventListener('pointerdown', () => { wasOpen = openFor === b && !!pop && !pop.hidden; });
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (e.pointerType && e.pointerType !== 'mouse' && wasOpen) close(); else open(b, tip); });
  return b;
}
function placeBadges() {
  for (const tip of TIPS) {
    document.querySelectorAll(tip[0]).forEach((el, i) => {
      const key = tip[0] + '#' + i;
      let b = document.querySelector(`.info-tip[data-tip-key="${CSS.escape(key)}"]`);
      if (!el.getClientRects().length) { if (b) b.hidden = true; return; }
      if (tip[6]) {                                                      // inline: the element itself opens the popover (no badge)
        if (!el.dataset.tipBound) { el.dataset.tipBound = '1'; let was = false;
          el.addEventListener('mouseenter', () => open(el, tip)); el.addEventListener('mouseleave', () => scheduleHide());
          el.addEventListener('focus', () => open(el, tip)); el.addEventListener('blur', () => scheduleHide());
          el.addEventListener('pointerdown', () => { was = openFor === el && !!pop && !pop.hidden; });
          el.addEventListener('click', (e) => { if (e.pointerType && e.pointerType !== 'mouse' && was) close(); else open(el, tip); }); }
        return;
      }
      if (!b) b = badgeFor(tip, key);
      b.hidden = false;
      if (el.matches('button, a, select, input, label, summary')) { if (el.nextElementSibling !== b) el.after(b); }   // never inside a control
      else if (b.parentElement !== el) el.append(b);
    });
  }
}
let queued = false;
const schedule = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; placeBadges(); }); };
export function initInfoTips() {
  void evidence(); placeBadges();
  new MutationObserver((list) => {
    if (list.every((m) => [...m.addedNodes, ...m.removedNodes].every((n) => n.nodeType === 1 && (n.classList.contains('info-tip') || n.id === 'infoPop')))) return;
    schedule();
  }).observe(document.body, { childList: true, subtree: true });
  addEventListener('resize', schedule);
}
