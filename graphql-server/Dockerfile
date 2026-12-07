# syntax=docker/dockerfile:1.7
# ---- build stage ----------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---- runtime stage --------------------------------------------------------
FROM node:22-alpine AS runtime
ENV NODE_ENV=production PORT=4000 DB_SSL_CA_PATH=/certs/rds-global-bundle.pem
WORKDIR /app
# The runtime only needs `node`. Remove package managers bundled in the base image
# (npm/npx/yarn/corepack): smaller attack surface, and Trivy flagged CVEs in npm's own deps.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
           /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
# RDS CA bundle for TLS verification when connecting directly to RDS (not needed via RDS Proxy).
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /certs/rds-global-bundle.pem
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Run as the unprivileged "node" user; filesystem can be mounted read-only in ECS.
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["node", "dist/index.js"]
