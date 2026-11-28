# KALLE door labels

Use **Radio → Door labels → View and print door labels** on the coordinator Mac. Choose the room for a single label or print the complete floor. For KALLE 1. OG the set contains 39 distinct room identifiers. Babylon A.1 is `babylon_a1`, slot 23 in this floor version.

Every sticker contains the door URL, the complete canonical floor fingerprint and its room ID. The short fingerprint printed beside the room name helps compare physical sheets. The QR contains no incident identifier, participant invitation, room status or private key. A scan selects a room for the form. The visitor checks the sign and chooses a report. A location check-in requires its own deliberate action.

## Configure a rehearsal

Set `SWEEP_DOOR_URL` to the actual venue-accessible entrance, including `/door`, in the coordinator environment. Set `SWEEP_DOOR_MANIFEST` to the full manifest SHA-256 returned by the active incident's `/api/state`. Start the separate door service for that same rehearsal using `tools/start_door.py --help` and its current options. Radio and the print page check the active door bridge at its fixed local metadata endpoint. A different incident on the same floor, a changed address, a different fingerprint or an unavailable bridge blocks printing. The print controls check again just before opening the print dialog. If using an HTTPS front end with a different port, set `SWEEP_DOOR_PROBE_PORT` to the local HTTP bridge’s listening port. An address with a local IP works while that IP, port and Wi-Fi remain reachable. At another location use the current address and regenerate the labels, or arrange a stable venue hostname.

The current KALLE version is `5b78962fe092a884757ace1aa3284887eba1ca5c7135158d51bd03d612c0a0b3`. The previous prototype PDFs encode the eight-character label `ec467e84` and a different address. Keep sets identifiable by their printed fingerprint.

## Check one print before distributing

1. Connect the iPhone to the venue Wi-Fi and scan Babylon's sticker with its regular Camera app. Verify that Safari displays **Babylon A.1**. A fresh phone must reach the local page for this first load.
2. Choose an observation and add a test note. Prepare the report. The phone shows the return QR and the pending delivery state.
3. Show that QR to the coordinator's import screen. Verify one incoming report in the correct incident with the stated room. The room's accepted facts change after the coordinator reviews and applies a valid proposal.
4. For a drill with anonymous local signal transmission enabled, exercise the separate one-tap sending action without a note. Check the Mac receipt. The HTTP door form supplies buttons and local text. Microphone capture belongs to the separately joined trusted-HTTPS field radio.
5. If a phone has already cached the responder using its dedicated HTTPS setup, test that receiver and its data QR separately. Loading the HTTP door page alone does not prepare it for offline reload.
