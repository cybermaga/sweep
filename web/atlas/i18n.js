// SWEEP atlas · EN / RU strings. Operational wording; no claims beyond what the backend reports.
export const STR = {
  en: {
    railText: 'Offline<br>emergency<br>coordination', radio: 'Radio', instructions: 'Instructions', ai: 'Offline AI', share: 'Share with responder',
    record: 'Record on this Mac', prepare: 'Prepare a building', drill: 'Open a drill', replay: 'Replay', team: 'Team & roles', tech: 'Technology & evidence',
    building: 'Building', roomsView: 'Rooms', source: 'Source drawing', person: 'Person', recheck: 'Recheck', clear: 'Clear', noReport: 'No report',
    ofRooms: (n) => `of ${n} rooms`, reportTimeline: 'Report timeline', queue: 'Queue', activity: 'Activity', roomIndex: 'Room index',
    awaiting: 'Awaiting review', applied: 'Applied', apply: 'Apply', clarify: 'Request clarification', keep: 'Keep unverified', play: 'Play original',
    quote: 'Original words', proposed: 'Proposed change', why: 'Why this proposal', uncertain: 'Uncertainty', before: 'now', after: 'proposed',
    noPending: 'No report waiting. Field reports arrive here from Radio; nothing changes the building until you press Apply.',
    respWould: 'Responder would receive', respNote: 'Preview of the current revision · nothing signed until you prepare it',
    drag: 'Drag to rotate · pinch or scroll to zoom · Shift-drag to pan', fit: 'Fit floor', focus: 'Focus selected', rotL: 'Rotate left', rotR: 'Rotate right',
    tiltU: 'Tilt up', tiltD: 'Tilt down', zoomIn: 'Zoom in', zoomOut: 'Zoom out', expand: 'Expand', back: 'Back to console',
    historical: 'Historical view', live: 'Back to live', liveL: 'Live', schematic: 'traced from photographs · not surveyed · not to scale',
    states: { NO_REPORT: 'No report', REPORTED_CLEAR: 'Reported clear', UNCONFIRMED: 'Recheck required', PERSON_INSIDE: 'Person reported' },
    locked: 'Door locked', smoke: 'Smoke reported', modes: { none: 'Routine sweep', fire: 'Fire & smoke', earthquake: 'Earthquake', shelter: 'Air alert / shelter', blackout: 'Blackout' },
    startH: 'What do you want to do?', prepareP: 'Photograph or choose a floor plan. SWEEP reads it on this Mac and drafts an editable model you approve.',
    drillP: 'A clearly labelled rehearsal on KALLE with real sample events and one pending report.', liveP: 'New live incident on an approved building. Every room starts unknown.',
    resume: 'Resume', recent: 'Recent incidents', newLive: 'New live incident', drillTag: 'DRILL · rehearsal records', liveTag: 'LIVE INCIDENT',
    ask: 'Ask a question', fileReport: 'File a report', askHint: 'Questions never change the map. Reports go through review and Apply.',
    q1: 'Who needs help?', q2: (r) => `Why is ${r} marked for recheck?`, q3: (n) => `What changed since revision ${n}?`,
    radioSteps: ['Name the room.', 'Say what you observed.', 'Release to review.', 'Send to coordinator.'],
  },
  ru: {
    railText: 'Офлайн-<br>координация<br>эвакуации', radio: 'Рация', instructions: 'Инструкции', ai: 'Офлайн-ИИ', share: 'Передать спасателю',
    record: 'Записать на этом Mac', prepare: 'Подготовить здание', drill: 'Открыть учения', replay: 'Повтор', team: 'Команда и роли', tech: 'Технологии и доказательства',
    building: 'Здание', roomsView: 'Комнаты', source: 'Исходный чертёж', person: 'Человек', recheck: 'Перепроверка', clear: 'Чисто', noReport: 'Нет доклада',
    ofRooms: (n) => `из ${n} комнат`, reportTimeline: 'Лента докладов', queue: 'Очередь', activity: 'События', roomIndex: 'Список комнат',
    awaiting: 'Ждёт проверки', applied: 'Применено', apply: 'Применить', clarify: 'Запросить уточнение', keep: 'Оставить непроверенным', play: 'Прослушать оригинал',
    quote: 'Исходные слова', proposed: 'Предлагаемое изменение', why: 'Почему такое предложение', uncertain: 'Неопределённость', before: 'сейчас', after: 'предложено',
    noPending: 'Ожидающих докладов нет. Доклады с рации приходят сюда; здание не меняется, пока вы не нажмёте «Применить».',
    respWould: 'Спасатель получит', respNote: 'Предпросмотр текущей ревизии · ничего не подписано, пока вы не подготовите снимок',
    drag: 'Тяните, чтобы вращать · щипок или колесо — масштаб · Shift — сдвиг', fit: 'Весь этаж', focus: 'К выбранной', rotL: 'Повернуть влево', rotR: 'Повернуть вправо',
    tiltU: 'Наклон вверх', tiltD: 'Наклон вниз', zoomIn: 'Приблизить', zoomOut: 'Отдалить', expand: 'Развернуть', back: 'Назад к пульту',
    historical: 'Исторический вид', live: 'Вернуться к текущему', liveL: 'Сейчас', schematic: 'по фотографиям · без обмеров · не в масштабе',
    states: { NO_REPORT: 'Нет доклада', REPORTED_CLEAR: 'Доложено чисто', UNCONFIRMED: 'Нужна перепроверка', PERSON_INSIDE: 'Есть человек' },
    locked: 'Дверь заперта', smoke: 'Дым', modes: { none: 'Обычный обход', fire: 'Пожар и дым', earthquake: 'Землетрясение', shelter: 'Воздушная тревога', blackout: 'Блэкаут' },
    startH: 'Что вы хотите сделать?', prepareP: 'Сфотографируйте или выберите план этажа. SWEEP распознаёт его на этом Mac и готовит черновик модели для вашего утверждения.',
    drillP: 'Явно помеченная репетиция на KALLE: реальные события-образцы и один ожидающий доклад.', liveP: 'Новый реальный инцидент на утверждённом здании. Все комнаты начинают с «неизвестно».',
    resume: 'Продолжить', recent: 'Недавние инциденты', newLive: 'Новый инцидент', drillTag: 'УЧЕНИЯ · записи репетиции', liveTag: 'РЕАЛЬНЫЙ ИНЦИДЕНТ',
    ask: 'Задать вопрос', fileReport: 'Подать доклад', askHint: 'Вопросы никогда не меняют карту. Доклады проходят проверку и «Применить».',
    q1: 'Кому нужна помощь?', q2: (r) => `Почему ${r} на перепроверке?`, q3: (n) => `Что изменилось с ревизии ${n}?`,
    radioSteps: ['Назовите комнату.', 'Скажите, что видите.', 'Отпустите для проверки.', 'Передайте координатору.'],
  },
};
let LANG = (() => { try { return localStorage.getItem('sweep.atlas.lang') === 'ru' ? 'ru' : 'en'; } catch { return 'en'; } })();
export const lang = () => LANG;
export function setLang(l) { LANG = l === 'ru' ? 'ru' : 'en'; try { localStorage.setItem('sweep.atlas.lang', LANG); } catch { /* private mode */ } document.documentElement.lang = LANG; }
export const t = (k, ...a) => { const v = STR[LANG][k] ?? STR.en[k]; return typeof v === 'function' ? v(...a) : v; };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Display the device's local 24-hour clock for this instant, including historical DST.
// chDB DateTime64 UTC rows can omit the timezone suffix. Numeric values are epoch milliseconds.
export function localTime(value) {
  let instant;
  if (typeof value === 'number' && Number.isFinite(value)) {
    instant = new Date(value);
  } else if (typeof value === 'string') {
    const timestamp = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
    if (!timestamp) return '';
    const [, day, clock, fraction = '', offset = 'Z'] = timestamp;
    instant = new Date(day + 'T' + clock + '.' + fraction.slice(0, 3).padEnd(3, '0') + offset);
  } else {
    return '';
  }
  if (!Number.isFinite(instant.getTime())) return '';
  return [instant.getHours(), instant.getMinutes(), instant.getSeconds()]
    .map(part => String(part).padStart(2, '0')).join(':');
}
