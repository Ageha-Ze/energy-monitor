# Build from the repository root (the bridge depends on ../schema):
#   docker build -f bridge/Dockerfile -t emon-bridge .
#   docker run -d --env-file bridge/.env -v emon-bridge-data:/app/bridge/data emon-bridge
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY schema/package.json schema/index.js schema/index.d.ts schema/types.ts schema/schemas.generated.js schema/*.schema.json ./schema/
COPY bridge/package.json bridge/package-lock.json bridge/.npmrc ./bridge/
WORKDIR /app/bridge
RUN npm ci --omit=dev && npm cache clean --force
COPY bridge/src ./src
RUN mkdir -p data && chown -R node:node /app/bridge/data
USER node
ENV QUEUE_FILE=/app/bridge/data/queue.json
VOLUME ["/app/bridge/data"]
# SIGTERM from docker stop triggers graceful shutdown (queue saved to disk).
STOPSIGNAL SIGTERM
CMD ["node", "src/index.js"]
