# The engine. Build from the root of the repository:
#   docker build -f deploy/engine.Dockerfile -t clavis-engine .
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/sdk/package.json packages/sdk/
COPY packages/mcp/package.json packages/mcp/
COPY action/package.json action/
COPY engine/package.json engine/
COPY extension/package.json extension/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund -w packages/core -w engine
COPY packages/core packages/core
COPY engine engine
RUN npm run build -w packages/core && npm prune --omit=dev -w packages/core -w engine

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production CLAVIS_DATA_DIR=/data
COPY --from=build /app /app
RUN mkdir -p /data
WORKDIR /app/engine
EXPOSE 8787
CMD ["node", "--max-old-space-size=700", "--import", "tsx", "src/main.ts"]
