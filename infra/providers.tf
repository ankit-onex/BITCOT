provider "aws" {
  region = var.aws_region

  default_tags {
    tags = local.tags
  }
}

# CloudFront certificates and WAF for CloudFront must live in us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = local.tags
  }
}

data "aws_caller_identity" "current" {}
data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  name       = "${var.project}-${var.environment}"
  account_id = data.aws_caller_identity.current.account_id
  azs        = slice(data.aws_availability_zones.available.names, 0, var.az_count)
  is_prod    = var.environment == "prod"

  # Lambda function names are deterministic: <service>-<stage>-<function> (Serverless Framework).
  lambda_service   = "${var.project}-backend-${var.environment}"
  lambda_functions = ["graphqlGateway", "wsConnect", "wsDisconnect", "wsMessage", "publisher", "migrate"]
  publisher_arn    = "arn:aws:lambda:${var.aws_region}:${local.account_id}:function:${local.lambda_service}-publisher"

  tags = {
    Project     = var.project
    Environment = var.environment
    ManagedBy   = "terraform"
    Repository  = var.github_repo
  }
}
