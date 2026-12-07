environment = "prod"
aws_region  = "ap-south-1"
github_repo = "sachinpathak1024/Bitcot_Project"
# This repo issues immutable OIDC subjects (owner/repo IDs), see docs/05 and docs/07.
github_oidc_sub_prefix = "repo:sachinpathak1024@132332289/Bitcot_Project@1485007854"
alert_email            = "CHANGE_ME@example.com"

# The OIDC provider is account-wide: created by the dev stack if both live in one account.
create_github_oidc_provider = false

# Highly-available prod profile
single_nat_gateway         = false
enable_interface_endpoints = true
db_instance_class          = "db.t4g.medium"
db_multi_az                = true
db_read_replica_count      = 1
db_backup_retention_days   = 14
db_deletion_protection     = true
enable_rds_proxy           = true
ecs_cpu                    = 512
ecs_memory                 = 1024
ecs_min_tasks              = 2
ecs_max_tasks              = 10
ecs_spot_weight            = 1
enable_waf                 = true
log_retention_days         = 30

# Optional custom domain + ACM certificate (leave empty to use *.cloudfront.net)
domain_name     = ""
route53_zone_id = ""
