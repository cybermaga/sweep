// SWEEP · Drill evidence / Документы учения — a routable, offline page. It shows what SWEEP can prepare for a German workplace
// evacuation exercise, what still needs a person, a working example built from a recorded incident, a reviewable "Prepare drill record"
// export (HTML print preview + machine-readable extract), and the technology/partner evidence for that run. Nothing here writes to an
// incident. Legal references are reproduced as listed in the release brief (28 Nov 2026) and are not a legal opinion.
import { esc } from '/atlas/i18n.js';
import { initInfoTips } from '/atlas/info-tips.js';


const q = new URLSearchParams(location.search);
let LANG = q.get('lang') === 'ru' || (!q.get('lang') && (localStorage.getItem('sweep.atlas.lang') === 'ru')) ? 'ru' : 'en';
const L = (en, ru) => (LANG === 'ru' ? ru : en);
const $ = (id) => document.getElementById(id);
async function api(p) { const r = await fetch(p, { cache: 'no-store' }); if (!r.ok) throw new Error(`${p} → HTTP ${r.status}`); return r.json(); }
const NR = () => `<span class="nr">${esc(L('Not recorded', 'Не записано'))}</span>`;
const NO = () => `<span class="nr">${esc(L('Needs observer', 'Нужен наблюдатель'))}</span>`;
const STATE = { NO_REPORT: ['No report', 'Нет доклада'], UNCONFIRMED: ['Recheck required', 'Перепроверить'], REPORTED_CLEAR: ['Reported clear', 'Доложено: чисто'], PERSON_INSIDE: ['Person reported', 'Сообщено о человеке'] };

const OBLIGATIONS = [
  { src: 'ArbSchG §6(1)', title: ['Documentation of the assessment, selected measures and review results', 'Документирование оценки, выбранных мер и результатов проверки'],
    prep: ['Links an exercise observation to a measure under review: time, decision, owner field and a retest field. Exports the part about recorded checks.', 'Связывает наблюдение учения с мерой: время, решение, поле ответственного и поле повторной проверки. Экспортирует часть о записанных проверках.'],
    missing: ['Which assessment and measure apply; whether the measure is effective; sign-off.', 'Какая оценка и мера применимы; эффективна ли мера; подпись.'],
    owner: ['Responsible person (employer side)', 'Ответственное лицо (работодатель)'], url: 'https://www.gesetze-im-internet.de/arbschg/__6.html' },
  { src: 'ArbSchG §10(1)–(2)', title: ['Organisation of emergency measures and designated staff', 'Организация мер на случай ЧС и назначенные работники'],
    prep: ['An exercise timeline of role assignments, field reports, coordinator decisions and the responder handoff. External contact is shown as confirmed only when separately recorded.', 'Хронология учения: назначения, доклады, решения координатора и передача спасателю. Внешний контакт отмечается только если записан отдельно.'],
    missing: ['Designating, training and equipping people; arranging the external connections. A signed map alone does not show that emergency services were notified.', 'Назначение, обучение и оснащение людей; связь с внешними службами. Подписанная карта сама по себе не доказывает уведомление служб.'],
    owner: ['Employer', 'Работодатель'], url: 'https://www.gesetze-im-internet.de/arbschg/__10.html' },
  { src: 'ArbStättV §4(4) · ASR A2.3 sections 10 and 11', title: ['Escape and rescue plan; exercises where applicable', 'План эвакуации и спасения; учения, где применимо'],
    prep: ['Attaches the plan ID, version and source to the drill; groups observer notes, room discrepancies, handoff time and follow-ups; shows the reviewer’s unchecked items.', 'Прикрепляет ID, версию и источник плана; группирует заметки наблюдателя, расхождения по комнатам, время передачи и последующие шаги; показывает непроверенные пункты.'],
    missing: ['Whether it applies; displaying the plan; running the exercise. Alarm reach, understanding, route usability and evacuation need a qualified observer. Room counts cannot establish complete evacuation.', 'Применимость; размещение плана; проведение учения. Слышимость тревоги, понимание, проходимость путей и эвакуацию оценивает квалифицированный наблюдатель. Счёт комнат не доказывает полную эвакуацию.'],
    owner: ['Employer · qualified observer', 'Работодатель · квалифицированный наблюдатель'], url: 'https://www.gesetze-im-internet.de/arbst_ttv_2004/__4.html', url2: 'https://www.baua.de/DE/Angebote/Regelwerk/ASR/pdf/ASR-A2-3.pdf?__blob=publicationFile&v=3' },
  { src: 'GDPR Arts 5, 6, 25 and 32', title: ['Accountability, legal basis, minimisation, defaults and security', 'Подотчётность, правовое основание, минимизация, настройки по умолчанию, безопасность'],
    prep: ['Shows who can access audio versus approved facts, the field list of the local redacted export, the retention settings actually implemented and export receipts.', 'Показывает, кто видит аудио, а кто — только подтверждённые факты; список полей обезличенного экспорта; реально действующие настройки хранения; квитанции экспорта.'],
    missing: ['Purpose, lawful basis, information to people, retention and deletion, access and security suited to the circumstances. Offline processing alone cannot certify compliance.', 'Цель, правовое основание, информирование, хранение и удаление, доступ и безопасность. Офлайн-обработка сама по себе не подтверждает соответствие.'],
    owner: ['Controller', 'Контролёр данных'], url: 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32016R0679' },
];

async function main() {
  document.documentElement.lang = LANG;
  $('lang').textContent = LANG === 'en' ? 'RU' : 'EN';
  $('lang').onclick = () => { LANG = LANG === 'en' ? 'ru' : 'en'; try { localStorage.setItem('sweep.atlas.lang', LANG); } catch { /* */ } const u = new URL(location.href); u.searchParams.set('lang', LANG); history.replaceState(null, '', u); main(); };
  $('navComp').textContent = L('Compliance', 'Соответствие'); $('navObl').textContent = L('Obligations', 'Обязанности'); $('navEx').textContent = L('Working example', 'Пример'); $('navRec').textContent = L('Drill record', 'Запись учения'); $('navTech').textContent = L('Technology & partners', 'Технологии и партнёры');
  document.title = `SWEEP · ${L('Drill evidence', 'Документы учения')}`;
  const [inc, health, stack] = await Promise.all([api('/api/incidents').catch(() => ({ incidents: [] })), api('/api/health').catch(() => ({})), api('/api/stack').catch(() => ({}))]);
  const list = inc.incidents || [];
  let u = q.get('session');
  const explicit = !!(u && list.some((x) => x.session_uuid === u));
  if (!explicit) u = (list.find((x) => x.demo) || list.find((x) => x.origin === 'simulation') || list[0] || {}).session_uuid;
  let st = null, v = null, ib = null;
  if (u) [st, v, ib] = await Promise.all([api(`/api/state?session_uuid=${u}`).catch(() => null), api(`/api/v10/state?session_uuid=${u}`).catch(() => null), api(`/api/inbox?session_uuid=${u}&filter=all`).catch(() => null)]);
  const items = (ib && ib.items) || [];
  const rid = q.get('report');
  const rep = items.find((x) => x.id === rid) || items.find((x) => x.status === 'APPLIED' && (x.proposal?.items || []).some((p) => /Babylon/.test(p.name))) || items.find((x) => x.status === 'APPLIED') || null;
  const drill = st && st.origin === 'simulation';
  safeFill($('main'), `
  <section class="hero"><p class="kicker">${esc(L('Germany / EU · workplace evacuation exercise', 'Германия / ЕС · учебная эвакуация на рабочем месте'))}</p>
    <h1>${esc(L('Drill evidence', 'Документы учения'))}</h1>
    <p class="lede">${esc(L('Prepare the records behind a German workplace evacuation exercise.', 'Подготовьте документы по учебной эвакуации на рабочем месте в Германии.'))}</p>
    <dl class="scope"><div><dt>${esc(L('Jurisdiction', 'Юрисдикция'))}</dt><dd>${esc(L('Germany / EU', 'Германия / ЕС'))}</dd></div>
      <div><dt>${esc(L('Scope', 'Охват'))}</dt><dd>${esc(L('Workplace evacuation drill only — other incident modes do not inherit a complete legal mapping', 'Только учебная эвакуация — другие режимы не получают полного правового соответствия автоматически'))}</dd></div>
      <div><dt>${esc(L('Source edition', 'Редакция источников'))}</dt><dd>${esc(L('As listed and link-checked in the SWEEP release brief of 28 Nov 2026', 'Как указано и проверено в брифе выпуска SWEEP от 28.11.2026'))}</dd></div>
      <div><dt>${esc(L('Legal review', 'Юридическая проверка'))}</dt><dd>${NR()} · ${esc(L('this page is not legal advice', 'это не юридическая консультация'))}</dd></div></dl></section>
  <section id="obligations"><h2>${esc(L('What applies, what SWEEP prepares, what is missing, who acts', 'Что применимо, что готовит SWEEP, чего не хватает, кто действует'))}</h2>
    <div class="tbl" role="table"><div class="tr th" role="row"><span role="columnheader">${esc(L('Applicable obligation', 'Обязанность'))}</span><span role="columnheader">${esc(L('Evidence SWEEP can prepare', 'Что SWEEP может подготовить'))}</span><span role="columnheader">${esc(L('Still missing', 'Чего не хватает'))}</span><span role="columnheader">${esc(L('Who owns the next action', 'Кто делает следующий шаг'))}</span></div>
    ${OBLIGATIONS.map((o) => `<div class="tr" role="row"><span role="cell"><b>${esc(o.src)}</b><br>${esc(o.title[LANG === 'ru' ? 1 : 0])}<br><a href="${esc(o.url)}" target="_blank" rel="noopener" class="src">${esc(L('Official source (opens online)', 'Официальный источник (онлайн)'))}</a>${o.url2 ? ` · <a href="${esc(o.url2)}" target="_blank" rel="noopener" class="src">ASR A2.3 PDF</a>` : ''}</span>
      <span role="cell">${esc(o.prep[LANG === 'ru' ? 1 : 0])}</span><span role="cell">${esc(o.missing[LANG === 'ru' ? 1 : 0])}</span><span role="cell">${esc(o.owner[LANG === 'ru' ? 1 : 0])}</span></div>`).join('')}</div></section>
  <section id="example">${example(st, v, rep, drill)}</section>
  <section id="record"><h2>${esc(L('Prepare drill record', 'Подготовить запись учения'))}</h2>
    <p>${esc(L('Creates a reviewable summary (print preview) and a machine-readable extract of approved entries, open items, reviewer fields and scope. By default it leaves out original audio, full raw transcripts, personal device IDs and join tokens. It is not signed.', 'Создаёт сводку для проверки (предпросмотр печати) и машиночитаемую выписку: подтверждённые записи, открытые пункты, поля проверяющего и охват. По умолчанию исключает исходное аудио, полные расшифровки, ID устройств и токены входа. Документ не подписан.'))}</p>
    <div class="acts"><button type="button" id="prep" class="primary" ${u ? '' : 'disabled'}>${esc(L('Prepare drill record', 'Подготовить запись учения'))}</button><span id="prepOut" role="status"></span></div>
    <div id="preview" class="preview" hidden></div>
    <div class="acts gem-acts"><button type="button" id="gemAnalyze" class="primary" ${u && (stack.gemini || {}).state === 'ready' ? '' : 'disabled'}>✦ ${esc(L('Analyze Drill with Gemini', 'Разбор учения в Gemini'))}</button><span id="gemOut" role="status" class="small">${esc((stack.gemini || {}).state === 'ready' ? L('Connected step after the drill: sends an anonymised summary (rooms, statuses, timings; no audio, transcripts, callsigns or device IDs) to Google Gemini.', 'Шаг после учения, с интернетом: в Google Gemini уходит обезличенная сводка (комнаты, статусы, тайминги; без аудио, расшифровок, позывных и ID устройств).') : L('Needs GEMINI_API_KEY on this Mac.', 'Нужен GEMINI_API_KEY на этом Mac.'))}</span></div>
    <div id="gemReview" class="gem-review" hidden></div></section>
  <section id="technology">${technology(health, stack, rep, v)}</section>
  <section id="compliance">${compliance({ u, explicit, st, items, h: health, s: stack })}</section>`);
  void floorSheetDigest(u, st ? st.op_rev : null);
  initInfoTips();
  $('back').href = u && !(list.find((x) => x.session_uuid === u) || {}).demo ? `/?session=${encodeURIComponent(u)}` : '/';
  $('back').textContent = L('← Back to SWEEP', '← Назад в SWEEP');
  if ($('prep')) $('prep').onclick = () => prepare(st, v, items, drill);
  if ($('gemAnalyze')) $('gemAnalyze').onclick = () => geminiReview(u);
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}

function roomOf(v, name) { return v && v.zones ? v.zones.find((z) => (z.name || '') === name) : null; }
function example(st, v, rep, drill) {
  const head = `<h2>${esc(L('Working example', 'Рабочий пример'))} · Babylon A.1 — ${esc(L('unable to enter', 'не удалось войти'))}</h2>`;
  if (!st || !rep) return `${head}<p>${esc(L('No applied report in the chosen incident yet. Run the 60-second demo or apply a field report, then reopen this page.', 'В выбранном инциденте пока нет применённого доклада. Запустите демо или примените доклад, затем откройте страницу снова.'))}</p>`;
  const item = (rep.proposal?.items || [])[0] || {};
  const z = (v && v.zones || [])[item.slot] || null;
  const ev = z ? z.evidence || [] : [];
  const roles = ev.map((e) => `<li class="role-${esc(e.role || 'current')}"><b>${esc(e.role === 'superseded' ? L('Retracted by the speaker', 'Отозвано говорящим') : L('Current, supporting', 'Текущее, подтверждающее'))}</b> “${esc(e.quote)}”${e.superseded_by ? ` → “${esc(e.superseded_by)}”` : ''} <small>${esc(e.at || '')}</small></li>`).join('');
  return `${head}<details open><summary>${esc(L('Expand the record', 'Раскрыть запись'))}</summary><dl class="ex">
    <div><dt>${esc(L('Drill / building', 'Учение / здание'))}</dt><dd>${esc(st.session_uuid.slice(0, 8))}… · ${esc(st.manifest.site_id)}${drill ? ` · <b class="drill">${esc(L('DRILL — synthetic records', 'УЧЕНИЕ — синтетические записи'))}</b>` : ''}</dd></div>
    <div><dt>${esc(L('Plan version', 'Версия плана'))}</dt><dd><code>${esc(st.manifest_sha256.slice(0, 16))}</code> · ${esc(st.manifest.name)}</dd></div>
    <div><dt>${esc(L('Report received', 'Доклад получен'))}</dt><dd>${esc(rep.received_at)} · ${esc(rep.role)}${rep.room_hint ? ` · ${esc(L('room source', 'источник комнаты'))}: ${esc(rep.room_hint.via)}` : ''}</dd></div>
    <div><dt>${esc(L('Evidence roles', 'Роли доказательств'))}</dt><dd><ul class="roles">${roles || '<li>—</li>'}</ul></dd></div>
    <div><dt>${esc(L('Speaker read-back', 'Переспрос говорящему'))}</dt><dd>${rep.speaker && rep.speaker.state ? esc(rep.speaker.state) + (rep.speaker.confirmed_text ? ` · “${esc(rep.speaker.confirmed_text)}”` : '') : NR()}</dd></div>
    <div><dt>${esc(L('Coordinator action', 'Действие координатора'))}</dt><dd>${esc(rep.decision || rep.status)} · ${esc(L('revision', 'ревизия'))} ${esc(String(rep.applied_op_rev ?? '—'))}</dd></div>
    <div><dt>${esc(L('Room result', 'Итог по комнате'))}</dt><dd>${z ? esc(STATE[z.inspection][LANG === 'ru' ? 1 : 0]) + (z.door === 'LOCKED' ? ' · ' + esc(L('door reported locked', 'дверь заперта (доложено)')) : '') : NR()}</dd></div>
    <div><dt>${esc(L('Linked review item', 'Связанный пункт проверки'))}</dt><dd>${NO()}</dd></div>
    <div><dt>${esc(L('Responsible role', 'Ответственная роль'))}</dt><dd>${NR()}</dd></div>
    <div><dt>${esc(L('Due / retest', 'Срок / повторная проверка'))}</dt><dd>${NR()}</dd></div>
    <div><dt>${esc(L('Alarm reach · evacuation time', 'Слышимость тревоги · время эвакуации'))}</dt><dd>${NO()}</dd></div></dl></details>`;
}

// ---------- Regulatory & Audit Readiness (DE / EU): a technical evidence map bound to one incident, not a certification ----------
const LAW = {
  arbschg: 'https://www.gesetze-im-internet.de/arbschg/__10.html', arbstaettv: 'https://www.gesetze-im-internet.de/arbst_ttv_2004/__4.html',
  asr: 'https://www.baua.de/DE/Angebote/Regelwerk/ASR/ASR-A2-3.html', aiact: 'https://eur-lex.europa.eu/eli/reg/2024/1689/2026-07-27',
  nis2: 'https://eur-lex.europa.eu/eli/dir/2022/2555/oj', gdpr: 'https://eur-lex.europa.eu/eli/reg/2016/679/oj', dora: 'https://eur-lex.europa.eu/eli/reg/2022/2554/oj',
};
const VSTATE = { ok: ['Verified', 'Проверено'], fail: ['Failed', 'Не пройдено'], nr: ['Not recorded', 'Не записано'], obs: ['Needs observer', 'Нужен наблюдатель'], scope: ['Scope not assessed', 'Применимость не оценена'] };
const vs = (k) => `<span class="vs vs-${k}">${esc(L(...VSTATE[k]))}</span>`;
async function sha256hex(buf) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join(''); }
function compliance(ctx) {
  const { u, explicit, st, items, h, s } = ctx;
  if (!st) return `<h2>${esc(L('Regulatory & Audit Readiness (DE / EU)', 'Готовность к требованиям и аудиту (DE / EU)'))}</h2><p>${vs('nr')} ${esc(L('No incident selected.', 'Инцидент не выбран.'))}</p>`;
  const applied = items.filter((x) => x.status === 'APPLIED');
  const rejected = items.filter((x) => (x.speaker || {}).state === 'rejected');
  const blockedOk = rejected.every((x) => x.status !== 'APPLIED');
  const confirmed = items.filter((x) => (x.speaker || {}).state === 'confirmed');
  const lineage = items.filter((x) => (x.proposal?.items || []).some((r) => (r.quotes || []).length > 1));
  const roles = [...new Set(items.map((x) => x.role).filter(Boolean))];
  const fromPhone = items.filter((x) => x.room_hint).length;
  const local = h.egress_policy === 'LOCAL_ONLY', calls = h.incident_cloud_calls;
  const aik = s.aikido || {}, gem = s.gemini || {};
  const bench = (s.benchmarks || {})['blind_v3 (final)'];
  const scopeLine = `${L('Incident', 'Инцидент')} <code>${esc(u)}</code> · ${L('applied revision', 'применённая ревизия')} ${esc(String(st.op_rev))} · ${L('plan', 'план')} <code>${esc((st.manifest_sha256 || '').slice(0, 16))}</code> · ${esc(st.manifest.name)}`;
  const row = (law, href, scope, control, artifact, state, human) => `<div class="tr" role="row"><span role="cell"><b>${esc(law)}</b><br><span class="small">${esc(scope)}</span><br><a href="${esc(href)}" target="_blank" rel="noopener" class="src">${esc(L('Official text', 'Официальный текст'))}</a></span><span role="cell">${esc(control)}</span><span role="cell">${artifact}</span><span role="cell">${state}</span><span role="cell">${esc(human)}</span></div>`;
  const rows = [
    row('ArbSchG §10(1)–(2) · ArbStättV §4(4) · ASR A2.3 sec. 10–11', LAW.arbschg, L('Applies to employers in Germany (workplace evacuation, drills).', 'Работодатели в Германии (эвакуация, учения).'),
      L('Warden/coordinator roles; QR radio and door participation without an app; source plan + human-reviewed import; drill timeline; signed record; vector floor sheet.', 'Роли дежурных и координатора; участие по QR-рации и табличке без приложения; исходный план и проверенный человеком импорт; хронология; подписанная запись; векторная схема.'),
      `${esc(L('Roles in this incident', 'Роли в инциденте'))}: ${roles.length ? esc(roles.join(', ')) : vs('nr')} · ${esc(L('reports', 'докладов'))} ${items.length} (${fromPhone} ${esc(L('with a room chosen on the phone', 'с комнатой с телефона'))}) · ${esc(L('plan origin', 'источник плана'))}: ${esc(st.origin || '—')} · <span id="svgDigest">${esc(L('floor sheet digest…', 'хеш схемы…'))}</span>`,
      items.length ? vs('ok') : vs('nr'),
      L('QR participation is not a visitor register and does not account for everyone present. A digitised plan is not an approved Flucht- und Rettungsplan: observer checks, training, regular drill dates and employer approval remain separate.', 'Участие по QR — не реестр посетителей и не учёт всех присутствующих. Оцифрованный план — не утверждённый план эвакуации: наблюдатель, обучение, регулярные даты учений и утверждение работодателем остаются отдельными.')),
    row('EU AI Act · Reg. (EU) 2024/1689 · Art. 12(1)–(2), 14(4)(b),(d), 15(1)', LAW.aiact, L('Conditional: depends on intended purpose. Annex III point 5(d) covers emergency-call classification, emergency first-response dispatch/prioritisation and emergency healthcare triage; evacuation support is not automatically high-risk. As amended by Reg. (EU) 2026/1744, Art. 113(c)(i) applies Chapter III sections 1–3 to Art. 6(2)/Annex III systems from 2 Dec 2027 (citation checked by the team on 28 Nov 2026 against EUR-Lex ELI reg/2024/1689/2026-07-27 and reg/2026/1744).', 'Условно: зависит от назначения. Приложение III п. 5(d) — классификация экстренных вызовов, диспетчеризация экстренного реагирования и сортировка в экстренной медицине; поддержка эвакуации не становится автоматически высокорисковой. В редакции Рег. (ЕС) 2026/1744 ст. 113(c)(i) применяет разделы 1–3 главы III к системам ст. 6(2)/Приложения III с 2.12.2027 (ссылка сверена командой 28.11.2026 по EUR-Lex ELI reg/2024/1689/2026-07-27 и reg/2026/1744).'),
      L('Read-back gate (speaker can reject; rejected reading cannot be applied), coordinator Apply with the source quote, correction lineage, append-only journal, model and evaluation identity, scan evidence.', 'Переспрос (говорящий может отклонить; отклонённое нельзя применить), применение координатором с цитатой, история исправлений, журнал только на добавление, идентичность модели и оценки, данные скана.'),
      `${esc(L('Read-back', 'Переспрос'))}: ${confirmed.length} ${esc(L('confirmed', 'подтверждено'))}, ${rejected.length} ${esc(L('rejected', 'отклонено'))}${rejected.length ? ` (${blockedOk ? esc(L('none applied', 'ни одно не применено')) : esc(L('one was applied', 'одно применено'))})` : ''} · Apply: ${applied.length} · ${esc(L('corrections kept', 'исправлений сохранено'))}: ${lineage.length} · ${esc(L('journal revision', 'ревизия журнала'))} ${esc(String(st.op_rev))} · ${esc(L('model', 'модель'))}: ${esc(((h.Qwen || {}).detail || '—').replace(/^model /, ''))} · ${esc(L('evaluation', 'оценка'))}: ${bench ? esc(`blind_v3 ${bench.sha256} · ${bench.run_at_utc}`) : vs('nr')} · Aikido: ${esc(aik.detail || '—')}`,
      `${rejected.length && !blockedOk ? vs('fail') : (items.length ? vs('ok') : vs('nr'))} ${vs('scope')}`,
      L('Applicability, risk classification, conformity steps and human-oversight training are for the provider/deployer; these controls are partial readiness evidence.', 'Применимость, классификация рисков, процедуры соответствия и обучение надзору — задача поставщика/пользователя; это лишь частичные доказательства готовности.')),
    row('NIS2 · Dir. (EU) 2022/2555 · Art. 21(2)(c)', LAW.nis2, L('Applies only to in-scope entities, via national implementation.', 'Только для субъектов в сфере действия, через национальное право.'),
      L('All-hazards local-only incident operation; offline signed handoff.', 'Работа инцидента только локально; офлайн-передача с подписью.'),
      `SWEEP_LOCAL_ONLY_INCIDENT: <b>${local ? 'on' : 'off'}</b> · incident_cloud_calls (${esc(L('SWEEP cloud adapters', 'облачные адаптеры SWEEP'))}): ${calls == null ? vs('nr') : esc(String(calls))}${h.public_bridge ? ` · <span class="nr">${esc(L('public HTTPS bridge on: phone traffic leaves the building network', 'публичный HTTPS-мост включён: трафик телефонов выходит из сети здания'))}</span>` : ''} · ${esc(L('handoff verification on a phone', 'проверка передачи на телефоне'))}: ${vs('nr')}`,
      `${local && calls === 0 ? vs('ok') : vs('nr')} ${vs('scope')}`,
      L('A flag and a counter are not a tested continuity plan; continuity exercises and the national scope are separate.', 'Флаг и счётчик — не проверенный план непрерывности; учения по непрерывности и применимость — отдельно.')),
    row('GDPR · Reg. (EU) 2016/679 · Art. 25(1), 32(1)(a)–(b)', LAW.gdpr, L('Applies when personal data (voice, names) is processed.', 'Применимо при обработке персональных данных (голос, имена).'),
      L('Phone audio may cross the local network and is processed on the coordinator laptop. Post-drill export leaves out audio, transcripts, callsigns, device IDs, tokens and keys; the Gemini review sends neutral room codes (R01…) and relative timings only, the code→name map stays on the Mac.', 'Аудио с телефона может идти по локальной сети и обрабатывается на ноутбуке координатора. Выгрузка после учения без аудио, расшифровок, позывных, ID устройств, токенов и ключей; в Gemini уходят только коды комнат (R01…) и относительные тайминги, таблица соответствия остаётся на Mac.'),
      esc(L('Tested: tests/test_gemini_drill.py (names, phone numbers, site and room names absent from the outbound payload).', 'Проверено: tests/test_gemini_drill.py (имена, телефоны, названия здания и комнат отсутствуют в исходящих данных).')),
      vs('ok'),
      L('Pseudonymised, not proven anonymous. Local processing is not encryption at rest; a lawful basis, retention and a DPIA (if required) remain with the controller.', 'Псевдонимизировано, анонимность не доказана. Локальная обработка — не шифрование данных; правовое основание, сроки хранения и DPIA (если нужна) остаются за контролёром.')),
    row('DORA · Reg. (EU) 2022/2554 · Art. 11(1)–(2)', LAW.dora, L('Only for an in-scope financial entity deployment.', 'Только при использовании финансовой организацией в сфере действия.'),
      L('Continuity artifacts: local-only operation, offline signed handoff, journal and backups.', 'Артефакты непрерывности: локальная работа, офлайн-передача с подписью, журнал и резервные копии.'),
      vs('nr'), vs('scope'),
      L('Not applicable to every building; ICT continuity testing is the entity\'s duty.', 'Применимо не к каждому зданию; тестирование непрерывности ИКТ — обязанность организации.')),
  ];
  return `<h2>${esc(L('Regulatory & Audit Readiness (DE / EU)', 'Готовность к требованиям и аудиту (DE / EU)'))}</h2>
    <p class="small">${scopeLine}${explicit ? '' : ` · <span class="nr">${esc(L('no incident was passed: this is the shown sample/drill session, not your current incident', 'инцидент не передан: показан пример/учебная сессия, а не ваш текущий инцидент'))}</span>`}</p>
    <p class="small">${esc(L('Technical evidence mapping, not a compliance certification. Legal applicability and technical verification are separate columns. Citations checked 28 Nov 2026 (EUR-Lex / gesetze-im-internet) · legal review of applicability:', 'Техническое соответствие доказательств, не сертификация. Применимость и техническая проверка — разные столбцы. Ссылки сверены 28.11.2026 (EUR-Lex / gesetze-im-internet) · юридическая оценка применимости:'))} ${NR()}</p>
    <div class="tbl comp" role="table"><div class="tr th" role="row"><span role="columnheader">${esc(L('Legal reference & scope', 'Норма и применимость'))}</span><span role="columnheader">${esc(L('SWEEP control', 'Контроль SWEEP'))}</span><span role="columnheader">${esc(L('Artifact / test (this incident)', 'Артефакт / тест (этот инцидент)'))}</span><span role="columnheader">${esc(L('Technical verification', 'Техническая проверка'))}</span><span role="columnheader">${esc(L('Remaining human check', 'Остаётся человеку'))}</span></div>${rows.join('')}</div>`;
}
async function floorSheetDigest(u, rev) {
  const el = $('svgDigest'); if (!el || !u) return;
  try {
    const r = await fetch(`/api/sessions/${encodeURIComponent(u)}/floor-report.svg`, { redirect: 'error', credentials: 'same-origin' });
    if (!r.ok) throw new Error(String(r.status));
    const hex = await sha256hex(await r.arrayBuffer());
    el.textContent = `${L('floor sheet (.svg) of revision', 'схема (.svg) ревизии')} ${rev} · SHA-256 ${hex.slice(0, 16)}… ${L('(the signed record covers the record JSON, not these SVG bytes)', '(подпись записи охватывает JSON записи, а не байты SVG)')}`;
  } catch { el.textContent = L('floor sheet: not available', 'схема: недоступна'); }
}
function technology(h, s, rep, v) {
  const used = (cond) => (cond ? ['used', L('used in this run', 'использовано в этом прогоне')] : null);
  const lvl = (k) => ({ used: L('used in this run', 'использовано в этом прогоне'), local: L('available locally', 'доступно локально'), optional: L('optional connected step', 'опциональный шаг со связью'), none: L('planned or no evidence', 'запланировано / нет доказательств') })[k];
  const tx = rep && rep.transcription || {};
  const rows = [
    [L('Plan preparation', 'Подготовка плана'), L('Apple Vision / local OCR and tracing; bundled KALLE geometry from reviewed source photographs', 'Apple Vision / локальный OCR и трассировка; геометрия KALLE из проверенных фотографий'), 'local', ''],
    [L('Optional photo import', 'Опциональный импорт фото'), 'Google Gemini', (s.gemini || {}).state === 'ready' ? 'optional' : 'optional', (s.gemini || {}).detail || ''],
    [L('Field report → transcript', 'Доклад → расшифровка'), `mlx-whisper · ${((h.Whisper || {}).detail || '').replace(/ \(.*\)$/, '')}`, tx.engine ? 'used' : ((h.Whisper || {}).state === 'ready' ? 'local' : 'none'), tx.engine ? `${tx.engine} · ${tx.latency_s ?? '—'} s · ${L('synthetic drill voice', 'синтетический голос учения')}` : ''],
    [L('Transcript → proposed room change', 'Расшифровка → предложение'), `${((h.Qwen || {}).detail || '').replace(/^model /, '')} · ${L('deterministic verifier', 'детерминированный верификатор')}`, rep && rep.proposal && rep.proposal.engine ? 'used' : ((h.Qwen || {}).state === 'ready' ? 'local' : 'none'), rep && rep.proposal ? `${L('engine', 'движок')}: ${rep.proposal.engine}` : ''],
    ['Distil Labs', L('fine-tuned report-understanding model (Qwen3.5-4B LoRA)', 'дообученная модель разбора докладов (Qwen3.5-4B LoRA)'), (s.distil || {}).state === 'ready' ? 'used' : (s.distil || {}).state === 'measured' ? 'optional' : 'none', (s.distil || {}).detail || L('no Distil student measured or loaded in this build', 'в этой сборке модель Distil не замерена и не подгружена')],
    [L('Decision → journal', 'Решение → журнал'), 'ClickHouse chDB', rep && rep.applied_op_rev ? 'used' : ((h.chDB || {}).state === 'ready' ? 'local' : 'none'), rep && rep.applied_op_rev ? `${L('revision', 'ревизия')} ${rep.applied_op_rev}` : ''],
    ['ClickHouse Cloud', L('post-incident export', 'экспорт после инцидента'), 'optional', ((h.ClickHouseCloud || {}).state || 'off') + ' · ' + L('not a local write receipt', 'не квитанция локальной записи')],
    [L('Calm spoken output', 'Спокойная озвучка'), `Gradium Phonon · ${(h.Phonon || {}).detail || ''}`, (h.Phonon || {}).state === 'ready' ? 'local' : 'none', L('demo narration uses it when rendered locally', 'озвучка демо, если синтезирована локально')],
    [L('Snapshot → receiver', 'Снимок → приёмник'), L('Ed25519 signature · camera QR · optional ggwave', 'подпись Ed25519 · QR · опционально ggwave'), v && v.op_rev ? 'local' : 'none', L('verified on the Mac with the phone’s code in the demo; physical iPhone scan not run', 'в демо проверено на Mac кодом телефона; скан настоящим iPhone не проводился')],
    ['F13', L('vector floor sheet (.svg) after the drill', 'векторная схема этажа (.svg) после учения'), (s.f13 || {}).state === 'used' ? 'used' : 'local', (s.f13 || {}).state === 'used' ? (s.f13.detail || '') : L('local SVG ready · F13 API optional (no verified F13 response in this build)', 'локальный SVG готов · API F13 опционально (проверенного ответа F13 в этой сборке нет)')],
    ['Aikido Security', L('external repository scan', 'внешний скан репозитория'), ((s.aikido || {}).state === 'verified' && (s.aikido || {}).open_issues === 0) || (s.aikido || {}).state === 'report' ? 'used' : (s.aikido || {}).state === 'verified' ? 'optional' : ['remediated', 'scanned'].includes((s.aikido || {}).state) ? 'optional' : 'none', (s.aikido || {}).state === 'verified' ? `${s.aikido.detail}${s.aikido.commit ? ' · commit ' + s.aikido.commit.slice(0, 10) : ''}` : (s.aikido || {}).state === 'report' ? `${s.aikido.detail} · ${L('modified', 'изменён')} ${s.aikido.report.modified_utc}` : ['remediated', 'scanned'].includes((s.aikido || {}).state) ? s.aikido.detail : L('no Aikido report or API receipt on this Mac yet; SWEEP’s internal checks (29/29) are not an Aikido scan', 'отчёта или квитанции Aikido на этом Mac пока нет; внутренние проверки SWEEP (29/29) — не скан Aikido')],
    ['Cortea', L('external review / tracks', 'внешний аудит / треки'), 'none', L('no report or artifact for this build', 'нет отчёта или артефакта для этой сборки')],
  ];
  return `<h2>${esc(L('Technology & partners', 'Технологии и партнёры'))}</h2>
    <p class="levels">${['used', 'local', 'optional', 'none'].map((k) => `<span class="lv lv-${k}">${esc(lvl(k))}</span>`).join('')}</p>
    <div class="tbl tech" role="table"><div class="tr th" role="row"><span>${esc(L('Step', 'Шаг'))}</span><span>${esc(L('Technology', 'Технология'))}</span><span>${esc(L('Evidence level', 'Уровень доказательства'))}</span><span>${esc(L('Receipt / detail', 'Квитанция / детали'))}</span></div>
    ${rows.map(([a, b, k, d]) => `<div class="tr" role="row"><span>${esc(a)}</span><span>${esc(b)}</span><span><b class="lv lv-${k}">${esc(lvl(k))}</b></span><span class="mono">${esc(d)}</span></div>`).join('')}</div>
    <p class="small">${esc(L('Egress policy on the incident path', 'Политика исходящих соединений'))}: <b>${esc(h.egress_policy || '—')}</b> · ${esc(L('cloud calls during incidents', 'облачных вызовов во время инцидентов'))}: <b>${esc(String(h.incident_cloud_calls ?? '—'))}</b></p>`;
}

function prepare(st, v, items, drill) {
  const t0 = performance.now();
  const applied = items.filter((x) => x.status === 'APPLIED');
  const open = items.filter((x) => !['APPLIED', 'DISMISSED'].includes(x.status));
  const rec = {
    schema: 'sweep.drill-record/1', generated_at: new Date().toISOString(), signed: false, note: 'Unsigned draft for review. Not a legal conclusion.',
    scope: { jurisdiction: 'DE/EU', kind: 'workplace evacuation exercise', incident: st.session_uuid, drill_synthetic: !!drill, plan: { site_id: st.manifest.site_id, name: st.manifest.name, manifest_sha256: st.manifest_sha256 }, revision: v ? v.op_rev : null, counts: v ? v.counts : null },
    approved_entries: applied.map((x) => {
      const rows = (x.proposal && x.proposal.items) || [];
      return { report_role: x.role, received_at: x.received_at, applied_revision: x.applied_op_rev, decision: x.decision, room_source: x.room_hint ? x.room_hint.via : null,
        speaker_readback: x.speaker ? x.speaker.state : null,
        rooms: rows.map((r) => ({ room: r.name, from: r.before, to: r.after, supporting_quote: r.quote, retracted_quotes: (r.quotes || []).slice(0, -1) })) };
    }),
    open_items: open.map((x) => ({ status: x.status, priority: x.priority, received_at: x.received_at, rooms: (x.proposal?.items || []).map((r) => r.name) })),
    reviewer_fields: { responsible_role: null, observer: null, alarm_reach: 'Needs observer', understanding: 'Needs observer', route_usability: 'Needs observer', evacuation_time: 'Not recorded', external_contact: 'Not recorded', linked_measure: null, retest_due: null },
    excluded_by_default: ['original audio', 'full raw transcripts', 'personal device IDs', 'join and field tokens'],
  };
  const ms = Math.round(performance.now() - t0);
  rec.generation_ms = ms;
  const json = JSON.stringify(rec, null, 2);
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const pv = $('preview'); pv.hidden = false;
  safeFill(pv, `<div class="pv-head"><b>${esc(L('Print preview — exactly what a recipient receives', 'Предпросмотр печати — ровно то, что получит адресат'))}</b><span><button type="button" id="print">${esc(L('Print / save as PDF', 'Печать / PDF'))}</button> <a id="dl" download="sweep-drill-record-${esc(st.session_uuid.slice(0, 8))}.json" href="${url}">${esc(L('Download extract (JSON)', 'Скачать выписку (JSON)'))}</a></span></div>
    <article class="doc"><h3>${esc(L('Drill record (draft, unsigned)', 'Запись учения (черновик, без подписи)'))}${drill ? ` · <span class="drill">${esc(L('DRILL — synthetic records', 'УЧЕНИЕ — синтетические записи'))}</span>` : ''}</h3>
      <p>${esc(st.manifest.name)} · ${esc(L('plan', 'план'))} <code>${esc(st.manifest_sha256.slice(0, 16))}</code> · ${esc(L('revision', 'ревизия'))} ${esc(String(rec.scope.revision))} · ${esc(rec.generated_at)}</p>
      <h4>${esc(L('Approved entries', 'Подтверждённые записи'))} (${applied.length})</h4>
      <ul>${rec.approved_entries.map((e) => e.rooms.map((r) => `<li><b>${esc(r.room)}</b>: ${esc(r.from?.inspection || '')} → ${esc(r.to?.inspection || '')}${r.to?.door === 'LOCKED' ? ' · door locked' : ''} · “${esc(r.supporting_quote || '')}”${r.retracted_quotes.length ? ` · <s>${esc(r.retracted_quotes.join(' '))}</s> (${esc(L('retracted', 'отозвано'))})` : ''} · rev ${esc(String(e.applied_revision))}</li>`).join('')).join('') || '<li>—</li>'}</ul>
      <h4>${esc(L('Open items', 'Открытые пункты'))} (${open.length})</h4>
      <ul>${rec.open_items.map((o) => `<li>${esc(o.status)} · ${esc(o.priority || '')} · ${esc(o.rooms.join(', ') || L('no room named', 'комната не названа'))}</li>`).join('') || '<li>—</li>'}</ul>
      <h4>${esc(L('Reviewer fields', 'Поля проверяющего'))}</h4>
      <ul>${Object.entries(rec.reviewer_fields).map(([k, val]) => `<li>${esc(k.replace(/_/g, ' '))}: ${val ? esc(val) : NR()}</li>`).join('')}</ul>
      <p class="small">${esc(L('Left out by default', 'По умолчанию исключено'))}: ${esc(rec.excluded_by_default.join(', '))}.</p></article>`);
  const svgUrl = `/api/sessions/${encodeURIComponent(st.session_uuid)}/floor-report.svg`;
  const head = pv.querySelector('.pv-head span');
  const svgLink = document.createElement('a');
  svgLink.href = svgUrl + '?download=1'; svgLink.id = 'dlSvg'; svgLink.textContent = L('Download floor report (.svg)', 'Скачать схему этажа (.svg)');
  head.append(' ', svgLink);
  const fig = document.createElement('figure'); fig.className = 'floor-svg';
  const img = document.createElement('img'); img.src = svgUrl; img.alt = L('Floor report: room statuses at the applied revision', 'Схема этажа: статусы комнат на применённой ревизии');
  const cap = document.createElement('figcaption'); cap.className = 'small';
  cap.textContent = L('Vector floor sheet of the applied revision, drawn on this Mac (no network). Editable in any SVG editor.', 'Векторная схема применённой ревизии, нарисована на этом Mac (без сети). Редактируется в любом SVG-редакторе.');
  fig.append(img, cap);
  pv.querySelector('article.doc h3').after(fig);
  $('print').onclick = () => window.print();
  $('prepOut').textContent = `${L('Draft generated in', 'Черновик создан за')} ${ms} ms · ${L('time saving is not claimed without a timed manual comparison', 'экономия времени не заявляется без замера ручного варианта')}`;
  window.__drillRecord = rec;
}

async function geminiReview(u) {
  const out = $('gemOut'), box = $('gemReview'), btn = $('gemAnalyze');
  if (!window.confirm(L('Send an anonymised drill summary to Google Gemini over the internet? Not during an incident.', 'Отправить обезличенную сводку учения в Google Gemini через интернет? Не во время происшествия.'))) return;
  btn.disabled = true; out.textContent = L('Gemini is reviewing the drill…', 'Gemini разбирает учение…');
  try {
    const r = await fetch('/api/cloud/gemini/drill-analysis', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_uuid: u, allow_egress: true }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    const rv = j.review;
    box.hidden = false;
    safeFill(box, `<h3>✦ ${esc(L('Drill review', 'Разбор учения'))} · ${esc(j.model)}</h3><p class="small">${esc(j.label)}</p><p>${esc(rv.summary)}</p>
      <h4>${esc(L('Bottlenecks', 'Узкие места'))}</h4><ul>${rv.bottlenecks.map((b) => `<li><b>${esc(b.room)}</b>${b.room_on_floor ? '' : ` <span class="nr">${esc(L('not on this floor', 'нет на этаже'))}</span>`}: ${esc(b.issue)} · <span class="small">${esc(b.evidence)}</span></li>`).join('') || '<li>—</li>'}</ul>
      <h4>${esc(L('Recommendations', 'Рекомендации'))}</h4><ul>${rv.recommendations.map((x) => `<li>${esc(x.action)} · <span class="small">${esc(x.basis)}</span></li>`).join('') || '<li>—</li>'}</ul>
      ${rv.spoken_briefing ? `<p class="small"><b>${esc(L('Spoken briefing', 'Для озвучки'))}:</b> ${esc(rv.spoken_briefing)}</p>` : ''}`);
    out.textContent = L('Sent fields', 'Отправлено') + ': ' + j.sent_fields.join(', ');
  } catch (e) { out.textContent = L('Gemini review failed', 'Разбор Gemini не удался') + ': ' + e.message; }
  finally { btn.disabled = false; }
}

main().catch((e) => { safeFill($('main'), `<p class="err">${esc(e.message)}</p>`); });
