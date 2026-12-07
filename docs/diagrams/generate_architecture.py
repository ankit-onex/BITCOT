"""Generates docs/diagrams/architecture.svg (run: python3 docs/diagrams/generate_architecture.py)."""
from pathlib import Path

W, H = 1600, 1010
C = dict(compute="#ED7100", net="#8C4FFF", db="#3B48CC", sec="#DD344C", mgmt="#E7157B",
         storage="#7AA116", cicd="#24292F", text="#16191F", muted="#545B64")
out = []
add = out.append

def box(x, y, w, h, title, sub="", color=C["compute"], fill="#FFFFFF"):
    add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="{fill}" stroke="{color}" stroke-width="2"/>')
    add(f'<rect x="{x}" y="{y}" width="8" height="{h}" rx="3" fill="{color}"/>')
    lines = sub.split("\n") if sub else []
    ty = y + h / 2 - (len(lines) * 8) + 5
    add(f'<text x="{x + w/2 + 4}" y="{ty}" text-anchor="middle" font-weight="700" font-size="14" fill="{C["text"]}">{title}</text>')
    for i, l in enumerate(lines):
        add(f'<text x="{x + w/2 + 4}" y="{ty + 17 + i*15}" text-anchor="middle" font-size="11.5" fill="{C["muted"]}">{l}</text>')

def group(x, y, w, h, label, color, dash="6 4", fill="none"):
    add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="{fill}" stroke="{color}" stroke-width="1.6" stroke-dasharray="{dash}"/>')
    add(f'<text x="{x + 12}" y="{y + 18}" font-size="12.5" font-weight="700" fill="{color}">{label}</text>')

def arrow(points, label="", color="#232F3E", dashed=False, lx=None, ly=None, both=False):
    d = "M " + " L ".join(f"{px} {py}" for px, py in points)
    da = ' stroke-dasharray="5 4"' if dashed else ""
    ms = ' marker-start="url(#arrS)"' if both else ""
    add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="1.8"{da} marker-end="url(#arr)"{ms}/>')
    if label:
        if lx is None:
            (x1, y1), (x2, y2) = points[0], points[1]
            lx, ly = (x1 + x2) / 2, (y1 + y2) / 2 - 6
        add(f'<text x="{lx}" y="{ly}" text-anchor="middle" font-size="11" fill="{color}" '
            f'style="paint-order:stroke" stroke="#fff" stroke-width="4">{label}</text>')

add(f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" '
    f'font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif">')
add('<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
    '<path d="M0 0 L10 5 L0 10 z" fill="#232F3E"/></marker>'
    '<marker id="arrS" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
    '<path d="M0 0 L10 5 L0 10 z" fill="#232F3E"/></marker></defs>')
add(f'<rect width="{W}" height="{H}" fill="#FAFAFA"/>')
add(f'<text x="30" y="36" font-size="22" font-weight="800" fill="{C["text"]}">Serverless GraphQL Platform on AWS — architecture</text>')
add(f'<text x="30" y="56" font-size="13" fill="{C["muted"]}">React (S3 + CloudFront) · API Gateway + Lambda (TypeScript) · private Apollo GraphQL on ECS Fargate · RDS PostgreSQL · CloudWatch · Secrets Manager · GitHub Actions (OIDC)</text>')

# ---- clients
box(30, 175, 160, 70, "Users", "browser / mobile", color=C["cicd"])

# ---- region + VPC
group(220, 72, 1355, 640, "AWS Region ap-south-1 (Mumbai)", "#232F3E", dash="0", fill="#FFFFFF")
group(500, 205, 820, 495, "VPC 10.20.0.0/16 — 2 Availability Zones", C["net"])
group(515, 232, 545, 335, "Private subnets (no public IPs)", "#2E7D32", dash="4 3", fill="#F3FAF3")
group(515, 580, 545, 108, "Isolated DB subnets", C["db"], dash="4 3", fill="#F2F4FD")

# edge services
box(245, 95, 215, 72, "Amazon CloudFront", "HTTPS (ACM / default cert)\ncache · security headers · WAF*", color=C["net"])
box(245, 250, 215, 62, "API Gateway — HTTP API", "POST /graphql · CORS · throttling", color=C["net"])
box(245, 335, 215, 62, "API Gateway — WebSocket", "subscribe / unsubscribe", color=C["net"])
box(530, 95, 200, 72, "S3 (private bucket)", "React build · versioned\nOAC-only access", color=C["storage"])

# private subnet contents
lx, ly = 530, 255
add(f'<rect x="{lx}" y="{ly}" width="225" height="300" rx="8" fill="#fff" stroke="{C["compute"]}" stroke-width="2"/>')
add(f'<rect x="{lx}" y="{ly}" width="8" height="300" rx="3" fill="{C["compute"]}"/>')
add(f'<text x="{lx+118}" y="{ly+24}" text-anchor="middle" font-weight="700" font-size="14">AWS Lambda (Node 22)</text>')
add(f'<text x="{lx+118}" y="{ly+40}" text-anchor="middle" font-size="11" fill="{C["muted"]}">arm64 · Serverless Framework · X-Ray</text>')
fns = [("graphqlGateway", "queries + mutations → Fargate"), ("wsConnect / wsDisconnect", "connection registry (RDS)"),
       ("wsMessage", "subscription topics (RDS)"), ("publisher", "fan-out via @connections"),
       ("migrate", "schema migrations (CI)")]
for i, (n, d) in enumerate(fns):
    yy = ly + 55 + i * 48
    add(f'<rect x="{lx+18}" y="{yy}" width="195" height="40" rx="6" fill="#FFF4E8" stroke="#F5B26B"/>')
    add(f'<text x="{lx+115}" y="{yy+17}" text-anchor="middle" font-size="12.5" font-weight="700">{n}</text>')
    add(f'<text x="{lx+115}" y="{yy+32}" text-anchor="middle" font-size="10.5" fill="{C["muted"]}">{d}</text>')

box(810, 255, 230, 62, "Internal ALB", "HTTP :80 · only Lambda SG allowed", color=C["net"])
box(810, 345, 230, 92, "ECS Fargate (Graviton)", "Apollo GraphQL server (private)\nauto scaling CPU / req-per-task\nFargate + Fargate Spot", color=C["compute"])
box(810, 470, 230, 62, "RDS Proxy", "connection pooling · TLS required", color=C["db"])
box(1085, 255, 215, 62, "NAT Gateway", "public subnet · egress only", color=C["net"])
box(535, 605, 230, 70, "RDS PostgreSQL 16", "primary (Multi-AZ in prod)\nencrypted · backups · force_ssl", color=C["db"])
box(810, 605, 230, 70, "Read replica(s)", "async replication\noptional · read scaling", color=C["db"])

# right column
rx = 1345
box(rx, 95, 210, 62, "Secrets Manager", "DB creds (auto-rotated)\ninternal API key", color=C["sec"])
box(rx, 175, 210, 55, "SSM Parameter Store", "TF → Serverless hand-over", color=C["mgmt"])
box(rx, 248, 210, 55, "Amazon ECR", "immutable tags · scan on push", color=C["compute"])
box(rx, 321, 210, 92, "Amazon CloudWatch", "Logs · Metrics · Alarms\nDashboard · Container Insights\nlog metric filters", color=C["mgmt"])
box(rx, 431, 210, 55, "Amazon SNS", "alarm e-mail notifications", color=C["mgmt"])
box(rx, 504, 210, 55, "AWS X-Ray", "Lambda tracing", color=C["mgmt"])
box(rx, 577, 210, 55, "IAM", "least-privilege roles + OIDC", color=C["sec"])
box(1085, 345, 215, 92, "Security groups", "Lambda → ALB :80\nALB → ECS :4000\napp → Proxy → RDS :5432", color=C["sec"])

# ---- arrows: request paths
arrow([(190, 195), (245, 140)], "HTTPS", lx=205, ly=158)
arrow([(460, 131), (530, 131)], "OAC (SigV4)", lx=495, ly=124)
arrow([(190, 215), (245, 280)], "GraphQL", lx=236, ly=240)
arrow([(190, 232), (245, 362)], "wss://", lx=205, ly=318, both=True)
arrow([(460, 281), (538, 300)])
arrow([(460, 366), (538, 410)])
arrow([(755, 303), (810, 288)])
add(f'<text x="783" y="322" font-size="10" text-anchor="middle" fill="#232F3E">internal</text>')
add(f'<text x="783" y="334" font-size="10" text-anchor="middle" fill="#232F3E">API key</text>')
arrow([(925, 317), (925, 345)])
arrow([(925, 437), (925, 470)])
arrow([(755, 530), (810, 512)])
add(f'<text x="783" y="548" font-size="10" text-anchor="middle" fill="#232F3E">pg / TLS</text>')
arrow([(830, 532), (830, 573), (725, 573), (725, 605)])
arrow([(765, 640), (810, 640)])
# ECS -> publisher (async invoke)
arrow([(810, 425), (775, 425), (775, 478), (757, 478)], "", color="#ED7100")
add(f'<text x="790" y="447" font-size="9.5" fill="#ED7100" text-anchor="middle">async</text>')
add(f'<text x="790" y="458" font-size="9.5" fill="#ED7100" text-anchor="middle">invoke</text>')
# publisher -> websocket
arrow([(538, 470), (480, 470), (480, 385), (462, 385)], "", color="#8C4FFF")
add(f'<text x="474" y="455" font-size="10.5" fill="#8C4FFF" text-anchor="end" style="paint-order:stroke" stroke="#fff" stroke-width="4">PostToConnection</text>')
# egress & management (dashed)
arrow([(1040, 286), (1085, 286)], "", dashed=True)
arrow([(1300, 275), (1345, 140)], "", dashed=True, color=C["sec"])
arrow([(1300, 290), (1345, 365)], "", dashed=True, color=C["mgmt"])
arrow([(1450, 413), (1450, 431)], "")
add(f'<text x="1192" y="236" font-size="10.5" fill="{C["muted"]}" text-anchor="middle">AWS APIs via NAT</text>')
add(f'<text x="1192" y="248" font-size="10.5" fill="{C["muted"]}" text-anchor="middle">(or VPC endpoints)</text>')

# ---- CI/CD lane
group(30, 735, 1545, 255, "CI/CD — GitHub Actions  ·  OIDC → short-lived STS credentials (no stored AWS keys)  ·  GitHub Environments (prod needs approval)", C["cicd"], dash="0", fill="#FFFFFF")
steps = [("1. CI (every PR)", "typecheck · unit tests\nintegration (compose)\nTrivy · Checkov · audit"),
         ("2. Terraform", "plan → apply\nVPC · RDS · ECS · IAM\nCloudFront · alarms"),
         ("3. Serverless deploy", "Lambda + API GW\nrecord prev timestamp\nCFN auto-rollback"),
         ("4. DB migrate", "invoke migrate Lambda\ninside VPC\nexpand / contract"),
         ("5. ECS release", "buildx arm64 → ECR (SHA)\nrender task def\nrolling + circuit breaker"),
         ("6. Smoke tests", "GraphQL via public API\nLambda → Fargate → RDS"),
         ("7. Frontend", "build with API URLs\nS3 sync (immutable cache)\nCloudFront invalidation"),
         ("↩ Auto-rollback", "on any failure:\nfrontend · ECS · Lambda\nto last known good")]
bw, gap, x0, y0 = 172, 22, 50, 775
for i, (t, s) in enumerate(steps):
    x = x0 + i * (bw + gap)
    col = C["sec"] if i == 7 else C["cicd"]
    box(x, y0, bw, 110, t, s, color=col, fill="#FFF5F6" if i == 7 else "#F6F8FA")
    if i < 7:
        arrow([(x + bw, y0 + 55), (x + bw + gap, y0 + 55)])
add(f'<text x="50" y="915" font-size="12" fill="{C["muted"]}">Triggers: PR → CI only · push to main → dev · tag v*.*.* → prod (manual approval) · workflow_dispatch → Rollback / Destroy workflows.  '
    f'Secrets: only SERVERLESS_ACCESS_KEY in GitHub; all runtime secrets live in AWS Secrets Manager.</text>')
add(f'<text x="50" y="937" font-size="12" fill="{C["muted"]}">Scaling: Lambda reserved + provisioned concurrency (Application Auto Scaling, prod) · ECS target tracking (CPU 60 %, 500 req/task) · RDS storage autoscaling + read replicas · RDS Proxy pooling.</text>')
add(f'<text x="50" y="959" font-size="12" fill="{C["muted"]}">* WAF and custom domain/ACM are switchable via Terraform variables (enabled in prod.tfvars).</text>')
add("</svg>")

Path(__file__).with_name("architecture.svg").write_text("\n".join(out), encoding="utf-8")
print("wrote architecture.svg")
