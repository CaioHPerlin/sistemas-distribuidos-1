FROM node:24.15-alpine AS build

WORKDIR /app
RUN npm install -g pnpm@12.17.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY astro.config.mjs tsconfig.json ./
COPY src ./src
ENV ASTRO_TELEMETRY_DISABLED=1
RUN pnpm run build

FROM nginx:alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
