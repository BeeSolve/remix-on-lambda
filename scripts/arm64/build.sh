#!/usr/bin/env bash
# Builds the arm64 runtime images and baseline artifacts and pushes the images to ECR (crane + gtar, no Docker).
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$ROOT"
STAGE="$WORK/stage"; OUT="$WORK/out"; rm -rf "$STAGE" "$OUT"; mkdir -p "$STAGE" "$OUT"

# Bun linux-aarch64 binary, verified against the SHASUMS256.txt of the release.
BUN_ZIP="$WORK/bun-$BUN_VERSION-aarch64.zip"
if [ ! -f "$BUN_ZIP" ]; then
  base="https://github.com/oven-sh/bun/releases/download/bun-v$BUN_VERSION"
  curl -fsSL -o "$BUN_ZIP" "$base/bun-linux-aarch64.zip"
  want="$(curl -fsSL "$base/SHASUMS256.txt" | awk '/bun-linux-aarch64.zip$/ {print $1}')"
  [ -n "$want" ] && [ "$(shasum -a 256 "$BUN_ZIP" | cut -d' ' -f1)" = "$want" ] || { rm -f "$BUN_ZIP"; echo "Bun checksum mismatch" >&2; exit 1; }
fi
rm -rf "$WORK/bun-bin"; mkdir -p "$WORK/bun-bin"; unzip -oq "$BUN_ZIP" -d "$WORK/bun-bin"
BUN_BIN="$WORK/bun-bin/bun-linux-aarch64/bun"; chmod 755 "$BUN_BIN"

# Linux arm64 (glibc) node_modules from the unchanged lockfile
(cd deps && rm -rf node_modules && bun install --frozen-lockfile --os linux --cpu arm64 --libc glibc >/dev/null)
bun build runtimes/bun/runtime.mts --target bun --outfile "$OUT/runtime.js" >/dev/null

# Layer trees
mkdir -p "$STAGE/node-cmr/var" "$STAGE/bun-base/var/runtime" "$STAGE/bun-base/usr/local/bin" "$STAGE/bun-cmr/var"
cp -a deps/node_modules "$STAGE/node-cmr/var/node_modules"
install -m 0755 "$BUN_BIN" "$STAGE/bun-base/usr/local/bin/bun"
install -m 0644 "$OUT/runtime.js" "$STAGE/bun-base/var/runtime/runtime.js"
install -m 0755 runtimes/bun/bootstrap "$STAGE/bun-base/var/runtime/bootstrap"
cp -a "$STAGE/bun-base/." "$STAGE/bun-cmr/"; cp -a deps/node_modules "$STAGE/bun-cmr/var/node_modules"
# app layers for the container baselines
for v in node bun; do
  mkdir -p "$STAGE/app-$v/var/task"
  cp app/lambda.mjs app/package.json app/tsconfig.json "$STAGE/app-$v/var/task/"; cp -r app/src "$STAGE/app-$v/var/task/src"
  cp -a deps/node_modules "$STAGE/app-$v/var/task/node_modules"
done
tarit() { gtar --sort=name --mtime='2020-01-01 00:00:00Z' --owner=0 --group=0 --numeric-owner -C "$STAGE/$1" -cf "$OUT/$1.tar" .; }
for t in node-cmr bun-cmr bun-base app-node app-bun; do tarit "$t"; done

# zip baselines (managed nodejs26.x and provided.al2023 with Bun)
rm -rf "$STAGE/zip-node" "$STAGE/zip-bun"; mkdir -p "$STAGE/zip-node" "$STAGE/zip-bun"
cp app/lambda.mjs app/package.json app/tsconfig.json "$STAGE/zip-node/"; cp -r app/src "$STAGE/zip-node/src"; cp -a deps/node_modules "$STAGE/zip-node/node_modules"
cp -a "$STAGE/zip-node/." "$STAGE/zip-bun/"
install -m 0755 "$BUN_BIN" "$STAGE/zip-bun/bun"; install -m 0644 "$OUT/runtime.js" "$STAGE/zip-bun/runtime.js"
printf '#!/bin/sh\ncd "$LAMBDA_TASK_ROOT"\nexec "$LAMBDA_TASK_ROOT/bun" "$LAMBDA_TASK_ROOT/runtime.js"\n' > "$STAGE/zip-bun/bootstrap"; chmod 755 "$STAGE/zip-bun/bootstrap"
(cd "$STAGE/zip-node" && zip -qry "$OUT/zip-node.zip" .); (cd "$STAGE/zip-bun" && zip -qry "$OUT/zip-bun.zip" .)
mkdir -p "$STAGE/app-only" && cp app/lambda.mjs app/package.json app/tsconfig.json "$STAGE/app-only/" && cp -r app/src "$STAGE/app-only/src"
(cd "$STAGE/app-only" && zip -qry "$OUT/app.zip" .)

ensure_repo() {
  aws ecr describe-repositories --repository-names "$1" >/dev/null 2>&1 || aws ecr create-repository --repository-name "$1" >/dev/null
  aws ecr set-repository-policy --repository-name "$1" --policy-text '{"Version":"2012-10-17","Statement":[{"Sid":"LambdaReadAccess","Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":["ecr:BatchGetImage","ecr:DescribeImages","ecr:GetDownloadUrlForLayer"]}]}' >/dev/null
}
for r in remix-spike-arm-node26-runtime remix-spike-arm-bun-runtime remix-spike-arm-docker-node26 remix-spike-arm-docker-bun; do ensure_repo "$r"; done
aws ecr get-login-password | crane auth login --username AWS --password-stdin "$REGISTRY" >/dev/null

NODE_BASE=public.ecr.aws/lambda/nodejs:26; PROV_BASE=public.ecr.aws/lambda/provided:al2023
push() { # repo base layer.tar [crane mutate args...]
  local repo="$1" base="$2" layer="$3"; shift 3
  local hash; hash="$( { cat "$layer"; crane digest "$base"; } | shasum -a 256 | cut -c1-8)"
  local ref="$REGISTRY/$repo:$REMIX_VERSION-$hash"
  if ! crane manifest "$ref" >/dev/null 2>&1; then
    crane append --platform linux/arm64 -b "$base" -f "$layer" -t "$ref" >/dev/null
    [ "$#" -eq 0 ] || crane mutate "$@" "$ref" -t "$ref" >/dev/null
  fi
  echo "$REGISTRY/$repo@$(crane digest "$ref")"
}
NODE_CMR="$(push remix-spike-arm-node26-runtime "$NODE_BASE" "$OUT/node-cmr.tar" --env NODE_OPTIONS=--import=remix/node-tsx)"
BUN_CMR="$(push remix-spike-arm-bun-runtime "$PROV_BASE" "$OUT/bun-cmr.tar")"
DOCKER_NODE="$(push remix-spike-arm-docker-node26 "$NODE_BASE" "$OUT/app-node.tar" --env NODE_OPTIONS=--import=remix/node-tsx --cmd lambda.handler)"
DOCKER_BUN="$(push remix-spike-arm-docker-bun "$PROV_BASE" "$OUT/bun-base.tar" )"
# docker-bun needs the app layer too: append it on top of the bun base image
if ! crane config "$DOCKER_BUN" | grep -q '"/var/task' ; then :; fi
APP_BUN_REF="$REGISTRY/remix-spike-arm-docker-bun:$REMIX_VERSION-full-$(shasum -a 256 "$OUT/app-bun.tar" "$OUT/bun-base.tar" | shasum -a 256 | cut -c1-8)"
if ! crane manifest "$APP_BUN_REF" >/dev/null 2>&1; then
  crane append -b "$DOCKER_BUN" -f "$OUT/app-bun.tar" -t "$APP_BUN_REF" >/dev/null
  crane mutate --cmd src/lambda.handler "$APP_BUN_REF" -t "$APP_BUN_REF" >/dev/null
fi
DOCKER_BUN="$REGISTRY/remix-spike-arm-docker-bun@$(crane digest "$APP_BUN_REF")"

sizes() { crane manifest "${1%@*}:$(crane ls "${1%@*}" | grep -v '^sha' | head -1)" >/dev/null 2>&1 || true; crane manifest "$1" | node -e '
const m=JSON.parse(require("fs").readFileSync(0,"utf8"));
console.log(JSON.stringify({layers:m.layers.length,compressedTotalBytes:m.layers.reduce((a,l)=>a+l.size,0),compressedAddedLayerBytes:m.layers.at(-1).size}))'; }
node -e '
const fs=require("fs"); const [,nc,bc,dn,db,sn,sb,sa,rv,bv,...sizes]=process.argv;
const size=(p)=>fs.statSync(p).size; const s=JSON.parse(sizes.join(" ")||"{}");
fs.writeFileSync("results/arm64/images.json", JSON.stringify({architecture:"arm64",remixVersion:rv,bunVersion:bv,
 images:{nodeCmr:nc,bunCmr:bc,dockerNode:dn,dockerBun:db},
 zips:{zipNodeBytes:size(sn),zipBunBytes:size(sb),appOnlyBytes:size(sa)}},null,2)+"\n")' \
 "$NODE_CMR" "$BUN_CMR" "$DOCKER_NODE" "$DOCKER_BUN" "$OUT/zip-node.zip" "$OUT/zip-bun.zip" "$OUT/app.zip" "$REMIX_VERSION" "$BUN_VERSION"
cat results/arm64/images.json
