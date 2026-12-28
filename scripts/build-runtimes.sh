#!/usr/bin/env bash
# Builds the remix-node26 and remix-bun runtime images without Docker (crane) and pushes them to ECR.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export PATH="$ROOT/.tools/bin:$PATH" AWS_REGION=eu-central-1 AWS_DEFAULT_REGION=eu-central-1
REGION="$AWS_REGION"
BUN_VERSION="$(cat .bun-version | tr -d '[:space:]')"
REMIX_VERSION="$(node -p "require('./deps/package.json').dependencies.remix.replace(/^[^0-9]*/,'')" 2>/dev/null || true)"
[ -n "$REMIX_VERSION" ] || REMIX_VERSION="$(node -p "require('./deps/node_modules/remix/package.json').version")"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
REGISTRY="$ACCOUNT.dkr.ecr.$REGION.amazonaws.com"
WORK="$ROOT/.work"; STAGE="$WORK/stage"; OUT="$ROOT/build"
mkdir -p "$WORK" "$OUT/bun" "$OUT/node" "$ROOT/results"
[ -d deps/node_modules ] || (cd deps && ../.tools/bin/bun install --frozen-lockfile)

# 1. Bun binary (cached). SHA-256 of bun-linux-x64.zip for the version in .bun-version, taken from the
# upstream SHASUMS256.txt of the release. Update it together with .bun-version.
BUN_SHA256="94559b3b528995a49452f9f2404cec74f2efd7d06e0a000a8cd214b02c3666eb"
[ "$BUN_VERSION" = "1.4.5" ] || { echo "update BUN_SHA256 for Bun $BUN_VERSION" >&2; exit 1; }
BUN_BIN="$WORK/bun-$BUN_VERSION/bun"
if [ ! -x "$BUN_BIN" ]; then
  mkdir -p "$WORK/bun-$BUN_VERSION"
  curl -fsSL -o "$WORK/bun-$BUN_VERSION/bun.zip" "https://github.com/oven-sh/bun/releases/download/bun-v$BUN_VERSION/bun-linux-x64.zip"
  echo "$BUN_SHA256  $WORK/bun-$BUN_VERSION/bun.zip" | sha256sum -c - || { rm -f "$WORK/bun-$BUN_VERSION/bun.zip"; echo "Bun checksum mismatch" >&2; exit 1; }
  unzip -oq "$WORK/bun-$BUN_VERSION/bun.zip" -d "$WORK/bun-$BUN_VERSION"
  mv "$WORK/bun-$BUN_VERSION/bun-linux-x64/bun" "$BUN_BIN"; chmod 755 "$BUN_BIN"
fi

# 2. Compile the Bun RIC
.tools/bin/bun build runtimes/bun/runtime.mts --target bun --outfile "$OUT/bun/runtime.js" >/dev/null

# 3. Layer trees
rm -rf "$STAGE"; mkdir -p "$STAGE/node/var" "$STAGE/bun/var/runtime" "$STAGE/bun/usr/local/bin"
cp -a deps/node_modules "$STAGE/node/var/node_modules"
cp -a deps/node_modules "$STAGE/bun/var/node_modules"
install -m 0755 "$BUN_BIN" "$STAGE/bun/usr/local/bin/bun"
install -m 0644 "$OUT/bun/runtime.js" "$STAGE/bun/var/runtime/runtime.js"
install -m 0755 runtimes/bun/bootstrap "$STAGE/bun/var/runtime/bootstrap"
for v in node bun; do
  # deterministic tar so the content hash is stable across runs
  tar --sort=name --mtime='2020-01-01 00:00:00Z' --owner=0 --group=0 --numeric-owner -C "$STAGE/$v" -cf "$OUT/$v-layer.tar" .
done
# the hash covers the added layer and the base image digest, so a moved base tag yields a new image tag
HASH_NODE="$( { cat "$OUT/node-layer.tar"; crane digest public.ecr.aws/lambda/nodejs:26; } | sha256sum | cut -c1-8)"
HASH_BUN="$( { cat "$OUT/bun-layer.tar"; crane digest public.ecr.aws/lambda/provided:al2023; } | sha256sum | cut -c1-8)"

# 4. ECR repos + policy
ensure_repo() {
  local repo="$1"
  if ! aws ecr describe-repositories --repository-names "$repo" >/dev/null 2>&1; then
    aws ecr create-repository --repository-name "$repo" >/dev/null
  fi
  aws ecr set-repository-policy --repository-name "$repo" --policy-text '{"Version":"2012-10-17","Statement":[{"Sid":"LambdaReadAccess","Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":["ecr:BatchGetImage","ecr:DescribeImages","ecr:GetDownloadUrlForLayer"]}]}' >/dev/null
}
ensure_repo remix-node26-runtime
ensure_repo remix-bun-runtime
aws ecr get-login-password | crane auth login --username AWS --password-stdin "$REGISTRY" >/dev/null

# 5. Build and push (docker v2 schema2 media types are inherited from the base images)
build_image() {
  local name="$1" base="$2" tag="$3" layer="$4"; shift 4
  local ref="$REGISTRY/$name-runtime:$tag"
  if ! crane manifest "$ref" >/dev/null 2>&1; then
    crane append --platform linux/amd64 -b "$base" -f "$layer" -t "$ref" >/dev/null
    if [ "$#" -gt 0 ]; then crane mutate "$@" "$ref" -t "$ref" >/dev/null; fi
  fi
  local digest; digest="$(crane digest "$ref")"
  echo "$name $ref@$digest"
}
NODE_TAG="$REMIX_VERSION-$HASH_NODE"; BUN_TAG="$REMIX_VERSION-$HASH_BUN"
NODE_LINE="$(build_image remix-node26 public.ecr.aws/lambda/nodejs:26 "$NODE_TAG" "$OUT/node-layer.tar" --env NODE_OPTIONS=--import=remix/node-tsx)"
BUN_LINE="$(build_image remix-bun public.ecr.aws/lambda/provided:al2023 "$BUN_TAG" "$OUT/bun-layer.tar")"

# 6. Sizes
sizes() { # ref layer.tar
  local ref="${1%@*}" tar="$2"
  local m; m="$(crane manifest "$ref")"
  echo "$m" | node -e '
    const m=JSON.parse(require("fs").readFileSync(0,"utf8"));
    const fs=require("fs");
    const total=m.layers.reduce((a,l)=>a+l.size,0);
    const added=m.layers[m.layers.length-1].size;
    console.log(JSON.stringify({mediaType:m.mediaType,layers:m.layers.length,compressedTotalBytes:total,compressedAddedLayerBytes:added,uncompressedAddedLayerBytes:fs.statSync(process.argv[1]).size}));' "$tar"
}
NODE_SIZES="$(sizes "${NODE_LINE#* }" "$OUT/node-layer.tar")"
BUN_SIZES="$(sizes "${BUN_LINE#* }" "$OUT/bun-layer.tar")"
node -e '
const [, nl, bl, ns, bs, rv, bv] = process.argv;
const mk=(l,s)=>{const full=l.split(" ")[1];const [uri,digest]=full.split("@");return {imageUri:uri,imageDigest:digest,...JSON.parse(s)}};
require("fs").writeFileSync("results/images.json", JSON.stringify({remixVersion:rv,bunVersion:bv,"remix-node26":mk(nl,ns),"remix-bun":mk(bl,bs)},null,2)+"\n");
' "$NODE_LINE" "$BUN_LINE" "$NODE_SIZES" "$BUN_SIZES" "$REMIX_VERSION" "$BUN_VERSION"
cat results/images.json
