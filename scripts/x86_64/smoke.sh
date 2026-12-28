#!/usr/bin/env bash
# Invokes each x86_64 function with Function URL v2 events and checks /albums/thriller and /health.
set -euo pipefail
source "$(dirname "$0")/env.sh"
mkdir -p "$ROOT/.work"
ev() { printf '{"version":"2.0","rawPath":"%s","rawQueryString":"","headers":{"host":"x.lambda-url.eu-central-1.on.aws"},"requestContext":{"domainName":"x.lambda-url.eu-central-1.on.aws","http":{"method":"GET","path":"%s"}},"isBase64Encoded":false}' "$1" "$1" > "$2"; }
ev /albums/thriller "$ROOT/.work/ev.json"; ev /health "$WORK/ev-health.json"
fail=0
for fn in x86-cmr-node26 x86-cmr-bun x86-docker-node26 x86-docker-bun x86-zip-node26 x86-zip-bun; do
  for kind in album health; do
    f="$ROOT/.work/ev.json"; [ $kind = health ] && f="$WORK/ev-health.json"
    aws lambda invoke --function-name "$fn" --cli-binary-format raw-in-base64-out --payload "file://$f" "$WORK/$fn-$kind.out" >/dev/null
    body="$(node -p "const r=JSON.parse(require('fs').readFileSync('$WORK/$fn-$kind.out','utf8')); (r.statusCode||'ERR')+' '+Buffer.from(r.body||'','base64').toString().slice(0,160)" 2>&1 | tr '\n' ' ')"
    case "$body" in 200*) echo "OK   $fn $kind: $body";; *) echo "FAIL $fn $kind: $body"; fail=1;; esac
  done
done
exit $fail
