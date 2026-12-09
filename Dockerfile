# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:24-bookworm-slim
# CI supplies a named context containing /web to reuse its tested frontend build.
# A normal docker build uses the web-build stage below, with no extra arguments.
ARG WEB_SOURCE=web-build

FROM ${NODE_IMAGE} AS manifests
WORKDIR /app
ENV TURBO_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@10.15.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/admin/package.json ./apps/admin/package.json
COPY packages/i18n/package.json ./packages/i18n/package.json
COPY packages/database/package.json ./packages/database/package.json
COPY packages/music-model/package.json ./packages/music-model/package.json
COPY packages/planning-model/package.json ./packages/planning-model/package.json
COPY packages/slides-model/package.json ./packages/slides-model/package.json

FROM manifests AS api-deps
COPY scripts/prepare-runtime.mjs ./scripts/
RUN --mount=type=cache,id=epsilon-api-pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter @church/api... --filter church-app-ecosystem --store-dir=/pnpm/store && node scripts/prepare-runtime.mjs /out --dependencies-only && pnpm --dir /out install --prod --frozen-lockfile --offline --ignore-scripts --store-dir=/pnpm/store

FROM api-deps AS api-build
COPY scripts/build-runtime.mjs ./scripts/
COPY apps/api/src ./apps/api/src
COPY packages ./packages
# Production node_modules is in the dependency layer, so a GHA layer-cache restore
# works even when BuildKit cache-mount contents are absent on a fresh runner.
RUN pnpm build:runtime && node scripts/prepare-runtime.mjs /out --assets-only

FROM manifests AS web-deps
RUN --mount=type=cache,id=epsilon-web-pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter @church/admin... --filter church-app-ecosystem --store-dir=/pnpm/store

FROM web-deps AS web-build
COPY tsconfig.base.json ./
COPY apps/admin ./apps/admin
COPY packages ./packages
RUN pnpm build:web && mkdir /web && cp -a apps/admin/dist/. /web/

FROM ${WEB_SOURCE} AS web

# Opt-in recovery image; database tools do not enlarge the application image.
FROM postgres:17-bookworm AS backup-tools
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 libatomic1 && rm -rf /var/lib/apt/lists/*
COPY --from=manifests /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=api-build /out/ ./
ENV NODE_ENV=production MEDIA_DIR=/media
USER 1000:1000
ENTRYPOINT ["node", "dist/backup-cli.js"]

FROM ${NODE_IMAGE} AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001 WEB_DIR=/app/apps/admin/dist MEDIA_DIR=/app/data/media
COPY --chmod=755 scripts/docker-entrypoint.sh /usr/local/bin/epsilon-entrypoint
COPY --from=api-build /out/ ./
COPY --from=web /web/ ./apps/admin/dist/
RUN mkdir -p /app/data/media && chown -R node:node /app/data
USER node
EXPOSE 3001
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["epsilon-entrypoint"]
CMD ["node", "dist/server.js"]
