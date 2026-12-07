environment = "dev"
aws_region  = "ap-south-1"
github_repo = "sachinpathak1024/Bitcot_Project"
# This repo issues immutable OIDC subjects (owner/repo IDs), see docs/05 and docs/07.
github_oidc_sub_prefix = "repo:sachinpathak1024@132332289/Bitcot_Project@1485007854"
alert_email            = "CHANGE_ME@example.com"

# Cost-optimised dev profile
single_nat_gateway     = true
db_instance_class      = "db.t4g.micro"
db_multi_az            = false
db_read_replica_count  = 0
db_deletion_protection = false
enable_rds_proxy       = true
ecs_min_tasks          = 1
ecs_max_tasks          = 3
ecs_spot_weight        = 3
enable_waf             = false
log_retention_days     = 14

# Temporarily false: the AWS account is awaiting CloudFront verification by AWS Support.
# Flip to true (or delete this line) once verified, then re-run the pipeline.
enable_cloudfront = false
