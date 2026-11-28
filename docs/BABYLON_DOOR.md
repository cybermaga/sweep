# Babylon A.1 · entry on an ordinary iPhone

Join the same local Wi-Fi as the coordinator Mac. Scan the printed Babylon door QR with the iPhone Camera app and open it in the browser. The first visit needs a reachable local connection. A first visit with both Wi-Fi and cellular switched off cannot load the form.

Current staged drill on this Mac:

```text
http://192.168.0.246:18916/door#v=5b78962fe092a884757ace1aa3284887eba1ca5c7135158d51bd03d612c0a0b3&r=babylon_a1
```

1. Confirm **Babylon A.1** against the door sign. Select **I need help**, **I see a person**, **Smoke here** or **Door locked**. An optional note stays on the device. Tap **Prepare report**.
2. In the rehearsal, with no note attached, tap **Send anonymous drill signal over Wi-Fi**. Only the room ID, chosen signal, random report ID and creation time cross the local network in plaintext. The phone displays a receipt after the Mac saves the pending report. A retry uses the same ID. Map changes require the coordinator’s Apply action.
3. To try a total network loss, load the page and leave it open before disabling connectivity. Use the prepared QR on the phone. The coordinator or another person physically carries it to the Mac scanner. Read its preview and record it. Typed-only reports and optional notes use this path. The code is an unsigned observation. The phone cannot receive an optical-only delivery acknowledgement; the Mac confirms receipt. Reports expire after 15 min. A duplicate scan of the same report returns its earlier receipt.
4. For microphone/PTT, use the separate trusted HTTPS field radio. This visitor page does not record audio. It makes no promises about keyboard dictation, native audio capture over HTTP or reloading an uncached page in airplane mode.

## Run the visitor listener

To serve the 39 canonical door stickers and the four anonymous **training-only** signals on local Wi-Fi:

```sh
python3 tools/start_door.py --incident e43ff5e6-f0dc-482f-a477-d1b3118afad3 --full-floor --bind 0.0.0.0 --port 18916 --drill-coordinator-port 18914
```

To expose only Babylon, substitute `--room babylon_a1` for `--full-floor`. For a different incident, supply its UUID and select it on the Mac. The relay verifies the incident, pinned full-floor fingerprint and simulation designation against the loopback coordinator at launch. The optical scanner verifies the bindings again when it imports a draft. If the Mac is unavailable the form keeps the same optical fallback and offers a retry. To serve a strictly read-only landing, omit `--drill-coordinator-port`. The room and floor identifiers in the poster are public, carry no token and grant no access to the coordinator, field audio or receiver. A different LAN address requires printing or sharing the corrected link.

The public HTTPS responder setup, signed floor snapshot and this door QR serve different purposes. This local HTTP listener only distributes the visitor form and, if explicitly enabled, takes the four rehearsal signals. Its capacity limit is an aggregate 600 accepted validation attempts per minute before forwarding. The real 300-handset Wi-Fi path still requires a venue test.
