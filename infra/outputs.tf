output "frontend_url" {
  value = local.frontend_url
}

output "frontend_bucket" {
  value = aws_s3_bucket.frontend.id
}

output "cloudfront_distribution_id" {
  value = local.cloudfront_distribution_id
}

output "artifacts_bucket" {
  value = aws_s3_bucket.artifacts.id
}

output "serverless_deployment_bucket" {
  value = aws_s3_bucket.deployments.id
}

output "ecr_repository_url" {
  value = aws_ecr_repository.graphql_server.repository_url
}

output "ecs_cluster" {
  value = aws_ecs_cluster.main.name
}

output "ecs_service" {
  value = aws_ecs_service.graphql_server.name
}

output "ecs_task_family" {
  value = aws_ecs_task_definition.graphql_server.family
}

output "internal_alb_dns" {
  value = aws_lb.internal.dns_name
}

output "db_endpoint" {
  description = "RDS Proxy endpoint (or instance address when the proxy is disabled)"
  value       = local.db_endpoint
}

output "db_secret_arn" {
  value = local.db_secret_arn
}

output "github_deploy_role_arn" {
  value = aws_iam_role.github_deploy.arn
}

output "github_tf_plan_role_arn" {
  value = aws_iam_role.github_tf_plan.arn
}

output "github_tf_apply_role_arn" {
  value = aws_iam_role.github_tf_apply.arn
}

output "alerts_topic_arn" {
  value = aws_sns_topic.alerts.arn
}
