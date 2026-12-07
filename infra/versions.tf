terraform {
  required_version = ">= 1.10.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Remote state in S3 with native S3 locking (no DynamoDB table needed, TF >= 1.10).
  # Values come from envs/<env>.s3.tfbackend:  terraform init -backend-config=envs/dev.s3.tfbackend
  backend "s3" {}
}
