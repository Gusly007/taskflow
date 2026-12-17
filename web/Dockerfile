# Production image of the web app, built from Next.js' "standalone" output (next.config.ts).
# Node 22: Tailwind 4 needs require() of ES modules, which Node 20 only has from 20.19.

# 1. Dependencies, dev ones included: the build needs TypeScript, Tailwind and PostCSS.
FROM node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

# 2. Build: writes .next/standalone (server.js + the node_modules it actually uses) and .next/static.
FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# 3. Final image: the standalone server and the static files. No sources, no full node_modules.
#    API_URL and SESSION_SECRET are read when the container starts (docker run -e, compose),
#    never baked into the image.
FROM node:22-alpine
WORKDIR /app

# HOSTNAME=0.0.0.0: Docker sets HOSTNAME to the container id, and server.js would only listen on that.
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3001 \
    HOSTNAME=0.0.0.0

RUN addgroup -S appgroup && adduser -S appuser -G appgroup

COPY --from=build --chown=appuser:appgroup /app/.next/standalone ./
COPY --from=build --chown=appuser:appgroup /app/.next/static ./.next/static
# No public/ folder yet. Once there is one, also copy it:
# COPY --from=build --chown=appuser:appgroup /app/public ./public

USER appuser

EXPOSE 3001

# /login renders without calling the API. 127.0.0.1 and not localhost: server.js listens on IPv4 only.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:3001/login || exit 1

CMD ["node", "server.js"]
