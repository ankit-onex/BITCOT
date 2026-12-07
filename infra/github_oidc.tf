# GitHub Actions authenticates with short-lived OIDC tokens -> NO long-lived AWS keys in GitHub.
# Trust is pinned to this repository AND a GitHub Environment, so only workflows running in
# the protected "prod" environment (with required reviewers) can touch prod.
resource "aws_iam_openid_connect_provider" "github" {
  count          = var.create_github_oidc_provider ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_openid_connect_provider" "github" {
  count = var.create_github_oidc_provider ? 0 : 1
  url   = "https://token.actions.githubusercontent.com"
}

locals {
  # GitHub repos can use the legacy subject ("repo:owner/repo") or the immutable one
  # ("repo:owner@<owner_id>/repo@<repo_id>"). See `gh api repos/<r>/actions/oidc/customization/sub`.
  github_sub_prefix = var.github_oidc_sub_prefix != "" ? var.github_oidc_sub_prefix : "repo:${var.github_repo}"

  github_oidc_arn = var.create_github_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : data.aws_iam_openid_connect_provider.github[0].arn
}

data "aws_iam_policy_document" "github_trust" {
  for_each = {
    deploy  = ["${local.github_sub_prefix}:environment:${var.environment}"]
    tfplan  = ["${local.github_sub_prefix}:pull_request", "${local.github_sub_prefix}:environment:${var.environment}"]
    tfapply = ["${local.github_sub_prefix}:environment:${var.environment}"]
  }
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.github_oidc_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = each.value
    }
  }
}

# ---------------- 1. Application deploy role (least privilege) ----------------
resource "aws_iam_role" "github_deploy" {
  name                 = "${local.name}-github-deploy"
  assume_role_policy   = data.aws_iam_policy_document.github_trust["deploy"].json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "github_deploy" {
  statement {
    sid       = "EcrAuth"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  statement {
    sid = "EcrPush"
    actions = [
      "ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart",
      "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:DescribeImages",
      "ecr:DescribeImageScanFindings",
    ]
    resources = [aws_ecr_repository.graphql_server.arn]
  }
  statement {
    sid       = "EcsDeploy"
    actions   = ["ecs:DescribeTaskDefinition", "ecs:RegisterTaskDefinition", "ecs:ListTaskDefinitions"]
    resources = ["*"] # these ECS actions do not support resource-level permissions
  }
  statement {
    sid       = "EcsService"
    actions   = ["ecs:UpdateService", "ecs:DescribeServices"]
    resources = [aws_ecs_service.graphql_server.id]
  }
  statement {
    sid       = "PassEcsRoles"
    actions   = ["iam:PassRole"]
    resources = [aws_iam_role.ecs_execution.arn, aws_iam_role.ecs_task.arn]
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }
  statement {
    sid     = "FrontendAndArtifacts"
    actions = ["s3:ListBucket", "s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:GetBucketLocation"]
    resources = [
      aws_s3_bucket.frontend.arn, "${aws_s3_bucket.frontend.arn}/*",
      aws_s3_bucket.artifacts.arn, "${aws_s3_bucket.artifacts.arn}/*",
      aws_s3_bucket.deployments.arn, "${aws_s3_bucket.deployments.arn}/*",
    ]
  }
  dynamic "statement" {
    for_each = var.enable_cloudfront ? [1] : []
    content {
      sid       = "CloudFrontInvalidate"
      actions   = ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"]
      resources = [aws_cloudfront_distribution.frontend[0].arn]
    }
  }
  # --- Serverless Framework deploy / rollback of the backend stack
  statement {
    sid       = "ServerlessCloudFormation"
    actions   = ["cloudformation:*"]
    resources = ["arn:aws:cloudformation:${var.aws_region}:${local.account_id}:stack/${local.lambda_service}/*"]
  }
  statement {
    sid       = "CloudFormationRead"
    actions   = ["cloudformation:ValidateTemplate", "cloudformation:DescribeStacks", "cloudformation:ListStacks"]
    resources = ["*"]
  }
  statement {
    sid       = "ServerlessLambda"
    actions   = ["lambda:*"]
    resources = ["arn:aws:lambda:${var.aws_region}:${local.account_id}:function:${local.lambda_service}-*"]
  }
  statement {
    sid       = "ServerlessLambdaRead"
    actions   = ["lambda:GetAccountSettings", "lambda:ListFunctions", "lambda:CreateEventSourceMapping"]
    resources = ["*"]
  }
  statement {
    sid = "ServerlessIamRole"
    actions = [
      "iam:CreateRole", "iam:DeleteRole", "iam:GetRole", "iam:PutRolePolicy", "iam:DeleteRolePolicy",
      "iam:GetRolePolicy", "iam:AttachRolePolicy", "iam:DetachRolePolicy", "iam:TagRole", "iam:UntagRole",
      "iam:PassRole",
    ]
    resources = ["arn:aws:iam::${local.account_id}:role/${local.lambda_service}-*"]
  }
  statement {
    sid       = "ServerlessSupporting"
    actions   = ["apigateway:*", "logs:*", "application-autoscaling:*", "cloudwatch:PutMetricAlarm", "cloudwatch:DeleteAlarms", "cloudwatch:DescribeAlarms", "ec2:DescribeSecurityGroups", "ec2:DescribeSubnets", "ec2:DescribeVpcs", "xray:PutTraceSegments"]
    resources = ["*"]
  }
  statement {
    sid       = "ServerlessSqs"
    actions   = ["sqs:*"]
    resources = ["arn:aws:sqs:${var.aws_region}:${local.account_id}:${local.lambda_service}-*"]
  }
  statement {
    sid       = "ReadHandoverParams"
    actions   = ["ssm:GetParameter", "ssm:GetParameters"]
    resources = ["arn:aws:ssm:${var.aws_region}:${local.account_id}:parameter/${var.project}/${var.environment}/*"]
  }
}

resource "aws_iam_role_policy" "github_deploy" {
  role   = aws_iam_role.github_deploy.id
  policy = data.aws_iam_policy_document.github_deploy.json
}

# ---------------- 2. Terraform plan role (read-only, usable from pull requests) ----------------
resource "aws_iam_role" "github_tf_plan" {
  name               = "${local.name}-github-tf-plan"
  assume_role_policy = data.aws_iam_policy_document.github_trust["tfplan"].json
}

resource "aws_iam_role_policy_attachment" "github_tf_plan_ro" {
  role       = aws_iam_role.github_tf_plan.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

# Plan needs the state lock (write to the state bucket's .tflock object).
resource "aws_iam_role_policy" "github_tf_plan_state" {
  role = aws_iam_role.github_tf_plan.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
      Resource = "arn:aws:s3:::${var.project}-tfstate-${local.account_id}/*"
    }]
  })
}

# ---------------- 3. Terraform apply role ----------------
# Provisioning VPC/IAM/RDS genuinely needs broad rights. It is contained by:
#  - OIDC trust limited to this repo + GitHub Environment (required reviewers on prod)
#  - a permissions boundary that forbids touching the boundary itself and the state bucket's deletion
resource "aws_iam_role" "github_tf_apply" {
  name                 = "${local.name}-github-tf-apply"
  assume_role_policy   = data.aws_iam_policy_document.github_trust["tfapply"].json
  permissions_boundary = aws_iam_policy.tf_apply_boundary.arn
}

resource "aws_iam_role_policy_attachment" "github_tf_apply_admin" {
  role       = aws_iam_role.github_tf_apply.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

resource "aws_iam_policy" "tf_apply_boundary" {
  name = "${local.name}-tf-apply-boundary"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Sid = "AllowAll", Effect = "Allow", Action = "*", Resource = "*" },
      {
        Sid      = "DenyBoundaryTampering"
        Effect   = "Deny"
        Action   = ["iam:DeletePolicy", "iam:CreatePolicyVersion", "iam:DeletePolicyVersion", "iam:SetDefaultPolicyVersion", "iam:DeleteRolePermissionsBoundary"]
        Resource = "arn:aws:iam::${local.account_id}:policy/${local.name}-tf-apply-boundary"
      },
      {
        Sid      = "DenyStateBucketDeletion"
        Effect   = "Deny"
        Action   = ["s3:DeleteBucket", "s3:PutBucketPolicy", "s3:PutBucketVersioning"]
        Resource = "arn:aws:s3:::${var.project}-tfstate-${local.account_id}"
      },
      {
        Sid      = "DenyOrgAndBilling"
        Effect   = "Deny"
        Action   = ["organizations:*", "account:*", "aws-portal:*"]
        Resource = "*"
      }
    ]
  })
}
