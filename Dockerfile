# ============================================================
# Stage 1: Build
# ============================================================
FROM node:22-slim AS builder

WORKDIR /app

# OpenSSL required by Prisma on slim images
RUN apt-get update && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

# Copy package files first for layer caching
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma/

# Install all dependencies (incl. devDependencies for tsc)
# postinstall runs "prisma generate" automatically (needs prisma.config.ts since v7).
# prisma.config.ts resolves env('DATABASE_URL') eagerly, so the CLI needs a value
# even though generate never connects. Inline (not ENV) so it stays build-only and
# no default leaks into the image — the real URL comes from the container env.
# Extra fetch retries: both stages install in parallel (BuildKit), which has hit
# network read timeouts against the registry on a slow uplink.
RUN DATABASE_URL="file:/tmp/prisma-build-placeholder.db" \
    npm ci --fetch-retries=5 --fetch-retry-maxtimeout=120000 --fetch-timeout=600000

# Copy source and static files
COPY src ./src/
COPY tsconfig.json tsconfig.client.json ./
COPY public ./public/

# Build server + client + copy EJS views
RUN npm run build

# ============================================================
# Stage 2: Production runtime
# ============================================================
FROM node:22-slim

WORKDIR /app

RUN apt-get update && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

# Create persistent data directory
RUN mkdir -p /data

# Install production dependencies only
# prisma.config.ts is also needed at runtime for "prisma migrate deploy"
COPY package.json package-lock.json prisma.config.ts LICENSE THIRD_PARTY_NOTICES.md ./
COPY prisma ./prisma/
# Same build-only DATABASE_URL placeholder as the builder stage (see comment there).
# Scripts stay enabled: better-sqlite3 needs its install script to fetch/build the binding.
RUN DATABASE_URL="file:/tmp/prisma-build-placeholder.db" \
    npm ci --omit=dev --fetch-retries=5 --fetch-retry-maxtimeout=120000 --fetch-timeout=600000

# Copy build artifacts from builder
COPY --from=builder /app/dist ./dist/
COPY --from=builder /app/public ./public/

# Copy entrypoint
COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:' + (process.env.PORT || 3002) + '/health').then(r => r.json()).then(d => { if (d.status !== 'ok') process.exit(1) }).catch(() => process.exit(1))"

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "dist/server.js"]
