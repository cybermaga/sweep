// SWEEP v10 · shared route evaluator (browser receiver + node tests). A faithful port of app/operational_profiles.py _dijkstra:
// nodes are explicit profile connectors; moving between two connectors of one room costs their straight-line distance.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SweepRoute = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  const CAUTION_COST = 40.0;
  const center = (z) => [z.rect[0] + z.rect[2] / 2, z.rect[1] + z.rect[3] / 2];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  function excluded(facts, slot, rules) {
    const f = facts[slot] || {}; const out = [];
    if (rules.includes('smoke') && f.smoke) out.push('smoke');
    if (rules.includes('door_locked') && f.door === 'LOCKED') out.push('door_locked');
    return out;
  }

  function dijkstra(manifest, prof, facts, start, goalSlots, rules, caution) {
    const zones = manifest.zones, conns = prof.connectors, byZone = new Map();
    conns.forEach((c, i) => { (byZone.get(c.a) || byZone.set(c.a, []).get(c.a)).push(i); if (typeof c.b === 'number') (byZone.get(c.b) || byZone.set(c.b, []).get(c.b)).push(i); });
    const pt = (i, z) => (conns[i].kind === 'stair' && z === conns[i].b ? conns[i].at_b : conns[i].at);
    const passable = (z) => z === start || !excluded(facts, z, rules).length;
    const other = (i, z) => (conns[i].a === z ? conns[i].b : conns[i].a);
    const cost = (z, a, b) => { const d = dist(a, b); return caution.has(z) && z !== start ? d * (1 + CAUTION_COST / 10) : d; };
    const sc = center(zones[start]);
    const D = new Map(), prev = new Map(), pq = [];
    const key = (i, z) => i + ':' + z;
    const push = (d, i, z) => { pq.push([d, i, z]); pq.sort((x, y) => x[0] - y[0] || x[1] - y[1] || (String(x[2]) < String(y[2]) ? -1 : 1)); };
    for (const i of byZone.get(start) || []) { const d = cost(start, sc, pt(i, start)); if (d < (D.get(key(i, start)) ?? 1e18)) { D.set(key(i, start), d); prev.set(key(i, start), null); push(d, i, start); } }
    let best = null;
    while (pq.length) {
      const [d, i, z] = pq.shift();
      if (d > (D.get(key(i, z)) ?? 1e18)) continue;
      const c = conns[i]; const nxt = other(i, z);
      if (goalSlots == null && c.kind === 'exit_door' && z === c.a) { best = [d, i, z, c.b]; break; }
      if (typeof nxt !== 'number' || !passable(nxt) || nxt === z) continue;
      if (goalSlots != null && goalSlots.has(nxt)) { best = [d + dist(pt(i, nxt), center(zones[nxt])), i, z, nxt]; break; }
      for (const j of byZone.get(nxt) || []) {
        if (j === i) continue;
        const nd = d + cost(nxt, pt(i, nxt), pt(j, nxt));
        if (nd < (D.get(key(j, nxt)) ?? 1e18)) { D.set(key(j, nxt), nd); prev.set(key(j, nxt), [i, z]); push(nd, j, nxt); }
      }
    }
    if (!best) return null;
    const [d, i, z, end] = best;
    const chain = []; let k = [i, z];
    while (k) { chain.push(k); k = prev.get(key(k[0], k[1])); }
    chain.reverse();
    const pts = [[...sc, zones[start].floor]]; const zs = [start]; const cids = [];
    for (const [ci, cz] of chain) {
      const c = conns[ci]; pts.push([...pt(ci, cz), zones[cz].floor]); cids.push(c.id);
      const nz = other(ci, cz);
      if (c.kind === 'stair') pts.push([...pt(ci, nz), zones[nz].floor]);
      if (typeof nz === 'number' && !zs.includes(nz)) zs.push(nz);
    }
    if (typeof end === 'number') pts.push([...center(zones[end]), zones[end].floor]);
    return { waypoints: pts, zones: zs, connectors: cids, end, length: Math.round(d * 100) / 100 };
  }

  function policyKey(mode, phase) { return mode === 'earthquake' ? `earthquake.${phase === 'active_shaking' ? 'active_shaking' : 'post_shaking'}` : mode; }
  const slots = (prof, sect, k) => ((prof[sect] || {})[k] || []).map((t) => t.slot);

  // route for one source room under a verified context (mode / phase / facts / targets come from the signed envelope)
  function routeFor(manifest, prof, policy, ctx, source) {
    const key = policyKey(ctx.mode, ctx.phase); const pol = policy[key] || policy.none;
    if (pol.goal === 'hold') return { status: 'HOLD', reason: 'Active shaking: movement guidance suppressed' };
    if (!pol.path) return { status: 'NOT_APPLICABLE', reason: 'This mode sets inspection priorities, not movement paths' };
    const facts = {}; ctx.flags.forEach((f, i) => { facts[i] = { smoke: !!(f & 1), door: f & 2 ? 'LOCKED' : null }; });
    const caution = new Set(pol.caution ? slots(prof, ...pol.caution.split('.')) : []);
    let goal = null;
    if (ctx.mode === 'shelter') {
      const tg = []; ctx.flags.forEach((f, i) => { if (f & 16) tg.push(i); });
      if (tg.includes(source)) return { status: 'AT_TARGET', end: source };
      if (!tg.length) return { status: 'UNAVAILABLE', reason: 'No eligible designated shelter target' };
      goal = new Set(tg);
    }
    const r = dijkstra(manifest, prof, facts, source, goal, pol.exclude, caution);
    return r ? { status: 'SIMULATED_PATH', ...r } : { status: 'UNAVAILABLE', reason: 'No path in the simulated topology avoids the reported restrictions' };
  }
  return { dijkstra, routeFor, policyKey };
}));
