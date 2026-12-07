# INTERNAL load balancer: no public IP, lives in private subnets, only the Lambda SG may connect.
resource "aws_lb" "internal" {
  name                       = "${local.name}-gql"
  internal                   = true
  load_balancer_type         = "application"
  subnets                    = aws_subnet.private[*].id
  security_groups            = [aws_security_group.alb.id]
  drop_invalid_header_fields = true
  enable_deletion_protection = local.is_prod
  idle_timeout               = 30
}

resource "aws_lb_target_group" "graphql" {
  name                 = "${local.name}-gql"
  port                 = 4000
  protocol             = "HTTP"
  target_type          = "ip" # required for Fargate awsvpc networking
  vpc_id               = aws_vpc.main.id
  deregistration_delay = 30 # drain in-flight requests before a task stops

  health_check {
    path                = "/health"
    matcher             = "200"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.internal.arn
  port              = 80
  protocol          = "HTTP" # traffic never leaves the VPC; see docs/04 for end-to-end TLS option
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.graphql.arn
  }
}
