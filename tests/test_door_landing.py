import base64
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
import time
import uuid
from contextlib import contextmanager
import pytest

from app.optical import intake
from app.inbox import InboxError
from tools.start_door import SITE, RehearsalRelay, handler, resources


@contextmanager
def serve(handler_class):
    with ThreadingHTTPServer(("127.0.0.1",0), handler_class) as server:
        worker = threading.Thread(target=server.serve_forever,daemon=True)
        worker.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            worker.join()


def request(port, path, obj=None, origin=None):
    client = http.client.HTTPConnection("127.0.0.1",port,timeout=4)
    headers = {"Content-Type":"application/json","X-Sweep-Drill":"1",
               "Origin":origin or f"http://127.0.0.1:{port}"}
    try:
        client.request("POST" if obj is not None else "GET",path,json.dumps(obj).encode() if obj is not None else None,headers)
        result = client.getresponse()
        return result.status, result.read()
    finally:
        client.close()


def coordinator(svc, incident):
    class HTTP(BaseHTTPRequestHandler):
        def log_message(self,*_args):
            pass

        def response(self,value,status=200):
            body=json.dumps(value).encode()
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            assert self.path == "/api/state?session_uuid="+incident
            self.response(svc.state(incident))

        def do_POST(self):
            assert self.path == "/api/optical/intake"
            try:
                self.response(intake(svc,json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
            except InboxError as error:
                self.response({},error.status)
    return HTTP


def test_opt_in_drill_lan_and_qr_share_one_pending_report(svc):
    incident = svc.create_session({"preset":SITE, "simulation":True})["session_uuid"]
    config, files=resources(incident,["babylon_a1"],True)
    base=svc.state(incident)["op_rev"]
    with serve(coordinator(svc,incident)) as hq:
        gateway=RehearsalRelay(hq,config)
        with serve(handler(files,gateway)) as door:
            assert request(door,"/door")[0]==200
            assert json.loads(request(door,"/door-data.json")[1])["rooms"]=={"babylon_a1":{"name":"Babylon A.1","slot":23}}
            for path in ("/api/state", "/api/field/inbox", "/api/venue-key", "/receive", "/ptt", "/signer.key"):
                assert request(door,path)[0]==404
            item={"id":str(uuid.uuid4()),"room":"babylon_a1","signal":"locked","issued_ms":int(time.time()*1000)}
            for patch in ({"note":"private"}, {"signal":"text"}, {"room":"wrong"}, {"id":"bad"}):
                assert request(door,"/drill/signal",item|patch)[0]==422
            assert request(door,"/drill/signal",item,origin="https://other.example")[0]==403
            assert request(door,"/drill/signal",item|{"issued_ms":item["issued_ms"]-910_000})[0]==409
            status, body=request(door,"/drill/signal",item)
            ack=json.loads(body)
            assert status==200 and ack["received"] and set(ack)=={"received","id","receipt"}
            assert request(door,"/drill/signal",item)==(200,body)
            draft={"v":1,"id":item["id"],"incident":incident,"manifest":config["manifest"],
                   "room_slot":23,"signal":item["signal"],"issued_ms":item["issued_ms"]}
            envelope="SWFR1."+base64.urlsafe_b64encode(json.dumps(draft).encode()).decode().rstrip("=")
            receipt=intake(svc,{"session_uuid":incident,"envelope":envelope,"record":True})["receipt"]
            assert receipt["duplicate"] and receipt["report_id"]==ack["receipt"]
    assert len(svc.inbox.coordinator_view(incident)["items"])==1
    assert svc.state(incident)["op_rev"]==base


def test_door_modes_refuse_signal_outside_simulation(svc):
    incident=svc.create_session({"preset":SITE})["session_uuid"]
    config, files=resources(incident,["babylon_a1"])
    assert not config["relay"]
    with serve(coordinator(svc,incident)) as port, pytest.raises(ValueError,match="simulation"):
        RehearsalRelay(port,config)
    with serve(handler(files)) as door:
        assert request(door,"/drill/signal",{})[0]==405
    with pytest.raises(ValueError,match="identifiers"):
        resources(incident,["invented"])


def test_complete_printed_floor_contains_only_canonical_rooms():
    public, _ = resources(uuid.uuid4(),[],True,full_floor=True)
    from app.manifest import load_preset
    expected={z["id"]:(z["name"],z["slot"]) for z in load_preset(SITE)["zones"]}
    assert {k:(v["name"],v["slot"]) for k,v in public["rooms"].items()} == expected
    assert len(expected)==39
    assert any("Garden" in name for name,_ in expected.values())
    assert any("Makers" in name for name,_ in expected.values())
    with pytest.raises(ValueError):
        resources(uuid.uuid4(),["invented"],True,full_floor=True)
