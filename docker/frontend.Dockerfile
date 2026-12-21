# Frontend (React + Vite) built once and served by nginx, which also forwards /api to the backend.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/backend/package.json packages/backend/
COPY packages/frontend/package.json packages/frontend/
RUN npm ci -w @attendly/frontend -w @attendly/shared
COPY packages/shared packages/shared
COPY packages/frontend packages/frontend
RUN npm run build -w @attendly/frontend

FROM nginx:1.29-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/packages/frontend/dist /usr/share/nginx/html
EXPOSE 80
