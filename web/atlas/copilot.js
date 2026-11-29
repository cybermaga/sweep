// SWEEP · ✦ Offline AI copilot — a read-only side drawer available on the start screen and the evidence page (the console opens the
// same assistant from its "Offline AI" button). It explains and links; it never changes the map, applies or signs anything.
// Answers come from this Mac only (/api/assistant: fixed templates + the incident's committed snapshot + the local model for free
// questions about an incident). Built with createElement/textContent: nothing from the server is parsed as HTML.
(() => {
  const isEvidence = /evidence\.html$/.test(location.pathname);
  const locale = () => document.documentElement.lang === 'de' ? 'de' : 'en';
  const L = (en, de) => locale() === 'de' ? de : en;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const session = () => new URLSearchParams(location.search).get('session') || (window.__atlas && window.__atlas.S && window.__atlas.S.u) || null;
  const page = () => isEvidence ? 'evidence' : (document.querySelector('#sheet .prep') && !document.getElementById('sheet').hidden) ? 'prepare' : (document.getElementById('start') && !document.getElementById('start').hidden) ? 'start' : 'console';
  const ASKS = { evidence: [['explain', 'Explain this compliance report in plain words', 'Diesen Compliance-Bericht einfach erklären'], ['ready', 'What is ready vs missing in this drill?', 'Was ist in dieser Übung belegt, was fehlt?'], ['next', 'What should I click next?', 'Was sollte ich als Nächstes öffnen?']],
    other: [['now', 'What is happening right now?', 'Was passiert gerade?'], ['next', 'What should I do next?', 'Was sollte ich als Nächstes tun?'], ['handoff', 'How do the offline phone and airplane handoff work?', 'Wie funktioniert die Offline-Übergabe an ein Telefon im Flugmodus?']] };
  const tab = el('button', 'copilot-tab', '✦ Offline AI'); tab.type = 'button'; tab.id = 'copilotTab'; tab.setAttribute('aria-expanded', 'false'); tab.setAttribute('aria-controls', 'copilot');
  const box = el('aside', 'copilot'); box.id = 'copilot'; box.hidden = true; box.setAttribute('aria-label', 'Offline AI copilot');
  const head = el('header'); const title = el('b', '', '✦ Offline AI copilot'); const close = el('button', 'copilot-x', '×'); close.type = 'button'; close.setAttribute('aria-label', 'Close'); head.append(title, close);
  const note = el('p', 'copilot-note', 'Read-only: it explains and points to the right button. It never changes the map. Runs on this Mac, no cloud.');
  const asks = el('div', 'copilot-asks'); const out = el('div', 'copilot-out'); out.setAttribute('aria-live', 'polite');
  const row = el('form', 'copilot-row'); const inp = el('input'); inp.type = 'text'; inp.maxLength = 600; inp.placeholder = 'Ask how something works…'; inp.setAttribute('aria-label', 'Your question'); const go = el('button', '', 'Ask'); go.type = 'submit'; row.append(inp, go);
  box.append(head, note, asks, row, out);
  async function ask(body, label) {
    out.replaceChildren(el('p', 'copilot-q', label), el('p', 'copilot-wait', L('Answering on this Mac…', 'Antwort wird auf diesem Mac erstellt…')));
    try {
      const res = await fetch('/api/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: page(), lang: locale(), ...(session() ? { session_uuid: session() } : {}), ...body }) });
      const d = await res.json(); if (!res.ok) throw new Error(d.error || `error ${res.status}`);
      const parts = [el('p', 'copilot-q', label), el('p', 'copilot-a', d.answer)];
      for (const a of (d.actions || []).slice(0, 3)) {
        const A = window.__atlas;
        const roomAction = Number.isInteger(a.slot) && a.slot >= 0;
        const localRoom = !isEvidence && roomAction && A && typeof A.selectRoom === 'function';
        const href = a.href || (roomAction && session() && !localRoom ? `/?session=${encodeURIComponent(session())}` : null);
        if (!href && !localRoom) continue;
        const label = !a.href && href ? L('Open this incident’s floor', 'Etage dieses Vorfalls öffnen') : a.label;
        const b = el(href ? 'a' : 'button', 'copilot-act', `${label} →`);
        if (href) {
          b.href = href;
          if (href.startsWith('#')) b.onclick = (event) => {
            const target = document.getElementById(href.slice(1));
            if (!target) return;
            event.preventDefault(); toggle(false); history.replaceState(null, '', href);
            window.dispatchEvent(new HashChangeEvent('hashchange'));
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            if (!target.matches('button, input, a, select, textarea, [tabindex]')) target.tabIndex = -1;
            target.focus({ preventScroll: true });
          };
        } else { b.type = 'button'; b.onclick = () => { A.selectRoom(a.slot, true); toggle(false); }; }
        parts.push(b);
      }
      parts.push(el('p', 'copilot-src', `${L('Source', 'Quelle')}: ${d.source || d.engine || L('this Mac', 'dieser Mac')}`));
      out.replaceChildren(...parts);
    } catch (e) { out.replaceChildren(el('p', 'copilot-q', label), el('p', 'copilot-a', `${L('Not available right now', 'Derzeit nicht verfügbar')}: ${e.message}`)); }
  }
  function fill() {
    tab.textContent = L('✦ Offline AI', '✦ Offline-KI'); title.textContent = L('✦ Offline AI copilot', '✦ Offline-KI-Assistent');
    box.setAttribute('aria-label', L('Offline AI copilot', 'Offline-KI-Assistent')); close.setAttribute('aria-label', L('Close', 'Schließen'));
    note.textContent = L('Read-only: it explains and points to the right button. It never changes the map. Runs on this Mac, no cloud.', 'Nur lesend: erklärt Funktionen und zeigt passende Aktionen. Ändert niemals die Karte. Läuft auf diesem Mac, ohne Cloud.');
    inp.placeholder = L('Ask how something works…', 'Fragen Sie nach einer Funktion…'); inp.setAttribute('aria-label', L('Your question', 'Ihre Frage')); go.textContent = L('Ask', 'Fragen');
    asks.replaceChildren(...(ASKS[page() === 'evidence' ? 'evidence' : 'other']).map(([intent, en, de]) => { const label = L(en, de); const b = el('button', '', label); b.type = 'button'; b.onclick = () => ask({ intent }, label); return b; }));
  }
  function toggle(open) { const on = open == null ? box.hidden : open; box.hidden = !on; tab.hidden = on; tab.setAttribute('aria-expanded', String(on)); const helper = document.getElementById('evHelper'); if (helper) helper.setAttribute('aria-expanded', String(on)); if (on) { fill(); inp.focus(); } }
  const helper = document.getElementById('evHelper'); if (helper) helper.onclick = () => toggle();
  tab.onclick = () => toggle(); close.onclick = () => toggle(false);
  row.onsubmit = (e) => { e.preventDefault(); const q = inp.value.trim(); if (q) ask({ question: q }, q); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !box.hidden) toggle(false); });
  document.body.append(tab, box);
  fill(); new MutationObserver(fill).observe(document.documentElement, {attributes:true, attributeFilter:['lang']});
})();
