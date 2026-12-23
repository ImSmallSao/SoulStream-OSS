FROM node:22-bookworm-slim AS frontend
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci --include=dev
COPY web/*.js web/index.html ./
COPY web/public/manifest.json ./public/manifest.json
COPY web/src/ ./src/
RUN npm run build

FROM node:22-bookworm-slim AS backend
WORKDIR /app/server
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY server/package*.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim
ARG SOURCE_URL
LABEL org.opencontainers.image.source=$SOURCE_URL
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg mesa-va-drivers intel-media-va-driver && rm -rf /var/lib/apt/lists/* && install -d -o node -g node -m 700 /data
WORKDIR /app/server
COPY --from=backend /app/server/node_modules ./node_modules
COPY server/*.js server/package*.json ./
COPY server/routes/ ./routes/
COPY server/middleware/ ./middleware/
COPY --from=frontend /app/dist ../dist
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data MEDIA_DIR=/media
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=4s --start-period=10s --retries=5 CMD ["node","-e","const e=process.env;fetch('http://127.0.0.1:3000'+(e.PROXY_STRIPS_PREFIX==='true'?'':(e.BASE_PATH||'').replace(/\\/+$/,''))+'/api/health').then(async r=>{if(!r.ok||(await r.json()).status!=='ok')process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node","server.js"]
