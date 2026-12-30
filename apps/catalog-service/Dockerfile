# Image de catalog-service. Contexte de build : racine du monorepo.
#   docker build -f apps/catalog-service/Dockerfile -t collector/catalog-service:dev .

FROM node:24-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/catalog-service/package.json apps/catalog-service/
# Paquets du workspace dont dépend catalog-service (contrats d'événements, messagerie,
# identité), copiés en entier avant l'installation : leur script prepare les compile pendant pnpm install.
COPY packages/contracts packages/contracts
COPY packages/messaging packages/messaging
COPY packages/database packages/database
COPY packages/metrics packages/metrics
COPY packages/openapi packages/openapi
COPY packages/auth packages/auth
RUN pnpm install --frozen-lockfile --filter @collector/catalog-service...
COPY apps/catalog-service apps/catalog-service
RUN pnpm --filter @collector/catalog-service build \
 && pnpm --filter @collector/catalog-service deploy --prod --legacy /out

FROM node:24-alpine
ENV NODE_ENV=production PORT=3001
WORKDIR /app
COPY --from=build --chown=node:node /out/package.json ./
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/apps/catalog-service/dist ./dist
# UID numérique : requis pour que runAsNonRoot puisse être vérifié par le kubelet.
USER 1000:1000
EXPOSE 3001
CMD ["node", "dist/main.js"]
