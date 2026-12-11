# Stage 1: Build stage
FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS builder

WORKDIR /usr/src/app

# Copy package files
COPY package*.json ./

# Install all dependencies (including devDependencies)
RUN npm ci

# Copy source code
COPY . .

# Build the project
RUN npm run build

# Stage 2: Production stage
FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e

ENV NODE_ENV=production

WORKDIR /usr/src/app

# Copy package files
COPY package*.json ./

# Install only production dependencies
RUN npm ci --only=production

# The npm bundled with Node 20 carries vulnerable copies of tar and cross-spawn. Replace it;
# npm must stay, the start command below runs the migrations through it.
RUN npm install -g npm@11.21.3 && npm cache clean --force

# Copy built assets from builder stage
COPY --from=builder /usr/src/app/dist ./dist

# Run as the image's unprivileged "node" user (uid 1000). It listens on PORT (8080 in the
# deployment templates), so no privileged port is needed.
USER node
EXPOSE 8080/tcp

# Run compiled migrations and then start the app
CMD ["sh", "-c", "npm run migration:run:prod && node dist/main.js"]
