FROM node:24-slim AS builder

WORKDIR /home/build
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --include=dev
COPY . .
RUN npm run build


FROM nginx:stable

COPY --from=builder /home/build/dist /var/www/reforgerserverinfo
COPY nginx.conf /etc/nginx/conf.d/default.conf
