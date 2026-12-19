FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# api and worker use this same image, docker-compose picks the command
CMD ["node", "src/api.js"]
