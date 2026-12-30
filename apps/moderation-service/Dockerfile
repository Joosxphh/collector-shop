# Image de moderation-service. Contexte de build : racine du monorepo.
#   docker build -f apps/moderation-service/Dockerfile -t collector/moderation-service:dev .

FROM node:24-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/moderation-service/package.json apps/moderation-service/
# Paquets du workspace dont dépend moderation-service (contrats d'événements, messagerie), copiés
# en entier avant l'installation : leur script prepare les compile pendant pnpm install.
COPY packages/contracts packages/contracts
COPY packages/messaging packages/messaging
COPY packages/database packages/database
COPY packages/metrics packages/metrics
RUN pnpm install --frozen-lockfile --filter @collector/moderation-service...
COPY apps/moderation-service apps/moderation-service
RUN pnpm --filter @collector/moderation-service build \
 && pnpm --filter @collector/moderation-service deploy --prod --legacy /out

FROM node:24-alpine
ENV NODE_ENV=production PORT=3002
WORKDIR /app
COPY --from=build --chown=node:node /out/package.json ./
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/apps/moderation-service/dist ./dist
# UID numérique : requis pour que runAsNonRoot puisse être vérifié par le kubelet.
USER 1000:1000
EXPOSE 3002
CMD ["node", "dist/main.js"]
