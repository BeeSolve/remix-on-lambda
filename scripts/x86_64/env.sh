# Shared settings for the x86_64 spike scripts (sourced). Works on macOS and Linux.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export AWS_PROFILE="${AWS_PROFILE:-kiro-sandbox}" AWS_REGION=eu-central-1 AWS_DEFAULT_REGION=eu-central-1 AWS_PAGER=""
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
[ -n "${KIRO_SANDBOX_ACCOUNT:-}" ] && [ "$ACCOUNT" = "$KIRO_SANDBOX_ACCOUNT" ] || { echo "set KIRO_SANDBOX_ACCOUNT to the sandbox account id; refusing to run against $ACCOUNT" >&2; exit 1; }
REGISTRY="$ACCOUNT.dkr.ecr.$AWS_REGION.amazonaws.com"
BUN_VERSION="$(tr -d '[:space:]' < "$ROOT/.bun-version")"
REMIX_VERSION="$(node -p "require('$ROOT/deps/package.json').dependencies.remix")"
ROLE=remix-spike-x86-role
BUCKET="remix-spike-x86-$ACCOUNT-$AWS_REGION"
NODE_RUNTIME=remix-spike-x86-node26
BUN_RUNTIME=remix-spike-x86-bun
WORK="$ROOT/.work/x86_64"; mkdir -p "$WORK" "$ROOT/results/x86_64"
