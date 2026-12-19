# API + app web numa imagem só (mesma origem: cookie SameSite=Strict e sem CORS).
FROM node:22-slim AS web
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:22-slim AS api
WORKDIR /app/api
COPY api/package*.json ./
RUN npm ci
COPY api/ ./
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=api /app/api/node_modules ./api/node_modules
COPY --from=api /app/api/dist ./api/dist
COPY --from=api /app/api/migrations ./api/migrations
COPY --from=api /app/api/package.json ./api/package.json
COPY --from=web /app/web/dist ./web/dist
USER node
WORKDIR /app/api
EXPOSE 3000
CMD ["node", "dist/server.js"]
