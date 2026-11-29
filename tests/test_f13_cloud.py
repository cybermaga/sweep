"""F13 adapter: local-only gate, SVG safety, artifact SHA-256, deterministic drill sheet, Day-0 path into the manifest validator."""
import hashlib
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from app import f13_cloud as F
from app import manifest as M
from app.floorplan import EgressBlocked

ROOMS = "".join(f'<g class="room" data-floor="G"><rect x="{i * 120}" y="0" width="100" height="80"/><text x="{i * 120 + 20}" y="40">Room {i}</text></g>'
                for i in range(6))
PLAN_SVG = f'<svg xmlns="http://www.w3.org/2000/svg" data-site-id="f13-test"><title>F13 test</title>{ROOMS}</svg>'


def kalle():
    m = M.load_preset("kalle-code-1og-full")
    sha, _ = M.fingerprint(m)
    geo = json.loads((F.FP.ROOT / f"manifests/geometry/{sha}.json").read_text())
    zs = [{"slot": z["slot"], "inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in m["zones"]]
    return m, sha, geo, zs


@pytest.mark.parametrize("bad", [
    '<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"/>',
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect onload="x()" width="1" height="1"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/1999/xlink"><a x:href="javascript:alert(1)"><text>t</text></a></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/a.png"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div/></foreignObject></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://x/y.css);</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url(https://x/p)" width="1" height="1"/></svg>',
    '<html><svg/></html>',
    'not xml',
])
def test_unsafe_svg_is_refused(bad):
    with pytest.raises(F.UnsafeSvg):
        F.check_svg(bad)


def test_safe_svg_with_internal_pattern_reference_passes():
    ok = '<svg xmlns="http://www.w3.org/2000/svg"><defs><pattern id="p"/></defs><rect fill="url(#p)" width="1" height="1"/><use href="#p"/></svg>'
    assert F.check_svg(ok) == ok.encode()


def test_artifact_needs_matching_sha256(tmp_path):
    f = tmp_path / "plan.svg"
    f.write_text(PLAN_SVG)
    sha = hashlib.sha256(PLAN_SVG.encode()).hexdigest()
    assert F.load_artifact(f, sha) == PLAN_SVG.encode()
    with pytest.raises(F.UnsafeSvg):
        F.load_artifact(f, "0" * 64)
    with pytest.raises(F.UnsafeSvg):
        F.load_artifact(f, "")


class _Stub(BaseHTTPRequestHandler):
    hits = 0
    def do_POST(self):  # noqa: N802
        type(self).hits += 1
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        body = PLAN_SVG.encode()
        self.send_response(200); self.send_header("Content-Type", "image/svg+xml"); self.send_header("Content-Length", str(len(body))); self.end_headers()
        self.wfile.write(body)
    def log_message(self, *a):
        pass


def test_local_only_blocks_every_network_call_and_counter_stays_zero():
    srv = HTTPServer(("127.0.0.1", 0), _Stub)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        _Stub.hits = 0
        c = F.F13Cloud({"F13_API_KEY": "k", "F13_API_URL": f"https://127.0.0.1:{srv.server_port}/v"})   # SWEEP_LOCAL_ONLY_INCIDENT defaults on
        for call in (lambda: c.request_svg("x", incident_active=False), lambda: c.plan_to_manifest("x", incident_active=False),
                     lambda: c.enrich_drill_svg(PLAN_SVG, incident_active=False)):
            with pytest.raises(EgressBlocked):
                call()
        assert _Stub.hits == 0 and c.calls == 0 and c.incident_cloud_calls == 0
        assert "LOCAL_ONLY" in c.status()["detail"] and c.status()["state"] == "configured"
        off = F.F13Cloud({"F13_API_KEY": "k", "F13_API_URL": "https://127.0.0.1:1/v", "SWEEP_LOCAL_ONLY_INCIDENT": "0"})
        with pytest.raises(EgressBlocked):
            off.request_svg("x", incident_active=True)                     # an active incident blocks even with the policy off
        assert off.calls == 0 and off.incident_cloud_calls == 0
    finally:
        srv.shutdown()


def test_status_is_honest_without_key_and_without_verified_response():
    assert F.F13Cloud({}).status()["detail"].startswith("local SVG ready · F13 API optional (no F13_API_KEY)")
    assert F.F13Cloud({"F13_API_KEY": "k", "F13_API_URL": "http://plain/v"}).status()["state"] == "local"
    c = F.F13Cloud({"F13_API_KEY": "k", "F13_API_URL": "https://h/v", "SWEEP_LOCAL_ONLY_INCIDENT": "0"})
    assert c.status()["state"] == "configured" and "not yet verified" in c.status()["detail"]


def test_verified_response_flows_into_manifest_validator(monkeypatch):
    c = F.F13Cloud({"F13_API_KEY": "k", "F13_API_URL": "https://f13.invalid/v", "SWEEP_LOCAL_ONLY_INCIDENT": "0"})
    monkeypatch.setattr(c, "request_svg", lambda prompt, incident_active, svg=None: F.check_svg(PLAN_SVG))
    m = c.plan_to_manifest("six rooms in a row", incident_active=False)
    assert len(m["zones"]) == 6 and M.validate(m) == m


def test_drill_sheet_is_deterministic_safe_and_complete():
    m, sha, geo, zs = kalle()
    zs[0]["inspection_status"] = "REPORTED_CLEAR"; zs[1]["inspection_status"] = "PERSON_INSIDE"
    zs[2]["inspection_status"] = "UNCONFIRMED"; zs[3]["door_access"] = "LOCKED"
    meta = {"op_rev": 4, "at": "2026-11-28T12:00:00Z", "manifest_sha256": sha}
    a, b = F.render_drill_svg(m, geo, zs, meta), F.render_drill_svg(m, geo, zs, meta)
    assert a == b
    F.check_svg(a)
    assert a.count('class="room"') == len(m["zones"]) == 39
    for s in ("REPORTED_CLEAR", "PERSON_INSIDE", "UNCONFIRMED", "LOCKED", "op 4", sha[:16], "Person inside · 1", "Door locked · 1"):
        assert s in a
    assert 'url(#hatch-red)' in a and 'url(#hatch-amber)' in a


def test_drill_sheet_escapes_room_names():
    m, sha, geo, zs = kalle()
    m = {**m, "name": 'A <b>&"x"', "zones": [{**m["zones"][0], "name": "<script>x</script>"}] + m["zones"][1:]}
    out = F.render_drill_svg(m, None, zs, {"op_rev": 1, "at": "t", "manifest_sha256": sha})
    F.check_svg(out)
    assert "<script>" not in out and "&lt;script&gt;" in out


def test_narrow_room_labels_wrap_and_cannot_bleed_into_adjacent_rooms():
    m = {"name": "Adjacent narrow rooms", "zones": [
        {"id": "a", "slot": 0, "name": "Pluto Family Room B.8", "rect": [0, 0, 3, 4]},
        {"id": "b", "slot": 1, "name": "Bambi Student Service Desk B.22", "rect": [3, 0, 3, 4]},
    ]}
    out = F.render_drill_svg(m, None, [], {"op_rev": 1})
    F.check_svg(out)
    root = F.ET.fromstring(out)
    ns = {"s": "http://www.w3.org/2000/svg"}
    rooms = root.findall('.//s:g[@class="room"]', ns)
    assert len(rooms) == 2
    clips = []
    for room, zone in zip(rooms, m["zones"]):
        outline = room.find('s:polygon', ns)
        clip = room.find('s:clipPath', ns)
        labels = room.find('s:g[@class="room-labels"]', ns)
        assert clip.find('s:polygon', ns).get('points') == outline.get('points')
        assert labels.get('clip-path') == f"url(#{clip.get('id')})"
        assert labels.find('s:title', ns).text == zone['name']
        assert len(labels.findall('s:text/s:tspan', ns)) >= 2
        assert not room.findall('s:text', ns)  # every label is inside the clipped group
        clips.append(clip.get('id'))
    assert len(set(clips)) == 2
    assert out == F.render_drill_svg(m, None, [], {"op_rev": 1})
