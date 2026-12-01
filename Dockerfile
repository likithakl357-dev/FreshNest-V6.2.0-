FROM node:22-bookworm-slim AS install
WORKDIR /app/backend
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY backend/package*.json ./
COPY backend/prisma ./prisma
RUN npm ci && npm run prisma:generate

FROM node:22-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY --from=install --chown=node:node /app/backend/node_modules ./node_modules
COPY --chown=node:node backend/package*.json ./
COPY --chown=node:node backend/prisma ./prisma
COPY --chown=node:node backend/src ./src
COPY --chown=node:node backend/scripts/expire-reservations.js backend/scripts/revoke-admin-sessions.js ./scripts/
COPY --chown=node:node src/data /app/src/data
COPY --chown=node:node src/lib/distance.js /app/src/lib/distance.js
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 AUTH_DEV_OTP=false
USER node
EXPOSE 4000
CMD ["node", "src/server.js"]

