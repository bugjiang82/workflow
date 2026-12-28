ARG BASE_REGISTRY=public.ecr.aws/docker/library
FROM ${BASE_REGISTRY}/node:22-bookworm-slim AS base
ARG NPM_REGISTRY=https://registry.npmjs.org
ENV npm_config_registry=${NPM_REGISTRY} npm_config_update_notifier=false npm_config_fund=false npm_config_audit=false
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

FROM ${BASE_REGISTRY}/golang:1.25-alpine AS helper
WORKDIR /src
COPY apps/local-bridge ./
RUN CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w -H windowsgui" -o /LiuweiHelper.exe .

FROM base AS build
RUN npm ci --ignore-scripts -w @archflow/api -w @archflow/shared-types
COPY packages packages
COPY apps/api apps/api
RUN npm run generate -w @archflow/api && npm run build -w @archflow/api

FROM base AS prod
RUN npm ci --ignore-scripts --omit=dev -w @archflow/api

FROM ${BASE_REGISTRY}/node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /repo/apps/api
COPY --from=prod /repo/node_modules /repo/node_modules
COPY --from=build /repo/apps/api/dist ./dist
COPY apps/api/package.json ./
COPY apps/api/prisma/migrations ./prisma/migrations
COPY --from=helper /LiuweiHelper.exe ./helper/LiuweiHelper.exe
COPY scripts/acceptance.mjs /repo/scripts/acceptance.mjs
USER node
EXPOSE 4000
CMD ["sh", "-c", "node dist/migrate.js && node dist/seed.js && exec node dist/server.js"]
