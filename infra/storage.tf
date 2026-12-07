# Serverless Framework deployment bucket: every deploy's CloudFormation template + zip is
# kept here under a timestamp prefix -> this is what `serverless rollback` restores from.
resource "aws_s3_bucket" "deployments" {
  bucket        = "${local.name}-sls-deployments-${local.account_id}"
  force_destroy = !local.is_prod
}

# Frontend release archive: each build is stored under releases/<git-sha>/ for instant rollback.
resource "aws_s3_bucket" "artifacts" {
  bucket        = "${local.name}-artifacts-${local.account_id}"
  force_destroy = !local.is_prod
}

resource "aws_s3_bucket_lifecycle_configuration" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id
  rule {
    id     = "expire-old-releases"
    status = "Enabled"
    filter { prefix = "releases/" }
    expiration { days = 60 }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "deployments" {
  bucket = aws_s3_bucket.deployments.id
  rule {
    id     = "expire-noncurrent"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration { noncurrent_days = 30 }
  }
}

locals {
  private_buckets = {
    deployments = aws_s3_bucket.deployments.id
    artifacts   = aws_s3_bucket.artifacts.id
    frontend    = aws_s3_bucket.frontend.id
  }
}

resource "aws_s3_bucket_public_access_block" "all" {
  for_each                = local.private_buckets
  bucket                  = each.value
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "all" {
  for_each = local.private_buckets
  bucket   = each.value
  rule { object_ownership = "BucketOwnerEnforced" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "all" {
  for_each = local.private_buckets
  bucket   = each.value
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_versioning" "all" {
  for_each = local.private_buckets
  bucket   = each.value
  versioning_configuration { status = "Enabled" }
}

# Deny any non-TLS access to every bucket.
resource "aws_s3_bucket_policy" "tls_only" {
  for_each = { deployments = aws_s3_bucket.deployments, artifacts = aws_s3_bucket.artifacts }
  bucket   = each.value.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [each.value.arn, "${each.value.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}
