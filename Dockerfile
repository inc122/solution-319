FROM node:22-alpine
WORKDIR /app

# Prisma нужен openssl; postinstall (prisma generate) требует схему и конфиг до npm ci
RUN apk add --no-cache openssl
COPY package*.json prisma.config.ts ./
COPY prisma ./prisma
RUN DATABASE_URL=postgresql://build@localhost/build npm ci

COPY . .
RUN npm run build

CMD ["npm", "run", "start:prod"]