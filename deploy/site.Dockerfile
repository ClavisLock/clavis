# The site and the app. Build from the root of the repository:
#   docker build -f deploy/site.Dockerfile -t clavis-site --build-arg NEXT_PUBLIC_API_URL=... --build-arg NEXT_PUBLIC_SITE_URL=... .
# These addresses are written into the pages and into the extension file, so a change needs a new build.
FROM node:24-bookworm-slim AS build
WORKDIR /app
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_GITHUB_URL
ARG NEXT_PUBLIC_X_URL
ARG NEXT_PUBLIC_NODES
ARG NEXT_PUBLIC_EXTENSION_URL
ENV CLAVIS_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/sdk/package.json packages/sdk/
COPY packages/mcp/package.json packages/mcp/
COPY action/package.json action/
COPY engine/package.json engine/
COPY extension/package.json extension/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY . .
RUN test -n "$NEXT_PUBLIC_API_URL" && test -n "$NEXT_PUBLIC_SITE_URL"
RUN CLAVIS_API_URL="$NEXT_PUBLIC_API_URL" CLAVIS_SITE_URL="$NEXT_PUBLIC_SITE_URL" npm run build && npm run build -w web

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/web/.next/standalone ./
COPY --from=build /app/web/.next/static web/.next/static
COPY --from=build /app/web/public web/public
USER node
EXPOSE 3000
CMD ["node", "web/server.js"]
