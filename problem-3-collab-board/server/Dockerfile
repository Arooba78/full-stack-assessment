FROM node:22-alpine
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/ ./
COPY shared/ /app/shared/
CMD ["node", "src/server.js"]
