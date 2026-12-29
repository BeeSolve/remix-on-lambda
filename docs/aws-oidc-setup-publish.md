# AWS OIDC trust setup for publishing the runtimes

One-time setup so the `publish-runtimes.yml` workflow can publish the public `remix-node` and `remix-bun`
customer-managed runtimes to the artifacts account without long-lived credentials. It uses the same
account as `@beesolve/lambda-bun-runtime` (profile `customer-managed-runtimes-prod`).

The role can create and update two runtimes (`remix-node`, `remix-bun`) and their ECR repositories in five
regions, and create, invoke and delete short-lived smoke test functions. It cannot touch anything else.

Regions: `eu-north-1`, `eu-central-1`, `eu-west-1`, `us-east-1`, `us-west-2`.

## Prerequisites

- AWS CLI with the `lambda-core` commands and admin access to the artifacts account
- GitHub CLI (`gh`) authenticated to the repository
- No SCP in the account or organization that blocks `lambda:PutResourcePolicy` with `Principal: "*"`

```bash
export AWS_PROFILE=customer-managed-runtimes-prod
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
REGIONS='["eu-north-1", "eu-central-1", "eu-west-1", "us-east-1", "us-west-2"]'
```

## Step 1 - OIDC provider

The account already has one if `lambda-bun-runtime` is set up. Check first, create only if missing:

```bash
aws iam list-open-id-connect-providers
aws iam create-open-id-connect-provider \
  --url https://token.actions.githubusercontent.com \
  --client-id-list sts.amazonaws.com \
  --thumbprint-list 6938fd4d98bab03faadb97b34396831e3780aea1
```

## Step 2 - Smoke test execution role

The smoke test creates a function that needs an execution role. Functions only write logs.

```bash
aws iam create-role --role-name RemixSmokeRole \
  --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
aws iam attach-role-policy --role-name RemixSmokeRole \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
```

## Step 3 - Trust policy

Only workflows running on `main` of this repository can assume the publish role.

New repositories use GitHub's immutable subject claim, which contains the owner and repository IDs
(`repo:BeeSolve@<owner id>/remix-on-lambda@<repository id>:ref:refs/heads/main`). A trust policy with the plain
`repo:BeeSolve/remix-on-lambda` form is rejected with "Not authorized to perform sts:AssumeRoleWithWebIdentity".
Read the prefix from the repository, and match it exactly. It also keeps a renamed or re-created repository from
matching the role.

```bash
SUB_PREFIX=$(gh api repos/BeeSolve/remix-on-lambda/actions/oidc/customization/sub --jq .sub_claim_prefix)

cat > trust.json <<EOT
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::${ACCOUNT_ID}:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": "${SUB_PREFIX}:ref:refs/heads/main"
        }
      }
    }
  ]
}
EOT
```

## Step 4 - Permissions policy

```bash
cat > publish-policy.json <<EOT
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "EcrLogin",
      "Effect": "Allow",
      "Action": ["ecr:GetAuthorizationToken"],
      "Resource": "*"
    },
    {
      "Sid": "PushRuntimeImages",
      "Effect": "Allow",
      "Action": [
        "ecr:CreateRepository",
        "ecr:DescribeRepositories",
        "ecr:SetRepositoryPolicy",
        "ecr:DescribeImages",
        "ecr:BatchGetImage",
        "ecr:GetDownloadUrlForLayer",
        "ecr:BatchCheckLayerAvailability",
        "ecr:InitiateLayerUpload",
        "ecr:UploadLayerPart",
        "ecr:CompleteLayerUpload",
        "ecr:PutImage"
      ],
      "Resource": ["arn:aws:ecr:*:${ACCOUNT_ID}:repository/remix-node", "arn:aws:ecr:*:${ACCOUNT_ID}:repository/remix-bun"],
      "Condition": { "StringEquals": { "aws:RequestedRegion": ${REGIONS} } }
    },
    {
      "Sid": "PublishRuntimes",
      "Effect": "Allow",
      "Action": [
        "lambda:CreateRuntime",
        "lambda:GetRuntime",
        "lambda:CreateRuntimeVersion",
        "lambda:GetRuntimeVersion",
        "lambda:CreateRuntimeAlias",
        "lambda:UpdateRuntimeAlias",
        "lambda:GetRuntimeAlias",
        "lambda:AssociateRuntimeAlias",
        "lambda:PutResourcePolicy",
        "lambda:GetResourcePolicy"
      ],
      "Resource": [
        "arn:aws:lambda:*:${ACCOUNT_ID}:runtime/remix-node",
        "arn:aws:lambda:*:${ACCOUNT_ID}:runtime/remix-node/*",
        "arn:aws:lambda:*:${ACCOUNT_ID}:runtime/remix-bun",
        "arn:aws:lambda:*:${ACCOUNT_ID}:runtime/remix-bun/*"
      ],
      "Condition": { "StringEquals": { "aws:RequestedRegion": ${REGIONS} } }
    },
    {
      "Sid": "SmokeTestFunctions",
      "Effect": "Allow",
      "Action": [
        "lambda:CreateFunction",
        "lambda:GetFunction",
        "lambda:GetFunctionConfiguration",
        "lambda:InvokeFunction",
        "lambda:DeleteFunction"
      ],
      "Resource": "arn:aws:lambda:*:${ACCOUNT_ID}:function:remix-smoke-*",
      "Condition": { "StringEquals": { "aws:RequestedRegion": ${REGIONS} } }
    },
    {
      "Sid": "PassSmokeRole",
      "Effect": "Allow",
      "Action": "iam:PassRole",
      "Resource": "arn:aws:iam::${ACCOUNT_ID}:role/RemixSmokeRole",
      "Condition": { "StringEquals": { "iam:PassedToService": "lambda.amazonaws.com" } }
    }
  ]
}
EOT
```

> The runtime actions come from the Lambda documentation on customer-managed runtimes. The exact IAM
> resource types were not verified against the IAM reference. If the first run fails with `AccessDenied`,
> read the denied action and resource from the error message and adjust this policy. Do not widen it to
> `lambda:*` on `*`.

## Step 5 - Create the role and store its ARN

```bash
aws iam create-role --role-name GhActionsRemixPublish --assume-role-policy-document file://trust.json
aws iam put-role-policy --role-name GhActionsRemixPublish --policy-name PublishRuntimes \
  --policy-document file://publish-policy.json

ROLE_ARN=$(aws iam get-role --role-name GhActionsRemixPublish --query Role.Arn --output text)
gh secret set AWS_PUBLISH_ROLE_ARN --repo BeeSolve/remix-on-lambda --body "$ROLE_ARN"
```

## What the workflow does with this role

1. Per runtime and region: builds the image, pushes it to the private ECR repository `remix-node` or
   `remix-bun`, creates the runtime version and points the `candidate` alias at it.
2. Runs the smoke test against `candidate`: a temporary function reports its engine version and imports `remix/router`.
3. Moves the `<x.y.z>`, `<x.y>`, `<x>` and `latest` aliases to the version, never to an older one, and makes the runtime public.
4. Opens a pull request that updates `src/artifacts.json` when the runtime ARNs or the default alias changed.

Runtime versions are never deleted, because functions reference them. Reruns are safe.
