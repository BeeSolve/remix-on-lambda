#!/usr/bin/env bash
# Deletes everything the spike created in eu-central-1. NOT run automatically.
# Order: functions, runtime aliases, runtime versions, runtimes, ECR repos (all images), IAM role, S3 bucket (if any).
# Note: runtime names stay reserved for 7 days after delete-runtime (restore-runtime can recover them).
# The pre-existing cdk-hnb659fds-container-assets repository is not touched.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$ROOT/.tools/bin:$PATH" AWS_REGION=eu-central-1 AWS_DEFAULT_REGION=eu-central-1 AWS_PAGER=""
# Usage: bash scripts/cleanup.sh [--yes]
EXPECTED_ACCT=488952773846
ACCT="$(aws sts get-caller-identity --query Account --output text)"
if [ "$ACCT" != "$EXPECTED_ACCT" ]; then
  echo "refusing to run: caller account is $ACCT, expected $EXPECTED_ACCT" >&2; exit 1
fi
if [ "${1:-}" != "--yes" ]; then
  printf 'Delete all remix spike resources in account %s, eu-central-1? Type "delete" to continue: ' "$ACCT"
  read -r answer; [ "$answer" = "delete" ] || { echo "aborted"; exit 1; }
fi
# Capability check: a real read-only lambda-core call, exit status tested directly (no pipe).
if ! aws lambda-core list-runtimes --max-items 1 >/dev/null 2>&1; then
  echo "this AWS CLI has no working 'lambda-core' (need 2.44+) or the call failed; nothing was deleted" >&2; exit 1
fi
FAILED=0
# run: executes a command, counts failures. "not found" errors are tolerated so reruns stay quiet.
run() {
  local out
  if ! out="$("$@" 2>&1)"; then
    case "$out" in
      *ResourceNotFound*|*NotFoundException*|*RepositoryNotFoundException*|*NoSuchEntity*|*"does not exist"*|*NotFound*) ;;
      *) echo "FAILED: $* -> $out" >&2; FAILED=$((FAILED+1));;
    esac
  fi
}
ROLE=remix-spike-lambda-role
BUCKET="remix-spike-$ACCT-eu-central-1"

for fn in remix-cmr-node26 remix-cmr-bun remix-docker-node26 remix-zip-node26; do
  run aws lambda delete-function --function-name "$fn"
done

for rt in remix-node26 remix-bun; do
  for alias in $(aws lambda-core list-runtime-aliases --runtime-name "$rt" --query 'Items[].Name' --output text 2>/dev/null || true); do
    run aws lambda-core delete-runtime-alias --runtime-name "$rt" --name "$alias"
  done
  for v in $(aws lambda-core list-runtime-versions --runtime-name "$rt" --query 'Items[].Name' --output text 2>/dev/null || true); do
    run aws lambda-core delete-runtime-version --runtime-name "$rt" --name "$v"
  done
  run aws lambda-core delete-runtime --runtime-name "$rt"
done

# --force deletes every image in the repository, including stale tmp-* and old 3.5.0-* tags.
for repo in remix-node26-runtime remix-bun-runtime remix-docker-baseline; do
  run aws ecr delete-repository --repository-name "$repo" --force
done

run aws iam detach-role-policy --role-name "$ROLE" --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
run aws iam delete-role --role-name "$ROLE"

if aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  run aws s3 rb "s3://$BUCKET" --force
fi

for fn in remix-cmr-node26 remix-cmr-bun remix-docker-node26 remix-zip-node26; do
  run aws logs delete-log-group --log-group-name "/aws/lambda/$fn"
done
if [ "$FAILED" -gt 0 ]; then echo "cleanup finished with $FAILED failed command(s), see messages above" >&2; exit 1; fi
echo "cleanup finished"
