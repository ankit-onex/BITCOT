# Hand-over contract between Terraform (platform) and Serverless Framework / CI (application).
# Only identifiers & ARNs are stored here - never secret values.
locals {
  handover = {
    deployment_bucket           = aws_s3_bucket.deployments.id
    lambda_sg_id                = aws_security_group.lambda.id
    db_proxy_endpoint           = local.db_endpoint
    db_name                     = aws_db_instance.main.db_name
    db_secret_arn               = local.db_secret_arn
    internal_api_key_secret_arn = aws_secretsmanager_secret.internal_api_key.arn
    graphql_internal_url        = "http://${aws_lb.internal.dns_name}"
    frontend_url                = local.frontend_url
    alarm_topic_arn             = aws_sns_topic.alerts.arn
    frontend_bucket             = aws_s3_bucket.frontend.id
    cloudfront_distribution_id  = local.cloudfront_distribution_id
    artifacts_bucket            = aws_s3_bucket.artifacts.id
    ecr_repository_url          = aws_ecr_repository.graphql_server.repository_url
    ecs_cluster                 = aws_ecs_cluster.main.name
    ecs_service                 = aws_ecs_service.graphql_server.name
    ecs_task_family             = aws_ecs_task_definition.graphql_server.family
  }
}

resource "aws_ssm_parameter" "handover" {
  for_each = local.handover
  name     = "/${var.project}/${var.environment}/${each.key}"
  type     = "String"
  value    = each.value
}

resource "aws_ssm_parameter" "private_subnet_ids" {
  name  = "/${var.project}/${var.environment}/private_subnet_ids"
  type  = "StringList"
  value = join(",", aws_subnet.private[*].id)
}
