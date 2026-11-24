# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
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
RUN --mount=type=cache,target=/pnpm/store pnpm install --frozen-lockfile --store-dir=/pnpm/store
COPY . .
RUN pnpm build

FROM node:24-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001 WEB_DIR=/app/apps/admin/dist MEDIA_DIR=/app/data/media
COPY --from=build /app /app
RUN mkdir -p /app/data/media && chown -R node:node /app/data
USER node
EXPOSE 3001
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "--import", "tsx", "apps/api/src/server.ts"]
