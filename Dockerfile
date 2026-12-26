# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN npm run build

# Runtime: the app trusts loopback only (Host/Origin filter in src/proxy.ts).
# Publish with `docker run -p 127.0.0.1:3000:3000`, never `-p 3000:3000`.
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    HUNTFLOW_DATA_DIR=/app/data

# The full image intentionally includes a compact TeX Live toolchain + Typst CLI
# so Resume Studio can produce the same PDFs in Docker as locally.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      ca-certificates \
      tini \
      curl \
      xz-utils \
      fonts-dejavu-core \
      fonts-liberation \
      texlive-latex-base \
      texlive-latex-recommended \
      texlive-latex-extra \
      texlive-fonts-recommended \
      texlive-xetex \
      lmodern \
    && arch="$(dpkg --print-architecture)" \
    && case "$arch" in \
         amd64) typst_target="x86_64-unknown-linux-musl" ;; \
         arm64) typst_target="aarch64-unknown-linux-musl" ;; \
         *) echo "Unsupported arch: $arch" && exit 1 ;; \
       esac \
    && curl -fsSL "https://github.com/typst/typst/releases/download/v0.13.1/typst-${typst_target}.tar.xz" -o /tmp/typst.tar.xz \
    && tar -xJf /tmp/typst.tar.xz -C /tmp \
    && mv "/tmp/typst-${typst_target}/typst" /usr/local/bin/typst \
    && chmod +x /usr/local/bin/typst \
    && typst --version \
    && rm -rf /tmp/typst.tar.xz "/tmp/typst-${typst_target}" \
    && apt-get purge -y --auto-remove curl xz-utils \
    && rm -rf /var/lib/apt/lists/*

  COPY --from=builder --chown=node:node /app/public ./public
  COPY --from=builder --chown=node:node /app/.next/standalone ./
  COPY --from=builder --chown=node:node /app/.next/static ./.next/static
  COPY --from=builder --chown=node:node /app/src/lib/pdf/templates ./src/lib/pdf/templates
  COPY --from=builder --chown=node:node /app/scripts/crawler-worker.mjs ./scripts/crawler-worker.mjs
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
