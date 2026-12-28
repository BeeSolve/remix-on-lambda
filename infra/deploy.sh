#!/usr/bin/env bash
# Deploys the four sample-app variants to eu-central-1 (idempotent). Needs results/runtimes.json (FEAT-001).
# Node RIC splits the handler at the first dot, so src/lambda.ts.handler cannot resolve; app/lambda.mjs is a shim (handler lambda.handler).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export PATH="$ROOT/.tools/bin:$PATH" AWS_REGION=eu-central-1 AWS_DEFAULT_REGION=eu-central-1 AWS_PAGER=""
REGION=eu-central-1
ACCT="$(aws sts get-caller-identity --query Account --output text)"
REGISTRY="$ACCT.dkr.ecr.$REGION.amazonaws.com"
ROLE=remix-spike-lambda-role
ROLE_ARN="arn:aws:iam::$ACCT:role/$ROLE"
BUCKET="remix-spike-$ACCT-$REGION"
REPO=remix-docker-baseline
MEM=1024; TIMEOUT=30
OUT="$ROOT/.work/deploy"; mkdir -p "$OUT" results
NODE_RT_ARN="$(node -p "require('./results/runtimes.json').runtimes['remix-node26'].runtimeArn")"
BUN_RT_ARN="$(node -p "require('./results/runtimes.json').runtimes['remix-bun'].runtimeArn")"
ALIAS=latest

# ---- IAM role
if ! aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  aws iam create-role --role-name "$ROLE" --description "remix CMR spike" \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
  aws iam wait role-exists --role-name "$ROLE"
  sleep 15
fi
aws iam attach-role-policy --role-name "$ROLE" --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole

# ---- packages
rm -f "$OUT/app.zip" "$OUT/full.zip"
(cd app && zip -qry "$OUT/app.zip" lambda.mjs package.json tsconfig.json src)
(cd app && zip -qry "$OUT/full.zip" lambda.mjs package.json tsconfig.json src)
(cd deps && zip -qry "$OUT/full.zip" node_modules)
(cd "$OUT" && mkdir -p chk && rm -rf chk/* && unzip -q full.zip -d chk && find chk -type f -printf '%s\n' | awk '{s+=$1} END{print s+0}' > full.unzipped.bytes && rm -rf chk)
APP_ZIP_SIZE=$(stat -c %s "$OUT/app.zip"); FULL_ZIP_SIZE=$(stat -c %s "$OUT/full.zip")
FULL_UNZIPPED="$(cat "$OUT/full.unzipped.bytes")"  # sum of file sizes in bytes, not disk blocks
[ "$FULL_UNZIPPED" -lt 262144000 ] || { echo "unzipped size too large" >&2; exit 1; }

# ---- generic create-or-update helpers
exists() { aws lambda get-function-configuration --function-name "$1" >/dev/null 2>&1; }
wait_ready() {
  aws lambda wait function-active-v2 --function-name "$1"
  aws lambda wait function-updated-v2 --function-name "$1"
}
create_with_retry() { # args passed to create-function; retries while the role propagates
  local i out
  for i in 1 2 3 4 5 6; do
    if out=$(aws lambda create-function "$@" 2>&1); then return 0; fi
    case "$out" in *"cannot be assumed"*) sleep 10;; *) echo "$out" >&2; return 1;; esac
  done
  echo "$out" >&2; return 1
}

# ---- 1+2 CMR functions
deploy_cmr() { # name runtime-arn handler
  local name="$1" rt="$2" handler="$3"
  if exists "$name"; then
    aws lambda update-function-code --function-name "$name" --zip-file "fileb://$OUT/app.zip" >/dev/null
    wait_ready "$name"
    aws lambda update-function-configuration --function-name "$name" --handler "$handler" --memory-size $MEM --timeout $TIMEOUT \
      --runtime custom --runtime-config "RuntimeArn=$rt,RuntimeAlias=$ALIAS" >/dev/null
  else
    create_with_retry --function-name "$name" --runtime custom --runtime-config "RuntimeArn=$rt,RuntimeAlias=$ALIAS" \
      --handler "$handler" --role "$ROLE_ARN" --architectures x86_64 --memory-size $MEM --timeout $TIMEOUT \
      --zip-file "fileb://$OUT/app.zip" >/dev/null
  fi
  wait_ready "$name"
}
NODE_HANDLER="${NODE_CMR_HANDLER:-lambda.handler}"
deploy_cmr remix-cmr-node26 "$NODE_RT_ARN" "$NODE_HANDLER"
deploy_cmr remix-cmr-bun "$BUN_RT_ARN" "src/lambda.handler"

# ---- 3 container image baseline
aws ecr describe-repositories --repository-names "$REPO" >/dev/null 2>&1 || aws ecr create-repository --repository-name "$REPO" >/dev/null
POLICY='{"Version":"2012-10-17","Statement":[{"Sid":"LambdaReadAccess","Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":["ecr:BatchGetImage","ecr:DescribeImages","ecr:GetDownloadUrlForLayer"],"Condition":{"StringLike":{"aws:sourceArn":"arn:aws:lambda:eu-central-1:'"$ACCT"':function:*"}}}]}'
aws ecr set-repository-policy --repository-name "$REPO" --policy-text "$POLICY" >/dev/null
aws ecr get-login-password | crane auth login --username AWS --password-stdin "$REGISTRY" >/dev/null
STAGE="$OUT/layer"; rm -rf "$STAGE"; mkdir -p "$STAGE/var/task"
cp app/lambda.mjs app/package.json app/tsconfig.json "$STAGE/var/task/"; cp -r app/src "$STAGE/var/task/src"
cp -a deps/node_modules "$STAGE/var/task/node_modules"
(cd "$STAGE" && tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -cf "$OUT/layer.tar" var)
# the hash covers the added layer and the base image digest, so a moved nodejs:26 tag yields a new image tag
HASH="$( { cat "$OUT/layer.tar"; crane digest public.ecr.aws/lambda/nodejs:26; } | sha256sum | cut -c1-8)"
TAG="3.5.0-$HASH"; IMAGE="$REGISTRY/$REPO:$TAG"
if ! crane manifest "$IMAGE" >/dev/null 2>&1; then
  TMPTAG="$REGISTRY/$REPO:tmp-$HASH"
  crane append --platform linux/amd64 -b public.ecr.aws/lambda/nodejs:26 -f "$OUT/layer.tar" -t "$TMPTAG"
  crane mutate --env NODE_OPTIONS=--import=remix/node-tsx --cmd lambda.handler -t "$IMAGE" "$TMPTAG"
fi
DIGEST="$(crane digest "$IMAGE")"
IMAGE_DIGEST_URI="$REGISTRY/$REPO@$DIGEST"
if exists remix-docker-node26; then
  aws lambda update-function-code --function-name remix-docker-node26 --image-uri "$IMAGE_DIGEST_URI" >/dev/null
  wait_ready remix-docker-node26
  aws lambda update-function-configuration --function-name remix-docker-node26 --memory-size $MEM --timeout $TIMEOUT >/dev/null
else
  create_with_retry --function-name remix-docker-node26 --package-type Image --code "ImageUri=$IMAGE_DIGEST_URI" \
    --role "$ROLE_ARN" --architectures x86_64 --memory-size $MEM --timeout $TIMEOUT >/dev/null
fi
wait_ready remix-docker-node26

# ---- 4 managed runtime zip baseline
ZIP_ARGS=(--zip-file "fileb://$OUT/full.zip")
if [ "$FULL_ZIP_SIZE" -gt 50000000 ]; then
  if ! aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
    aws s3api create-bucket --bucket "$BUCKET" --region $REGION --create-bucket-configuration LocationConstraint=$REGION >/dev/null
  fi
  aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  KEY="remix-zip-node26/full-$(sha256sum "$OUT/full.zip" | cut -c1-12).zip"
  aws s3api head-object --bucket "$BUCKET" --key "$KEY" >/dev/null 2>&1 || aws s3 cp "$OUT/full.zip" "s3://$BUCKET/$KEY" --region $REGION --only-show-errors
  ZIP_SRC=(S3Bucket="$BUCKET",S3Key="$KEY")
fi
ZENV='Variables={NODE_OPTIONS=--import=remix/node-tsx}'
if exists remix-zip-node26; then
  if [ -n "${ZIP_SRC:-}" ]; then aws lambda update-function-code --function-name remix-zip-node26 --s3-bucket "$BUCKET" --s3-key "$KEY" >/dev/null
  else aws lambda update-function-code --function-name remix-zip-node26 "${ZIP_ARGS[@]}" >/dev/null; fi
  wait_ready remix-zip-node26
  aws lambda update-function-configuration --function-name remix-zip-node26 --handler lambda.handler --runtime nodejs26.x \
    --memory-size $MEM --timeout $TIMEOUT --environment "$ZENV" >/dev/null
else
  if [ -n "${ZIP_SRC:-}" ]; then SRC=(--code "${ZIP_SRC[0]}"); else SRC=("${ZIP_ARGS[@]}"); fi
  create_with_retry --function-name remix-zip-node26 --runtime nodejs26.x --handler lambda.handler --role "$ROLE_ARN" \
    --architectures x86_64 --memory-size $MEM --timeout $TIMEOUT --environment "$ZENV" "${SRC[@]}" >/dev/null
fi
wait_ready remix-zip-node26

# ---- record
node - "$ACCT" "$APP_ZIP_SIZE" "$FULL_ZIP_SIZE" "$FULL_UNZIPPED" "$IMAGE_DIGEST_URI" "$NODE_HANDLER" <<'EOF'
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const [acct, appZip, fullZip, fullUnz, imageUri, nodeHandler] = process.argv.slice(2);
const cfg = (n) => JSON.parse(execFileSync("aws", ["lambda", "get-function-configuration", "--function-name", n, "--output", "json"]));
const rt = JSON.parse(fs.readFileSync("results/runtimes.json", "utf8"));
const mk = (n, extra) => { const c = cfg(n); return { name: n, arn: c.FunctionArn, state: c.State, packageType: c.PackageType, runtime: c.Runtime, runtimeConfig: c.RuntimeConfig ?? null, handler: c.Handler ?? null, architectures: c.Architectures, memorySize: c.MemorySize, timeout: c.Timeout, codeSizeBytes: c.CodeSize, ...extra }; };
const out = {
  region: "eu-central-1", account: acct,
  functions: [
    mk("remix-cmr-node26", { runtimeArn: rt.runtimes["remix-node26"].runtimeArn, runtimeAlias: "latest", zipSizeBytes: +appZip, contents: "app user code only" }),
    mk("remix-cmr-bun", { runtimeArn: rt.runtimes["remix-bun"].runtimeArn, runtimeAlias: "latest", zipSizeBytes: +appZip, contents: "app user code only" }),
    mk("remix-docker-node26", { imageUri, contents: "public.ecr.aws/lambda/nodejs:26 + app + node_modules in /var/task" }),
    mk("remix-zip-node26", { zipSizeBytes: +fullZip, unzippedSizeBytes: +fullUnz, contents: "app + node_modules, managed nodejs26.x" }),
  ],
  nodeCmrHandler: nodeHandler,
};
fs.writeFileSync("results/deployment.json", JSON.stringify(out, null, 2) + "\n");
EOF
echo "deploy ok; see results/deployment.json"
