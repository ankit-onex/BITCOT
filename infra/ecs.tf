resource "aws_ecs_cluster" "main" {
  name = local.name
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

resource "aws_ecs_cluster_capacity_providers" "main" {
  cluster_name       = aws_ecs_cluster.main.name
  capacity_providers = ["FARGATE", "FARGATE_SPOT"]
}

resource "aws_cloudwatch_log_group" "graphql_server" {
  name              = "/ecs/${local.name}/graphql-server"
  retention_in_days = var.log_retention_days
}

# ---------------- IAM ----------------
data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
    condition {
      test     = "ArnLike"
      variable = "aws:SourceArn"
      values   = ["arn:aws:ecs:${var.aws_region}:${local.account_id}:*"]
    }
  }
}

# Execution role: used by the ECS agent (pull image, write logs, inject secrets at start).
resource "aws_iam_role" "ecs_execution" {
  name               = "${local.name}-ecs-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy_attachment" "ecs_execution" {
  role       = aws_iam_role.ecs_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "ecs_execution_secrets" {
  role = aws_iam_role.ecs_execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "secretsmanager:GetSecretValue"
      Resource = [aws_secretsmanager_secret.internal_api_key.arn, local.db_secret_arn]
    }]
  })
}

# Task role: used by the application code itself. Only what the app needs.
resource "aws_iam_role" "ecs_task" {
  name               = "${local.name}-ecs-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy" "ecs_task" {
  role = aws_iam_role.ecs_task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "PublishSubscriptionEvents"
        Effect   = "Allow"
        Action   = "lambda:InvokeFunction"
        Resource = local.publisher_arn
      },
      {
        Sid      = "ReadRotatingDbPassword"
        Effect   = "Allow"
        Action   = "secretsmanager:GetSecretValue"
        Resource = local.db_secret_arn
      }
    ]
  })
}

# ---------------- Task definition ----------------
# Terraform owns the task definition "template" (roles, env, secrets, sizing).
# CI/CD registers new revisions from the latest one with only the image changed
# (amazon-ecs-render-task-definition), which is why the service ignores task_definition.
resource "aws_ecs_task_definition" "graphql_server" {
  family                   = "${local.name}-graphql-server"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.ecs_cpu
  memory                   = var.ecs_memory
  execution_role_arn       = aws_iam_role.ecs_execution.arn
  task_role_arn            = aws_iam_role.ecs_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64" # Graviton: ~20% cheaper per vCPU
  }

  container_definitions = jsonencode([{
    name                   = "graphql-server"
    image                  = "${aws_ecr_repository.graphql_server.repository_url}:bootstrap"
    essential              = true
    readonlyRootFilesystem = true
    portMappings           = [{ containerPort = 4000, protocol = "tcp" }]
    environment = [
      { name = "NODE_ENV", value = "production" },
      { name = "PORT", value = "4000" },
      { name = "DB_HOST", value = local.db_endpoint },
      { name = "DB_NAME", value = aws_db_instance.main.db_name },
      { name = "DB_SSL", value = "true" },
      { name = "DB_SECRET_ARN", value = local.db_secret_arn },
      { name = "PUBLISHER_FUNCTION_NAME", value = "${local.lambda_service}-publisher" },
    ]
    # Injected by ECS from Secrets Manager at task start; never visible in the console or API.
    secrets = [
      { name = "INTERNAL_API_KEY", valueFrom = aws_secretsmanager_secret.internal_api_key.arn },
      { name = "DB_USER", valueFrom = "${local.db_secret_arn}:username::" },
    ]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.graphql_server.name
        awslogs-region        = var.aws_region
        awslogs-stream-prefix = "app"
      }
    }
    healthCheck = {
      command     = ["CMD-SHELL", "wget -qO- http://127.0.0.1:4000/health || exit 1"]
      interval    = 30
      timeout     = 5
      retries     = 3
      startPeriod = 20
    }
  }])
}

resource "aws_ecs_service" "graphql_server" {
  name                              = "graphql-server"
  cluster                           = aws_ecs_cluster.main.id
  task_definition                   = aws_ecs_task_definition.graphql_server.arn
  desired_count                     = var.ecs_min_tasks
  health_check_grace_period_seconds = 30
  propagate_tags                    = "SERVICE"
  enable_ecs_managed_tags           = true

  # Always 1 on-demand task, extra capacity split with Fargate Spot (up to 70% cheaper).
  capacity_provider_strategy {
    capacity_provider = "FARGATE"
    base              = 1
    weight            = 1
  }
  dynamic "capacity_provider_strategy" {
    for_each = var.ecs_spot_weight > 0 ? [1] : []
    content {
      capacity_provider = "FARGATE_SPOT"
      weight            = var.ecs_spot_weight
    }
  }

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.ecs.id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.graphql.arn
    container_name   = "graphql-server"
    container_port   = 4000
  }

  deployment_minimum_healthy_percent = 100 # rolling update with zero downtime
  deployment_maximum_percent         = 200

  # ROLLBACK #1: tasks that never become healthy -> ECS restores the previous revision.
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  # ROLLBACK #2: tasks are healthy but the app returns 5xx -> CloudWatch alarm triggers rollback.
  alarms {
    enable      = true
    rollback    = true
    alarm_names = [aws_cloudwatch_metric_alarm.alb_target_5xx.alarm_name]
  }

  lifecycle {
    ignore_changes = [task_definition, desired_count] # owned by CI/CD and auto scaling
  }

  depends_on = [aws_lb_listener.http]
}

# ---------------- Auto Scaling ----------------
resource "aws_appautoscaling_target" "ecs" {
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.main.name}/${aws_ecs_service.graphql_server.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = var.ecs_min_tasks
  max_capacity       = var.ecs_max_tasks
}

resource "aws_appautoscaling_policy" "ecs_cpu" {
  name               = "${local.name}-cpu-target"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.ecs.service_namespace
  resource_id        = aws_appautoscaling_target.ecs.resource_id
  scalable_dimension = aws_appautoscaling_target.ecs.scalable_dimension

  target_tracking_scaling_policy_configuration {
    target_value       = 60
    scale_in_cooldown  = 300
    scale_out_cooldown = 60
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}

resource "aws_appautoscaling_policy" "ecs_requests" {
  name               = "${local.name}-requests-target"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.ecs.service_namespace
  resource_id        = aws_appautoscaling_target.ecs.resource_id
  scalable_dimension = aws_appautoscaling_target.ecs.scalable_dimension

  target_tracking_scaling_policy_configuration {
    target_value       = 500 # requests per task per minute
    scale_in_cooldown  = 300
    scale_out_cooldown = 60
    predefined_metric_specification {
      predefined_metric_type = "ALBRequestCountPerTarget"
      resource_label         = "${aws_lb.internal.arn_suffix}/${aws_lb_target_group.graphql.arn_suffix}"
    }
  }
}
