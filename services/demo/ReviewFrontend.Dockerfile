FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --include=dev --ignore-scripts --no-audit --no-fund
COPY prisma ./prisma
COPY services/demo/prisma-generate.config.ts ./services/demo/prisma-generate.config.ts
RUN node node_modules/prisma/build/index.js generate --config services/demo/prisma-generate.config.ts
COPY src ./src
COPY public ./public
COPY scripts/checkout-test-config.mjs scripts/checkout-test-schema.mjs ./scripts/
COPY next.config.ts postcss.config.mjs ./
COPY services/demo/block-database.mjs services/demo/review-build.mjs ./services/demo/
COPY services/demo/review-railway-policy.mjs services/demo/review-railway-server.mjs ./services/demo/
RUN node services/demo/review-build.mjs

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app /app
ENV NODE_ENV=production PORT=3000 COMMERCEHUB_PAYMENTS_ENABLED=false NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED=false
ENV NODE_OPTIONS=--import=./services/demo/block-database.mjs
USER node
# Separate reviewed hostname. Nginx exposes only /demo, its assets and enumerated /api/demo routes.
# Railway's proposed custom start uses the restricted review entrypoint on 0.0.0.0:8080.
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3000"]
