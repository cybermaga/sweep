"""Private field-radio check-ins, independent of the room-inspection journal."""
import sqlite3
import time
import uuid
from contextlib import closing

from .inbox import InboxError


class Checkins:
    def __init__(self, folder):
        self.path = folder / "radio-checkins.sqlite3"
        with closing(self.connect()) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS marks (
                incident TEXT NOT NULL, manifest TEXT NOT NULL, device TEXT NOT NULL,
                callsign TEXT NOT NULL, role TEXT NOT NULL, event_id TEXT NOT NULL,
                seq INTEGER NOT NULL, room_slot INTEGER NOT NULL, room_name TEXT NOT NULL,
                observed_at INTEGER NOT NULL, received_at INTEGER NOT NULL,
                PRIMARY KEY (incident, device, event_id), UNIQUE (incident, device, seq)
            )""")

    def connect(self):
        connection = sqlite3.connect(self.path, timeout=5)
        connection.row_factory = sqlite3.Row
        return connection

    def record(self, session, auth, body):
        now = int(time.time() * 1000)
        if not isinstance(body, dict) or set(body) != {"room_slot", "seq", "observed_at", "event_id"}:
            raise InboxError(422, "Select a room and explicitly send this check-in")
        slot, seq, observed, event_id = (body[k] for k in ("room_slot", "seq", "observed_at", "event_id"))
        if type(slot) is not int or not 0 <= slot < session.n:
            raise InboxError(422, "Room is not on this incident floor")
        if type(seq) is not int or not 0 < seq <= 2**53 - 1 or type(observed) is not int or not 0 < observed <= now + 60_000:
            raise InboxError(422, "Invalid check-in order or device time")
        try:
            valid_id = isinstance(event_id, str) and str(uuid.UUID(event_id)) == event_id
        except ValueError:
            valid_id = False
        if not valid_id:
            raise InboxError(422, "Invalid check-in ID")
        if session.uuid != auth["session_uuid"]:
            raise InboxError(403, "Check-in is scoped to its incident")
        room = session.manifest["zones"][slot]["name"]
        identity = (session.uuid, auth["device_id"], event_id)
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            old = db.execute("SELECT * FROM marks WHERE incident=? AND device=? AND event_id=?", identity).fetchone()
            if old is not None:
                if (old["seq"], old["room_slot"], old["observed_at"]) != (seq, slot, observed):
                    raise InboxError(409, "Check-in ID was already used with different content")
                return {"event_id": event_id, "room_name": old["room_name"], "received_at": old["received_at"], "duplicate": True}
            try:
                db.execute("INSERT INTO marks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                           (session.uuid, session.sha, auth["device_id"], auth["callsign"], auth["role"],
                            event_id, seq, slot, room, observed, now))
            except sqlite3.IntegrityError:
                raise InboxError(409, "Check-in sequence already belongs to another mark") from None
            return {"event_id": event_id, "room_name": room, "received_at": now, "duplicate": False}

    def view(self, session):
        scope = (session.uuid, session.sha)
        with closing(self.connect()) as db:
            last = db.execute("""SELECT m.* FROM marks m
                JOIN (SELECT device, max(seq) AS newest FROM marks
                      WHERE incident=? AND manifest=? GROUP BY device) q
                ON q.device=m.device AND q.newest=m.seq WHERE m.incident=? AND m.manifest=?
                ORDER BY m.received_at DESC, m.device""", scope + scope).fetchall()
            history = db.execute("""SELECT * FROM marks WHERE incident=? AND manifest=?
                                ORDER BY received_at DESC, device, seq DESC LIMIT 120""", scope).fetchall()
        return {"session_uuid": session.uuid, "manifest": session.sha,
                "latest": [dict(row) for row in last], "recent": [dict(row) for row in history]}
