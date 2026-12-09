# syntax=docker/dockerfile:1
# Allergy School API. Build from the repository root:
#   docker build -f infra/server.Dockerfile -t allergy-school-api .
# Configuration comes only from the environment (see .env.example); no secret is baked into the image.
ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY web/package.json web/
# Optional: a TLS-inspecting proxy's CA as a build secret (--secret id=extra_ca,src=ca.pem). Not stored in the image.
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi && \
    npm ci --omit=dev --workspace server && npm cache clean --force

FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages/shared ./packages/shared
COPY server/package.json ./server/
COPY server/src ./server/src
COPY server/scripts/create-super-admin.js server/scripts/run-plan-maintenance.js ./server/scripts/
COPY server/scripts/lib ./server/scripts/lib
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:4000/api/v1/health || exit 1
CMD ["node", "server/src/server.js"]
