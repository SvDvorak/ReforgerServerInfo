FROM node:24-slim AS builder

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build


FROM node:24-slim

ENV NODE_ENV=production
WORKDIR /app
COPY --from=builder /app/dist ./dist

# Runs as the container's root on purpose: the game server writes its files as its own container root, and with
# Docker's user namespace remapping both map to the same unprivileged host user, so this can read them.
# The files are mounted read-only.
CMD ["node", "dist/server.js"]
