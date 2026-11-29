// "i" badges + partner popovers for the console, "Prepare a building", the recorded demo and the evidence page.
// One registry, one renderer. Opens on hover and keyboard focus, toggles on tap; stays open while the pointer is over the
// badge or the popover; closes on Escape, outside interaction or leaving both. Every status line comes from /api/health and
// /api/stack at the moment it opens: missing evidence is shown as missing, never as green.
const de = () => document.documentElement.lang === 'de';
const T = (en, r) => (de() ? r : en);
let live = { t: 0, h: {}, s: {} };
async function evidence() {
  if (Date.now() - live.t < 20000) return live;
  const get = (p) => fetch(p, { cache: 'no-store', credentials: 'same-origin', redirect: 'error' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const [h, s] = await Promise.all([get('/api/health'), get('/api/stack')]);
  live = { t: Date.now(), h, s }; return live;
}
const st = (x) => (x && x.state) || 'off';
const model = (h) => ((h.Qwen || {}).detail || '').replace(/^model /, '').replace(/\.gguf$/, '');
const gemModel = (s) => s.gemini?.state === 'ready'
  ? (s.gemini.detail || '').match(/gemini[-\w.]*/i)?.[0] || 'Gemini 3 Flash'
  : 'Gemini 3 Flash';

// partner → strip (target attribution) and the measured status [active?, text]
const PARTNERS = {
  distil: {
    strip: () => T('Powered by Distil Labs · Offline Fine-Tuned SLM (0 cloud calls)', 'Distil Labs · lokal feinabgestimmtes SLM (0 Cloud-Aufrufe)'),
    status: ({ h, s }) => /distil/i.test(model(h))
      ? [true, T(`Active on this Mac: ${model(h)}`, `Auf diesem Mac aktiv: ${model(h)}`) + ((s.distil || {}).measured ? ` · ${((s.distil.measured.f1) * 100).toFixed(1)}% F1 vs ${((s.distil.measured.base_f1) * 100).toFixed(1)}% ${T('base', 'Basismodell')} (${s.distil.measured.set})` : '')]
      : (s.distil || {}).state === 'measured' ? [false, (s.distil || {}).detail]
      : [false, T(`Fine-tuned student not active in this build — the base ${model(h) || 'local model'} answers on this Mac (0 cloud calls).`, `Das feinabgestimmte Modell ist nicht aktiv. Das Basismodell ${model(h) || 'lokales Modell'} antwortet auf diesem Mac (0 Cloud-Aufrufe).`)],
  },
  gradium: {
    strip: () => T('Powered by Gradium · Phonon 31M Local Voice Read-Back', 'Gradium · Phonon 31M, lokale Sprachausgabe für Rückfragen'),
    status: ({ h }) => st(h.Phonon) === 'ready' ? [true, T(`Active on this Mac: ${(h.Phonon || {}).detail}`, `Auf diesem Mac aktiv: ${(h.Phonon || {}).detail}`)]
      : [false, T(`Not active: ${(h.Phonon || {}).detail || 'off'} — captions only`, `Nicht aktiv: ${(h.Phonon || {}).detail || 'aus'} – nur Untertitel`)],
  },
  clickhouse: {
    strip: () => T('Powered by ClickHouse · Embedded chDB · Append-Only Audit Journal', 'ClickHouse · eingebettetes chDB · fortlaufendes Prüfprotokoll'),
    status: ({ h }) => st(h.chDB) === 'ready'
      ? [true, T('Active: embedded chDB journal on this Mac. Append-only by design, not an immutability guarantee; signed exports use SWEEP\'s own Ed25519 key.', 'Aktiv: eingebettetes chDB-Protokoll auf diesem Mac. Es ergänzt Einträge, garantiert aber keine Unveränderlichkeit. Exporte werden mit dem eigenen Ed25519-Schlüssel von SWEEP signiert.')]
      : [false, T('Journal not available', 'Protokoll nicht verfügbar')],
  },
  gemini: {
    strip: ({ s }) => T(`Powered by Google DeepMind · ${gemModel(s)} (Day-0 & Post-Drill, 0 calls during incident)`, `Google DeepMind · ${gemModel(s)} (Vorbereitung und Auswertung, 0 Aufrufe im Einsatz)`),
    status: ({ s, h }) => st(s.gemini) === 'ready'
      ? [true, T(`Configured: ${(s.gemini || {}).detail}. Needs an explicit internet confirmation; refused during an incident (${h.egress_policy || 'policy unknown'}).`, `Konfiguriert: ${(s.gemini || {}).detail}. Internetzugriff erfordert eine ausdrückliche Bestätigung; im Einsatz gesperrt (${h.egress_policy || 'Richtlinie unbekannt'}).`)]
      : [false, T('Optional online plan import and review are not configured on this Mac.', 'Optionaler Online-Planimport und Auswertung sind auf diesem Mac nicht eingerichtet.')],
  },
  aikido: {
    strip: ({ h }) => ((h.Aikido || {}).state === 'verified' && (h.Aikido || {}).open_issues === 0 && (h.Aikido || {}).sast_and_dependencies)
      ? T('Aikido Security · archived SAST & dependency scan', 'Aikido Security · archivierter SAST- und Abhängigkeitsscan') : T('Aikido Security · repository scan', 'Aikido Security · Repository-Prüfung'),
    status: ({ h }) => { const a = h.Aikido || {}; return [a.state === 'verified' && a.open_issues === 0, (a.detail || T('No Aikido result on this Mac', 'Kein Aikido-Ergebnis auf diesem Mac')) + T(' · Software-security evidence for the scanned commit, not a drill result or legal certification.', ' · Nachweis zur Softwaresicherheit des geprüften Commits, kein Übungsergebnis und keine rechtliche Zertifizierung.')]; },
  },
};

// [selector, title EN, title DE, text EN, text DE, partner?, inline?]
const TIPS = [
  ['#netBadge', 'Network', 'Netzwerk', 'Speech, report understanding, voice and the journal run on this Mac; no cloud AI service is called during an incident. With the public HTTPS bridge on, phone traffic reaches this Mac through a tunnel and leaves the building network.', 'Spracherkennung, Meldungsanalyse, Sprachausgabe und Protokoll laufen auf diesem Mac. Im Einsatz werden keine Cloud-KI-Dienste aufgerufen. Bei aktiviertem öffentlichem HTTPS-Zugang läuft der Telefonverkehr über einen Tunnel außerhalb des Gebäudenetzes.', 'aikido'],
  ['#toolRadio', 'iPhone radio', 'iPhone-Funk', 'Phones join by QR, hold to talk, release to send. The Mac reads the report back; a “No” blocks Apply for that reading.', 'Telefone verbinden sich per QR-Code: halten, sprechen, zum Senden loslassen. Der Mac liest die Meldung zurück; ein Nein sperrt die Übernahme dieser Lesart.', 'gradium'],
  ['#toolAI', 'Offline AI', 'Offline-KI', 'Answers from current reports with quotes; retracted statements are shown as changed, never as current.', 'Antwortet anhand aktueller Meldungen mit Zitaten. Zurückgenommene Aussagen werden als geändert angezeigt, nie als aktuell.', 'distil'],
  ['#pGeminiLbl', 'Scan with Gemini Vision', 'Mit Gemini Vision erfassen', 'Day 0, connected: a photo of the posted plan becomes a validated venue model that you review; then everything runs offline.', 'Vorbereitung mit Internet: Aus einem Planfoto entsteht ein Gebäudeentwurf, den Sie prüfen. Danach läuft der Einsatz lokal.', 'gemini'],
  ['#gemAnalyze', 'Analyze Drill with Gemini', 'Übung mit Gemini auswerten', 'After the drill: neutral room codes and timings only; names stay on this Mac.', 'Nach der Übung: nur neutrale Raumcodes und Zeitdaten; Namen bleiben auf dem Mac.', 'gemini'],
  ['#dlSvg', 'Floor report (.svg)', 'Stockwerksbericht (.svg)', 'Built-in SWEEP deterministic vector floor sheet of the applied revision; SHA-256 digest. No external renderer.', 'Deterministischer Vektorbericht der übernommenen Revision, direkt in SWEEP erstellt; mit SHA-256-Prüfsumme, ohne externen Renderer.'],
  ['#dmCap', 'Narration', 'Sprechertext', 'Spoken lines and the read-back in the recorded demo.', 'Sprechertext und Rückfrage in der aufgezeichneten Demo.', 'gradium'],
  ['#vSource', 'Source drawing', 'Originalplan', 'The plan photo this floor was built from. Gemini can read such a photo into rooms on Day 0, before any incident.', 'Planfoto, aus dem das Stockwerk entstand. Gemini kann es vor einem Einsatz in Räume umwandeln.', 'gemini', true],
  ['#stPrep', 'Prepare a building', 'Gebäude vorbereiten', 'Photograph the posted floor plan; it becomes an editable model you approve. Optional Gemini import, outside incidents only.', 'Grundriss fotografieren und das bearbeitbare Modell prüfen. Optionaler Gemini-Import nur außerhalb eines Einsatzes.', 'gemini', true],
  ['#toolFinish', 'Review & finish', 'Prüfen und abschließen', 'Closes the exercise into a signed record with a vector floor sheet for the audit pack.', 'Schließt die Übung mit einem signierten Protokoll und einem Vektorplan für die Prüfunterlagen ab.', null, true],
  ['#vReplay', 'Replay', 'Verlauf', 'Replays earlier revisions from the journal; live data is unchanged.', 'Zeigt frühere Revisionen aus dem Protokoll. Der aktuelle Stand bleibt unverändert.', 'clickhouse'],
  ['#techStrip [data-partner="distil"]', 'Report understanding', 'Meldungsanalyse', 'A small local model turns the transcript into a proposed room change; a rule verifier checks it.', 'Ein kleines lokales Modell erzeugt aus dem Transkript einen Änderungsvorschlag. Feste Regeln prüfen ihn.', 'distil', true],
  ['#techStrip [data-partner="gemini"]', 'Gemini', 'Gemini', 'Day-0 plan photo import and post-drill review, both outside incidents.', 'Planimport vor dem Einsatz und Auswertung nach der Übung – beide außerhalb laufender Einsätze.', 'gemini', true],
  ['#techStrip [data-partner="clickhouse"]', 'Journal & replay', 'Protokoll und Verlauf', 'Every applied change is a journal event; Replay reads it back.', 'Jede übernommene Änderung wird protokolliert. Der Verlauf liest diese Einträge.', 'clickhouse', true],
  ['#techStrip [data-partner="gradium"]', 'Spoken read-back', 'Gesprochene Rückfrage', 'Local voice for read-back and narration.', 'Lokale Sprachausgabe für Rückfragen und Sprechertexte.', 'gradium', true],
  ['#techStrip [data-partner="aikido"]', 'Security scan', 'Sicherheitsprüfung', 'Archived repository scan for SAST and dependency issues, with its scanned commit and open issue groups. It does not verify evacuation performance or legal compliance; drill records and human checks are separate.', 'Archivierter Repository-Scan auf SAST- und Abhängigkeitsprobleme mit geprüftem Commit und offenen Befundgruppen. Er prüft weder Räumungsleistung noch Rechtskonformität; Übungsnachweise und menschliche Prüfungen bleiben getrennt.', 'aikido', true],
];
TIPS.push(...TIPS.filter(tip => tip[0].startsWith('#techStrip ')).map(tip => [tip[0].replace('#techStrip', '#startPartners'), ...tip.slice(1)]));

let pop = null, openFor = null, openTip = null, hideTimer = 0, dismissedFor = null, dismissedTip = null;
function ensurePop() {
  if (pop) return pop;
  pop = document.createElement('div'); pop.id = 'infoPop'; pop.setAttribute('role', 'tooltip'); pop.hidden = true;
  pop.addEventListener('mouseenter', () => clearTimeout(hideTimer));
  pop.addEventListener('mouseleave', () => scheduleHide());
  document.body.append(pop);
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('.info-tip')) close(); }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openFor) { dismissedFor = openFor; dismissedTip = openTip; close(); }
    else if (e.key === 'Tab') dismissedTip = null;
  }, true);
  // The badge and its parent control can both be under focus/hover. Escape dismisses
  // them together, even if a live update replaces one of their DOM elements.
  document.addEventListener('pointermove', e => {
    if (dismissedTip && !e.target.closest(dismissedTip[0]) && e.target.closest('.info-tip')?.dataset.tipFor !== dismissedTip[0]) dismissedTip = null;
  });
  document.addEventListener('pointerdown', () => { dismissedTip = null; }, true);
  addEventListener('resize', close);
  new MutationObserver(() => { if (!pop.hidden && openTip) void render(openTip); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  return pop;
}
function close() { clearTimeout(hideTimer); if (pop) pop.hidden = true; if (openFor) openFor.setAttribute('aria-expanded', 'false'); openFor = null; openTip = null; }
function scheduleHide() { clearTimeout(hideTimer); hideTimer = setTimeout(close, 220); }
async function render(tip) {
  const p = ensurePop(); const [, en, r, enT, deT, partner] = tip;
  if (partner && Date.now() - live.t > 20000) await evidence();
  if (openTip !== tip) return;
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; n.textContent = text; return n; };
  const parts = [];
  if (partner) parts.push(mk('div', 'ip-strip', PARTNERS[partner].strip(live)));
  parts.push(mk('b', '', T(en, r)), mk('p', '', T(enT, deT)));
  if (partner) { const [ok, text] = PARTNERS[partner].status(live); parts.push(mk('p', 'ip-status ' + (ok ? 'ok' : 'pending'), (ok ? '● ' : '○ ') + text)); }
  p.replaceChildren(...parts);
}
function place(badge) {
  const a = badge.getBoundingClientRect(), w = pop.offsetWidth, ht = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, a.left + a.width / 2 - w / 2)) + 'px';
  pop.style.top = (a.bottom + 8 + ht < innerHeight ? a.bottom + 8 : Math.max(8, a.top - ht - 8)) + 'px';
}
async function open(badge, tip) {
  if (dismissedFor === badge || dismissedTip === tip) return;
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
  b.setAttribute('aria-label', T('What is this: ' + tip[1], 'Was ist das: ' + tip[2])); b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-describedby', 'infoPop');
  b.addEventListener('mouseenter', () => open(b, tip));
  b.addEventListener('mouseleave', () => { if (dismissedFor === b) dismissedFor = null; scheduleHide(); });
  b.addEventListener('focus', () => open(b, tip));
  b.addEventListener('blur', () => { if (dismissedFor === b) dismissedFor = null; scheduleHide(); });
  let wasOpen = false;                                                  // state before the gesture (touch also fires mouseenter/focus)
  b.addEventListener('pointerdown', () => { wasOpen = openFor === b && !!pop && !pop.hidden; });
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); dismissedFor = null; if (e.pointerType && e.pointerType !== 'mouse' && wasOpen) close(); else open(b, tip); });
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
          el.addEventListener('mouseenter', () => open(el, tip)); el.addEventListener('mouseleave', () => { if (dismissedFor === el) dismissedFor = null; scheduleHide(); });
          el.addEventListener('focus', () => open(el, tip)); el.addEventListener('blur', () => { if (dismissedFor === el) dismissedFor = null; scheduleHide(); });
          el.addEventListener('pointerdown', () => { was = openFor === el && !!pop && !pop.hidden; });
          el.addEventListener('click', (e) => { dismissedFor = null; if (e.pointerType && e.pointerType !== 'mouse' && was) close(); else open(el, tip); }); }
        return;
      }
      if (!el.dataset.tipSurfaceBound) {
        el.dataset.tipSurfaceBound = '1';
        if (!el.matches('button,a,input,select,textarea,[tabindex]')) el.tabIndex = 0;
        el.addEventListener('mouseenter', () => open(el, tip));
        el.addEventListener('focus', () => open(el, tip));
        el.addEventListener('mouseleave', () => { if (dismissedFor === el) dismissedFor = null; scheduleHide(); });
        el.addEventListener('blur', () => { if (dismissedFor === el) dismissedFor = null; scheduleHide(); });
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
