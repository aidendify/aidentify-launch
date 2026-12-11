# AaaS server. Data (kv.json, browser profile) lives in /app/data: mount a volume there.
# Chrome is not included, so the Browser/Research agents' real browser and the remote browser are off in this image
# (everything else works). See README "Docker".
FROM node:20-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# Only what the server runs (no recursive "COPY . .": nothing from data/, .env, .git or clients/ can slip in)
COPY server.js *.html *.css *.js ./
COPY lib ./lib
COPY api ./api
COPY scripts ./scripts
COPY assets ./assets
COPY brand ./brand
COPY logos ./logos

RUN mkdir -p /app/data && chown -R node:node /app

USER node
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
