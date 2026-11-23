FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Secrets are runtime-only; the allowlisted build context excludes all local evidence and dotenv files.
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --include=dev --ignore-scripts --no-audit --no-fund
COPY prisma ./prisma
COPY services/demo/prisma-generate.config.ts ./services/demo/prisma-generate.config.ts
RUN node node_modules/prisma/build/index.js generate --config services/demo/prisma-generate.config.ts
COPY src ./src
COPY scripts/demo-service.ts scripts/checkout-test-config.mjs scripts/checkout-test-schema.mjs ./scripts/
ENV NODE_ENV=production PORT=3830 COMMERCEHUB_PAYMENTS_ENABLED=false NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED=false
USER node
# Railway: set DEMO_BIND_HOST=0.0.0.0 and PORT to the ingress target port.
# Default loopback binding remains suitable for the separate Nginx host topology.
CMD ["node", "--conditions=react-server", "--import", "tsx", "scripts/demo-service.ts"]
