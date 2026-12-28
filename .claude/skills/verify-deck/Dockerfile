# The machine container.sh runs the deck in: Node, Chromium and the hub's dependencies. The code itself is not in the
# image; container.sh copies one commit into /work. Build context: hub/.
FROM node:24-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates chromium procps python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /work/hub/bin /evidence && chown -R node:node /work /evidence
USER node
WORKDIR /work
COPY --chown=node:node package.json package-lock.json hub/
COPY --chown=node:node bin/prepare-native.mjs hub/bin/
RUN npm ci --prefix hub --no-audit --no-fund
