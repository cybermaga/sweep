#!/bin/bash
# Local root CA + 30-day server leaf for the iPhone receiver (https://<en0>:8445).
# Never touches system trust settings; install sweep-ca.cer on the iPhone by hand.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$ROOT"
OPENSSL="${OPENSSL:-$(command -v openssl)}"
LAN_IP="$(ipconfig getifaddr en0 || true)"
if [ -z "$LAN_IP" ]; then echo "iPhone pairing needs Wi-Fi: en0 has no IPv4" >&2; exit 2; fi
D="$ROOT/run/tls"; mkdir -p "$D"; umask 077

if [ ! -f "$D/ca.key" ] || [ ! -f "$D/ca.pem" ]; then
  "$OPENSSL" genrsa -out "$D/ca.key" 3072 2>/dev/null
  "$OPENSSL" req -x509 -new -key "$D/ca.key" -sha256 -days 365 -subj "/CN=SWEEP Rehearsal Local CA" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "subjectKeyIdentifier=hash" -out "$D/ca.pem"
fi
"$OPENSSL" x509 -in "$D/ca.pem" -outform DER -out "$D/sweep-ca.cer"

CUR_IP="$(cat "$D/leaf.ip" 2>/dev/null || true)"
EXPIRES_SOON=1
if [ -f "$D/server.pem" ] && "$OPENSSL" x509 -in "$D/server.pem" -checkend 172800 -noout >/dev/null 2>&1; then EXPIRES_SOON=0; fi
if [ "$CUR_IP" != "$LAN_IP" ] || [ "$EXPIRES_SOON" = 1 ] || [ ! -f "$D/server.key" ]; then
  "$OPENSSL" genrsa -out "$D/server.key" 2048 2>/dev/null
  cat > "$D/leaf.ext" <<EOF
basicConstraints=CA:FALSE
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid,issuer
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:${LAN_IP},IP:127.0.0.1,DNS:localhost
EOF
  "$OPENSSL" req -new -key "$D/server.key" -subj "/CN=${LAN_IP}" -out "$D/server.csr"
  "$OPENSSL" x509 -req -in "$D/server.csr" -CA "$D/ca.pem" -CAkey "$D/ca.key" -CAcreateserial \
    -days 30 -sha256 -extfile "$D/leaf.ext" -out "$D/server.pem" 2>/dev/null
  echo "$LAN_IP" > "$D/leaf.ip"
fi
chmod 600 "$D/ca.key" "$D/server.key"
"$OPENSSL" verify -CAfile "$D/ca.pem" "$D/server.pem"
echo "LAN_IP=$LAN_IP"
echo "CA (install on iPhone): $D/sweep-ca.cer"
