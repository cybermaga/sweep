import { portableIntake } from '/atlas/optical-intake.js';
// SWEEP atlas · task sheets. Every number shown here comes from an operational call; nothing is a browser-local fixture.
import qrcode from '/vendor/qrcode.mjs';
import { t, esc, lang, localTime } from '/atlas/i18n.js';


const de = () => lang() === 'de';
const L = (en, german) => (de() ? german : en);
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
  safeFill(el, `<div class="sheet-scrim" data-close></div><section class="paper-sheet ${cls}" role="dialog" aria-modal="true" aria-labelledby="shH"><header><span class="section-tag"><i>/</i> SWEEP · ${esc(ctx.S.manifest ? ctx.S.manifest.name.split('—')[0].trim() : '')}</span><button class="x" data-close type="button" aria-label="${esc(L('Back to floor', "Zurück zur Etage"))}">← ${esc(L('Back to floor', "Zurück zur Etage"))}</button></header><h2 id="shH">${title}</h2><div class="sh-body">${body}</div></section>`);
  const close = () => { el.hidden = true; el.replaceChildren(); document.removeEventListener('keydown', esc_); ctx.S.sheet = null; if (opener?.isConnected) opener.focus({ preventScroll: true }); };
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

// ------------------------------------------------------------------ Phone connection gate (Radio and Share)
// A QR that opens a phone page is drawn only after a fresh GET /api/setup confirms that this Mac reaches the receiver right now.
// Every link is rebuilt on the receiver's current origin and checked against its own expiry first. Otherwise no QR is drawn.
const CONN_RECHECK_MS = 10000;
function connCause(setup, error) {
  if (!setup) return { code: 'console_check_failed · ' + ((error && error.message) || 'no answer'), title: L('This console did not answer the connection check.', "Die Konsole hat auf die Verbindungsprüfung nicht geantwortet."), hint: L('Check that the SWEEP console is still running on this Mac.', "Prüfen Sie, ob die SWEEP-Konsole auf diesem Mac läuft.") };
  const pub = setup.certificate_ip === 'public-https';
  const code = [setup.problem || (setup.receiver_url ? 'receiver_unreachable' : 'no_receiver_address'), setup.error, setup.receiver_url].filter(Boolean).join(' · ');
  if (setup.problem === 'no_network' || !setup.receiver_url) return { code, title: L('This Mac has no local network address.', "Dieser Mac hat keine Adresse im lokalen Netz."), hint: L('Connect this Mac to the venue Wi-Fi or a local hotspot; phones need the same local network.', "Verbinden Sie den Mac mit dem Gebäude-WLAN oder einem Hotspot. Die Telefone benötigen dasselbe lokale Netz.") };
  if (setup.problem === 'certificate_address') return { code, title: L(`The receiver certificate names ${setup.certificate_ip}, but this Mac now has another address.`, `Das Empfängerzertifikat nennt ${setup.certificate_ip}, aber dieser Mac hat jetzt eine andere Adresse.`), hint: L('On this Mac run scripts/prepare-tls.sh, then restart the phone receiver. Phones that already trust the SWEEP CA need nothing new.', "Führen Sie auf diesem Mac scripts/prepare-tls.sh aus und starten Sie den Empfänger neu. Telefone, die der SWEEP CA bereits vertrauen, benötigen keine neue Einrichtung.") };
  if (pub) return { code, title: L('The public HTTPS bridge is not answering.', "Die öffentliche HTTPS-Brücke antwortet nicht."), hint: L('Wait a few seconds or restart the bridge on this Mac (scripts/start-stage-bridge.sh).', "Warten Sie kurz oder starten Sie die Brücke auf diesem Mac neu (scripts/start-stage-bridge.sh).") };
  return { code, title: L('The phone receiver on this Mac is not answering.', "Der Telefonempfänger auf diesem Mac antwortet nicht."), hint: L('Start the phone receiver (it starts together with the console), then retry.', "Starten Sie den Empfänger zusammen mit der Konsole und prüfen Sie erneut.") };
}
async function preflight(ctx) {
  let setup = null, error = null, origin = null;
  try { setup = await ctx.api('/api/setup', { cache: 'no-store' }); } catch (e) { error = e; }
  if (setup && setup.receiver_url) try { const u = new URL(setup.receiver_url); if (u.protocol === 'https:') origin = u.origin; } catch { /* not an address */ }
  const ok = !!origin && setup.reachable_from_this_mac === true && !setup.problem;
  return { ok, setup, origin: ok ? origin : null, pub: !!setup && setup.certificate_ip === 'public-https', at: Date.now(), cause: ok ? null : connCause(setup, error) };
}
// The gate itself: a phone URL is returned only for a successful preflight, an unexpired link and the receiver's current origin.
function gatedUrl(conn, url, expires) {
  if (!conn || !conn.ok || !url) return null;
  if (expires != null && !(Number(expires) * 1000 > Date.now())) return null;
  try { const u = new URL(url); return new URL(u.pathname + u.search + u.hash, conn.origin).href; } catch { return null; }
}
const fieldUrl = (conn, link) => (conn && conn.ok && link ? gatedUrl(conn, conn.origin + '/ptt#t=' + link.token, link.expires_at) : null);
function transport(conn) {
  return conn.pub
    ? { key: 'public', label: L('Public HTTPS bridge · internet tunnel', "Öffentliche HTTPS-Brücke · Internet-Tunnel"), hint: L('The phone needs internet access (Wi-Fi or cellular). The bridge has a public certificate: nothing to install on the phone.', "Das Telefon benötigt Internet über WLAN oder Mobilfunk. Die Brücke hat ein öffentliches Zertifikat; auf dem Telefon muss nichts installiert werden.") }
    : { key: 'lan', label: L('Building Wi-Fi TLS · local network', "TLS im Gebäude-WLAN · lokales Netz"), hint: L('The phone must be on the same Wi-Fi or hotspot as this Mac; internet may be off. First time on a phone: trust the SWEEP CA once (direct local route only).', "Das Telefon muss im selben WLAN oder Hotspot wie dieser Mac sein; Internet ist nicht nötig. Bei der ersten direkten lokalen Verbindung muss das Telefon der SWEEP CA einmalig vertrauen.") };
}
function connOff(conn, id = '') {
  return `<div class="conn-off"><strong class="conn-off-h">${esc(L('Phone connection unavailable', "Telefonverbindung nicht verfügbar"))}</strong><p class="conn-off-cause">${esc(conn.cause.title)} ${esc(conn.cause.hint)}</p><code class="conn-code">${esc(conn.cause.code)}</code><button type="button" class="conn-retry" data-conn-retry${id ? ` id="${id}"` : ''}>${esc(L('Retry connection', "Erneut prüfen"))}</button></div>`;
}
// One watcher per open sheet: a fresh preflight on open, on Retry and every CONN_RECHECK_MS while the sheet is on screen.
function watchConn(ctx, alive, onResult, stale = () => false) {
  let chain = Promise.resolve(null), last = null;
  const run = async (force) => {
    if (!alive()) return null;
    const conn = await preflight(ctx);
    if (!alive()) return conn;
    const sig = conn.ok ? 'ok ' + conn.origin : 'off ' + conn.cause.code;
    const changed = force || sig !== last; last = sig;
    try { await onResult(conn, changed); } catch (e) { ctx.toast(e.message, 'err'); }
    return conn;
  };
  const check = (force = true) => { chain = chain.then(() => run(force), () => run(force)); return chain; };
  const timer = setInterval(() => { if (!alive()) { clearInterval(timer); return; } if (!document.hidden) check(stale()); }, CONN_RECHECK_MS);
  return check;
}
function wireRetry(root, check) {
  root.querySelectorAll('[data-conn-retry]').forEach((b) => { b.onclick = () => { b.disabled = true; b.textContent = L('Checking…', "Prüfung läuft…"); check(true); }; });
}

// ------------------------------------------------------------------ Radio / Funk
async function issueLink(ctx, role, callsign) {
  const tok = await ctx.api('/api/field/tokens', { method: 'POST', body: JSON.stringify({ session_uuid: ctx.S.u, role, callsign, ttl_s: 4 * 3600 }) });
  const link = { ...tok, session: ctx.S.u };            // the address is added at display time by fieldUrl(), never stored
  LINKS.unshift(link); return link;
}
// The coordinator tab remembers its entrance poster. The console keeps one entrance per incident and checks admission on each phone.
const visitorPosters = new Map();
function visitorEntrance(ctx) {
  const session = ctx.S.u;
  const cacheKey = 'sweep.atlas.visitor.' + session, closedKey = 'sweep.atlas.visitor.closed.' + session;
  let poster = visitorPosters.get(session) || null, closed = false;
  try { if (!poster) poster = JSON.parse(sessionStorage.getItem(cacheKey)); closed = sessionStorage.getItem(closedKey) === '1'; } catch { /* private browsing */ }
  if (!poster || typeof poster.url !== 'string' || typeof poster.id !== 'string') poster = null;
  function remember(value) {
    poster = value;
    if (value) visitorPosters.set(session, value); else visitorPosters.delete(session);
    try {
      if (value) sessionStorage.setItem(cacheKey, JSON.stringify(value));
      else sessionStorage.removeItem(cacheKey);
    } catch { /* keep the current tab usable */ }
  }
  function setClosed(value) { closed = value; try { if (value) sessionStorage.setItem(closedKey, '1'); else sessionStorage.removeItem(closedKey); } catch { /* keep the current tab usable */ } }
  return {
    get poster() { return poster; },
    get closed() { return closed; },
    expired: () => !!poster && !(Number(poster.expires) * 1000 > Date.now()),
    // Create or reuse: the console answers with the incident's current entrance, so a cached poster is never trusted on its own.
    async ensure(conn) {
      if (!conn || !conn.ok) throw new Error(L('Phone connection unavailable', "Telefonverbindung nicht verfügbar"));
      const entry = await ctx.api('/api/field/visitor-links', { method: 'POST', body: JSON.stringify({ session_uuid: session, ttl_s: 3600 }) });
      setClosed(false);
      remember({ url: conn.origin + '/ptt#join=' + encodeURIComponent(entry.entry_token), id: entry.entry_id, expires: entry.expires_at, capacity: entry.capacity });
    },
    async revoke() {
      if (poster) try {
        await ctx.api('/api/field/visitor-links/' + encodeURIComponent(poster.id) + '/revoke', { method: 'POST', body: JSON.stringify({ session_uuid: session }) });
      } catch (error) { if (error.status !== 404) throw error; }
      remember(null); setClosed(true);
    },
  };
}
function radio(ctx) {
  const session = ctx.S.u, floor = ctx.S.sess?.sha;
  const steps = t('radioSteps').map((s) => `<li>${esc(s)}</li>`).join('');
  const sh = frame(ctx, `${esc(L('Radio', "Funk"))} <small>/ ${esc(L("Funk", 'Radio'))}</small>`, `
    <section id="rPrimary" class="radio-primary" aria-live="polite"><p class="conn-wait">${esc(L('Checking the phone connection…', "Telefonverbindung wird geprüft…"))}</p></section>
    <p class="radio-lead">${esc(L('Each report reaches only the coordinator, who reviews it before anything changes on the map. There is no shared live audio channel.', "Jede Meldung ist nur für die Koordination sichtbar und wird vor einer Kartenänderung geprüft. Es gibt keinen gemeinsamen Live-Audiokanal."))}</p>
    <ol class="steps big">${steps}</ol>
    <p class="small warn" id="rSpeech">${esc(L('The radio interface is English and German. Speech recognition works best in English; other languages are not validated as reliable. Type a report if needed.', "Die Funkoberfläche ist auf Englisch und Deutsch verfügbar. Spracherkennung funktioniert am besten auf Englisch; andere Sprachen sind nicht als zuverlässig validiert. Nutzen Sie bei Bedarf eine Textmeldung."))}</p>
    <details id="rAdvanced" class="radio-adv"><summary>${esc(L('Advanced · Warden links & controls', "Erweitert · Zugänge und Verwaltung"))}</summary><div class="radio-adv-body">
      <div id="rPreflight" role="status"></div>
      <section id="rVisitors"></section>
      <section id="rWarden"><h3>${esc(L('Individual radio · one phone', "Persönlicher Funkzugang · ein Telefon"))}</h3>
      <div class="form-row"><label>${esc(L('Role', "Rolle"))} <select id="rRole"><option value="warden">${esc(L('Warden', "Räumungshelfer"))}</option><option value="occupant">${esc(L('Occupant', "Besucher"))}</option></select></label>
        <label>${esc(L('Callsign', "Rufname"))} <input id="rCs" maxlength="24" value="Alpha" pattern="[A-Za-z0-9 _-]{1,24}"></label>
        <button class="action-red" id="rMake" type="button">${esc(L('Create field radio link', "Funklink erstellen"))}</button></div>
      <div id="rOut"></div>
      <h3>${esc(L('Links issued here', "Ausgegebene Links"))}</h3><div id="rList"></div></section>
      <section id="rDoors"><h3>${esc(L('Door labels', "Türschilder"))}</h3>
        <p class="small">${esc(L('Open the floor’s printable labels. Each door code names a room. The visitor chooses whether to report from there.', "Jedes Schild nennt den Raum. Nach dem Scan entscheidet die Person selbst, ob sie von dort eine Meldung sendet."))}</p>
        <p class="small" id="rDoorStatus" role="status">${esc(L('Checking the door entrance…', "Türzugang wird geprüft…"))}</p><a hidden class="small-action" id="rDoorPrint" target="_blank" rel="noopener">${esc(L('View and print door labels', "Türschilder ansehen und drucken"))} ↗</a></section>
      <section id="rPortable"></section>
      <p class="small muted">${esc(L('The phone asks for microphone permission itself. Network reachability, internet availability and microphone permission are three separate things; the phone shows each.', "Das Telefon fragt selbst nach dem Mikrofonzugriff. Netzverbindung, Internetzugang und Mikrofonfreigabe werden getrennt angezeigt."))}</p>
    </div></details>`, 'sheet-radio');
  const primary = sh.q('#rPrimary'), visitors = sh.q('#rVisitors');
  const alive = () => primary.isConnected && ctx.S.u === session;
  const V = visitorEntrance(ctx);
  let conn = null, issueError = null, shown = null;      // shown: the individual link whose QR sits in #rOut
  portableIntake(ctx, sh.q('#rPortable'), () => { sh.close(); record(ctx); });

  const entranceUrl = () => (V.poster && !V.closed ? gatedUrl(conn, V.poster.url, V.poster.expires) : null);
  function renderPrimary() {
    const url = entranceUrl();
    if (!conn) safeFill(primary, `<p class="conn-wait">${esc(L('Checking the phone connection…', "Telefonverbindung wird geprüft…"))}</p>`);
    else if (!conn.ok) safeFill(primary, connOff(conn, 'radioRetry'));
    else if (V.closed) safeFill(primary, `<div class="conn-off is-closed"><strong class="conn-off-h">${esc(L('Visitor entrance closed', "Besucherzugang geschlossen"))}</strong><p class="conn-off-cause">${esc(L('The previous code no longer admits any phone. Open a new entrance to show a QR again.', "Der bisherige Code lässt keine weiteren Telefone zu. Öffnen Sie einen neuen Zugang, um wieder einen QR-Code anzuzeigen."))}</p><button type="button" class="conn-retry" id="rPrimaryCreate">${esc(L('Open a new entrance QR', "Neuen Zugang öffnen · QR"))}</button></div>`);
    else if (!url) safeFill(primary, `<div class="conn-off"><strong class="conn-off-h">${esc(L('Entrance QR unavailable', "Zugangs-QR nicht verfügbar"))}</strong><p class="conn-off-cause">${esc(issueError || (V.expired() ? L('The entrance code has expired.', "Der Zugangscode ist abgelaufen.") : L('No entrance code is available yet.', "Der Zugangscode ist noch nicht verfügbar.")))}</p><button type="button" class="conn-retry" data-conn-retry id="radioRetry">${esc(L('Retry connection', "Erneut prüfen"))}</button></div>`);
    else {
      const tr = transport(conn);
      safeFill(primary, `<figure class="qr-block k-primary">${qrSvg(url, 'q-visitors')}</figure>
        <p class="radio-point">${esc(L('Point your iPhone camera here to open the field radio for this floor.', "Richten Sie die iPhone-Kamera hierher, um den Funk für diese Etage zu öffnen."))}</p>
        <p class="radio-transport" data-transport="${tr.key}"><i aria-hidden="true"></i>${esc(tr.label)}</p>
        <p class="small radio-route">${esc(tr.hint)}</p>
        <p class="small muted radio-meta">${esc(L('Checked from this Mac at ', "Von diesem Mac geprüft um "))}<span data-conn-at>${esc(localTime(conn.at))}</span> · ${esc(L('code valid until ', "Code gültig bis "))}${esc(localTime(V.poster.expires * 1000))} · ${esc(L('up to ', "bis "))}${esc(V.poster.capacity)} ${esc(L('phones', "Telefone"))}</p>`);
    }
    wireRetry(primary, check);
    const again = primary.querySelector('#rPrimaryCreate'); if (again) again.onclick = () => openEntrance(again);
  }
  function renderPreflight() {
    if (!conn) return;
    safeFill(sh.q('#rPreflight'), conn.ok
      ? `<p class="small preflight-ok">✓ ${esc(L('Phone link checked from this Mac at', "Telefonlink von diesem Mac geprüft um"))} <span data-conn-at>${esc(localTime(conn.at))}</span>: <span class="mono">${esc(conn.origin)}</span> · ${esc(transport(conn).label)} · ${esc(conn.pub ? L('public certificate, no CA install', "öffentliches Zertifikat, keine CA-Installation nötig") : L('the phone must trust the SWEEP CA once', "das Telefon muss der SWEEP CA einmalig vertrauen"))}. ${esc(L('The phone’s own access and permissions are verified on the phone.', "Verbindung und Berechtigungen des Telefons werden auf dem Telefon selbst geprüft."))}</p>`
      : `<p class="warn preflight-bad"><b>${esc(L('Phones cannot connect yet.', "Telefone können sich noch nicht verbinden."))}</b> ${esc(conn.cause.title)} ${esc(conn.cause.hint)} <span class="mono">${esc(conn.cause.code)}</span></p>`);
  }
  function renderVisitors() {
    const url = entranceUrl();
    const has = !!V.poster && !V.closed;
    const body = url
      ? `<code class="qr-line">${esc(url)}</code><p class="small">${esc(L('Issued until ', "Ausgegeben bis "))}${esc(localTime(V.poster.expires * 1000))} · ${esc(L('Device limit ', "Gerätelimit "))}${esc(V.poster.capacity)}</p>`
      : `<p class="small">${esc(has ? L('The entrance address is hidden while the phone connection is unavailable.', "Zugangsadresse verborgen, solange die Telefonverbindung nicht verfügbar ist.") : L('No visitor entrance is open for this incident.', "Für diesen Vorfall ist kein Besucherzugang geöffnet."))}</p>`;
    safeFill(visitors, `<h3>${esc(L('Visitor entrance · shared QR', "Besucherzugang · gemeinsamer QR"))}</h3>
      <p class="small">${esc(L('This is the code shown above. Each phone gets its own visitor radio; reports go to the coordinator. For the responder map use Share.', "Dies ist der oben gezeigte Code. Jedes Telefon erhält einen eigenen Besucher-Funkzugang; Meldungen gehen an die Koordination. Für den Einsatzkräfte-Plan wählen Sie „Übergeben“."))}</p>${body}
      <button type="button" class="small-action" id="rVisitorAction">${esc(has ? L('Close visitor entrance', "Besucherzugang schließen") : L('Create entrance QR', "Zugangs-QR erstellen"))}</button> ${has ? `<button type="button" class="small-action" id="rVisitorRefresh">${esc(L('Get current entrance code', "Aktuellen Code abrufen"))}</button>` : ''}
      <p role="status" class="small" id="rVisitorStatus"></p>`);
    const button = visitors.querySelector('#rVisitorAction'), renew = visitors.querySelector('#rVisitorRefresh');
    button.onclick = () => (has ? closeEntrance(button) : openEntrance(button));
    if (renew) renew.onclick = () => openEntrance(renew);
  }
  const say = (text) => { const el = visitors.querySelector('#rVisitorStatus'); if (el) el.textContent = text; };
  async function openEntrance(button) {                  // explicit create / refresh: always behind a fresh preflight
    if (button.disabled) return; button.disabled = true; reopen = true;
    const now = await check(true);
    if (alive() && now && !now.ok) say(L('Phone connection unavailable', "Telefonverbindung nicht verfügbar") + ' · ' + now.cause.title);
  }
  async function closeEntrance(button) {
    if (button.disabled) return;
    if (!window.confirm(L('Close this visitor entrance and disconnect every radio issued from this poster?', "Zugang schließen und alle über dieses Plakat ausgegebenen Funkzugänge sperren?"))) return;
    button.disabled = true;
    try { await V.revoke(); issueError = null; if (alive()) { renderPrimary(); renderVisitors(); } }
    catch (error) { button.disabled = false; say(error.message); }
  }
  function renderOut() {
    const box = sh.q('#rOut'); if (!shown) { box.replaceChildren(); return; }
    const url = fieldUrl(conn, shown);
    safeFill(box, url
      ? qrBlock('field', L('FIELD RADIO JOIN QR', "FUNK-QR"), qrSvg(url, 'q-field'), url, L('Open with the phone camera. It opens the radio for this incident and role only.', "Mit der Telefonkamera öffnen. Der Funkzugang gilt nur für diesen Vorfall und diese Rolle."), '', `<p class="small qr-route" data-transport="${transport(conn).key}">${esc(transport(conn).label)}</p>`)
      : `<p class="warn conn-off-mini">${esc(shown.expires_at * 1000 > Date.now() ? L('Phone connection unavailable — the QR of this link is hidden until the connection check passes.', "Telefonverbindung nicht verfügbar — der QR-Code bleibt bis zur erfolgreichen Verbindungsprüfung verborgen.") : L('This link has expired. Create a new one.', "Der Link ist abgelaufen. Erstellen Sie einen neuen."))}</p>`);
  }
  function renderDoors() {
    const doorLink = sh.q('#rDoorPrint'), doorStatus = sh.q('#rDoorStatus'), setup = conn && conn.setup;
    const show = (params) => { doorLink.href = '/atlas/door-print.html?' + new URLSearchParams(params); doorLink.hidden = false; doorStatus.hidden = true; };
    doorLink.hidden = true; doorStatus.hidden = false;
    if (!setup) { doorStatus.textContent = L('Could not check the door entrance.', "Türzugang konnte nicht geprüft werden."); return; }
    if (setup.door_status === 'ready' && setup.door_incident === session && setup.door_manifest_sha256 === floor) { show({ session, lang: de() ? 'de' : 'en', kind: setup.receiver_url ? 'radio' : 'http' }); return; }
    if (conn.ok) { show({ session, lang: de() ? 'de' : 'en' }); return; }   // voice-first door labels open the HTTPS radio: same gate as every entry QR
    doorStatus.textContent = setup.door_incident && setup.door_incident !== session
      ? L('The door entrance is linked to another drill.', "Der Türzugang gehört zu einer anderen Übung.")
      : setup.receiver_url ? L('Door labels are hidden while the phone connection is unavailable.', "Türschilder bleiben verborgen, solange die Telefonverbindung nicht verfügbar ist.")
        : L('Door labels are unavailable for this floor until its entrance is connected.', "Türschilder werden verfügbar, sobald der Türzugang dieser Etage zugeordnet ist.");
  }
  const list = () => { safeFill(sh.q('#rList'), LINKS.filter((l) => l.session === session).map((l) => `<div class="link-row"><b>${esc(l.callsign)}</b> · ${esc(l.role)} · ${esc(L('expires', "bis"))} ${localTime(l.expires_at * 1000)}</div>`).join('') || `<p class="muted small">${esc(L('None yet.', "Noch keine."))}</p>`); };
  let reopen = false;                                    // set by an explicit create / refresh: lifts a coordinator-closed entrance
  const check = watchConn(ctx, alive, async (now, changed) => {
    conn = now;
    if (!changed) { sh.el.querySelectorAll('[data-conn-at]').forEach((el) => { el.textContent = localTime(now.at); }); return; }
    issueError = null;
    if (now.ok && (!V.closed || reopen)) { try { await V.ensure(now); } catch (error) { issueError = error.message; } }
    reopen = false;
    if (!alive()) return;
    renderPrimary(); renderPreflight(); renderVisitors(); renderOut(); renderDoors();
  }, () => !!conn && conn.ok && !V.closed && (V.expired() || !V.poster));
  list(); renderVisitors();
  sh.q('#rMake').onclick = async () => {
    const button = sh.q('#rMake'); if (button.disabled) return; button.disabled = true;
    try {
      const now = await check(true);                     // never issue a link for an address that is not answering right now
      if (!alive()) return;
      if (!now || !now.ok) { shown = null; safeFill(sh.q('#rOut'), `<p class="warn conn-off-mini">${esc(L('Phone connection unavailable — no link was issued.', "Telefonverbindung nicht verfügbar — kein Link ausgegeben."))} ${esc(now ? now.cause.title : '')}</p>`); return; }
      shown = await issueLink(ctx, sh.q('#rRole').value, sh.q('#rCs').value.trim() || null);
      renderOut(); list();
    } catch (e) { ctx.toast(e.message, 'err'); } finally { button.disabled = false; }
  };
  check(true);
}
function qrBlock(kind, badge, svg, line, hint, warn = '', extra = '') {
  return `<figure class="qr-block k-${kind}"><figcaption><span class="qr-badge">${esc(badge)}</span></figcaption>${svg}<code class="qr-line">${esc(line)}</code><p class="small">${esc(hint)}</p>${extra}${warn ? `<p class="small warn">${esc(warn)}</p>` : ''}</figure>`;
}

// ------------------------------------------------------------------ Instructions / Anleitung (contextual)
function instructions(ctx) {
  const S = ctx.S; const pending = (S.inbox || []).some((x) => x.status === 'PROPOSAL_READY');
  const cur = !S.u ? 'prepare' : pending ? 'review' : S.live && S.live.mode !== 'none' ? 'mode' : 'radio';
  const sec = (id, h, body) => `<details ${id === cur ? 'open' : ''} class="ins"><summary>${esc(h)}</summary>${body}</details>`;
  const pol = (S.live && S.live.policy) || {};
  frame(ctx, `${esc(L('Instructions', "Anleitung"))} <small>/ ${esc(L("Anleitung", 'Instructions'))}</small>`, [
    sec('prepare', L('Prepare a building', "Gebäude vorbereiten"), `<ol><li>${L('Photograph the whole plan straight on, in even light; avoid glare. A posted escape plan and a room-name plan can both be used.', "Fotografieren Sie den ganzen Plan frontal bei gleichmäßigem Licht ohne Spiegelungen. Fluchtpläne und Pläne mit Raumnamen sind geeignet.")}</li><li>${L('Drag the four corners to the edge of the drawing; rotate until text reads upright.', "Ziehen Sie die vier Ecken an den Planrand und drehen Sie den Plan, bis der Text lesbar ist.")}</li><li>${L('Accept, rename, merge, split or remove the traced outlines. Unidentified shapes stay orange until you decide.', "Konturen übernehmen, umbenennen, verbinden, teilen oder entfernen. Ungeklärte Formen bleiben bis zu Ihrer Entscheidung orange.")}</li><li>${L('Approve the floor model. Only an approved version can be used by an incident. Approval of names and outlines does not establish safe routes.', "Modell freigeben. Ein Vorfall kann nur eine freigegebene Version verwenden. Die Freigabe von Namen und Konturen bestätigt keine sicheren Wege.")}</li></ol>`),
    sec('radio', L('Radio', "Funk"), `<ol class="steps">${t('radioSteps').map((s) => `<li>${esc(s)}</li>`).join('')}</ol><p class="small">${L('Hold to talk on the phone, release to send, then wait for the coordinator receipt. If recording is denied, type the report.', "Auf dem Telefon zum Sprechen gedrückt halten und zum Senden loslassen. Warten Sie auf die Empfangsbestätigung der Koordination. Bei gesperrtem Mikrofon eine Textmeldung senden.")}</p>`),
    sec('review', L('Review a report', "Meldung prüfen"), `<p>${L('A proposal is drawn with a dashed outline and “Awaiting review”. The building, counters and revision show only committed facts. Apply commits the proposal as one revision; Request clarification and Keep unverified change nothing on the map.', "Der Vorschlag erscheint mit gestricheltem Umriss als „Prüfung ausstehend“. Gebäude, Zähler und Version zeigen nur übernommene Angaben. „Übernehmen“ speichert den Vorschlag als eine Version; „Nachfragen“ und „Ungeprüft lassen“ ändern die Karte nicht.")}</p>`),
    sec('transfer', L('Share with a responder', "Übergabe an Einsatzkräfte"), `<ol><li>${L('Step 1 · the setup QR (blue) opens the receiver on a phone while the phone can reach this Mac over the connection named under the code. Use the phone camera. It carries no incident data.', "Schritt 1 · Der Vorbereitungs-QR öffnet den Empfänger auf dem Telefon, solange es den Mac über die angegebene Verbindung erreicht. Mit der Kamera scannen. Der Code enthält keine Vorfalldaten.")}</li><li>${L('Wait until the phone says it is ready offline. Then every radio on that phone can be off.', "Warten Sie, bis das Telefon die Offline-Bereitschaft bestätigt. Danach können alle Funkverbindungen des Telefons ausgeschaltet werden.")}</li><li>${L('Step 2 · the signed data QR (green) is scanned inside the prepared receiver with its own “Scan Data-QR” button — not with the camera app. Sound carries the compact 16-sector status only, never the full floor.', "Schritt 2 · Den signierten Daten-QR im vorbereiteten Empfänger mit „Scan Data-QR“ scannen, nicht mit der normalen Kamera. Audio überträgt nur den kompakten Status von 16 Sektoren, nicht die ganze Etage.")}</li><li>${L('Only the receiving phone can show that the signature verified. A signature proves who issued the snapshot, not that the observations are true.', "Nur das empfangende Telefon kann die Signaturprüfung bestätigen. Die Signatur belegt den Aussteller des Snapshots, nicht die Richtigkeit der Beobachtungen.")}</li></ol>`),
    sec('mode', L('Incident mode guidance', "Vorfallmodus"), `<p>${L('Current mode', "Aktueller Modus")}: <b>${esc(t('modes')[(S.live || {}).mode || 'none'])}</b>. ${L('Policy source', "Richtlinienquelle")}: <span class="mono">${esc(pol.provenance || '—')} · ${esc(pol.review || '—')} · ${esc(pol.policy_version || '')}</span>.</p><p class="small">${L('Operational instructions about a real building must come from an approved plan or the official on-site instructions. This venue profile is a demo assumption and is not venue-reviewed.', "Anweisungen für ein reales Gebäude müssen aus dem freigegebenen Plan oder offiziellen Anweisungen vor Ort stammen. Dieses Gebäudeprofil ist eine Demo-Annahme und nicht vom Eigentümer geprüft.")}</p>`),
  ].join(''));
}

// ------------------------------------------------------------------ Offline AI / Offline-KI
function ai(ctx) {
  const S = ctx.S; const babylon = S.manifest && S.manifest.zones.find((z) => /babylon/i.test(z.name));
  const pendRoom = (() => { const it = (S.inbox || []).find((x) => x.proposal && (x.proposal.items || []).length); return it ? S.manifest.zones[it.proposal.items[0].slot].name.replace(/\s*\(.*\)$/, '') : null; })();
  const roomQ = (babylon ? 'Babylon' : pendRoom) || (S.selRoom != null ? S.manifest.zones[S.selRoom].name : 'this room');
  const n = Math.max(0, ((S.replay ?? (S.live || {}).op_rev) || 1) - 1);
  const sh = frame(ctx, `✦ Ask SWEEP AI`, `
    <div class="chat"><div id="aiOut" class="chat-log" aria-live="polite"><div class="msg ai"><b>✦ SWEEP AI</b><p>Hi. I read this incident’s reports on this Mac and answer in plain words. I never change the map. Tap a question or type your own.</p></div></div>
    <div class="guide-asks"><button type="button" data-q="${esc(t('q1'))}">${esc(t('q1'))}</button><button type="button" data-q="${esc(t('q2', roomQ))}">${esc(t('q2', roomQ))}</button><button type="button" data-q="${esc(t('q3', n))}">${esc(t('q3', n))}</button></div>
    <div class="ask-row"><textarea id="aiQ" rows="1" maxlength="600" placeholder="Ask about this incident…"></textarea><button id="aiAsk" type="button" aria-label="${esc(t('ask'))}">↑</button></div>
    <div class="chat-foot"><span id="aiState" class="ai-state">checking the local model…</span><button id="aiFile" type="button">${esc(t('fileReport'))} →</button></div></div>`, 'sheet-ai');
  ctx.api('/api/assistant/status').then((st) => {
    if (!sh.q('#aiState')) return;
    safeFill(sh.q('#aiState'), `Answers from this incident · on this Mac · <b>${esc(String(st.qwen.engine).replace(/ \(local llama-server\)/, ''))}</b> ${esc(st.qwen.state)}${st.distil.state === 'ready' ? ' · fine-tuned with Distil Labs' : ''} · read-only`);
  }).catch(() => { if (sh.q('#aiState')) sh.q('#aiState').textContent = L('assistant status unavailable', "Assistentenstatus nicht verfügbar"); });
  const ask = async (q) => {
    const me = `<div class="msg me"><p>${esc(q)}</p></div>`;
    safeFill(sh.q('#aiOut'), me + `<div class="msg ai typing"><b>✦ SWEEP AI</b><p>Thinking on this Mac…</p></div>`); sh.q('#aiQ').value = '';
    try {
      const r = await ctx.api('/api/assistant', { method: 'POST', body: JSON.stringify({ session_uuid: S.u, question: q, lang: lang(), ...(S.replay != null ? { at: S.replay } : {}) }) });
      safeFill(sh.q('#aiOut'), me + `<div class="msg ai"><b>✦ SWEEP AI</b><blockquote>${esc(r.answer)}</blockquote>
        <div class="ai-rooms">${(r.linked_rooms || []).map((z) => `<button type="button" class="chip s-${z.state}" data-slot="${z.slot}">${esc(z.name)} · ${esc(t('states')[z.state])}${z.door === 'LOCKED' ? ' · ' + esc(t('locked')) : ''}${z.smoke ? ' · ' + esc(t('smoke')) : ''}</button>`).join('')}</div>
        ${(r.linked_rooms || []).flatMap((z) => z.quotes.map((qq) => `<p class="small">“${esc(qq.quote)}” <span class="muted mono">${esc(qq.callsign || '')} · ${esc(localTime(qq.at))}</span></p>`)).join('')}
        <p class="small muted mono">${esc(r.source)} · ${esc(r.model)} · op ${r.op_rev}${r.replay ? ' (' + esc(t('historical')) + ')' : ''}${r.stale ? ' · ' + esc(L('stale: the incident changed meanwhile', "veraltet: Vorfall hat sich geändert")) : ''} · ${r.ms} ms · ${esc(L('read-only', "nur lesen"))}</p>
        ${r.cta && typeof r.cta.slot === 'number' ? `<button class="small-action" id="aiCta" type="button">${esc(L('Open', "Öffnen"))}: ${esc(S.manifest.zones[r.cta.slot].name)} →</button><span class="small muted"> ${esc(r.cta.text)}</span>` : `<p class="small">${esc((r.cta || {}).text || '')}</p>`}</div>`);
      sh.q('#aiOut').querySelectorAll('[data-slot]').forEach((b) => { b.onclick = () => { sh.close(); ctx.selectRoom(+b.dataset.slot, true); }; });
      if (sh.q('#aiCta')) sh.q('#aiCta').onclick = () => { sh.close(); ctx.selectRoom(r.cta.slot, true); };
    } catch (e) { safeFill(sh.q('#aiOut'), me + `<div class="msg ai"><p class="warn">${esc(e.message)}</p></div>`); }
  };
  sh.el.querySelectorAll('[data-q]').forEach((b) => { b.onclick = () => { sh.q('#aiQ').value = b.dataset.q; ask(b.dataset.q); }; });
  sh.q('#aiQ').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const q = sh.q('#aiQ').value.trim(); if (q) ask(q); } });
  sh.q('#aiAsk').onclick = () => { const q = sh.q('#aiQ').value.trim(); if (q) ask(q); };
  sh.q('#aiFile').onclick = () => { const q = sh.q('#aiQ').value.trim(); sh.close(); open(ctx, 'record', { text: q }); };
}

// ------------------------------------------------------------------ Share with responder · two responder steps + the separate field radio
async function share(ctx) {
  const S = ctx.S, session = S.u, rooms = S.manifest.zones.length;
  const badge = { setup: L('STEP 1 · Setup QR', "SCHRITT 1 · Vorbereitungs-QR"), data: L('STEP 2 · Signed data QR', "SCHRITT 2 · Signierter QR"), field: L('Field radio · separate task', "Funk · separate Aufgabe") };
  const sh = frame(ctx, esc(L('Share with responder', "An Einsatzkräfte übergeben")), `
    <p class="lead">${esc(L('Give the floor map to a rescuer who will have no signal. Two steps: the rescuer opens the receiver once (needs internet), then scans the map — even in airplane mode.', "Die Lage wird in zwei Schritten übergeben. Zuerst den Empfänger vorbereiten (Schritt 1) und auf Offline-Bereitschaft warten. Erst danach Daten im Flugmodus scannen (Schritt 2)."))}</p>
    <div class="qr3">
      <section class="share-step" data-step="1"><p class="step-k">${esc(L('STEP 1', "SCHRITT 1"))}</p><h3>${esc(L('Open the responder receiver.', "Empfänger für Einsatzkräfte öffnen."))}</h3><p class="camera-key">${esc(L('The rescuer points the iPhone camera at this code. This one step needs internet.', "Einsatzkräfte · iPhone-Kamera · unten angegebene Verbindung nötig"))}</p><div id="qSetup"><p class="conn-wait">${esc(L('Checking the phone connection…', "Telefonverbindung wird geprüft…"))}</p></div></section>
      <section class="share-step" data-step="2"><p class="step-k">${esc(L('STEP 2', "SCHRITT 2"))}</p><h3>${esc(L('Scan and verify the signed floor map.', "Signierten Etagenplan scannen und prüfen."))}</h3><p class="camera-key">${esc(L('Press the button, then the rescuer scans the new code inside the receiver. Works with no signal.', "Einsatzkräfte · Scanner im Empfänger · funktioniert offline"))}</p><div id="qData"></div></section>
      <aside class="share-side"><p class="camera-key">${esc(L('Advanced · a personal radio link for one warden (not needed for the handoff)', "Separat: Räumungshelfer verbindet den Funk"))}</p><div id="qField"></div></aside>
    </div>
    <p class="small share-proof">${esc(L('Showing a QR is not proof of receipt. The phone itself shows the signature verification, the revision, the expiry and whether the snapshot is invalid or stale.', "Ein angezeigter QR belegt keinen Empfang. Das Telefon zeigt Signaturprüfung, Version, Gültigkeit und einen ungültigen oder veralteten Stand selbst an."))}</p>`, 'sheet-share wide');
  const grid = sh.q('.qr3');
  const alive = () => grid.isConnected && S.u === session;
  // STEP 2 · signed data: needs no phone connectivity, so it is available at once
  const D = { r: null, view: 'floor', sound: null };
  const draw = () => {
    const r = D.r; const box = sh.q('#qData');
    if (!r) { safeFill(box, `<figure class="qr-block k-data"><figcaption><span class="qr-badge">${esc(badge.data)}</span></figcaption><button class="action-red" id="mkData" type="button">${esc(L('Prepare signed snapshot', "Signierten Snapshot erstellen"))} · op ${S.live.op_rev}</button><p class="small">${esc(L('Signs the current committed revision now (Ed25519, 15 minutes). Prepare the receiver with Step 1 first.', "Signiert die aktuelle Version (Ed25519, 15 Minuten). Zuerst den Empfänger vorbereiten (Schritt 1)."))}</p></figure>`); box.querySelector('#mkData').onclick = prep; return; }
    const cur = D.view === 'floor' && r.floor && r.floor.payload ? r.floor : (r.groups && r.groups.payload ? r.groups : (r.status || r.floor));
    if (!cur || !cur.payload) { safeFill(box, `<p class="warn">${esc(r.limit || L('No supported transfer for this venue.', "Für dieses Gebäude ist keine unterstützte Übergabe verfügbar."))}</p>`); return; }
    S.atlasSigned ??= new Map(); S.atlasSigned.set(S.u, r.op_rev ?? cur.op_rev ?? null);
    const left = cur.expires_at ? Math.max(0, cur.expires_at - Math.floor(Date.now() / 1000)) : null;
    const full = cur === r.floor, compact = cur === r.groups;
    const kind = compact ? L('Compact status · 16 sectors (not the full floor) · frame 0x05, 16 logical sectors', "Kompakter Status · 16 Sektoren, nicht die ganze Etage · Frame 0x05") : full ? L('Full floor · signed v1', "Ganze Etage · signiert v1") : L('Compact status 0x05 (not the full floor)', "Kompakter Status 0x05 (nicht die ganze Etage)");
    safeFill(box, `<figure class="qr-block k-data"><figcaption><span class="qr-badge">${esc(badge.data)}</span>${r.groups && r.floor ? `<span class="seg"><button type="button" data-v="floor" aria-pressed="${full}">${esc(L('Full floor', "Ganze Etage"))}</button><button type="button" data-v="groups" aria-pressed="${compact}">${esc(L('Compact · 16 sectors', "Kompakt · 16 Sektoren"))}</button></span>` : ''}</figcaption>${qrSvg(cur.payload, 'q-data')}
      <code class="qr-line">${esc(kind)} · op ${r.op_rev} · ${cur.chars || cur.payload.length} chars${left != null ? ` · ${L('valid', "gültig")} ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : ''}</code>
      <p class="small">${esc(L('Scan inside the prepared receiver with “Scan Data-QR”, not with the Camera app. It works in airplane mode once Step 1 showed offline readiness.', "Im vorbereiteten Empfänger mit „Scan Data-QR“ scannen, nicht mit der normalen Kamera. Funktioniert im Flugmodus, wenn das Telefon nach Schritt 1 Offline-Bereitschaft bestätigt hat."))}</p>
      ${compact ? `<p class="small warn">${esc(L(`16 sectors are a conservative summary of the ${rooms} rooms, not the full floor: exact room identity, some flags and the incident mode are not transmitted. A person in one room means “person somewhere in this sector”; mixed sectors stay unresolved.`, `16 Sektoren sind eine konservative Zusammenfassung der ${rooms} Räume, nicht die ganze Etage: Genaue Raumzuordnung, einige Merkmale und Vorfallmodus werden nicht übertragen. Eine Person in einem Raum bedeutet „Person irgendwo in diesem Sektor“; gemischte Sektoren bleiben ungeklärt.`))}</p>` : ''}
      ${full ? `<p class="small sound-note">${esc(L('Full-floor sound is disabled: sound carries the compact status only.', "Audio ist für die ganze Etage deaktiviert: Es überträgt nur den kompakten Status."))}</p>` : ''}
      <div class="row"><span class="sender-state mono">${esc(D.sound === 'playing' ? L('sender: sound playing', "Sender: Audio läuft") : D.sound === 'emitted' ? L('sender: sound played once — receipt unknown', "Sender: Audio abgespielt — Empfang unbekannt") : D.sound === 'failed' ? L('sound failed', "Audio fehlgeschlagen") : L('SWEEP · Ed25519 signed · awaiting receiver verification', "SWEEP-Signatur · Ed25519 · Prüfung auf dem Telefon"))}</span>
      <button class="small-action" id="sound" type="button" ${full ? 'disabled' : ''}>♪ ${esc(L('Play sound · compact status only', "Audio · nur kompakter Status"))}</button><button class="small-action" id="reprep" type="button">${esc(L('Prepare again', "Erneut vorbereiten"))}</button></div></figure>`);
    box.querySelectorAll('[data-v]').forEach((b) => { b.onclick = () => { D.view = b.dataset.v; draw(); }; });
    box.querySelector('#reprep').onclick = prep;
    box.querySelector('#sound').onclick = async () => {
      if (D.sound === 'playing') return; D.sound = 'playing'; draw();
      try { await loadGgwave(); if (!audioMod) { const m = await import('/js/audio.js'); audioMod = new m.ConsoleAudio({}); } await Promise.race([audioMod.playPacket(cur.payload, 'GGWAVE_PROTOCOL_AUDIBLE_FAST'), new Promise((_, j) => setTimeout(() => j(new Error('timeout')), 15000))]); D.sound = 'emitted'; } catch { D.sound = 'failed'; }
      draw();
    };
  };
  const prep = async () => {
    try { D.r = await ctx.api(`/api/sessions/${S.u}/transfer`, { method: 'POST', body: JSON.stringify({ expected_op_rev: S.live.op_rev }) }); D.sound = null; draw(); }
    catch (e) { ctx.toast(e.message, 'err'); }
  };
  draw();
  const tick = setInterval(() => { if (!document.body.contains(sh.el.querySelector('.qr3'))) { clearInterval(tick); return; } if (D.r && D.sound !== 'playing') draw(); }, 1000);
  // STEP 1 and the field radio open phone pages: both sit behind the connection gate
  let conn = null;
  const off = (kind, id) => `<figure class="qr-block k-${kind} is-off"><figcaption><span class="qr-badge">${esc(badge[kind])}</span></figcaption>${connOff(conn, id)}</figure>`;
  const route = () => `<p class="small qr-route" data-transport="${transport(conn).key}">${esc(transport(conn).label)}</p>`;
  function renderGate() {
    const tr = conn.ok ? transport(conn) : null;
    safeFill(sh.q('#qSetup'), conn.ok
      ? qrBlock('setup', badge.setup, qrSvg(conn.setup.receiver_url, 'q-setup'), conn.setup.receiver_url, L('Open with the iPhone Camera app. Wait until the phone shows OFFLINE READY, then Wi-Fi and cellular data may be switched off. This code carries no incident data.', "Mit der normalen iPhone-Kamera öffnen. Auf OFFLINE READY warten; anschließend können WLAN und Mobilfunk ausgeschaltet werden. Dieser Code enthält keine Vorfalldaten.") + ' ' + tr.hint, '', route())
      : off('setup', 'shareRetry'));
    const link = LINKS.find((l) => l.session === session && l.expires_at * 1000 > Date.now());
    const url = fieldUrl(conn, link);
    safeFill(sh.q('#qField'), !conn.ok ? off('field', '')
      : url ? qrBlock('field', badge.field, qrSvg(url, 'q-field'), `${link.callsign} · ${link.role} · ${url.replace(/#t=.*/, '#t=…')}`, L('Input channel. Opens hold-to-talk for this incident on one phone.', "Eingangskanal. Öffnet den Funk für diesen Vorfall auf einem Telefon."), '', route())
        : `<figure class="qr-block k-field"><figcaption><span class="qr-badge">${esc(badge.field)}</span></figcaption><button class="action-paper" id="mkField" type="button">${esc(L('Create a warden link', "Link für Räumungshelfer erstellen"))}</button><p class="small">${esc(L('Input channel: one phone privately sends real reports to this Mac.', "Eingangskanal: Das Telefon sendet Meldungen nur an diesen Mac."))}</p></figure>`);
    wireRetry(grid, check);
    const mk = sh.q('#mkField');
    if (mk) mk.onclick = async () => {
      if (mk.disabled) return; mk.disabled = true;
      try { const now = await check(false); if (!alive() || !now || !now.ok) return; await issueLink(ctx, 'warden', 'Alpha'); if (alive()) renderGate(); }   // a link is issued only behind a preflight made for this click
      catch (e) { ctx.toast(e.message, 'err'); mk.disabled = false; }
    };
  }
  const check = watchConn(ctx, alive, (now, changed) => { conn = now; if (changed) renderGate(); });
  await check(true);
}

// ------------------------------------------------------------------ Record report (coordinator typed) → proposal → Apply
function record(ctx, arg = {}) {
  const S = ctx.S;
  const draftKey = S.u + '/' + (arg.slot ?? '');
  S.reportDrafts ??= new Map();
  const draftText = arg.text ?? S.reportDrafts.get(draftKey) ?? (arg.slot != null ? S.manifest.zones[arg.slot].name + ' ' : '');
  const sh = frame(ctx, esc(t('record')), `<p class="small">${esc(L('Type what a person reported, naming the room. You will see the proposal first; nothing changes until Apply.', "Schreiben Sie die Meldung mit Raumnamen auf. Zunächst wird ein Vorschlag erstellt; erst „Übernehmen“ ändert die Karte."))}</p>
    <textarea id="recT" rows="3" maxlength="1000">${esc(draftText)}</textarea>
    <div class="row"><button class="action-paper" id="recGo" type="button">${esc(L('Show proposal', "Vorschlag anzeigen"))}</button></div><div id="recOut"></div>`);
  sh.q('#recT').oninput = (e) => { S.reportDrafts.set(draftKey, e.target.value); };
  sh.q('#recGo').onclick = async () => {
    const text = sh.q('#recT').value.trim(); if (!text) return;
    try {
      const p = await ctx.api('/api/reports/analyze', { method: 'POST', body: JSON.stringify({ session_uuid: S.u, request_id: 'an-' + Math.random().toString(36).slice(2, 14), source: 'typed', engine: 'rules', transcript: text, expected_op_rev: S.live.op_rev, callsign: 'Coordinator' }) });
      const rows = (p.items || []).map((x) => `<div class="pc-row"><b>${esc(S.manifest.zones[x.slot].name)}</b><span class="was">${esc(t('before'))}: ${esc(t('states')[x.before.inspection])}${x.before.door === 'LOCKED' ? ' + ' + esc(t('locked')) : ''}${x.before.smoke ? ' + ' + esc(t('smoke')) : ''}</span><span class="arrow">→</span><span class="now">${esc(t('states')[x.after.inspection])}${x.after.door === 'LOCKED' ? ' + ' + esc(t('locked')) : ''}${x.after.smoke ? ' + ' + esc(t('smoke')) : ''}</span></div>`).join('');
      safeFill(sh.q('#recOut'), `<div class="proposal">${rows || `<p>${esc(p.issue || p.reason || L('No room change proposed.', "Keine Änderungen vorgeschlagen."))}</p>`}</div>${p.status === 'READY_TO_APPLY' ? `<button class="apply-report" id="recApply" type="button">${esc(t('apply'))} →</button>` : `<p class="small muted">${esc(p.status)}</p>`}`);
      if (sh.q('#recApply')) sh.q('#recApply').onclick = async () => {
        try { await ctx.api('/api/reports/commit', { method: 'POST', body: JSON.stringify({ session_uuid: S.u, proposal_id: p.proposal_id, expected_op_rev: S.live.op_rev, request_id: 'cm-' + Math.random().toString(36).slice(2, 14) }) }); S.reportDrafts.delete(draftKey); sh.close(); await ctx.refresh(); ctx.toast(t('applied'), 'ok'); }
        catch (e) { ctx.toast(e.message, 'err'); }
      };
    } catch (e) { safeFill(sh.q('#recOut'), `<p class="warn">${esc(e.message)}</p>`); }
  };
}

// ------------------------------------------------------------------ Team & roles
function team(ctx, arg = {}) {
  const S = ctx.S; const v = S.live;
  const tasks = { inspect: L('inspect', "kontrollieren"), recheck: L('recheck', "erneut prüfen"), check_access: L('check access', "Zugang prüfen"), check_power: L('check power', "Stromversorgung prüfen"), escort: L('escort', "begleiten") };
  const sh = frame(ctx, esc(t('team')), `
    <table class="roles"><thead><tr><th>${esc(L('Role', "Rolle"))}</th><th>${esc(L('Sees', "Sichtbar"))}</th><th>${esc(L('Can do', "Aktionen"))}</th></tr></thead><tbody>
    <tr><td><b>${esc(L('Warden · field phone', "Räumungshelfer · Telefon"))}</b></td><td>${esc(L('own callsign, own drafts and delivery receipts, approved summary', "eigener Rufname, eigene Entwürfe und Empfangsbelege, freigegebene Übersicht"))}</td><td>${esc(L('hold-to-talk, review, send, retry, type, request help', "Funk, Prüfung, Senden, Wiederholen, Text, Hilferuf"))}</td></tr>
    <tr><td><b>${esc(L('Coordinator · this Mac', "Koordination · dieser Mac"))}</b></td><td>${esc(L('original audio, full transcripts, proposals, queue, team, assistant', "Originalaudio, Transkripte, Vorschläge, Warteschlange, Team, Assistent"))}</td><td>${esc(L('review, clarify, keep unverified, Apply, assign checks, hand off a revision, confirm returns', "prüfen, nachfragen, ungeprüft lassen, übernehmen, beauftragen, Version übergeben, Rückmeldung bestätigen"))}</td></tr>
    <tr><td><b>${esc(L('Responder · prepared iPhone', "Einsatzkräfte · vorbereitetes iPhone"))}</b></td><td>${esc(L('last verified snapshot: venue, revision, age, expiry, sectors', "letzter verifizierter Stand: Gebäude, Version, Alter, Ablauf, Sektoren"))}</td><td>${esc(L('scan data QR or receive sound, inspect sectors, send a return for coordinator review', "QR scannen oder Audio empfangen, Sektoren prüfen, Rückmeldung zur Prüfung senden"))}</td></tr></tbody></table>
    <h3>${esc(L('Assign a check', "Kontrolle beauftragen"))}</h3><p class="small muted">${esc(L('A duty assignment never changes a room fact.', "Ein Auftrag ändert niemals einen Raumstatus."))}</p>
    <div class="form-row"><label>${esc(L('Room', "Raum"))} <select id="aSlot">${S.manifest.zones.map((z) => `<option value="${z.slot}" ${arg.slot === z.slot ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}</select></label>
    <label>${esc(L('Task', "Aufgabe"))} <select id="aTask">${Object.entries(tasks).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
    <label>${esc(L('Callsign', "Rufname"))} <input id="aWho" maxlength="24" value="Alpha"></label><button class="action-paper" id="aGo" type="button">${esc(L('Assign', "Beauftragen"))}</button></div>
    <h3>${esc(L('Assignments', "Aufträge"))}</h3><div id="aList">${(v.assignments || []).map((a) => `<div class="link-row">${esc(a.assignee)} · ${esc(tasks[a.task] || a.task)} · ${esc(S.manifest.zones[a.slot].name)} · <span class="mono">${esc(a.state)} · op ${a.op_rev}</span></div>`).join('') || `<p class="muted small">${esc(L('None yet.', "Noch keine."))}</p>`}</div>`);
  sh.q('#aGo').onclick = async () => {
    try { await ctx.api(`/api/sessions/${S.u}/assignments`, { method: 'POST', body: JSON.stringify({ request_id: 'as-' + Math.random().toString(36).slice(2, 14), expected_op_rev: S.live.op_rev, slot: +sh.q('#aSlot').value, task: sh.q('#aTask').value, assignee: sh.q('#aWho').value.trim() }) }); await ctx.refresh(); sh.close(); open(ctx, 'team'); }
    catch (e) { ctx.toast(e.message, 'err'); }
  };
}

// Technology by phase. A component health check establishes availability; a report or receipt establishes use.
async function tech(ctx) {
  const sh = frame(ctx, esc(L('How it works · technologies', "Technologie nach Schritten")), '<div id="techStages" aria-live="polite"></div>', 'wide stage-technology');
  const panel = sh.q('#techStages');
  panel.textContent = L('Checking this Mac…', "Komponenten auf diesem Mac werden geprüft…");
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
    return ({ready: L('ready on this Mac',"auf diesem Mac bereit"), off: L('off',"ausgeschaltet"), error: L('unavailable',"nicht verfügbar")})[v] || v || L('status unavailable',"Status nicht verfügbar");
  };
  const reports = S.inbox || [];
  const asr = reports.filter(r => r.transcription?.status === 'DONE' && /whisper/i.test(r.transcription.engine || ''));
  const qwen = reports.filter(r => r.proposal?.engine === 'qwen');
  const applied = reports.filter(r => r.applied_op_rev != null).length;
  const rev = S.live?.op_rev;
  const signed = S.atlasSigned?.get(id);
  const voice = S.atlasVoice?.get(id);
  const block = (phase, title, text, proof='') => `<section class="tech-step"><span class="tech-phase">${esc(phase)}</span><h3>${esc(title)}</h3><p>${esc(text)}</p>${proof ? `<small class="tech-proof">${esc(proof)}</small>` : ''}</section>`;
  const before = L('Before the incident',"Vor dem Vorfall"), during = L('During the incident',"Während des Vorfalls"), after = L('After the incident',"Nach dem Vorfall");
  const planOrigin = photo?.ocr?.engine ? L('Current draft · ',"Engine des aktuellen Entwurfs · ") + photo.ocr.engine :
    S.geo?.template ? L('Current floor · prepared KALLE geometry traced from photographs.',"Aktuelle Etage · vorbereitete KALLE-Geometrie, anhand von Fotos nachgezeichnet.") : L('The current floor has no recorded OCR engine.',"Für diese Etage ist keine OCR-Engine erfasst.");
  const student = model.distil?.state === 'training planned' ? L('training planned; no checkpoint loaded',"Training geplant; noch kein Modell geladen") : model.distil?.state || L('status unavailable',"Status nicht verfügbar");
  const counts = S.live?.counts;
  const allowVoice = id && counts && h.Phonon?.state === 'ready' && h.egress_policy === 'LOCAL_ONLY';
  safeFill(panel, `<div class="tech-stages">${[
    block(before,L('Turn a plan into rooms',"Plan vorbereiten"), L('The local importer reads names and traces candidate outlines. A coordinator reviews the draft. Google Gemini is a separate optional connected import.',"Der lokale Import liest Namen und schlägt Konturen vor. Die Koordination prüft den Entwurf. Google Gemini ist ein separater optionaler Online-Import."),planOrigin),
    block(during,L('Hear the field report',"Meldung empfangen"),L('The field phone sends its recording to the Mac over local Wi-Fi. Whisper transcribes English speech on the Mac.',"Das Telefon sendet die Aufnahme über das lokale WLAN an den Mac. Whisper transkribiert englische Sprache auf dem Mac."),L('Whisper · ','Whisper · ')+state('Whisper')+' · '+L(`completed transcripts in this inbox: ${asr.length}`,`fertige Whisper-Transkripte in dieser Warteschlange: ${asr.length}`)),
    block(during,L('Check the correction',"Korrektur prüfen"),L('Qwen or the rules propose the room and status. The verifier checks the quotation. The coordinator chooses Apply.',"Qwen oder Regeln schlagen Raum und Status vor. Der Prüfer kontrolliert das Zitat. Die Koordination wählt „Übernehmen“."),L(`Qwen proposals in this inbox: ${qwen.length}. Distil Labs · ${student}.`,`Qwen-Vorschläge in dieser Warteschlange: ${qwen.length}. Distil Labs · ${student}.`)),
    block(during,L('Record the decision',"Entscheidung speichern"),L('ClickHouse chDB stores reports and decisions on this Mac. The map shows the committed revision.',"ClickHouse chDB speichert Meldungen und Entscheidungen auf diesem Mac. Der Plan zeigt die übernommene Version."),`chDB · ${state('chDB')} · ${L('Current revision',"Aktuelle Version")} ${rev ?? '—'} · ${L('Applied inbox reports',"Übernommene Meldungen")}: ${applied}`),
    block(during,L('Read the counts aloud',"Übersicht vorlesen"),L('Gradium Phonon reads the approved counts aloud in English. The coordinator can generate a local recording below.',"Gradium Phonon liest die bestätigten Zahlen auf Englisch vor. Die Koordination kann unten eine lokale Aufnahme erstellen."),`Gradium Phonon · ${state('Phonon')}${voice ? ' · '+L('Audio prepared in this tab',"Audio in diesem Tab vorbereitet")+' · op '+voice.rev : ''}`),
    block(during,L('Hand the floor to the responder',"Etage an Einsatzkräfte übergeben"),L('SWEEP signs the snapshot with Ed25519. The prepared phone reads the QR or receives the compact status by ggwave sound. Verification happens on that phone.',"SWEEP signiert den Snapshot mit Ed25519. Das vorbereitete Telefon liest den QR oder empfängt den kompakten Status per ggwave-Audio. Die Signatur wird auf dem Telefon geprüft."), signed != null ? L('Signed in this tab · op ',"In diesem Tab signiert · op ")+signed : L('Receipt is confirmed on the responder phone.',"Der Empfang wird auf dem Telefon der Einsatzkräfte bestätigt.")),
    block(after,L('Export the drill journal',"Übungsjournal exportieren"),L('ClickHouse Cloud offers an optional connected export after the incident. The local workflow uses chDB.',"ClickHouse Cloud bietet nach dem Vorfall einen optionalen Online-Export. Der lokale Ablauf verwendet chDB."),`ClickHouse Cloud · ${state('ClickHouseCloud')}`),
  ].join('')}</div>
    ${allowVoice ? `<button class="small-action" id="techVoice" type="button">${esc(L('Prepare English audio briefing · Phonon', "Englische Audioübersicht erstellen · Phonon"))}</button><div id="techVoiceStatus" role="status"></div>` : ''}
    <details><summary>${esc(L('Partner evidence and scope',"Partnernachweise und Geltungsbereich"))}</summary><p>${esc(L('Distil Labs, Google Gemini, Aikido Security, ClickHouse and Gradium have different roles. Runtime status and audit receipts show what is currently available or evidenced. SWEEP implements signature verification and vector export itself.',"Distil Labs, Google Gemini, Aikido Security, ClickHouse und Gradium haben unterschiedliche Aufgaben. Der Laufzeitstatus und die Belege im Audit zeigen, was aktuell verfügbar oder nachgewiesen ist. SWEEP selbst implementiert Signaturprüfung und Vektorexport."))}</p></details>`);
  if (!allowVoice) return;
  const button = sh.q('#techVoice'), status = sh.q('#techVoiceStatus');
  button.onclick = async () => {
    button.disabled = true;
    status.textContent = L('Preparing audio on the Mac…',"Audio wird auf dem Mac erstellt…");
    try {
      const text = `Revision ${rev}. Person reported in ${counts.PERSON_INSIDE} rooms. Recheck ${counts.UNCONFIRMED}. Reported clear ${counts.REPORTED_CLEAR}. No report ${counts.NO_REPORT}.`;
      const job = await ctx.api('/api/dispatch-tts',{method:'POST',body:JSON.stringify({text})});
      if (!/^\/api\/tts\/[\w-]+\.wav$/.test(job.tts_url || '')) throw new Error(L('No local audio URL',"Keine lokale Audiodatei"));
      const end = Date.now() + 25000;
      while (panel.isConnected && Date.now() < end) {
        const res = await fetch(job.tts_url, {cache:'no-store'});
        if (res.status === 202) { await new Promise(resolve=>setTimeout(resolve,700)); continue; }
        if (!res.ok || !res.headers.get('content-type')?.includes('audio/wav')) throw new Error('HTTP '+res.status);
        const wav = await res.blob();
        if (wav.size <= 44) throw new Error(L('The audio is empty',"Audiodatei ist leer"));
        if (!panel.isConnected) return;
        S.atlasVoice ??= new Map(); S.atlasVoice.set(id,{rev});
        status.textContent = L('Audio ready · op ',"Audio bereit · op ")+rev;
        const player=document.createElement('audio'); player.controls=true; player.src=job.tts_url; status.append(player);
        return;
      }
      throw new Error(L('No audio returned yet',"Noch kein Audio verfügbar"));
    } catch (err) { if (panel.isConnected) status.textContent=String(err.message); }
    finally { button.disabled=false; }
  };
}

// ------------------------------------------------------------------ Review & finish (closure policy; exceptions need a written reason)
async function finish(ctx) {
  const S = ctx.S; const c = await ctx.api(`/api/sessions/${S.u}/closure`);
  const nm = (xs) => (xs || []).map((i) => (typeof i === 'number' ? S.manifest.zones[i].name : (i.name || i))).join(', ');
  const rows = [['unchecked', L('No report', "Keine Meldung")], ['unconfirmed', L('Recheck required', "Erneute Prüfung nötig")], ['locked', L('Door locked / no access', "Tür verschlossen / kein Zugang")], ['person_inside', L('Person reported', "Person gemeldet")], ['prevention', L('Mandatory tasks not ticked', "Pflichtaufgaben nicht abgehakt")], ['pending_responders', L('Unreviewed responder returns', "Ungeprüfte Rückmeldungen von Einsatzkräften")]]
    .filter(([k]) => (c[k] || []).length).map(([k, l]) => `<tr><td><b>${esc(l)}</b></td><td class="mono">${(c[k] || []).length}</td><td class="small">${esc(nm(c[k]).slice(0, 400))}</td></tr>`).join('');
  const sh = frame(ctx, esc(L('Review & finish', "Prüfen & abschließen")), `
    ${c.clean ? `<p>${esc(L('Every room has an accepted clear report and nothing is open.', "Für jeden Raum liegt eine übernommene Freimeldung vor; nichts ist offen."))}</p>` : `<p class="warn">${esc(L('The sweep is not clean. These exceptions stay visible in any record:', "Der Kontrollgang ist nicht ohne offene Punkte abgeschlossen. Diese Ausnahmen bleiben in jedem Protokoll sichtbar:"))}</p><table class="tech"><tbody>${rows}</tbody></table>`}
    <p class="small muted">${esc(c.scope_notice || '')}</p>
    ${c.clean ? '' : `<label class="small">${esc(L('Written reason to sign off with exceptions (at least 6 characters)', "Schriftliche Begründung für Abschluss mit Ausnahmen (mindestens 6 Zeichen)"))}<textarea id="fReason" rows="2" maxlength="300"></textarea></label>`}
    <div class="row"><button class="action-paper" id="fKeep" type="button">${esc(L('Keep the sweep open', "Kontrollgang offen lassen"))}</button><button class="action-red" id="fSign" type="button">${esc(c.clean ? L('Sign the clearance', "Abschluss signieren") : L('Sign off with exceptions', "Mit Ausnahmen abschließen"))}</button></div><div id="fOut"></div>`);
  sh.q('#fKeep').onclick = sh.close;
  sh.q('#fSign').onclick = async () => {
    const reason = sh.q('#fReason') ? sh.q('#fReason').value.trim() : null;
    if (!c.clean && (!reason || reason.length < 6)) { safeFill(sh.q('#fOut'), `<p class="warn">${esc(L('A written reason is required.', "Eine schriftliche Begründung ist erforderlich."))}</p>`); return; }
    try { const r = await ctx.api(`/api/sessions/${S.u}/signoff`, { method: 'POST', body: JSON.stringify(reason ? { reason } : {}) }); safeFill(sh.q('#fOut'), `<p><b>${esc(r.title || r.decision)}</b> · ${esc(r.decision)}</p>`); }
    catch (e) { safeFill(sh.q('#fOut'), `<p class="warn">${esc((e.body && (e.body.title || e.body.decision)) || e.message)}</p>`); }
  };
}
