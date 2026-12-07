# Security groups reference each other (not CIDRs), so access follows the workload:
#   Lambda --80--> internal ALB --4000--> ECS tasks
#   Lambda / ECS --5432--> RDS Proxy --5432--> RDS
resource "aws_security_group" "lambda" {
  name        = "${local.name}-lambda"
  description = "Lambda functions (egress only)"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-lambda" }
}

resource "aws_security_group" "alb" {
  name        = "${local.name}-internal-alb"
  description = "Internal ALB in front of the private GraphQL server"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-internal-alb" }
}

resource "aws_security_group" "ecs" {
  name        = "${local.name}-ecs"
  description = "GraphQL server tasks on Fargate"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-ecs" }
}

resource "aws_security_group" "rds_proxy" {
  name        = "${local.name}-rds-proxy"
  description = "RDS Proxy"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-rds-proxy" }
}

resource "aws_security_group" "rds" {
  name        = "${local.name}-rds"
  description = "PostgreSQL - reachable only from app tiers"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-rds" }
}

resource "aws_security_group" "endpoints" {
  name        = "${local.name}-vpc-endpoints"
  description = "Interface VPC endpoints"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-vpc-endpoints" }
}

# ---- egress (HTTPS for AWS APIs via NAT / endpoints; app ports inside the VPC)
resource "aws_vpc_security_group_egress_rule" "lambda_all" {
  security_group_id = aws_security_group.lambda.id
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
  description       = "AWS APIs (Secrets Manager, API GW management), ALB, RDS Proxy"
}

resource "aws_vpc_security_group_egress_rule" "ecs_all" {
  security_group_id = aws_security_group.ecs.id
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
  description       = "ECR, Secrets Manager, Lambda invoke, RDS Proxy"
}

resource "aws_vpc_security_group_egress_rule" "alb_to_ecs" {
  security_group_id            = aws_security_group.alb.id
  referenced_security_group_id = aws_security_group.ecs.id
  ip_protocol                  = "tcp"
  from_port                    = 4000
  to_port                      = 4000
}

resource "aws_vpc_security_group_egress_rule" "proxy_to_rds" {
  security_group_id            = aws_security_group.rds_proxy.id
  referenced_security_group_id = aws_security_group.rds.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

# ---- ingress
resource "aws_vpc_security_group_ingress_rule" "alb_from_lambda" {
  security_group_id            = aws_security_group.alb.id
  referenced_security_group_id = aws_security_group.lambda.id
  ip_protocol                  = "tcp"
  from_port                    = 80
  to_port                      = 80
  description                  = "Only the Lambda gateway can call the GraphQL server"
}

resource "aws_vpc_security_group_ingress_rule" "ecs_from_alb" {
  security_group_id            = aws_security_group.ecs.id
  referenced_security_group_id = aws_security_group.alb.id
  ip_protocol                  = "tcp"
  from_port                    = 4000
  to_port                      = 4000
}

resource "aws_vpc_security_group_ingress_rule" "proxy_from_app" {
  for_each                     = { lambda = aws_security_group.lambda.id, ecs = aws_security_group.ecs.id }
  security_group_id            = aws_security_group.rds_proxy.id
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "PostgreSQL from ${each.key}"
}

resource "aws_vpc_security_group_ingress_rule" "rds_from" {
  for_each                     = { proxy = aws_security_group.rds_proxy.id, lambda = aws_security_group.lambda.id, ecs = aws_security_group.ecs.id }
  security_group_id            = aws_security_group.rds.id
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "PostgreSQL from ${each.key}"
}

resource "aws_vpc_security_group_ingress_rule" "endpoints_https" {
  security_group_id = aws_security_group.endpoints.id
  cidr_ipv4         = var.vpc_cidr
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}
