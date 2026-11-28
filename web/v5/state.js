// SWEEP v10 · client state: one committed server snapshot at a time, short polling by revision, stale-response protection,
// historical replay selection. Panels, map, counts and the assistant all read store.view() — never their own copies.
export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }

export async function api(path, opts = {}) {
  let r;
  try { r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } }); }
  catch (e) { throw new ApiError(0, 'Local console did not answer'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error || `HTTP ${r.status}`);
  return j;
}

export function rid(prefix = 'req') {
  const b = new Uint8Array(9); crypto.getRandomValues(b);
  return `${prefix}-${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

export function createStore() {
  const S = { session: null, manifest: null, live: null, v: null, timeline: [], replayAt: null, newLive: 0, gen: 0, lastChange: null, polling: null };
  const subs = new Set();
  const emit = (why) => { for (const f of subs) f(why); };

  async function open(uuid) {
    const gen = ++S.gen;
    const st = await api(`/api/state?session_uuid=${encodeURIComponent(uuid)}`);
    if (gen !== S.gen) return false;                                    // a newer venue / incident switch won
    S.session = { session_uuid: st.session_uuid, origin: st.origin, created_at: st.created_at, site_hash: st.site_hash, manifest_sha256: st.manifest_sha256 };
    S.manifest = st.manifest; S.replayAt = null; S.newLive = 0; S.lastChange = null; S.live = null;
    try { localStorage.setItem('sweep-v10-session', uuid); } catch { /* private mode */ }
    await refresh(true, gen);
    emit('open');
    return true;
  }

  async function refresh(force = false, gen = S.gen) {
    if (!S.session) return false;
    const u = encodeURIComponent(S.session.session_uuid);
    const q = !force && S.live ? `&if_op_rev=${S.live.op_rev}` : '';
    const v = await api(`/api/v10/state?session_uuid=${u}${q}`);
    if (gen !== S.gen) return false;                                    // response for a session we already left
    if (v.unchanged) return false;
    if (S.live && v.op_rev < S.live.op_rev) return false;              // never apply an older snapshot over a newer one
    const had = S.live ? S.live.op_rev : null;
    S.live = v;
    const tl = await api(`/api/v10/timeline?session_uuid=${u}`);
    if (gen !== S.gen) return false;
    S.timeline = tl.events;
    if (S.replayAt == null) S.v = v; else S.newLive += had == null ? 0 : Math.max(1, v.op_rev - had);
    emit('state');
    return true;
  }

  async function replay(opRev) {
    const gen = S.gen;
    const v = await api(`/api/v10/state?session_uuid=${encodeURIComponent(S.session.session_uuid)}&at=${opRev}`);
    if (gen !== S.gen) return;
    S.replayAt = opRev; S.v = v; emit('replay');
  }
  function returnLive() { S.replayAt = null; S.newLive = 0; S.v = S.live; emit('live'); }

  function startPolling(ms = 2000) {
    stopPolling();
    S.polling = setInterval(() => { if (document.visibilityState !== 'hidden') refresh().catch(() => {}); }, ms);
  }
  function stopPolling() { if (S.polling) clearInterval(S.polling); S.polling = null; }

  return {
    S, open, refresh, replay, returnLive, startPolling, stopPolling,
    view: () => S.v, live: () => S.live, manifest: () => S.manifest, session: () => S.session,
    isReplay: () => S.replayAt != null, subscribe: (f) => { subs.add(f); return () => subs.delete(f); }, emit,
  };
}
