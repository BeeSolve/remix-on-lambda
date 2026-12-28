#!/usr/bin/env bash
# Deploys the six x86_64 variants (idempotent). Needs images.json, runtimes.json and the zips from build.sh.
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$ROOT"
OUT="$WORK/out"; MEM="${MEM:-1024}"; TIMEOUT=30; ROLE_ARN="arn:aws:iam::$ACCOUNT:role/$ROLE"
img() { node -p "require('./results/x86_64/images.json').images.$1"; }
rt() { node -p "require('./results/x86_64/runtimes.json').$1"; }

if ! aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  aws iam create-role --role-name "$ROLE" --description "remix x86_64 spike" \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
  aws iam wait role-exists --role-name "$ROLE"; sleep 15
fi
aws iam attach-role-policy --role-name "$ROLE" --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole

if ! aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  aws s3api create-bucket --bucket "$BUCKET" --region "$AWS_REGION" --create-bucket-configuration LocationConstraint="$AWS_REGION" >/dev/null
fi
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
upload() { local key; key="$1/$(shasum -a 256 "$2" | cut -c1-12).zip"; aws s3api head-object --bucket "$BUCKET" --key "$key" >/dev/null 2>&1 || aws s3 cp "$2" "s3://$BUCKET/$key" --only-show-errors; echo "$key"; }

exists() { aws lambda get-function-configuration --function-name "$1" >/dev/null 2>&1; }
ready() { aws lambda wait function-active-v2 --function-name "$1"; aws lambda wait function-updated-v2 --function-name "$1"; }
create() { local i out; for i in 1 2 3 4 5 6; do if out=$(aws lambda create-function "$@" 2>&1); then return 0; fi
  case "$out" in *"cannot be assumed"*) sleep 10;; *) echo "$out" >&2; return 1;; esac; done; echo "$out" >&2; return 1; }
COMMON=(--role "$ROLE_ARN" --architectures x86_64 --memory-size "$MEM" --timeout "$TIMEOUT")

deploy_cmr() { # name runtime-arn handler
  local name="$1" arn="$2" handler="$3" key; key="$(upload app "$OUT/app.zip")"
  if exists "$name"; then
    aws lambda update-function-code --function-name "$name" --s3-bucket "$BUCKET" --s3-key "$key" >/dev/null; ready "$name"
    aws lambda update-function-configuration --function-name "$name" --handler "$handler" --memory-size "$MEM" --runtime custom --runtime-config "RuntimeArn=$arn,RuntimeAlias=latest" >/dev/null
  else
    create --function-name "$name" --runtime custom --runtime-config "RuntimeArn=$arn,RuntimeAlias=latest" --handler "$handler" "${COMMON[@]}" --code "S3Bucket=$BUCKET,S3Key=$key" >/dev/null
  fi; ready "$name"
}
deploy_image() { # name image-uri
  if exists "$1"; then aws lambda update-function-code --function-name "$1" --image-uri "$2" >/dev/null; ready "$1"
    aws lambda update-function-configuration --function-name "$1" --memory-size "$MEM" >/dev/null
  else create --function-name "$1" --package-type Image --code "ImageUri=$2" "${COMMON[@]}" >/dev/null; fi; ready "$1"
}
deploy_zip() { # name runtime handler zip [env]
  local name="$1" runtime="$2" handler="$3" key env; env="${5:-}"; [ -n "$env" ] || env="Variables={}"; key="$(upload "$name" "$4")"
  if exists "$name"; then aws lambda update-function-code --function-name "$name" --s3-bucket "$BUCKET" --s3-key "$key" >/dev/null; ready "$name"
    aws lambda update-function-configuration --function-name "$name" --handler "$handler" --runtime "$runtime" --memory-size "$MEM" --environment "$env" >/dev/null
  else create --function-name "$name" --runtime "$runtime" --handler "$handler" "${COMMON[@]}" --environment "$env" --code "S3Bucket=$BUCKET,S3Key=$key" >/dev/null; fi; ready "$name"
}
deploy_cmr x86-cmr-node26 "$(rt nodeRuntimeArn)" lambda.handler
deploy_cmr x86-cmr-bun "$(rt bunRuntimeArn)" src/lambda.handler
deploy_image x86-docker-node26 "$(img dockerNode)"
deploy_image x86-docker-bun "$(img dockerBun)"
deploy_zip x86-zip-node26 nodejs26.x lambda.handler "$OUT/zip-node.zip" 'Variables={NODE_OPTIONS=--import=remix/node-tsx}'
deploy_zip x86-zip-bun provided.al2023 src/lambda.handler "$OUT/zip-bun.zip"

for fn in x86-cmr-node26 x86-cmr-bun x86-docker-node26 x86-docker-bun x86-zip-node26 x86-zip-bun; do
  aws lambda get-function-configuration --function-name "$fn" --query '{n:FunctionName,a:Architectures[0],r:Runtime,p:PackageType,c:CodeSize,m:MemorySize}' --output json
done | node -e 'const t=require("fs").readFileSync(0,"utf8");require("fs").writeFileSync("results/x86_64/deployment.json",t)'
echo "deploy ok"
