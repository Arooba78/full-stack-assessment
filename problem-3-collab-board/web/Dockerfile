FROM node:22-alpine
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
COPY shared/ /app/shared/
CMD ["npm", "run", "dev", "--", "--host"]
