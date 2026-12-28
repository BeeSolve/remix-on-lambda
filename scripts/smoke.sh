#!/usr/bin/env bash
# Invokes each deployed function with a Function URL v2 event and asserts the album page and /health runtime.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export PATH="$ROOT/.tools/bin:$PATH" AWS_REGION=eu-central-1 AWS_DEFAULT_REGION=eu-central-1 AWS_PAGER=""
W="$ROOT/.work/smoke"; mkdir -p "$W"
sed 's#/albums/thriller#/health#' .work/ev.json > "$W/ev-health.json"
fail=0
check() { # function expected-runtime-prefix
  local fn="$1" want="$2" st body
  for kind in album health; do
    local ev=.work/ev.json; [ "$kind" = health ] && ev="$W/ev-health.json"
    aws lambda invoke --function-name "$fn" --cli-binary-format raw-in-base64-out --payload "file://$ev" \
      --log-type Tail --query LogResult --output text "$W/$fn-$kind.out" | base64 -d > "$W/$fn-$kind.log" || true
    st="$(node -p "JSON.parse(require('fs').readFileSync('$W/$fn-$kind.out','utf8')).statusCode" 2>/dev/null || echo ERR)"
    body="$(node -p "const r=JSON.parse(require('fs').readFileSync('$W/$fn-$kind.out','utf8')); Buffer.from(r.body||'', 'base64').toString()" 2>/dev/null || true)"
    if [ "$st" != 200 ]; then echo "FAIL $fn $kind status=$st"; head -c 400 "$W/$fn-$kind.out"; echo; fail=1; continue; fi
    if [ "$kind" = album ]; then
      case "$body" in *"<h1>thriller</h1>"*) echo "OK   $fn album";; *) echo "FAIL $fn album body"; fail=1;; esac
    else
      case "$body" in *"\"runtime\":\"$want"*) echo "OK   $fn health: $body";; *) echo "FAIL $fn health: $body"; fail=1;; esac
    fi
  done
}
# Node: pin the exact version when NODE_VERSION_LABEL is set (same value as used for publish-runtimes.sh), else the major.
NODE_WANT="Node.js ${NODE_VERSION_LABEL:-26.}"
check remix-cmr-node26 "$NODE_WANT"
check remix-cmr-bun "Bun $(tr -d '[:space:]' < .bun-version)"
check remix-docker-node26 "$NODE_WANT"
check remix-zip-node26 "Node.js 26."
exit $fail
