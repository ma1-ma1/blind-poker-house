# Stage 1: install everything, build all packages, drop dev dependencies
FROM node:22-slim AS build
WORKDIR /app
COPY . .
RUN npm ci && npm run build && npm prune --omit=dev

# Stage 2: runtime image
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app .
CMD ["node", "packages/server/dist/index.js"]
