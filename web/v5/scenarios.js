// SWEEP v10 · guided rehearsal: one event-driven controller. Arming opens a NEW simulation incident for the selected venue and
// mode (the rehearsal incident is kept for return). Every beat uses the real analyze → commit / intent / transfer / return
// paths; a failed beat stops with Retry and never advances. Responder Confirm is never automated.
import * as Report from '/v5/report-panel.js';
import * as Room from '/v5/room-panel.js';
import * as Handoff from '/v5/handoff-panel.js';


const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createScenario(ctx) {
  const S = { armed: false, beats: [], i: 0, busy: false, error: null, prev: null, venue: null, mode: null, phase: null, done: false };
  const $ = ctx.$;
  const nm = (s) => ctx.zname(s);

  async function reportBeat(text, callsign, expect) {
    Report.form.callsign = callsign; Report.form.transcript = text; Report.form.engine = 'rules'; Report.form.original = null;
    ctx.nav('report', {});
    const p = await Report.analyze(ctx, $('panelBody'), { transcript: text, callsign, engine: 'rules', source: 'demo' });
    if (!p) throw new Error('analysis returned nothing');
    if (expect === 'ready' && p.status !== 'READY_TO_APPLY') throw new Error(`expected an applicable proposal, got ${p.status}${p.issue ? ': ' + p.issue : ''}`);
    if (expect === 'reject' && p.status === 'READY_TO_APPLY') throw new Error('expected rejection, but the proposal would change rooms');
    await sleep(900);                                                   // the interpretation is visible before it is applied
    const r = await Report.commit(ctx, $('panelBody'));
    if (!r) throw new Error('commit failed');
    return r;
  }
  async function shareBeat() {
    ctx.nav('share');
    const r = await Handoff.prepare(ctx, $('panelBody'));
    return r;
  }
  async function returnBeat(slot) {
    const h = Handoff.handoff;
    if (!h.status) { ctx.afterCommit({ kind: 'note', text: 'No compact signed transfer for this venue — a responder return QR cannot reference a snapshot. Use radio and a recorded report instead.', op_rev: ctx.store.live().op_rev, slots: [] }); ctx.nav('overview'); return; }
    const code = Handoff.simulatedReturnCode(ctx, slot);
    await Handoff.submitReturn(ctx, null, code);
    ctx.nav('overview');
  }
  async function modeBeat(mode, phase) { await ctx.setMode(mode, phase); ctx.nav('overview'); }
  async function assignBeat(slot, task) { await Room.assign(ctx, slot, 'Alpha', task); ctx.nav('room', { slot }); }
  async function intentBeat(slot, it) { await Room.intent(ctx, slot, it); ctx.nav('room', { slot }); }

  function build() {
    const v = ctx.store.live(); const prof = v.profile; const m = ctx.store.manifest();
    const R = (prof && prof.scenario_rooms) || { clear: 0, lock: 1, smoke: 2 % m.zones.length, person: 3 % m.zones.length };
    const A = nm(R.clear), B = nm(R.lock), C = nm(R.smoke), D = nm(R.person);
    const correction = { cap: `${A} reported clear; ${B} corrected by the speaker to locked`, run: () => reportBeat(`${A} clear. ${B} clear — correction, ${B} is locked, I couldn't get in.`, 'Alpha', 'ready') };
    const vague = { cap: 'A vague “all clear” names no rooms: recorded, zero room changes', run: () => reportBeat('Ground floor all clear!', 'Alpha', 'reject') };
    const share = { cap: 'Share: the signed status QR is visible at once; context is a second, separate QR', run: () => shareBeat() };
    const ret = { cap: `Responder return for ${D} arrives — pending your review (Confirm → recheck is manual)`, run: () => returnBeat(R.person) };
    const review = { cap: 'Review closure: remaining rooms and tasks are explicit; no false complete sign-off', run: async () => { ctx.nav('review'); } };
    const mode = v.mode;
    if (mode === 'fire') return [correction, { cap: `Independent facts: smoke in ${C}, a person in ${D}; affected paths invalidated`, run: () => reportBeat(`${C} has smoke. A person is in ${D}.`, 'Bravo', 'ready') }, vague, share, ret, review];
    if (mode === 'earthquake') return [
      { cap: 'Phase: active shaking — movement guidance suppressed (HOLD)', run: () => modeBeat('earthquake', 'active_shaking') },
      { cap: `A report is recorded during shaking; guidance stays HOLD`, run: () => reportBeat(`A person is in ${D}.`, 'Bravo', 'ready') },
      { cap: 'Explicit phase transition: post-shaking checks', run: () => modeBeat('earthquake', 'post_shaking') },
      { cap: `${C}: door jammed — route eligibility changes`, run: () => reportBeat(`${C} door is jammed, I couldn't get in.`, 'Alpha', 'ready') },
      share, review];
    if (mode === 'shelter') {
      const tg = (prof && prof.designated) || [];
      const t1 = tg[0], t2 = tg[1];
      return [
        { cap: tg.length ? `Person reported in ${D}; inward path to a simulated designated target` : 'This demo profile has no designated shelter target: the result is UNAVAILABLE, not a guess', run: () => reportBeat(`A person is in ${D}.`, 'Bravo', 'ready') },
        t1 != null ? { cap: `${nm(t1)} access blocked — alternate eligible target or no route`, run: () => reportBeat(`${nm(t1)} is locked, I couldn't get in.`, 'Alpha', 'ready') } : vague,
        t2 != null ? { cap: `${nm(t2)} has smoke — no eligible target remains: explicit no-route result`, run: () => reportBeat(`${nm(t2)} has smoke.`, 'Alpha', 'ready') } : vague,
        share, { cap: `Assign Alpha to escort from ${D}`, run: () => assignBeat(R.person, 'escort') }, review];
    }
    if (mode === 'blackout') {
      const L = ((prof && prof.blackout_priority) || [])[0] ?? R.person;
      return [
        { cap: `Blackout: a person reported in ${nm(L)} (inspection priority)`, run: () => reportBeat(`A person is in ${nm(L)}.`, 'Bravo', 'ready') },
        { cap: `${B}: powered door reported locked — inspection priority changes`, run: () => reportBeat(`${B} door is locked, I couldn't get in.`, 'Alpha', 'ready') },
        { cap: `Assign Alpha to check power / lift at ${nm(L)}`, run: () => assignBeat(L, 'check_power') },
        vague, share, review];
    }
    return [correction, { cap: `${C} and ${D} reported clear by name`, run: () => reportBeat(`${C} clear. ${D} clear.`, 'Bravo', 'ready') }, vague,
      { cap: `Assign Alpha to recheck ${B}`, run: () => assignBeat(R.lock, 'recheck') }, share, review];
  }

  async function arm() {
    if (S.busy) return false;
    S.busy = true; S.error = null; render();
    try {
      const v = ctx.store.live(); const s = ctx.store.session();
      S.prev = s.origin === 'simulation' ? S.prev : s.session_uuid;
      S.venue = ctx.store.manifest().site_id; S.mode = v.mode; S.phase = v.phase;
      ctx.toast(ctx.t('scen').arming);
      const r = await ctx.api('/api/sessions', { method: 'POST', body: JSON.stringify({ preset: S.venue, simulation: true }) });
      await ctx.openIncident(r.session_uuid);
      await ctx.setMode(S.mode, S.mode === 'earthquake' ? S.phase : null);     // the selected mode is preserved (one recorded event)
      Handoff.reset(ctx);
      S.beats = build(); S.i = 0; S.armed = true; S.done = false;
      ctx.nav('overview');
      return true;
    } catch (e) { S.error = e.message; return false; }
    finally { S.busy = false; render(); }
  }
  async function next() {
    if (!S.armed || S.busy || S.done) return false;
    const b = S.beats[S.i]; if (!b) return false;
    S.busy = true; S.error = null; render();
    try { await b.run(); S.i += 1; if (S.i >= S.beats.length) S.done = true; return true; }
    catch (e) { S.error = `${ctx.t('scen').failed} ${e.message}`; return false; }
    finally { S.busy = false; render(); }
  }
  async function exit() {
    S.armed = false; S.done = false; S.error = null; render();
    if (S.prev) await ctx.openIncident(S.prev);
  }
  function render() {
    const bar = $('scenBar'); if (!bar) return;
    bar.hidden = !S.armed && !S.busy && !S.error;
    if (bar.hidden) return;
    const T = ctx.t('scen'); const b = S.beats[S.i];
    safeFill(bar, `<span class="tag sim">${ctx.esc(T.simIncident(ctx.store.manifest() ? ctx.store.manifest().name : '', ctx.modeLabel(S.mode || 'none', S.phase)))}</span>
      <span class="mono">${ctx.esc(T.step(Math.min(S.i + (S.done ? 0 : 1), S.beats.length || 6), S.beats.length || 6))}</span>
      <span class="cap">${ctx.esc(S.error || (S.done ? T.done : b ? b.cap : ''))} <i class="muted">· ${ctx.esc(T.scripted)} · rules engine</i></span>
      ${S.error ? `<button class="btn small" id="scRetry">${ctx.esc(T.retry)}</button>` : `<button class="btn small primary" id="scNext" ${S.busy || S.done ? 'disabled' : ''}>${ctx.esc(T.nextSpace)}</button>`}
      <button class="btn small" id="scExit">${ctx.esc(T.exit)}</button>`);
    bar.dataset.state = S.error ? 'error' : S.busy ? 'busy' : S.done ? 'done' : 'ready';
    const n = bar.querySelector('#scNext'); if (n) n.addEventListener('click', next);
    const r = bar.querySelector('#scRetry'); if (r) r.addEventListener('click', () => (S.armed ? next() : arm()));
    bar.querySelector('#scExit').addEventListener('click', exit);
  }
  return { arm, next, exit, render, armed: () => S.armed && !S.done, state: S, captions: () => S.beats.map((b) => b.cap) };
}
