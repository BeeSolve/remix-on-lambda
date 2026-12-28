#!/usr/bin/env bash
# Publishes the pushed x86_64 images as customer-managed runtimes (idempotent). Needs results/x86_64/images.json.
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$ROOT"
img() { node -p "require('./results/x86_64/images.json').images.$1"; }
publish() { # runtime-name image-uri
  local name="$1" uri="$2" digest vname state
  digest="${uri##*sha256:}"; vname="$REMIX_VERSION-${digest:0:8}"
  state="$(aws lambda-core get-runtime --runtime-name "$name" --query State --output text 2>/dev/null || true)"
  [ "$state" != PENDING_DELETION ] || { echo "$name is PENDING_DELETION" >&2; exit 1; }
  [ -n "$state" ] || aws lambda-core create-runtime --name "$name" --description "Remix $REMIX_VERSION x86_64 spike" --license-info MIT >/dev/null
  aws lambda-core get-runtime-version --runtime-name "$name" --name "$vname" >/dev/null 2>&1 ||
    aws lambda-core create-runtime-version --runtime-name "$name" --name "$vname" --image-uri "$uri" --release-notes "Remix $REMIX_VERSION, Bun $BUN_VERSION, x86_64" >/dev/null
  aws lambda-core wait runtime-version-active --runtime-name "$name" --name "$vname"
  if aws lambda-core get-runtime-alias --runtime-name "$name" --name latest >/dev/null 2>&1; then
    aws lambda-core update-runtime-alias --runtime-name "$name" --name latest --runtime-version "$vname" >/dev/null
  else
    aws lambda-core create-runtime-alias --runtime-name "$name" --name latest --runtime-version "$vname" >/dev/null
  fi
  aws lambda-core wait runtime-alias-active --runtime-name "$name" --name latest
  aws lambda-core get-runtime --runtime-name "$name" --query Arn --output text
}
NODE_ARN="$(publish "$NODE_RUNTIME" "$(img nodeCmr)" | tail -1)"
BUN_ARN="$(publish "$BUN_RUNTIME" "$(img bunCmr)" | tail -1)"
node -e 'require("fs").writeFileSync("results/x86_64/runtimes.json",JSON.stringify({nodeRuntimeArn:process.argv[1],bunRuntimeArn:process.argv[2]},null,2)+"\n")' "$NODE_ARN" "$BUN_ARN"
cat results/x86_64/runtimes.json
