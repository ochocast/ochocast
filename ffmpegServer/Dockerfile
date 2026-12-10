# Build stage
FROM node:22-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./
COPY tsconfig.json ./

# Install dependencies
RUN npm ci

# Copy source code
COPY src/ ./src/

# Build TypeScript
RUN npm run build

# Runtime stage
FROM node:22-alpine

# Install FFmpeg and other runtime dependencies (font-dejavu: texts of rendered montages). The
# upgrade takes the Alpine security fixes published since the base image was built.
RUN apk upgrade --no-cache && apk add --no-cache ffmpeg font-dejavu

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install production dependencies only, then drop npm: the worker starts with node, and the npm
# bundled with the base image carries a vulnerable cross-spawn (CVE-2026-137199).
RUN npm ci --omit=dev && npm cache clean --force \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

# Copy built application from builder
COPY --from=builder /app/dist ./dist

# /tmp is RAM-backed on Scaleway sandbox v2. Use ephemeral disk instead.
RUN mkdir -p /work/transcoding && chown node:node /work/transcoding

# Environment variables
ENV NODE_ENV=production
ENV PORT=8080
ENV TRANSCODING_WORK_DIR=/work/transcoding
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Run the worker
CMD ["node", "dist/http-worker.js"]
