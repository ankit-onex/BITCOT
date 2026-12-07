variable "project" {
  description = "Short project name, used as a prefix for every resource."
  type        = string
  default     = "gqlapp"
}

variable "environment" {
  description = "Deployment environment (dev | staging | prod)."
  type        = string
  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "environment must be dev, staging or prod."
  }
}

variable "aws_region" {
  type    = string
  default = "ap-south-1"
}

variable "github_oidc_sub_prefix" {
  description = "OIDC subject prefix when the repo uses GitHub's immutable subject claims, e.g. repo:owner@123/repo@456. Empty = legacy repo:<github_repo>."
  type        = string
  default     = ""
}

variable "github_repo" {
  description = "GitHub repository allowed to assume the CI/CD roles, e.g. my-org/graphql-serverless."
  type        = string
}

variable "create_github_oidc_provider" {
  description = "Only one GitHub OIDC provider can exist per account: create it in the first environment, reuse it in the others."
  type        = bool
  default     = true
}

variable "alert_email" {
  description = "E-mail subscribed to the CloudWatch alarm SNS topic (must confirm the subscription)."
  type        = string
}

# ---------------- Network ----------------
variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

variable "az_count" {
  type    = number
  default = 2
}

variable "single_nat_gateway" {
  description = "true = one shared NAT (cheap, dev). false = one NAT per AZ (HA, prod)."
  type        = bool
  default     = true
}

variable "enable_interface_endpoints" {
  description = "Private VPC endpoints for Secrets Manager, ECR, Logs, Lambda (removes NAT dependency; ~USD 7/endpoint/AZ/month)."
  type        = bool
  default     = false
}

# ---------------- Database ----------------
variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "db_engine_version" {
  type    = string
  default = "16"
}

variable "db_allocated_storage" {
  type    = number
  default = 20
}

variable "db_max_allocated_storage" {
  description = "Upper bound for RDS storage autoscaling (GiB)."
  type        = number
  default     = 100
}

variable "db_multi_az" {
  type    = bool
  default = false
}

variable "db_read_replica_count" {
  description = "Number of read replicas (scale reads horizontally)."
  type        = number
  default     = 0
}

variable "db_backup_retention_days" {
  type    = number
  default = 7
}

variable "db_deletion_protection" {
  type    = bool
  default = false
}

variable "enable_rds_proxy" {
  description = "RDS Proxy pools Lambda connections (strongly recommended with Lambda)."
  type        = bool
  default     = true
}

# ---------------- ECS ----------------
variable "ecs_cpu" {
  type    = number
  default = 256
}

variable "ecs_memory" {
  type    = number
  default = 512
}

variable "ecs_min_tasks" {
  type    = number
  default = 1
}

variable "ecs_max_tasks" {
  type    = number
  default = 4
}

variable "ecs_spot_weight" {
  description = "Weight of FARGATE_SPOT vs FARGATE (base 1 task always on-demand). 0 disables Spot."
  type        = number
  default     = 1
}

# ---------------- Frontend ----------------
variable "enable_cloudfront" {
  description = "Create the CloudFront distribution. Brand-new AWS accounts may need AWS Support verification before CloudFront can be used; set false until then (frontend bucket and everything else still deploy)."
  type        = bool
  default     = true
}

variable "frontend_url_without_cloudfront" {
  description = "Origin allowed by API CORS while CloudFront is disabled (e.g. the local Vite dev server pointing at the AWS API)."
  type        = string
  default     = "http://localhost:5173"
}

variable "domain_name" {
  description = "Optional custom domain for the frontend (e.g. app.example.com). Empty = *.cloudfront.net certificate."
  type        = string
  default     = ""
}

variable "route53_zone_id" {
  description = "Route 53 hosted zone for domain_name (DNS validation of the ACM certificate + alias record)."
  type        = string
  default     = ""
}

variable "cloudfront_price_class" {
  description = "PriceClass_200 includes India edge locations (users near ap-south-1)."
  type        = string
  default     = "PriceClass_200"
}

variable "enable_waf" {
  description = "Attach AWS WAF (managed common rules + rate limiting) to CloudFront."
  type        = bool
  default     = false
}

variable "log_retention_days" {
  type    = number
  default = 14
}
