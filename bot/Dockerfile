# Telegram bot (webhook). Build bosqichida kompilyatsiya, ishga tushirishda faqat prod-bog'liqlik.
FROM node:22-alpine AS build
WORKDIR /app
COPY bot/package.json bot/package-lock.json ./
RUN npm ci
COPY bot/tsconfig.json ./
COPY bot/src ./src
RUN npx tsc -p tsconfig.json

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
COPY bot/package.json bot/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3100
CMD ["node", "dist/server.js"]
