#!/usr/bin/env bash
# Publishes the pushed images as Lambda customer-managed runtimes (idempotent). Needs results/images.json.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export PATH="$ROOT/.tools/bin:$PATH" AWS_REGION=eu-central-1 AWS_DEFAULT_REGION=eu-central-1 AWS_PAGER=""
REMIX_VERSION="$(node -p "require('./results/images.json').remixVersion")"
BUN_VERSION="$(node -p "require('./results/images.json').bunVersion")"
# Release-note label only. The AWS base image does not expose its Node version, so confirm it with
# `NODE_VERSION_LABEL=<x.y.z> bash scripts/smoke.sh` (checks /health) after deploy and keep both in sync.
NODE_VERSION="${NODE_VERSION_LABEL:-26.15.1}"
MINOR="${REMIX_VERSION%.*}"

publish() { # runtime-name description release-notes
  local name="$1" desc="$2" notes="$3"
  local uri; uri="$(node -p "require('./results/images.json')['$name'].imageUri")"
  local state
  state="$(aws lambda-core get-runtime --runtime-name "$name" --query State --output text 2>/dev/null || true)"
  [ "$state" != "PENDING_DELETION" ] || { echo "$name is PENDING_DELETION" >&2; exit 1; }
  if [ -z "$state" ]; then
    aws lambda-core create-runtime --name "$name" --description "$desc" --license-info MIT >/dev/null
  fi
  # Reuse a version whose image matches; otherwise create a new version name.
  local vname="$REMIX_VERSION" existing_uri
  existing_uri="$(aws lambda-core get-runtime-version --runtime-name "$name" --name "$vname" --query ImageUri --output text 2>/dev/null || true)"
  if [ -n "$existing_uri" ] && [ "$existing_uri" != "None" ] && [ "$existing_uri" != "$uri" ]; then
    vname="$REMIX_VERSION-${uri##*-}"
    existing_uri="$(aws lambda-core get-runtime-version --runtime-name "$name" --name "$vname" --query ImageUri --output text 2>/dev/null || true)"
  fi
  if [ -z "$existing_uri" ]; then
    aws lambda-core create-runtime-version --runtime-name "$name" --name "$vname" --image-uri "$uri" --release-notes "$notes" >/dev/null
  fi
  aws lambda-core wait runtime-version-active --runtime-name "$name" --name "$vname"
  for alias in latest "$MINOR"; do
    if aws lambda-core get-runtime-alias --runtime-name "$name" --name "$alias" >/dev/null 2>&1; then
      aws lambda-core update-runtime-alias --runtime-name "$name" --name "$alias" --runtime-version "$vname" >/dev/null
    else
      aws lambda-core create-runtime-alias --runtime-name "$name" --name "$alias" --runtime-version "$vname" >/dev/null
    fi
    aws lambda-core wait runtime-alias-active --runtime-name "$name" --name "$alias"
  done
  echo "$vname"
}

NODE_V="$(publish remix-node26 "Node.js 26 runtime with Remix $REMIX_VERSION preinstalled" "Remix $REMIX_VERSION, Node $NODE_VERSION" | tail -1)"
BUN_V="$(publish remix-bun "Bun runtime with Remix $REMIX_VERSION preinstalled" "Remix $REMIX_VERSION, Bun $BUN_VERSION" | tail -1)"

for pair in "remix-node26 $NODE_V" "remix-bun $BUN_V"; do
  set -- $pair
  aws lambda-core get-runtime --runtime-name "$1" > ".work/rt-$1.json"
  aws lambda-core get-runtime-version --runtime-name "$1" --name "$2" > ".work/rtv-$1.json"
  aws lambda-core get-runtime-alias --runtime-name "$1" --name latest > ".work/rta-$1.json"
done
node -e '
const fs=require("fs");const img=JSON.parse(fs.readFileSync("results/images.json"));
const out={region:"eu-central-1",remixVersion:img.remixVersion,bunVersion:img.bunVersion,runtimes:{}};
for (const [n,v] of [["remix-node26",process.argv[1]],["remix-bun",process.argv[2]]]) {
  const r=JSON.parse(fs.readFileSync(`.work/rt-${n}.json`)), rv=JSON.parse(fs.readFileSync(`.work/rtv-${n}.json`)), a=JSON.parse(fs.readFileSync(`.work/rta-${n}.json`));
  out.runtimes[n]={runtimeArn:r.Arn,runtimeState:r.State,version:v,versionState:rv.State,versionDetail:rv,aliasDetail:a,aliases:["latest",img.remixVersion.replace(/\.[^.]*$/,"")],image:img[n]};
}
fs.writeFileSync("results/runtimes.json",JSON.stringify(out,null,2)+"\n");' "$NODE_V" "$BUN_V"
cat results/runtimes.json
