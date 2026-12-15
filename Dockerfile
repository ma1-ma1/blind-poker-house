# Stage 1: install everything, build all packages, drop dev dependencies.
# --ignore-scripts: better-sqlite3 ships ready binaries, but npm ci does not see its
# gypfile:false and tries to rebuild it with node-gyp, and the slim image has no compiler.
FROM node:22-slim AS build
WORKDIR /app
COPY . .
RUN npm ci --ignore-scripts && npm run build && npm prune --omit=dev --ignore-scripts

# Stage 2: runtime image. /app/data is the service's volume on Railway: the SQLite database lives there.
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app .
RUN mkdir -p /app/data
ENV BPH_DB_PATH=/app/data/bph.db
CMD ["node", "packages/server/dist/index.js"]
