# syntax=docker/dockerfile:1
# Allergy School web app (PWA) behind nginx, which also proxies /api to the API.
#   docker build -f infra/web.Dockerfile --build-arg STORAGE_PUBLIC_ORIGIN=https://files.example.org -t allergy-school-web .
#   docker run -e API_UPSTREAM=http://api:4000 -p 8080:8080 allergy-school-web
ARG NODE_IMAGE=node:22-alpine
ARG NGINX_IMAGE=nginx:1.29-alpine

FROM ${NODE_IMAGE} AS build
# The object-storage origin the browser uploads to and downloads from (added to the CSP).
ARG STORAGE_PUBLIC_ORIGIN=""
ENV STORAGE_PUBLIC_ORIGIN=${STORAGE_PUBLIC_ORIGIN}
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY web/package.json web/
# Optional: a TLS-inspecting proxy's CA as a build secret (--secret id=extra_ca,src=ca.pem). Not stored in the image.
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi && \
    npm ci --workspace web --include-workspace-root
COPY packages/shared ./packages/shared
COPY web ./web
RUN npm run build -w web && node web/scripts/nginx-conf.mjs > /tmp/default.conf.template

FROM ${NGINX_IMAGE}
COPY --from=build /tmp/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/web/dist /usr/share/nginx/html
ENV API_UPSTREAM=http://api:4000
# nginx master runs as root to bind and render the template; worker processes run as the nginx user.
EXPOSE 8080
