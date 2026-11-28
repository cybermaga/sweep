// Small "i" badges next to each console feature. One shared popover explains what the feature does and what it does not do.
// Text only (no HTML from data); EN/RU follows the console language at the moment the badge is opened.
const TIPS = [
  ['#netBadge', 'Network', 'Сеть',
    'Speech recognition, report understanding, voice and the journal run on this Mac; no cloud AI service is called. When the public HTTPS bridge is on, phones reach this Mac through a tunnel, so their traffic leaves the building network.',
    'Распознавание речи, разбор доклада, голос и журнал работают на этом Mac; облачные ИИ-сервисы не вызываются. Когда включён публичный HTTPS-мост, телефоны подключаются через туннель, и их трафик выходит из сети здания.'],
  ['#spWorld', '3D views', '3D-виды',
    'Three looks of the same 3D model. Rooms, walls and statuses come from the floor plan and reports; doors, trees and furniture are illustration.',
    'Три вида одной и той же 3D-модели. Комнаты, стены и статусы — из плана этажа и докладов; двери, деревья и мебель — иллюстрация.'],
  ['#spCounts', 'Room totals', 'Итоги по комнатам',
    'Counts at the current applied revision: person inside, recheck, clear, no report yet. They change only after a report is applied.',
    'Счётчики на текущей применённой версии: человек внутри, перепроверить, свободно, нет доклада. Меняются только после применения доклада.'],
  ['#regimes', 'Incident type', 'Тип происшествия',
    'Routine sweep, fire and smoke, earthquake, air alert or blackout. It changes which questions matter; the building model stays the same.',
    'Обычный обход, пожар и дым, землетрясение, воздушная тревога или отключение света. Меняет важные вопросы; модель здания та же.'],
  ['#toolRadio', 'iPhone radio', 'Рация на iPhone',
    'Connect phones as field radios: scan the QR, hold to talk, release to send. The phone reads the report back; a “No” blocks Apply for that reading.',
    'Подключение телефонов как раций: сканируйте QR, удерживайте кнопку и говорите, отпустите — отправлено. Телефон переспрашивает; ответ «Нет» блокирует применение.'],
  ['#toolShare', 'Share the map', 'Передать карту',
    'Hands the current applied floor to a responder phone as a signed QR (Ed25519). The phone verifies it and keeps working in airplane mode.',
    'Передаёт текущую применённую обстановку на телефон спасателя подписанным QR (Ed25519). Телефон проверяет подпись и работает в авиарежиме.'],
  ['#toolAI', 'Offline AI', 'Офлайн-ИИ',
    'Ask about the current incident. The local model answers from current reports and quotes them; retracted statements are shown as changed, never cited as current.',
    'Вопросы о текущем происшествии. Локальная модель отвечает по актуальным докладам с цитатами; отменённые слова показываются как изменённые и не цитируются как текущие.'],
  ['#toolInstr', 'Instructions', 'Инструкции',
    'Short steps for the coordinator and for people reporting from the floor.',
    'Короткие шаги для координатора и для тех, кто докладывает с этажа.'],
  ['#railTeam', 'Team & roles', 'Команда и роли',
    'Who is on the floor and what they are asked to do: inspect, recheck, check access or power, escort.',
    'Кто на этаже и что им поручено: осмотреть, перепроверить, проверить доступ или питание, сопроводить.'],
  ['#recordBtn', 'Type a report', 'Ввести доклад',
    'Type what someone reported, naming the room. You see the proposal first; nothing changes on the map until Apply.',
    'Введите, что сообщил человек, назвав комнату. Сначала покажется предложение; карта не меняется до применения.'],
  ['#mapTools', 'Camera', 'Камера',
    'Zoom, rotate and fit the floor. View only; it never changes data.',
    'Масштаб, поворот и весь этаж. Только просмотр, данные не меняются.'],
  ['#card', 'Reports', 'Доклады',
    'Every report becomes a proposal with the exact quote it came from. Review it, then press Apply. Earlier statements that were corrected are kept and struck out.',
    'Каждый доклад становится предложением с точной цитатой. Проверьте и нажмите «Применить». Исправленные ранее слова сохраняются и зачёркиваются.'],
  ['#techStrip', 'Technology', 'Технологии',
    'What runs where, with honest status: used on this Mac, planned, or not used.',
    'Что где работает, с честным статусом: используется на этом Mac, запланировано или не используется.'],
  ['#demoLaunch', '60-second demo', 'Демо за 60 секунд',
    'A recorded drill through the real code paths: voice report, read-back, correction, Apply, signed hand-over.',
    'Записанные учения через настоящий код: голосовой доклад, переспрос, исправление, применение, подписанная передача.'],
];

const ru = () => document.documentElement.lang === 'ru';
let pop = null, openFor = null;

function close() { if (pop) pop.hidden = true; openFor = null; }
function show(badge, tip) {
  if (!pop) {
    pop = document.createElement('div'); pop.id = 'infoPop'; pop.setAttribute('role', 'dialog'); pop.hidden = true;
    document.body.append(pop);
    document.addEventListener('pointerdown', (e) => { if (pop && !pop.hidden && !pop.contains(e.target) && !e.target.closest('.info-tip')) close(); }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    addEventListener('resize', close);
  }
  if (openFor === badge) { close(); return; }
  const [, en, r, enText, ruText] = tip;
  pop.replaceChildren();
  const h = document.createElement('b'); h.textContent = ru() ? r : en;
  const p = document.createElement('p'); p.textContent = ru() ? ruText : enText;
  pop.append(h, p); pop.setAttribute('aria-label', h.textContent); pop.hidden = false; openFor = badge;
  const a = badge.getBoundingClientRect(), w = pop.offsetWidth, ht = pop.offsetHeight;
  const left = Math.max(8, Math.min(innerWidth - w - 8, a.left + a.width / 2 - w / 2));
  const top = a.bottom + 8 + ht < innerHeight ? a.bottom + 8 : Math.max(8, a.top - ht - 8);
  pop.style.left = left + 'px'; pop.style.top = top + 'px';
}

function badgeFor(tip) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'info-tip'; b.textContent = 'i'; b.dataset.tipFor = tip[0];
  b.setAttribute('aria-label', (ru() ? 'Что это: ' + tip[2] : 'What is this: ' + tip[1]));
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); show(b, tip); });
  return b;
}

function place() {
  for (const tip of TIPS) {
    const el = document.querySelector(tip[0]);
    let b = document.querySelector(`.info-tip[data-tip-for="${tip[0]}"]`);
    if (!el || !el.getClientRects().length) { if (b) b.hidden = true; continue; }
    if (!b) b = badgeFor(tip);
    b.hidden = false;
    // Buttons cannot contain buttons: sit right after them. Containers get the badge inside, at the end.
    if (el.matches('button, a, select, input')) { if (el.nextElementSibling !== b) el.after(b); }
    else if (b.parentElement !== el) el.append(b);
  }
}

let queued = false;
const schedule = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; place(); }); };
export function initInfoTips() {
  place();
  new MutationObserver((list) => {
    if (list.every((m) => [...m.addedNodes, ...m.removedNodes].every((n) => n.nodeType === 1 && (n.classList.contains('info-tip') || n.id === 'infoPop')))) return;
    schedule();
  }).observe(document.body, { childList: true, subtree: true });
  addEventListener('resize', schedule);
}
