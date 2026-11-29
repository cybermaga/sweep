// SWEEP · Drill evidence / Übungsnachweise — a routable, offline page. It shows what SWEEP can prepare for a German workplace
// evacuation exercise, what still needs a person, a working example built from a recorded incident, a reviewable "Prepare drill record"
// export (HTML print preview + machine-readable extract), and the technology/partner evidence for that run. Nothing here writes to an
// incident. Legal references are reproduced as listed in the release brief (28 Nov 2026) and are not a legal opinion.
import { esc } from '/atlas/i18n.js';
import { initInfoTips } from '/atlas/info-tips.js';


const q = new URLSearchParams(location.search);
let LANG = q.get('lang') === 'de' || (!q.get('lang') && (localStorage.getItem('sweep.atlas.lang') === 'de')) ? 'de' : 'en';
const L = (en, de) => (LANG === 'de' ? de : en);
const $ = (id) => document.getElementById(id);
async function api(p) { const r = await fetch(p, { cache: 'no-store' }); if (!r.ok) throw new Error(`${p} → HTTP ${r.status}`); return r.json(); }
const NR = () => `<span class="nr">${esc(L('Not recorded', "Nicht erfasst"))}</span>`;
const NO = () => `<span class="nr">${esc(L('Needs observer', "Beobachtung erforderlich"))}</span>`;
const STATE = { NO_REPORT: ['No report', "Keine Meldung"], UNCONFIRMED: ['Recheck required', "Erneut prüfen"], REPORTED_CLEAR: ['Reported clear', "Als frei gemeldet"], PERSON_INSIDE: ['Person reported', "Person gemeldet"] };

const OBLIGATIONS = [
  { src: 'ArbSchG §6(1)', title: ['Documentation of the assessment, selected measures and review results', "Dokumentation der Beurteilung, Maßnahmen und Prüfergebnisse"],
    prep: ['Links an exercise observation to a measure under review: time, decision, owner field and a retest field. Exports the part about recorded checks.', "Verknüpft eine Übungsbeobachtung mit der geprüften Maßnahme: Zeitpunkt, Entscheidung, Zuständigkeit und Nachprüfung. Exportiert die erfassten Kontrollen."],
    missing: ['Which assessment and measure apply; whether the measure is effective; sign-off.', "Welche Beurteilung und Maßnahme gelten; Wirksamkeit der Maßnahme; Freigabe."],
    owner: ['Responsible person (employer side)', "Verantwortliche Person auf Arbeitgeberseite"], url: 'https://www.gesetze-im-internet.de/arbschg/__6.html' },
  { src: 'ArbSchG §10(1)–(2)', title: ['Organisation of emergency measures and designated staff', "Organisation von Notfallmaßnahmen und Benennung von Beschäftigten"],
    prep: ['An exercise timeline of role assignments, field reports, coordinator decisions and the responder handoff. External contact is shown as confirmed only when separately recorded.', "Zeitlicher Verlauf der Übung: Rollen, Meldungen, Entscheidungen der Koordination und Übergabe an Einsatzkräfte. Externe Kontakte gelten nur bei gesonderter Erfassung als bestätigt."],
    missing: ['Designating, training and equipping people; arranging the external connections. A signed map alone does not show that emergency services were notified.', "Personen benennen, schulen und ausrüsten; Verbindungen zu externen Stellen organisieren. Ein signierter Plan allein belegt keine Alarmierung der Rettungsdienste."],
    owner: ['Employer', "Arbeitgeber"], url: 'https://www.gesetze-im-internet.de/arbschg/__10.html' },
  { src: 'ArbStättV §4(4) · ASR A2.3 sections 10 and 11', title: ['Escape and rescue plan; exercises where applicable', "Flucht- und Rettungsplan; Übungen, soweit erforderlich"],
    prep: ['Attaches the plan ID, version and source to the drill; groups observer notes, room discrepancies, handoff time and follow-ups; shows the reviewer’s unchecked items.', "Verknüpft Plan-ID, Version und Quelle mit der Übung; bündelt Beobachtungen, Abweichungen je Raum, Übergabezeit und Folgemaßnahmen; zeigt offene Prüfpunkte."],
    missing: ['Whether it applies; displaying the plan; running the exercise. Alarm reach, understanding, route usability and evacuation need a qualified observer. Room counts cannot establish complete evacuation.', "Anwendbarkeit; Aushang des Plans; Durchführung der Übung. Alarmwahrnehmung, Verständnis, Nutzbarkeit der Wege und Räumung erfordern qualifizierte Beobachtung. Raumzahlen belegen keine vollständige Räumung."],
    owner: ['Employer · qualified observer', "Arbeitgeber · qualifizierte Beobachtung"], url: 'https://www.gesetze-im-internet.de/arbst_ttv_2004/__4.html', url2: 'https://www.baua.de/DE/Angebote/Regelwerk/ASR/pdf/ASR-A2-3.pdf?__blob=publicationFile&v=3' },
  { src: 'GDPR Arts 5, 6, 25 and 32', title: ['Accountability, legal basis, minimisation, defaults and security', "Rechenschaftspflicht, Rechtsgrundlage, Datenminimierung, Voreinstellungen und Sicherheit"],
    prep: ['Shows who can access audio versus approved facts, the field list of the local redacted export, the retention settings actually implemented and export receipts.', "Zeigt Zugriffsrechte auf Audio und bestätigte Angaben, Felder des bereinigten lokalen Exports, tatsächlich umgesetzte Aufbewahrungseinstellungen und Exportbelege."],
    missing: ['Purpose, lawful basis, information to people, retention and deletion, access and security suited to the circumstances. Offline processing alone cannot certify compliance.', "Zweck, Rechtsgrundlage, Information der Betroffenen, Aufbewahrung und Löschung sowie angemessene Zugriffe und Sicherheit. Offline-Verarbeitung allein bestätigt keine Rechtskonformität."],
    owner: ['Controller', "Verantwortlicher im Datenschutz"], url: 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32016R0679' },
];

async function main() {
  document.documentElement.lang = LANG;
  $('lang').textContent = LANG === 'en' ? 'DE' : 'EN';
  $('lang').onclick = () => { LANG = LANG === 'en' ? 'de' : 'en'; try { localStorage.setItem('sweep.atlas.lang', LANG); } catch { /* */ } const u = new URL(location.href); u.searchParams.set('lang', LANG); history.replaceState(null, '', u); main(); };
  $('navComp').textContent = L('Audit & Legal Pack', "Prüf- & Rechtspaket"); $('navObl').textContent = L('Obligations', "Pflichten"); $('navEx').textContent = L('Room Example', "Raumbeispiel"); $('navRec').textContent = L('Overview & Record', "Übersicht & Protokoll"); $('navTech').textContent = L('Partners & Stack', "Partner & Technik");
  $('evHelper').textContent = L('✦ Offline AI Helper', "✦ Offline-KI-Assistent");
  document.title = `SWEEP · ${L('Drill evidence', "Übungsnachweise")}`;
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
  const counts = v?.counts || {};
  const reported = v?.n != null && counts.NO_REPORT != null ? v.n - counts.NO_REPORT : '—';
  const localConfirmed = health.egress_policy === 'LOCAL_ONLY' && health.incident_cloud_calls === 0;
  const essence = () => `<section class="hero essence" id="essence"><p class="kicker">SWEEP · ${esc(L('Drill audit window', "Übungsnachweise"))}</p>
    <h1>${esc(L('Prepare your drill audit pack.', "Prüfunterlagen für Ihre Übung."))}</h1>
    <p class="lede">${esc(L('One reviewable draft from the journal. Check the evidence and open items, then sign the record after review. This preview is unsigned.', "Ein prüfbarer Entwurf aus dem Journal. Nachweise und offene Punkte prüfen, anschließend das Protokoll freigeben und signieren. Diese Vorschau ist unsigniert."))}</p>
    ${!explicit ? `<p class="small">${esc(L('No incident was passed. Any data below belongs to a sample session.', "Kein Vorfall übergeben. Die folgenden Daten können zu einer Beispielübung gehören."))}</p>` : ''}
    <div class="ev-kpis"><div><span>${esc(L('Rooms Reported', "Räume mit Meldung"))}</span><strong>${reported} <small>${esc(L('of', "von"))} ${v?.n ?? 39}</small></strong><p>${esc(L('Reports do not establish complete evacuation', "Meldungen belegen keine vollständige Räumung"))}</p></div>
    <div><span>${esc(L('Applied Journal Revision', "Übernommene Journalversion"))}</span><strong>rev ${st?.op_rev ?? '—'}</strong><p>${esc(st ? L('Ed25519 ready · print preview is unsigned', "Ed25519 verfügbar · Druckvorschau ohne Signatur") : L('No incident selected', "Kein Vorfall ausgewählt"))}</p></div>
    <div><span>${esc(L('Cloud AI Calls in Incident', "Cloud-KI-Aufrufe im Vorfall"))}</span><strong>${health.incident_cloud_calls ?? '—'}</strong><p class="${localConfirmed ? 'ev-confirmed' : ''}">${esc(localConfirmed ? L('LOCAL_ONLY confirmed', "LOCAL_ONLY bestätigt") : L('Policy not confirmed', "Richtlinie nicht bestätigt"))}</p></div></div>
    ${st ? `<figure class="ev-floor-preview"><img src="/api/sessions/${encodeURIComponent(st.session_uuid)}/floor-report.svg" alt="${esc(L('Actual SVG floor sheet for this incident', 'Tatsächlicher SVG-Etagenplan dieses Vorfalls'))}"><figcaption>${esc(L('Actual floor sheet', 'Tatsächlicher Etagenplan'))} · rev ${st.op_rev} · ${esc(L('SVG preview · the drill-record draft is prepared separately below', 'SVG-Vorschau · der Protokollentwurf wird unten gesondert erstellt'))}</figcaption></figure>` : ''}
    <div id="heroActions" class="acts"></div></section>`;
  safeFill($('main'), `
  ${essence()}
  <section class="ev-scope" id="scope"><p class="kicker">${esc(L('Germany / EU · workplace evacuation exercise', "Deutschland / EU · Räumungsübung am Arbeitsplatz"))}</p>
    <h1>${esc(L('Drill evidence', "Übungsnachweise"))}</h1>
    <p class="lede">${esc(L('Prepare the records behind a German workplace evacuation exercise.', "Bereiten Sie die Unterlagen einer betrieblichen Räumungsübung in Deutschland vor."))}</p>
    <dl class="scope"><div><dt>${esc(L('Jurisdiction', "Rechtsraum"))}</dt><dd>${esc(L('Germany / EU', "Deutschland / EU"))}</dd></div>
      <div><dt>${esc(L('Scope', "Geltungsbereich"))}</dt><dd>${esc(L('Workplace evacuation drill only — other incident modes do not inherit a complete legal mapping', "Nur betriebliche Räumungsübungen — andere Vorfallarten erhalten nicht automatisch eine vollständige rechtliche Zuordnung"))}</dd></div>
      <div><dt>${esc(L('Source edition', "Quellenstand"))}</dt><dd>${esc(L('As listed and link-checked in the SWEEP release brief of 28 Nov 2026', "Gemäß SWEEP-Release-Briefing vom 28.11.2026; Links dort geprüft"))}</dd></div>
      <div><dt>${esc(L('Legal review', "Rechtliche Prüfung"))}</dt><dd>${NR()} · ${esc(L('this page is not legal advice', "diese Seite ist keine Rechtsberatung"))}</dd></div></dl></section>
  <section id="obligations"><h2>${esc(L('What applies, what SWEEP prepares, what is missing, who acts', "Was gilt, was SWEEP vorbereitet, was fehlt und wer handelt"))}</h2>
    <div class="tbl" role="table"><div class="tr th" role="row"><span role="columnheader">${esc(L('Applicable obligation', "Anwendbare Pflicht"))}</span><span role="columnheader">${esc(L('Evidence SWEEP can prepare', "Nachweise aus SWEEP"))}</span><span role="columnheader">${esc(L('Still missing', "Noch offen"))}</span><span role="columnheader">${esc(L('Who owns the next action', "Nächster Schritt: zuständig"))}</span></div>
    ${OBLIGATIONS.map((o) => `<div class="tr" role="row"><span role="cell"><b>${esc(o.src)}</b><br>${esc(o.title[LANG === 'de' ? 1 : 0])}<br><a href="${esc(o.url)}" target="_blank" rel="noopener" class="src">${esc(L('Official source (opens online)', "Amtliche Quelle (online)"))}</a>${o.url2 ? ` · <a href="${esc(o.url2)}" target="_blank" rel="noopener" class="src">ASR A2.3 PDF</a>` : ''}</span>
      <span role="cell">${esc(o.prep[LANG === 'de' ? 1 : 0])}</span><span role="cell">${esc(o.missing[LANG === 'de' ? 1 : 0])}</span><span role="cell">${esc(o.owner[LANG === 'de' ? 1 : 0])}</span></div>`).join('')}</div></section>
  <section id="example">${example(st, v, rep, drill)}</section>
  <section id="record"><h2>${esc(L('Prepare drill record', "Übungsprotokoll erstellen"))}</h2>
    <p>${esc(L('Creates a reviewable summary (print preview) and a machine-readable extract of approved entries, open items, reviewer fields and scope. By default it leaves out original audio, full raw transcripts, personal device IDs and join tokens. It is not signed.', "Erstellt eine prüfbare Zusammenfassung als Druckvorschau und einen maschinenlesbaren Auszug mit bestätigten Einträgen, offenen Punkten, Prüffeldern und Geltungsbereich. Originalaudio, vollständige Transkripte, persönliche Geräte-IDs und Zugangstoken sind standardmäßig ausgeschlossen. Das Dokument ist nicht signiert."))}</p>
    <div class="acts"><button type="button" id="prep" class="primary" ${u ? '' : 'disabled'}>${esc(L('Prepare drill record', "Übungsprotokoll erstellen"))}</button><span id="prepOut" role="status"></span></div>
    <div id="preview" class="preview" hidden></div>
    <div class="acts gem-acts"><button type="button" id="gemAnalyze" class="primary" ${u && (stack.gemini || {}).state === 'ready' ? '' : 'disabled'}>✦ ${esc(L('Analyze Drill with Gemini', "Übung mit Gemini analysieren"))}</button><span id="gemOut" role="status" class="small">${esc((stack.gemini || {}).state === 'ready' ? L('Connected step after the drill: sends a pseudonymised summary (room codes, statuses, timings; no audio, transcripts, callsigns or device IDs) to Google Gemini.', "Optionaler Online-Schritt nach der Übung: Eine bereinigte Zusammenfassung geht an Google Gemini (Räume, Status, Zeiten; kein Audio, keine Transkripte, Rufnamen oder Geräte-IDs).") : L('Needs GEMINI_API_KEY on this Mac.', "GEMINI_API_KEY auf diesem Mac erforderlich."))}</span></div>
    <div id="gemReview" class="gem-review" hidden></div></section>
  <section id="technology">${technology(health, stack, rep, v, u)}</section>

  <section id="compliance">${compliance({ u, explicit, st, items, h: health, s: stack })}</section>`);
  // Restore only these authored official-source links after the shared same-origin sanitizer.
  const officialUrls = [...OBLIGATIONS.flatMap(o => [o.url, o.url2].filter(Boolean)), LAW.arbschg, LAW.aiact, LAW.nis2, LAW.gdpr, LAW.dora];
  document.querySelectorAll('#main a.src').forEach((a, i) => { if (officialUrls[i]) { a.href = officialUrls[i]; a.rel = 'noopener noreferrer'; } });
  void floorSheetDigest(u, st ? st.op_rev : null);
  initInfoTips();
  $('back').href = u && !(list.find((x) => x.session_uuid === u) || {}).demo ? `/?session=${encodeURIComponent(u)}` : '/';
  $('back').textContent = L('← Back to SWEEP', "← Zurück zu SWEEP");
  const actions = $('heroActions');
  actions.append($('prep'));
  $('prep').textContent = L('📄 Prepare & Print Drill Record', "📄 Protokoll erstellen & drucken");
  if (st) { const link = document.createElement('a'); link.className = 'ev-secondary'; link.href = `/api/sessions/${encodeURIComponent(st.session_uuid)}/floor-report.svg?download=1`; link.textContent = L('📐 Download Floor Sheet (.svg)', "📐 Etagenplan laden (.svg)"); actions.append(link); }
  actions.append($('gemAnalyze'));
  $('gemAnalyze').classList.remove('primary'); $('gemAnalyze').classList.add('ev-secondary');
  if ($('prep')) $('prep').onclick = () => { prepare(st, v, items, drill); $('preview').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  for (const table of document.querySelectorAll('.tbl')) { const labels = [...table.querySelectorAll('.th > span')].map(n => n.textContent); for (const row of table.querySelectorAll('.tr:not(.th)')) [...row.children].forEach((cell, i) => { cell.dataset.label = labels[i] || ''; }); }
  const panels = ['record', 'compliance', 'technology', 'example', 'obligations'];
  function selectPanel() { const id = panels.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'record';
    for (const key of panels) $(key).hidden = key !== id;
    $('essence').hidden = id !== 'record'; $('scope').hidden = id !== 'obligations';
    document.querySelectorAll('.ev-top nav a').forEach(a => { if (a.hash === '#' + id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    if (id !== 'record') $(id).scrollIntoView({ block: 'start' }); else scrollTo(0, 0);
  }
  window.onhashchange = selectPanel; selectPanel();
  initWorkflow({ st, v, items, health, rep });
  initAuditCards({ items, health });
  initPartnerCards();
  if ($('gemAnalyze')) $('gemAnalyze').onclick = () => geminiReview(u);

}

function initWorkflow({ st, v, items, health, rep }) {
  const host = document.createElement('div'); host.className = 'ev-workflow'; host.id = 'complianceDemo';
  const section = $('compliance'); section.querySelector('.tbl')?.before(host);
  if (!host.isConnected) section.append(host);
  const applied = items.filter(x => x.status === 'APPLIED');
  const confirmed = items.filter(x => x.speaker?.state === 'confirmed');
  const quote = rep?.proposal?.items?.[0]?.quote || rep?.transcript;
  const flows = [
    { key:'capture', title:L('1 · Capture', "1 · Erfassen"), headline:L('Keep the report and its correction together.', "Meldung und Korrektur bleiben zusammen."), before:L('Find the voice message, identify the room, then copy the result into a separate log.', "Sprachnachricht finden, Raum zuordnen und Ergebnis in ein separates Protokoll übertragen."), product:L('SWEEP links the transcript, proposed room change and supporting quote in one report. A retracted “clear” stays marked as retracted.', "SWEEP verknüpft Transkript, vorgeschlagene Änderung und Originalzitat. Ein zurückgenommenes „frei“ bleibt als zurückgenommen gekennzeichnet."), evidence:quote ? `“${quote}”` : L('No applied report is available in this incident yet.', "In diesem Vorfall liegt noch keine übernommene Meldung vor."), human:L('Check the room and the source quote. A voice report is not independent proof that the room was inspected.', "Raum und Originalzitat prüfen. Eine Sprachmeldung allein belegt keine Raumkontrolle."), task:L('Locate the source and correction for one disputed room.', "Quelle und Korrektur für einen strittigen Raum finden.") },
    { key:'review', title:L('2 · Confirm', "2 · Bestätigen"), headline:L('Keep the human decision visible.', "Die menschliche Entscheidung bleibt nachvollziehbar."), before:L('Call the speaker back, resolve the ambiguity and record who approved the change.', "Die meldende Person kontaktieren, Unklarheiten klären und die Freigabe dokumentieren."), product:L('The phone can read the proposal back. The coordinator sees the quote and approves Apply; a rejected reading blocks that Apply.', "Das Telefon kann den Vorschlag vorlesen. Die Koordination prüft das Zitat und übernimmt die Änderung; eine zurückgewiesene Rückbestätigung blockiert die Übernahme."), evidence:L(`${confirmed.length} speaker confirmations · ${applied.length} applied reports in this incident`, `${confirmed.length} Rückbestätigungen · ${applied.length} übernommene Meldungen`), human:L('The speaker confirms the meaning. The coordinator remains responsible for the decision.', "Die meldende Person bestätigt den Inhalt. Die Koordination verantwortet die Entscheidung."), task:L('Resolve one ambiguous report and find its approval record.', "Eine unklare Meldung klären und die zugehörige Freigabe finden.") },
    { key:'record', title:L('3 · Record', "3 · Protokoll"), headline:L('Build a reviewable drill record from the journal.', "Das Übungsprotokoll aus dem Journal erstellen."), before:L('Reconcile the room list, notes, timestamps and decisions, then assemble an audit pack.', "Raumliste, Notizen, Zeiten und Entscheidungen abgleichen und zu Prüfunterlagen zusammenstellen."), product:L('Prepare a print preview and JSON extract from approved entries and open items. The SVG floor sheet is generated from the applied revision.', "Druckvorschau und JSON aus bestätigten Einträgen und offenen Punkten erstellen. Der SVG-Plan basiert auf der übernommenen Version."), evidence:L(`Applied revision ${st?.op_rev ?? '—'} · ${applied.length} approved entries · ${v?.n ?? '—'} rooms`, `Übernommene Version ${st?.op_rev ?? '—'} · ${applied.length} bestätigte Einträge · ${v?.n ?? '—'} Räume`), human:L('Complete observer fields, assess results and sign off. The print preview itself is an unsigned draft.', "Beobachtungsfelder ausfüllen, Ergebnisse beurteilen und freigeben. Die Vorschau ist ein unsignierter Entwurf."), task:L('Prepare the same scoped record, including all missing observer fields.', "Ein Protokoll gleichen Umfangs einschließlich offener Beobachtungsfelder erstellen.") },
    { key:'handoff', title:L('4 · Handoff', "4 · Übergabe"), headline:L('Carry the approved snapshot beyond the network.', "Den freigegebenen Stand ohne Netz übergeben."), before:L('Relay room statuses verbally or send screenshots, then establish which version was received.', "Status per Sprache oder Screenshots übermitteln und anschließend die empfangene Version feststellen."), product:L('A prepared receiver verifies the Ed25519 signature of the floor snapshot locally. The journal and revision make its source traceable.', "Ein vorbereitetes Empfangsgerät prüft die Ed25519-Signatur des Snapshots lokal. Journal und Version machen die Quelle nachvollziehbar."), evidence:L(`Incident cloud AI calls: ${health.incident_cloud_calls ?? 'not recorded'} · policy: ${health.egress_policy || 'not recorded'}`, `Cloud-KI-Aufrufe: ${health.incident_cloud_calls ?? "nicht erfasst"} · Richtlinie: ${health.egress_policy || "nicht erfasst"}`), human:L('Prepare the receiver and verify the device flow. A signature proves the issuer and integrity, not whether a room is physically safe.', "Empfangsgerät vorbereiten und Übergabe prüfen. Die Signatur bestätigt Quelle und Integrität, nicht die tatsächliche Sicherheit eines Raums."), task:L('Transfer the same revision and verify it on the prepared receiver.', "Dieselbe Version übergeben und auf dem vorbereiteten Empfangsgerät prüfen.") },
  ];
  safeFill(host, `<div class="ev-flow-heading"><p class="kicker">${esc(L('Interactive workflow · this incident', "Interaktiver Ablauf · dieser Vorfall"))}</p><h3>${esc(L('See what the software does for the review.', "So bereitet die Software die Prüfung vor."))}</h3><p>${esc(L('Follow the evidence. Compare the manual work, the automation and the remaining human check.', "Folgen Sie den Nachweisen: manuelle Arbeit, Automatisierung und verbleibende menschliche Prüfung."))}</p></div><div class="ev-flow-tabs" role="tablist" aria-label="${esc(L('Evidence workflow', "Nachweisablauf"))}">${flows.map(f=>`<button type="button" role="tab" id="flow-${f.key}" data-flow="${f.key}" aria-controls="workflowDetail">${esc(f.title)}</button>`).join('')}</div><div id="workflowDetail" role="tabpanel" tabindex="0"></div>`);
  let current = 'capture';
  function select(key, focus = false) {
    const flow = flows.find(f=>f.key === key) || flows[0]; current=flow.key;
    host.querySelectorAll('[data-flow]').forEach(b=>{ const on=b.dataset.flow===current; b.setAttribute('aria-selected',String(on)); b.tabIndex=on ? 0 : -1; });
    $('workflowDetail').setAttribute('aria-labelledby','flow-'+current);
    safeFill($('workflowDetail'), `<h4>${esc(flow.headline)}</h4><div class="ev-flow-grid"><div><p class="ev-flow-label">${esc(L('Manual work it can reduce', "Reduzierbarer manueller Aufwand"))}</p><p>${esc(flow.before)}</p></div><div><p class="ev-flow-label">${esc(L('What SWEEP does', "Was SWEEP übernimmt"))}</p><p>${esc(flow.product)}</p></div></div><div class="ev-flow-receipt"><span>${esc(L('From this incident', "Aus diesem Vorfall"))}</span><p>${esc(flow.evidence)}</p></div><p class="ev-flow-human"><b>${esc(L('Still a human check', "Menschliche Prüfung bleibt"))}</b> ${esc(flow.human)}</p><div class="acts"><button type="button" id="flowPrepare" class="primary">${esc(L('Try: prepare this drill record', "Ausprobieren: Protokoll erstellen"))}</button>${st ? `<a class="ev-secondary" href="/?session=${encodeURIComponent(st.session_uuid)}">${esc(L('Open this incident in the console', "Vorfall in der Konsole öffnen"))} →</a>` : ''}</div><details class="ev-measure"><summary>${esc(L('How to measure time saved', "Zeitersparnis messen"))}</summary><p>${esc(flow.task)}</p><p>${esc(L('Time the task manually and with SWEEP, using the same source records and completeness criteria. Report both times and missing fields. No measured time-saving claim is made here.', "Messen Sie denselben Vorgang manuell und mit SWEEP, mit identischen Quelldaten und Vollständigkeitskriterien. Erfassen Sie beide Zeiten und fehlende Felder. Hier wird keine gemessene Zeitersparnis behauptet."))}</p></details>`);
    $('flowPrepare').disabled=!st;
    $('flowPrepare').onclick=()=>{ location.hash='record'; window.onhashchange(); $('prep').click(); };
    if(focus) $('flow-'+current).focus();
  }
  host.querySelectorAll('[data-flow]').forEach(b=>{ b.onclick=()=>select(b.dataset.flow); b.onkeydown=e=>{ if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return; e.preventDefault(); const i=flows.findIndex(f=>f.key===current); select(flows[e.key==='Home'?0:e.key==='End'?3:(i+(e.key==='ArrowRight'?1:3))%4].key,true); }; });
  select('capture');
  const routing=['record','review','handoff','capture','handoff'];
  section.querySelectorAll('.comp .tr:not(.th)').forEach((row,i)=>{ const b=document.createElement('button'); b.type='button'; b.className='ev-flow-link'; b.textContent=L('Show the workflow →',"Ablauf anzeigen →"); b.onclick=()=>{ select(routing[i]); host.scrollIntoView({behavior:'smooth',block:'start'}); }; row.firstElementChild.append(document.createElement('br'),b); });
}

function roomOf(v, name) { return v && v.zones ? v.zones.find((z) => (z.name || '') === name) : null; }
function example(st, v, rep, drill) {
  const head = `<h2>${esc(L('Working example', "Praxisbeispiel"))} · Babylon A.1 — ${esc(L('unable to enter', "konnte nicht hinein"))}</h2>`;
  if (!st || !rep) return `${head}<p>${esc(L('No applied report in the chosen incident yet. Run the 60-second demo or apply a field report, then reopen this page.', "Für diesen Vorfall wurde noch keine Meldung übernommen. Starten Sie die Demo oder übernehmen Sie eine Meldung und öffnen Sie die Seite erneut."))}</p>`;
  const item = (rep.proposal?.items || [])[0] || {};
  const z = (v && v.zones || [])[item.slot] || null;
  const ev = z ? z.evidence || [] : [];
  const roles = ev.map((e) => `<li class="role-${esc(e.role || 'current')}"><b>${esc(e.role === 'superseded' ? L('Retracted by the speaker', "Von der meldenden Person zurückgenommen") : L('Current, supporting', "Aktuelles Belegzitat"))}</b> “${esc(e.quote)}”${e.superseded_by ? ` → “${esc(e.superseded_by)}”` : ''} <small>${esc(e.at || '')}</small></li>`).join('');
  return `${head}<details open><summary>${esc(L('Expand the record', "Eintrag öffnen"))}</summary><dl class="ex">
    <div><dt>${esc(L('Drill / building', "Übung / Gebäude"))}</dt><dd>${esc(st.session_uuid.slice(0, 8))}… · ${esc(st.manifest.site_id)}${drill ? ` · <b class="drill">${esc(L('DRILL — synthetic records', "ÜBUNG — synthetische Einträge"))}</b>` : ''}</dd></div>
    <div><dt>${esc(L('Plan version', "Planversion"))}</dt><dd><code>${esc(st.manifest_sha256.slice(0, 16))}</code> · ${esc(st.manifest.name)}</dd></div>
    <div><dt>${esc(L('Report received', "Meldung empfangen"))}</dt><dd>${esc(rep.received_at)} · ${esc(rep.role)}${rep.room_hint ? ` · ${esc(L('room source', "Quelle der Raumzuordnung"))}: ${esc(rep.room_hint.via)}` : ''}</dd></div>
    <div><dt>${esc(L('Evidence roles', "Belegfunktion"))}</dt><dd><ul class="roles">${roles || '<li>—</li>'}</ul></dd></div>
    <div><dt>${esc(L('Speaker read-back', "Rückbestätigung der meldenden Person"))}</dt><dd>${rep.speaker && rep.speaker.state ? esc(rep.speaker.state) + (rep.speaker.confirmed_text ? ` · “${esc(rep.speaker.confirmed_text)}”` : '') : NR()}</dd></div>
    <div><dt>${esc(L('Coordinator action', "Entscheidung der Koordination"))}</dt><dd>${esc(rep.decision || rep.status)} · ${esc(L('revision', "Version"))} ${esc(String(rep.applied_op_rev ?? '—'))}</dd></div>
    <div><dt>${esc(L('Room result', "Ergebnis für den Raum"))}</dt><dd>${z ? esc(STATE[z.inspection][LANG === 'de' ? 1 : 0]) + (z.door === 'LOCKED' ? ' · ' + esc(L('door reported locked', "Tür verschlossen (gemeldet)")) : '') : NR()}</dd></div>
    <div><dt>${esc(L('Linked review item', "Zugehöriger Prüfpunkt"))}</dt><dd>${NO()}</dd></div>
    <div><dt>${esc(L('Responsible role', "Verantwortliche Rolle"))}</dt><dd>${NR()}</dd></div>
    <div><dt>${esc(L('Due / retest', "Frist / Nachprüfung"))}</dt><dd>${NR()}</dd></div>
    <div><dt>${esc(L('Alarm reach · evacuation time', "Alarmwahrnehmung · Räumungszeit"))}</dt><dd>${NO()}</dd></div></dl></details>`;
}

// ---------- Regulatory & Audit Readiness (DE / EU): a technical evidence map bound to one incident, not a certification ----------
const LAW = {
  arbschg: 'https://www.gesetze-im-internet.de/arbschg/__10.html', arbstaettv: 'https://www.gesetze-im-internet.de/arbst_ttv_2004/__4.html',
  asr: 'https://www.baua.de/DE/Angebote/Regelwerk/ASR/ASR-A2-3.html', aiact: 'https://eur-lex.europa.eu/eli/reg/2024/1689/2026-07-27',
  nis2: 'https://eur-lex.europa.eu/eli/dir/2022/2555/oj', gdpr: 'https://eur-lex.europa.eu/eli/reg/2016/679/oj', dora: 'https://eur-lex.europa.eu/eli/reg/2022/2554/oj',
};
const VSTATE = { ok: ['Verified', "Verifiziert"], fail: ['Failed', "Nicht bestanden"], nr: ['Not recorded', "Nicht erfasst"], obs: ['Needs observer', "Beobachtung erforderlich"], scope: ['Scope not assessed', "Anwendbarkeit nicht geprüft"] };
const vs = (k) => `<span class="vs vs-${k}">${esc(L(...VSTATE[k]))}</span>`;
async function sha256hex(buf) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join(''); }
function compliance(ctx) {
  const { u, explicit, st, items, h, s } = ctx;
  if (!st) return `<h2>${esc(L('Regulatory & Audit Readiness (DE / EU)', "Regulatorische Anforderungen & Audit-Bereitschaft (DE / EU)"))}</h2><p>${vs('nr')} ${esc(L('No incident selected.', "Kein Vorfall ausgewählt."))}</p>`;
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
  const scopeLine = `${L('Incident', "Vorfall")} <code>${esc(u)}</code> · ${L('applied revision', "übernommene Version")} ${esc(String(st.op_rev))} · ${L('plan', "Plan")} <code>${esc((st.manifest_sha256 || '').slice(0, 16))}</code> · ${esc(st.manifest.name)}`;
  const row = (law, href, scope, control, artifact, state, human) => `<div class="tr" role="row"><span role="cell"><b>${esc(law)}</b><br><span class="small">${esc(scope)}</span><br><a href="${esc(href)}" target="_blank" rel="noopener" class="src">${esc(L('Official text', "Amtlicher Text"))}</a></span><span role="cell">${esc(control)}</span><span role="cell">${artifact}</span><span role="cell">${state}</span><span role="cell">${esc(human)}</span></div>`;
  const rows = [
    row('ArbSchG §10(1)–(2) · ArbStättV §4(4) · ASR A2.3 sec. 10–11', LAW.arbschg, L('Applies to employers in Germany (workplace evacuation, drills).', "Arbeitgeber in Deutschland (Räumung, Übungen)."),
      L('Warden/coordinator roles; QR radio and door participation without an app; source plan + human-reviewed import; drill timeline; signed record; vector floor sheet; on-phone “112 & Workplace Emergency Reminder” cards (fixed text, not a medical diagnosis).', "Rollen für Räumungshelfer und Koordination; Teilnahme per QR-Funk und Türschild ohne App; Ausgangsplan und menschlich geprüfter Import; zeitlicher Verlauf; signierter Datensatz; Vektorplan."),
      `${esc(L('Roles in this incident', "Rollen im Vorfall"))}: ${roles.length ? esc(roles.join(', ')) : vs('nr')} · ${esc(L('reports', "Meldungen"))} ${items.length} (${fromPhone} ${esc(L('with a room chosen on the phone', "mit Raumzuordnung vom Telefon"))}) · ${esc(L('plan origin', "Planquelle"))}: ${esc(st.origin || '—')} · <span id="svgDigest">${esc(L('floor sheet digest…', "Plan-Hash…"))}</span>`,
      items.length ? vs('ok') : vs('nr'),
      L('QR participation is not a visitor register and does not account for everyone present. A digitised plan is not an approved Flucht- und Rettungsplan: observer checks, training, regular drill dates and employer approval remain separate.', "QR-Teilnahme ist weder ein Besucherregister noch eine vollständige Anwesenheitserfassung. Ein digitalisierter Plan ist kein freigegebener Flucht- und Rettungsplan: Beobachtung, Schulung, regelmäßige Übungen und Arbeitgeberfreigabe bleiben gesonderte Aufgaben.")),
    row('EU AI Act · Reg. (EU) 2024/1689 · Art. 12(1)–(2), 14(4)(b),(d), 15(1)', LAW.aiact, L('Conditional: depends on intended purpose. Annex III point 5(d) covers emergency-call classification, emergency first-response dispatch/prioritisation and emergency healthcare triage; evacuation support is not automatically high-risk. As amended by Reg. (EU) 2026/1744, Art. 113(c)(i) applies Chapter III sections 1–3, except Art. 6(5), to Art. 6(2)/Annex III systems from 2 Dec 2027 (citation checked by the team on 28 Nov 2026 against EUR-Lex ELI reg/2024/1689/2026-07-27 and reg/2026/1744).', "Bedingt: abhängig vom vorgesehenen Verwendungszweck. Anhang III Nr. 5(d) betrifft die Klassifizierung von Notrufen, die Disposition und Priorisierung von Notfalleinsätzen sowie die Notfalltriage. Räumungsunterstützung ist nicht automatisch hochriskant. In der Fassung der VO (EU) 2026/1744 gilt Kapitel III Abschnitte 1–3 mit Ausnahme von Art. 6(5) nach Art. 113(c)(i) für Systeme nach Art. 6(2)/Anhang III ab 2.12.2027 (Quelle vom Team am 28.11.2026 anhand EUR-Lex ELI reg/2024/1689/2026-07-27 und reg/2026/1744 geprüft)."),
      L('Read-back gate (speaker can reject; rejected reading cannot be applied), coordinator Apply with the source quote, correction lineage, append-only journal, model and evaluation identity, scan evidence; the coordinator’s decision is sent back to the speaker’s phone as a fixed spoken and written message (clarification requested, room confirmed, applied).', "Rückbestätigung (Zurückweisung blockiert die Übernahme), Übernahme durch die Koordination mit Belegzitat, Korrekturverlauf, nur ergänzbares Journal, Modellidentität und Messwerte, Scan-Nachweise. Die Entscheidung der Koordination geht als feste Sprach- und Textmeldung an das Telefon zurück."),
      `${esc(L('Read-back', "Rückbestätigung"))}: ${confirmed.length} ${esc(L('confirmed', "bestätigt"))}, ${rejected.length} ${esc(L('rejected', "zurückgewiesen"))}${rejected.length ? ` (${blockedOk ? esc(L('none applied', "keine übernommen")) : esc(L('one was applied', "eine übernommen"))})` : ''} · Apply: ${applied.length} · ${esc(L('corrections kept', "Korrekturen erhalten"))}: ${lineage.length} · ${esc(L('journal revision', "Journalversion"))} ${esc(String(st.op_rev))} · ${esc(L('model', "Modell"))}: ${esc(((h.Qwen || {}).detail || '—').replace(/^model /, ''))} · ${esc(L('evaluation', "Messung"))}: ${bench ? esc(`blind_v3 ${bench.sha256} · ${bench.run_at_utc}`) : vs('nr')} · ${esc(L('Separate archived software-security scan (not this drill or legal certification)', 'Separater archivierter Softwaresicherheits-Scan (keine Prüfung dieser Übung oder Rechtskonformität)'))} · Aikido: ${esc(aik.detail || '—')}`,
      `${rejected.length && !blockedOk ? vs('fail') : (items.length ? vs('ok') : vs('nr'))} ${vs('scope')}`,
      L('Applicability, risk classification, conformity steps and human-oversight training are for the provider/deployer; these controls are partial readiness evidence.', "Anwendbarkeit, Risikoklassifizierung, Konformitätsverfahren und Schulung der Aufsicht bleiben Aufgabe von Anbieter und Betreiber; dies sind nur Teilnachweise der Bereitschaft.")),
    row('NIS2 · Dir. (EU) 2022/2555 · Art. 21(2)(c)', LAW.nis2, L('Applies only to in-scope entities, via national implementation.', "Nur für erfasste Einrichtungen nach nationaler Umsetzung."),
      L('All-hazards local-only incident operation; offline signed handoff.', "Lokale Vorfallverarbeitung; signierte Offline-Übergabe."),
      `SWEEP_LOCAL_ONLY_INCIDENT: <b>${local ? 'on' : 'off'}</b> · incident_cloud_calls (${esc(L('SWEEP cloud adapters', "SWEEP-Cloud-Adapter"))}): ${calls == null ? vs('nr') : esc(String(calls))}${h.public_bridge ? ` · <span class="nr">${esc(L('public HTTPS bridge on: phone traffic leaves the building network', "öffentliche HTTPS-Brücke aktiv: Telefonverkehr verlässt das Gebäudenetz"))}</span>` : ''} · ${esc(L('handoff verification on a phone', "Übergabeprüfung am Telefon"))}: ${vs('nr')}`,
      `${local && calls === 0 ? vs('ok') : vs('nr')} ${vs('scope')}`,
      L('A flag and a counter are not a tested continuity plan; continuity exercises and the national scope are separate.', "Ein Schalter und ein Zähler sind kein geprüfter Notfallplan; Kontinuitätsübungen und nationale Anwendbarkeit sind gesondert zu prüfen.")),
    row('GDPR · Reg. (EU) 2016/679 · Art. 25(1), 32(1)(a)–(b)', LAW.gdpr, L('Applies when personal data (voice, names) is processed.', "Gilt bei Verarbeitung personenbezogener Daten (Stimme, Namen)."),
      L('Phone audio may cross the local network and is processed on the coordinator laptop. Post-drill export leaves out audio, transcripts, callsigns, device IDs, tokens and keys; the Gemini review sends neutral room codes (R01…) and relative timings only, the code→name map stays on the Mac.', "Telefonaudio kann das lokale Netz durchlaufen und wird auf dem Laptop der Koordination verarbeitet. Der Export nach der Übung enthält kein Audio, keine Transkripte, Rufnamen, Geräte-IDs, Token oder Schlüssel. Die Gemini-Auswertung sendet nur neutrale Raumcodes (R01…) und relative Zeiten; die Zuordnung zu Raumnamen bleibt auf dem Mac."),
      esc(L('Tested: tests/test_gemini_drill.py (names, phone numbers, site and room names absent from the outbound payload).', "Geprüft: tests/test_gemini_drill.py (keine Namen, Telefonnummern, Gebäude- oder Raumnamen in den ausgehenden Daten).")),
      vs('ok'),
      L('Pseudonymised, not proven anonymous. Local processing is not encryption at rest; a lawful basis, retention and a DPIA (if required) remain with the controller.', "Pseudonymisiert, nicht nachweislich anonym. Lokale Verarbeitung bedeutet keine Verschlüsselung gespeicherter Daten. Rechtsgrundlage, Aufbewahrung und gegebenenfalls Datenschutz-Folgenabschätzung bleiben beim Verantwortlichen.")),
    row('DORA · Reg. (EU) 2022/2554 · Art. 11(1)–(2)', LAW.dora, L('Only for an in-scope financial entity deployment.', "Nur bei Einsatz durch ein erfasstes Finanzunternehmen."),
      L('Continuity artifacts: local-only operation, offline signed handoff, journal and backups.', "Kontinuitätsnachweise: lokaler Betrieb, signierte Offline-Übergabe, Journal und Sicherungen."),
      vs('nr'), vs('scope'),
      L('Not applicable to every building; ICT continuity testing is the entity\'s duty.', "Gilt nicht für jedes Gebäude; IKT-Kontinuitätstests bleiben Aufgabe des Unternehmens.")),
  ];
  return `<h2>${esc(L('Regulatory & Audit Readiness (DE / EU)', "Regulatorische Anforderungen & Audit-Bereitschaft (DE / EU)"))}</h2>
    <p class="small">${scopeLine}${explicit ? '' : ` · <span class="nr">${esc(L('no incident was passed: this is the shown sample/drill session, not your current incident', "Kein Vorfall übergeben: Angezeigt wird eine Beispielübung, nicht Ihr aktueller Vorfall"))}</span>`}</p>
    <p class="small">${esc(L('Technical evidence mapping, not a compliance certification. Legal applicability and technical verification are separate columns. Citations checked 28 Nov 2026 (EUR-Lex / gesetze-im-internet) · legal review of applicability:', "Technische Nachweiszuordnung, keine Konformitätszertifizierung. Rechtliche Anwendbarkeit und technische Verifikation stehen in getrennten Spalten. Quellen am 28.11.2026 geprüft (EUR-Lex / gesetze-im-internet) · rechtliche Prüfung der Anwendbarkeit:"))} ${NR()}</p>
    <div class="tbl comp" role="table"><div class="tr th" role="row"><span role="columnheader">${esc(L('Legal reference & scope', "Rechtsgrundlage & Geltungsbereich"))}</span><span role="columnheader">${esc(L('SWEEP control', "SWEEP-Kontrolle"))}</span><span role="columnheader">${esc(L('Artifact / test (this incident)', "Nachweis / Test (dieser Vorfall)"))}</span><span role="columnheader">${esc(L('Technical verification', "Technische Verifikation"))}</span><span role="columnheader">${esc(L('Remaining human check', "Menschliche Prüfung bleibt"))}</span></div>${rows.join('')}</div>`;
}
async function floorSheetDigest(u, rev) {
  const el = $('svgDigest'); if (!el || !u) return;
  try {
    const r = await fetch(`/api/sessions/${encodeURIComponent(u)}/floor-report.svg`, { redirect: 'error', credentials: 'same-origin' });
    if (!r.ok) throw new Error(String(r.status));
    const hex = await sha256hex(await r.arrayBuffer());
    el.textContent = `${L('floor sheet (.svg) of revision', "Etagenplan (.svg), Version")} ${rev} · SHA-256 ${hex.slice(0, 16)}… ${L('(the signed record covers the record JSON, not these SVG bytes)', "(die Signatur umfasst das Datensatz-JSON, nicht diese SVG-Bytes)")}`;
  } catch { el.textContent = L('floor sheet: not available', "Etagenplan: nicht verfügbar"); }
}
function technology(h, s, rep, v, u) {
  const partner = name => (s.partners || []).find(p => p.partner === name) || {};
  const d = s.distil || partner('Distil Labs'), g = s.gemini || partner('Google DeepMind');
  const a = s.aikido || partner('Aikido Security'), c = partner('ClickHouse'), voice = h.Phonon || partner('Gradium');
  const m = d.measured;
  const metric = m && Number.isFinite(m.f1) && Number.isFinite(m.base_f1) ? `<div class="ev-model-metric"><strong>${(m.f1*100).toFixed(1)}%</strong><span>${esc(L('binding F1 · fine-tuned', 'Binding-F1 · nachtrainiert'))}<br>${esc(L('versus', 'gegenüber'))} ${(m.base_f1*100).toFixed(1)}% ${esc(L('base model', 'Basismodell'))}</span></div><p class="small">${esc(m.set || '')} · ${m.episodes ?? '—'} ${esc(L('episodes', 'Episoden'))} · ${esc(m.run || '')}<br>${esc(L('Historical evaluation; not this incident’s accuracy.', 'Historische Messung; keine Genauigkeitsmessung dieses Vorfalls.'))}</p>` : `<p class="small">${esc(L('No measured model receipt available.', 'Kein Messbeleg verfügbar.'))}</p>`;
  const state = (x, historical=false, online=false) => historical && x.state === 'verified' ? L('Historical scan verified', 'Historischer Scan verifiziert') : x.state === 'ready' ? (online ? L('Ready · optional online', 'Bereit · optional online') : L('Ready on this Mac', 'Auf diesem Mac bereit')) : x.state === 'measured' ? L('Measured · not loaded', 'Gemessen · nicht geladen') : x.state === 'off' ? L('Off', 'Aus') : `${L('Status', 'Status')}: ${x.state || L('not recorded', 'nicht erfasst')}`;
  const cards = [
    {key:'distil',name:'Distil Labs',data:d,title:L('Keep the correction. Reduce rework.', 'Korrekturen erhalten. Rückfragen reduzieren.'),value:L('Turns a transcript into a proposed room change with its source quote. A person still approves the change.', 'Macht aus dem Transkript einen Raumvorschlag mit Originalzitat. Die Freigabe bleibt beim Menschen.'),extra:metric,button:L('Ask the offline helper', 'Offline-Assistent öffnen'),action:'helper'},
    {key:'gemini',name:'Google DeepMind Gemini',data:g,online:true,title:L('Turn drill evidence into review questions.', 'Aus Übungsdaten werden konkrete Prüffragen.'),value:L('Optional online review groups bottlenecks and suggested follow-ups. Only after the drill, with permission; human review remains necessary.', 'Die optionale Online-Auswertung bündelt Engpässe und Folgemaßnahmen. Nur nach der Übung mit Zustimmung; menschliche Prüfung bleibt nötig.'),extra:`<p class="small">${esc(L('R01 room codes and relative timings; pseudonymised, not proven anonymous.', 'Raumcodes R01 und relative Zeiten; pseudonymisiert, nicht nachweislich anonym.'))}</p>`,button:L('Open Gemini review', 'Gemini-Auswertung öffnen'),action:'gemini'},
    {key:'clickhouse',name:'ClickHouse',data:c,title:L('Stop rebuilding the decision trail.', 'Entscheidungen nicht nachträglich rekonstruieren.'),value:L('The embedded chDB journal retains approved changes and their revisions. Open the incident to inspect its recorded decisions.', 'Das eingebettete chDB-Journal bewahrt bestätigte Änderungen und Versionen. Öffnen Sie den Vorfall, um Entscheidungen nachzuvollziehen.'),extra:`<p class="ev-card-fact">${esc(L('Applied revision', 'Übernommene Version'))}: ${v?.op_rev ?? '—'}</p>`,href:u?`/?session=${encodeURIComponent(u)}`:'/',button:L('Open incident journal', 'Vorfallsjournal öffnen')},
    {key:'gradium',name:'Gradium',data:voice,title:L('Hear what the system understood.', 'Hören, was das System verstanden hat.'),value:L('Local Phonon reads a proposal back when ready. The speaker can reject it before the coordinator applies anything.', 'Lokales Phonon liest den Vorschlag vor, wenn verfügbar. Die meldende Person kann ihn vor jeder Übernahme zurückweisen.'),extra:`<p class="small">${esc(L('The demo is a recorded rehearsal. If local speech is unavailable, captions remain.', 'Die Demo zeigt eine aufgezeichnete Übung. Ohne lokale Sprachausgabe bleiben Untertitel.'))}</p>`,href:'/?demo=1',button:L('Replay the recorded demo', 'Aufgezeichnete Demo ansehen')},
    {key:'aikido',name:'Aikido Security',data:a,historical:true,title:L('Show the scan, with its limits.', 'Den Scan zeigen – mit seinen Grenzen.'),value:L('Repository scanning provides development evidence. The receipt belongs to the scanned commit, not automatically to this release or this incident.', 'Repository-Scans liefern Entwicklungsnachweise. Der Beleg gilt für den geprüften Commit, nicht automatisch für diese Version oder diesen Vorfall.'),extra:`<p class="ev-card-fact">${a.open_issues ?? '—'} ${esc(L('open issue groups in that scan', 'offene Befundgruppen in diesem Scan'))}</p><p class="small">Commit ${esc(String(a.commit || a.scanned_sha || '—').slice(0,12))}</p>`,button:L('Inspect scan receipt', 'Scan-Beleg ansehen'),action:'receipt'},
  ];
  return `<h2>${esc(L('Five partners. Five concrete jobs.', 'Fünf Partner. Fünf konkrete Aufgaben.'))}</h2><p class="lede">${esc(L('Availability, measured evidence and historical scans stay separate.', 'Verfügbarkeit, Messergebnisse und historische Scans bleiben getrennt.'))}</p><div class="ev-partners">${cards.map(x=>`<article class="ev-partner" data-partner="${x.key}"><div class="ev-partner-top"><b>${esc(x.name)}</b><span class="vs ${x.data.state==='ready'?'vs-ok':'vs-scope'}">${esc(state(x.data,x.historical,x.online))}</span></div><h3>${esc(x.title)}</h3><p>${esc(x.value)}</p>${x.extra}<div class="acts">${x.href?`<a class="ev-secondary" href="${esc(x.href)}">${esc(x.button)} →</a>`:`<button type="button" data-partner-action="${x.action}" ${x.action==='gemini'&&(!u||g.state!=='ready')?'disabled':''}>${esc(x.button)} →</button>`}</div><details id="partner-receipt-${x.key}" class="ev-partner-receipt"><summary>${esc(L('Availability & source receipt', 'Verfügbarkeit & Quellenbeleg'))}</summary><p>${esc(x.data.detail || L('No runtime detail recorded.', 'Keine Laufzeitdetails erfasst.'))}</p><pre>${esc(JSON.stringify(x.data,null,2))}</pre></details></article>`).join('')}</div><p class="small">${esc(L('Built into SWEEP: deterministic SVG floor sheet with SHA-256; Ed25519 signs the record JSON, not the SVG bytes.', 'In SWEEP integriert: deterministischer SVG-Etagenplan mit SHA-256. Ed25519 signiert das Datensatz-JSON, nicht die SVG-Bytes.'))}</p>`;
}

function initPartnerCards() {
  document.querySelectorAll('[data-partner-action]').forEach(button => {
    button.onclick = () => {
      if (button.dataset.partnerAction === 'helper') $('evHelper').click();
      if (button.dataset.partnerAction === 'gemini') { location.hash='record'; window.onhashchange(); $('gemAnalyze').click(); }
      if (button.dataset.partnerAction === 'receipt') { const receipt=$('partner-receipt-aikido'); receipt.open=true; receipt.scrollIntoView({behavior:'smooth',block:'center'}); }
    };
  });
}

function initAuditCards({ items, health }) {
  const section=$('compliance'), table=section.querySelector('.comp');
  if(!table) return;
  const heading=document.createElement('h1'); heading.textContent=L('Audit & Legal Pack', 'Prüf- & Rechtspaket'); section.prepend(heading);
  section.querySelector('h2').classList.add('ev-audit-subtitle');
  const titles=[L('Prepare the employer’s drill evidence.', 'Übungsnachweise für den Arbeitgeber vorbereiten.'),L('Show who checked and approved the AI output.', 'Prüfung und Freigabe von KI-Ausgaben belegen.'),L('Make continuity evidence inspectable.', 'Kontinuitätsnachweise prüfbar machen.'),L('Minimise what leaves the incident.', 'Ausgehende Vorfallsdaten begrenzen.'),L('Check whether financial-sector duties apply.', 'Pflichten im Finanzsektor gesondert prüfen.')];
  const verified=[items.length>0,items.length>0&&items.filter(x=>x.speaker?.state==='rejected').every(x=>x.status!=='APPLIED'),health.egress_policy==='LOCAL_ONLY'&&health.incident_cloud_calls===0,false,false];
  const rows=[...table.querySelectorAll('.tr:not(.th)')];
  rows.forEach((row,i)=>{
    row.classList.add('ev-audit-card'); row.dataset.runVerified=String(verified[i]); row.dataset.observer=String(i===0);
    const cells=[...row.children], first=cells[0], scope=first.querySelector('.small'), link=first.querySelector('a.src');
    first.querySelectorAll('br').forEach(br=>br.remove());
    const title=document.createElement('h3'); title.textContent=titles[i]; first.querySelector('b').after(title);
    const detail=document.createElement('details'), summary=document.createElement('summary'); summary.textContent=L('Legal scope & official source', 'Geltungsbereich & amtliche Quelle'); detail.append(summary); if(scope)detail.append(scope); if(link)detail.append(link); first.append(detail);
    for(const j of [1,4]) {const d=document.createElement('details'), sm=document.createElement('summary'); sm.textContent=j===1?L('What SWEEP prepares', 'Was SWEEP vorbereitet'):L('Remaining human responsibility', 'Menschliche Verantwortung bleibt'); d.append(sm,...cells[j].childNodes); cells[j].append(d);}
    if(i===0) {const pill=document.createElement('span'); pill.className='vs vs-obs'; pill.textContent=L('Needs observer','Beobachtung erforderlich'); cells[3].append(pill);}
    if(i===3) {const note=document.createElement('small'); note.textContent=L('Verification refers to the named export test, not a new test in this incident.', 'Verifikation bezieht sich auf den genannten Exporttest, nicht auf einen neuen Test dieses Vorfalls.');cells[3].append(note);}
  });
  const filters=document.createElement('div'); filters.className='ev-audit-filters'; filters.setAttribute('role','group'); filters.setAttribute('aria-label',L('Filter audit evidence','Prüfnachweise filtern'));
  safeFill(filters,`<div class="ev-filter-track">${[['all',L('All 5','Alle 5')],['verified',L('Verified in This Run','In diesem Durchlauf verifiziert')],['observer',L('Needs Human Observer','Menschliche Beobachtung erforderlich')]].map(([key,label])=>`<button type="button" data-audit-filter="${key}" aria-pressed="${key==='all'}">${esc(label)}</button>`).join('')}</div><p id="auditFilterCount" role="status"></p><p class="small">${esc(L('A verified technical control is not certification of a whole law. Filters may overlap; legal scope and human responsibilities remain.', 'Eine verifizierte technische Kontrolle ist keine Rechtskonformitätsbescheinigung. Filter können sich überschneiden; Anwendbarkeit und menschliche Verantwortung bleiben.'))}</p>`);
  table.before(filters); table.after($('complianceDemo'));
  const select=key=>{let count=0; rows.forEach(row=>{row.hidden=key==='verified'?row.dataset.runVerified!=='true':key==='observer'?row.dataset.observer!=='true':false;if(!row.hidden)count++;});filters.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.auditFilter===key)));$('auditFilterCount').textContent=L(`${count} of 5 evidence areas shown`,`${count} von 5 Nachweisbereichen angezeigt`);};
  filters.querySelectorAll('button').forEach(b=>b.onclick=()=>select(b.dataset.auditFilter)); select('all');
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
  safeFill(pv, `<div class="pv-head"><b>${esc(L('Print preview — exactly what a recipient receives', "Druckvorschau — genau das erhält der Empfänger"))}</b><span><button type="button" id="print">${esc(L('Print / save as PDF', "Drucken / als PDF speichern"))}</button> <a id="dl" download="sweep-drill-record-${esc(st.session_uuid.slice(0, 8))}.json" href="${url}">${esc(L('Download extract (JSON)', "Auszug laden (JSON)"))}</a></span></div>
    <article class="doc"><h3>${esc(L('Drill record (draft, unsigned)', "Übungsprotokoll (Entwurf, unsigniert)"))}${drill ? ` · <span class="drill">${esc(L('DRILL — synthetic records', "ÜBUNG — synthetische Einträge"))}</span>` : ''}</h3>
      <p>${esc(st.manifest.name)} · ${esc(L('plan', "Plan"))} <code>${esc(st.manifest_sha256.slice(0, 16))}</code> · ${esc(L('revision', "Version"))} ${esc(String(rec.scope.revision))} · ${esc(rec.generated_at)}</p>
      <h4>${esc(L('Approved entries', "Bestätigte Einträge"))} (${applied.length})</h4>
      <ul>${rec.approved_entries.map((e) => e.rooms.map((r) => `<li><b>${esc(r.room)}</b>: ${esc(r.from?.inspection || '')} → ${esc(r.to?.inspection || '')}${r.to?.door === 'LOCKED' ? ' · door locked' : ''} · “${esc(r.supporting_quote || '')}”${r.retracted_quotes.length ? ` · <s>${esc(r.retracted_quotes.join(' '))}</s> (${esc(L('retracted', "zurückgenommen"))})` : ''} · rev ${esc(String(e.applied_revision))}</li>`).join('')).join('') || '<li>—</li>'}</ul>
      <h4>${esc(L('Open items', "Offene Punkte"))} (${open.length})</h4>
      <ul>${rec.open_items.map((o) => `<li>${esc(o.status)} · ${esc(o.priority || '')} · ${esc(o.rooms.join(', ') || L('no room named', "kein Raum genannt"))}</li>`).join('') || '<li>—</li>'}</ul>
      <h4>${esc(L('Reviewer fields', "Prüffelder"))}</h4>
      <ul>${Object.entries(rec.reviewer_fields).map(([k, val]) => `<li>${esc(k.replace(/_/g, ' '))}: ${val ? esc(val) : NR()}</li>`).join('')}</ul>
      <p class="small">${esc(L('Left out by default', "Standardmäßig ausgeschlossen"))}: ${esc(rec.excluded_by_default.join(', '))}.</p></article>`);
  const svgUrl = `/api/sessions/${encodeURIComponent(st.session_uuid)}/floor-report.svg`;
  const head = pv.querySelector('.pv-head span');
  const svgLink = document.createElement('a');
  svgLink.href = svgUrl + '?download=1'; svgLink.id = 'dlSvg'; svgLink.textContent = L('Download floor report (.svg)', "Etagenbericht laden (.svg)");
  head.append(' ', svgLink);
  const fig = document.createElement('figure'); fig.className = 'floor-svg';
  const img = document.createElement('img'); img.src = svgUrl; img.alt = L('Floor report: room statuses at the applied revision', "Etagenbericht: Raumstatus der übernommenen Version");
  const cap = document.createElement('figcaption'); cap.className = 'small';
  cap.textContent = L('Vector floor sheet of the applied revision, drawn on this Mac (no network). Editable in any SVG editor.', "Vektorplan der übernommenen Version, auf diesem Mac ohne Netz erstellt. In jedem SVG-Editor bearbeitbar.");
  fig.append(img, cap);
  pv.querySelector('article.doc h3').after(fig);
  $('print').onclick = () => window.print();
  $('prepOut').textContent = `${L('Draft generated in', "Entwurf erstellt in")} ${ms} ms · ${L('time saving is not claimed without a timed manual comparison', "keine Aussage zur Zeitersparnis ohne gemessenen manuellen Vergleich")}`;
  window.__drillRecord = rec;
}

async function geminiReview(u) {
  const out = $('gemOut'), box = $('gemReview'), btn = $('gemAnalyze');
  if (!window.confirm(L('Send a pseudonymised drill summary to Google Gemini over the internet? Not during an incident.', "Eine bereinigte Übungszusammenfassung über das Internet an Google Gemini senden? Nicht während eines Vorfalls."))) return;
  btn.disabled = true; out.textContent = L('Gemini is reviewing the drill…', "Gemini analysiert die Übung…");
  try {
    const r = await fetch('/api/cloud/gemini/drill-analysis', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_uuid: u, allow_egress: true }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    const rv = j.review;
    box.hidden = false;
    safeFill(box, `<h3>✦ ${esc(L('Drill review', "Übungsauswertung"))} · ${esc(j.model)}</h3><p class="small">${esc(j.label)}</p><p>${esc(rv.summary)}</p>
      <h4>${esc(L('Bottlenecks', "Engpässe"))}</h4><ul>${rv.bottlenecks.map((b) => `<li><b>${esc(b.room)}</b>${b.room_on_floor ? '' : ` <span class="nr">${esc(L('not on this floor', "nicht auf dieser Etage"))}</span>`}: ${esc(b.issue)} · <span class="small">${esc(b.evidence)}</span></li>`).join('') || '<li>—</li>'}</ul>
      <h4>${esc(L('Recommendations', "Empfehlungen"))}</h4><ul>${rv.recommendations.map((x) => `<li>${esc(x.action)} · <span class="small">${esc(x.basis)}</span></li>`).join('') || '<li>—</li>'}</ul>
      ${rv.spoken_briefing ? `<p class="small"><b>${esc(L('Spoken briefing', "Gesprochene Zusammenfassung"))}:</b> ${esc(rv.spoken_briefing)}</p>` : ''}`);
    location.hash = 'record'; window.onhashchange(); box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    out.textContent = L('Sent fields', "Gesendete Felder") + ': ' + j.sent_fields.join(', ');
  } catch (e) { out.textContent = L('Gemini review failed', "Gemini-Auswertung fehlgeschlagen") + ': ' + e.message; }
  finally { btn.disabled = false; }
}

main().catch((e) => { safeFill($('main'), `<p class="err">${esc(e.message)}</p>`); });
