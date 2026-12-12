FROM node:22-alpine

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json ./
COPY proto ./proto
COPY drizzle ./drizzle
COPY src ./src
COPY dashboard ./dashboard
RUN npm run build
