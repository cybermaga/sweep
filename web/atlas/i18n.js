// SWEEP atlas · EN / DE strings. Operational wording; no claims beyond what the backend reports.
export const STR = {
  en: {
    railText: 'Offline<br>emergency<br>coordination', radio: 'Radio', instructions: 'Instructions', ai: 'Offline AI', share: 'Share with responder',
    record: 'Record on this Mac', prepare: 'Prepare a building', drill: 'Open a drill', replay: 'Replay', team: 'Team & roles', tech: 'Technology & evidence',
    building: 'Building', roomsView: 'Rooms', source: 'Source drawing', person: 'Person', recheck: 'Recheck', clear: 'Clear', noReport: 'No report',
    ofRooms: (n) => `of ${n} rooms`, reportTimeline: 'Report timeline', queue: 'Queue', activity: 'Activity', roomIndex: 'Room index',
    awaiting: 'Awaiting review', applied: 'Applied', apply: 'Apply', clarify: 'Request clarification', keep: 'Keep unverified', play: 'Play original',
    quote: 'Original words', proposed: 'Proposed change', why: 'Why this proposal', uncertain: 'Uncertainty', before: 'now', after: 'proposed',
    noPending: 'No report waiting. Field reports arrive here from Radio; nothing changes the building until you press Apply.',
    respWould: 'Rescuer’s phone preview · 16 areas of the floor', respNote: 'Preview of the current revision · nothing signed until you prepare it',
    drag: 'Drag to rotate · pinch or scroll to zoom · Shift-drag to pan', fit: 'Fit floor', focus: 'Focus selected', rotL: 'Rotate left', rotR: 'Rotate right',
    tiltU: 'Tilt up', tiltD: 'Tilt down', zoomIn: 'Zoom in', zoomOut: 'Zoom out', expand: 'Expand', back: 'Back to console',
    historical: 'Historical view', live: 'Back to live', liveL: 'Live', schematic: 'traced from photographs · not surveyed · not to scale',
    states: { NO_REPORT: 'No report', REPORTED_CLEAR: 'Reported clear', UNCONFIRMED: 'Recheck required', PERSON_INSIDE: 'Person reported' },
    locked: 'Door locked', smoke: 'Smoke reported', modes: { none: 'Routine sweep', fire: 'Fire & smoke', earthquake: 'Earthquake', shelter: 'Air alert / shelter', blackout: 'Blackout' },
    startH: 'Know which rooms nobody has checked.', startWho: 'For the people who empty a building: fire wardens, security, event crews.', startWhat: 'After an evacuation someone radios “All clear”. SWEEP listens to the radio, asks back when it is unsure, and shows every room nobody has checked — with no internet.', prepareP: 'Photograph or choose a floor plan. SWEEP reads it on this Mac and drafts an editable model you approve.',
    drillP: 'A clearly labelled rehearsal on KALLE with real sample events and one pending report.', liveP: 'New live incident on an approved building. Every room starts unknown.',
    resume: 'Resume', recent: 'Recent incidents', newLive: 'New live incident', drillTag: 'DRILL · rehearsal records', liveTag: 'LIVE INCIDENT',
    ask: 'Ask a question', fileReport: 'File a report', askHint: 'Questions never change the map. Reports go through review and Apply.',
    q1: 'Who needs help?', q2: (r) => `Why is ${r} marked for recheck?`, q3: (n) => `What changed since revision ${n}?`,
    radioSteps: ['Name the room.', 'Say what you observed.', 'Release to send.', 'Wait for the coordinator receipt.'],
  },
  de: {
    railText: 'Offline-<br>Koordination<br>im Notfall', radio: 'Funk', instructions: 'Anleitung', ai: 'Offline-KI', share: 'An Einsatzkräfte übergeben',
    record: 'Auf diesem Mac aufnehmen', prepare: 'Gebäude vorbereiten', drill: 'Übung öffnen', replay: 'Verlauf', team: 'Team und Rollen', tech: 'Technik und Nachweise',
    building: 'Gebäude', roomsView: 'Räume', source: 'Originalplan', person: 'Person', recheck: 'Nachprüfung', clear: 'Frei', noReport: 'Keine Meldung',
    ofRooms: (n) => `von ${n} Räumen`, reportTimeline: 'Meldungsverlauf', queue: 'Warteschlange', activity: 'Aktivität', roomIndex: 'Raumverzeichnis',
    awaiting: 'Prüfung ausstehend', applied: 'Übernommen', apply: 'Übernehmen', clarify: 'Rückfrage senden', keep: 'Unbestätigt lassen', play: 'Original anhören',
    quote: 'Originalaussage', proposed: 'Vorgeschlagene Änderung', why: 'Begründung', uncertain: 'Unsicherheit', before: 'bisher', after: 'Vorschlag',
    noPending: 'Keine Meldung wartet. Neue Funkmeldungen erscheinen hier. Die Karte ändert sich erst mit „Übernehmen“.',
    respWould: 'Vorschau für Einsatzkräfte · 16 Bereiche', respNote: 'Vorschau der aktuellen Revision · erst der vorbereitete Stand wird signiert',
    drag: 'Ziehen: drehen · Finger oder Mausrad: Zoom · Umschalt: verschieben', fit: 'Ganzes Stockwerk', focus: 'Auswahl zeigen', rotL: 'Nach links drehen', rotR: 'Nach rechts drehen',
    tiltU: 'Nach oben neigen', tiltD: 'Nach unten neigen', zoomIn: 'Vergrößern', zoomOut: 'Verkleinern', expand: 'Vergrößern', back: 'Zurück zur Zentrale',
    historical: 'Früherer Stand', live: 'Zum aktuellen Stand', liveL: 'Aktuell', schematic: 'aus Fotos nachgezeichnet · nicht vermessen · nicht maßstabsgetreu',
    states: { NO_REPORT: 'Keine Meldung', REPORTED_CLEAR: 'Als frei gemeldet', UNCONFIRMED: 'Nachprüfung nötig', PERSON_INSIDE: 'Person gemeldet' },
    locked: 'Tür verschlossen', smoke: 'Rauch gemeldet', modes: { none: 'Kontrollgang', fire: 'Feuer und Rauch', earthquake: 'Erdbeben', shelter: 'Schutz suchen', blackout: 'Stromausfall' },
    startH: 'Erkennen Sie, welche Räume noch niemand geprüft hat.', startWho: 'Für Evakuierungshelfer, Sicherheitsdienste und Veranstaltungsteams.', startWhat: 'Nach einer Evakuierung heißt es im Funk: „Alles frei“. SWEEP verarbeitet Meldungen, fragt bei Unsicherheit nach und zeigt jeden ungeprüften Raum – ohne Internet.', prepareP: 'Fotografieren oder wählen Sie einen Grundriss. SWEEP erstellt auf diesem Mac einen bearbeitbaren Entwurf, den Sie prüfen und freigeben.',
    drillP: 'Klar gekennzeichnete Übung in KALLE: Beispielereignisse und eine ausstehende Meldung.', liveP: 'Neuer Einsatz in einem freigegebenen Gebäude. Jeder Raum beginnt mit unbekanntem Status.',
    resume: 'Fortsetzen', recent: 'Letzte Einsätze', newLive: 'Neuer Einsatz', drillTag: 'ÜBUNG · Übungsprotokolle', liveTag: 'LAUFENDER EINSATZ',
    ask: 'Frage stellen', fileReport: 'Meldung abgeben', askHint: 'Fragen verändern die Karte nicht. Meldungen werden geprüft und ausdrücklich übernommen.',
    q1: 'Wer braucht Hilfe?', q2: (r) => `Warum muss ${r} nachgeprüft werden?`, q3: (n) => `Was hat sich seit Revision ${n} geändert?`,
    radioSteps: ['Raum nennen.', 'Beobachtung beschreiben.', 'Zum Senden loslassen.', 'Empfangsbestätigung abwarten.'],
  },
};
// English by default; explicit language choice is preserved across console routes.
let LANG = 'en';
try { LANG = (new URLSearchParams(location.search).get('lang') || localStorage.getItem('sweep.atlas.lang')) === 'de' ? 'de' : 'en'; } catch { /* private mode */ }
export const lang = () => LANG;
export function setLang(value) { LANG = value === 'de' ? 'de' : 'en'; try { localStorage.setItem('sweep.atlas.lang', LANG); } catch { /* private mode */ } document.documentElement.lang = LANG; }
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
