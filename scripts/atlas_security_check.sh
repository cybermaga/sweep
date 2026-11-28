#!/bin/zsh
# Atlas additions: hostile-input checks for plan import, drill, handoff preview, assistant and the receiver allowlist.
# Usage: scripts/atlas_security_check.sh [console_url] [receiver_url]   (run against an isolated QA console)
B=${1:-http://127.0.0.1:18094}; RX=${2:-https://127.0.0.1:18445}; T=$(mktemp -d); pass=0; fail=0
c(){ got=$(eval "$3"); if [ "$got" = "$2" ]; then pass=$((pass+1)); echo "PASS $1 ($got)"; else fail=$((fail+1)); echo "FAIL $1 (expected $2, got $got)"; fi }
c "plan drafts list via receiver proxy header" 403 "curl -s -o /dev/null -w '%{http_code}' -H 'X-Sweep-Proxy: receiver' $B/api/plan/drafts"
c "plan upload via proxy header" 403 "curl -s -o /dev/null -w '%{http_code}' -XPOST -H 'X-Sweep-Proxy: receiver' --data-binary 'x' $B/api/plan/drafts"
c "drill via proxy header" 403 "curl -s -o /dev/null -w '%{http_code}' -XPOST -H 'X-Sweep-Proxy: receiver' $B/api/drill"
c "handoff preview via proxy header" 403 "curl -s -o /dev/null -w '%{http_code}' -H 'X-Sweep-Proxy: receiver' $B/api/sessions/00000000-0000-0000-0000-000000000000/handoff-preview"
c "receiver does not proxy /api/plan/drafts" 404 "curl -sk -o /dev/null -w '%{http_code}' $RX/api/plan/drafts"
c "receiver does not proxy /api/drill" 405 "curl -sk -o /dev/null -w '%{http_code}' -XPOST $RX/api/drill"
c "receiver does not proxy /api/assistant" 405 "curl -sk -o /dev/null -w '%{http_code}' -XPOST $RX/api/assistant"
c "phone photo upload without token" 401 "curl -sk -o /dev/null -w '%{http_code}' -XPOST --data-binary @/etc/hosts $RX/api/plan/phone-upload"
c "phone photo upload with a bad token" 401 "curl -sk -o /dev/null -w '%{http_code}' -XPOST -H 'X-Plan-Token: nope' --data-binary @/etc/hosts $RX/api/plan/phone-upload"
c "non-image upload" 415 "curl -s -o /dev/null -w '%{http_code}' -XPOST --data-binary @/etc/hosts $B/api/plan/drafts"
c "oversized upload (26 MB)" 413 "head -c 26000000 /dev/zero > $T/big.bin; curl -s -o /dev/null -w '%{http_code}' -XPOST --data-binary @$T/big.bin $B/api/plan/drafts"
c "draft id traversal" 404 "curl -s -o /dev/null -w '%{http_code}' '$B/api/plan/drafts/..%2F..%2Fkeys/image/oriented'"
c "unknown draft" 404 "curl -s -o /dev/null -w '%{http_code}' $B/api/plan/drafts/000000000000"
c "geometry with a malformed sha" 404 "curl -s -o /dev/null -w '%{http_code}' $B/api/geometry/abc"
c "session for an unknown plan version" 404 "curl -s -o /dev/null -w '%{http_code}' -XPOST -H 'Content-Type: application/json' -d '{\"plan\":\"../x/v1\"}' $B/api/sessions"
c "assistant with a negative replay revision" 400 "curl -s -o /dev/null -w '%{http_code}' -XPOST -H 'Content-Type: application/json' -d '{\"session_uuid\":\"x\",\"question\":\"q\",\"at\":-1}' $B/api/assistant"
rm -rf $T; echo "$pass/$((pass+fail)) atlas security checks passed"; [ $fail -eq 0 ]
