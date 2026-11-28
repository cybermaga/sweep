// v10: the receiver's JS route evaluator matches the Python evaluator on the same profiles, facts and modes.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const RT = require('../../web/js/sweep-route.js');
const ROOT = path.resolve(__dirname, '../..');
const vecs = JSON.parse(fs.readFileSync(path.join(__dirname, 'route_vectors.json'), 'utf8'));
const policy = JSON.parse(fs.readFileSync(path.join(ROOT, 'operational_profiles/policy.json'), 'utf8'));
test('JS route evaluator == Python evaluator (6 venue / fact / mode vectors, every source room)', () => {
  let n = 0;
  for (const v of vecs) {
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifests', v.site + '.json'), 'utf8'));
    const prof = JSON.parse(fs.readFileSync(path.join(ROOT, 'operational_profiles', v.site + '.json'), 'utf8'));
    const flags = m.zones.map((z, i) => { const f = v.facts[String(i)] || {}; return (f.smoke ? 1 : 0) | (f.door === 'LOCKED' ? 2 : 0); });
    let targets = [];
    if (v.mode === 'shelter') targets = (prof.shelter.designated || []).map((t) => t.slot).filter((s) => !(flags[s] & 3));
    targets.forEach((s) => { flags[s] |= 16; });
    for (const [src, py] of Object.entries(v.routes)) {
      const js = RT.routeFor(m, prof, policy, { mode: v.mode, phase: null, flags }, +src);
      if (py.zones) { assert.deepStrictEqual(js.zones, py.zones, `${v.site} ${v.mode} src ${src}`); assert.deepStrictEqual(js.connectors, py.connectors); assert.strictEqual(js.end, py.end); n++; }
      else if (py.status === 'AT_TARGET') assert.strictEqual(js.status, 'AT_TARGET');
      else assert.strictEqual(js.status, 'UNAVAILABLE', `${v.site} src ${src}`);
    }
  }
  assert.ok(n > 40);
});
