# Backend API (Node + Express + Prisma). Built from the repository root: docker compose build backend
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Dependencies first (cached while only the code changes). One lockfile for the whole monorepo.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/backend/package.json packages/backend/
COPY packages/frontend/package.json packages/frontend/
RUN npm ci -w @attendly/backend -w @attendly/shared

COPY packages/shared packages/shared
COPY packages/backend packages/backend
WORKDIR /app/packages/backend
# prisma.config.js reads DATABASE_URL; generate does not connect, so any URL will do here.
RUN DATABASE_URL=postgresql://build@localhost/build npx prisma generate

EXPOSE 3000
# Apply the migrations, then start. The seed (test accounts) is a separate, manual step.
CMD ["sh", "-c", "npx prisma migrate deploy && node src/server.js"]
