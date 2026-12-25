# Build stage: bundle the proxy into one CommonJS file (same script as
# scripts/make-server-package.ts). Node's type stripping cannot run the sources
# directly because they use extensionless relative imports.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY proxy/ ./proxy/
RUN PROXY_OUT=/out/server.cjs npm run build:proxy

FROM node:24-alpine

WORKDIR /app

# The bundle includes `ws`, so no node_modules are needed at runtime.
COPY --from=build /out/server.cjs ./proxy/server.cjs

# Default to the Docker host rather than the container's own loopback. Runtime
# deployments can override this with an OT service name or address; Linux
# `docker run` users should map host.docker.internal to host-gateway.
ENV OT_HOST=host.docker.internal
ENV WS_PORT=8090
# Requires WS_ALLOWED_ORIGINS, turns the connection limits on and the
# development sinks off (proxy/config.ts).
ENV NODE_ENV=production
# A reverse proxy on the host reaches this container from the Docker gateway,
# not from loopback. Set WS_TRUSTED_PROXIES to that address, or every player
# is logged and limited as one.
EXPOSE 8090

# Run as the image's built-in unprivileged user.
USER node

CMD ["node", "proxy/server.cjs"]
