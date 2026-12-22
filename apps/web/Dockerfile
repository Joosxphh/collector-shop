# Image de l'application web. Contexte de build : racine du monorepo.
#   docker build -f apps/web/Dockerfile -t collector/web:dev .
# Configuration lue au démarrage, pas au build : APP_URL, GATEWAY_URL, KEYCLOAK_ISSUER,
# KEYCLOAK_INTERNAL_ISSUER (facultative), KEYCLOAK_CLIENT_ID (facultative), SESSION_SECRET.

FROM node:24-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @collector/web...
COPY apps/web apps/web
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @collector/web build

FROM node:24-alpine
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
# Correctifs Alpine ; npm et corepack, inutiles à l'exécution, sont retirés avec leurs
# dépendances (surface d'attaque et vulnérabilités signalées par Trivy).
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
# Serveur autonome (output: 'standalone') : seulement les fichiers nécessaires à l'exécution.
COPY --from=build --chown=1000:1000 /repo/apps/web/.next/standalone ./
COPY --from=build --chown=1000:1000 /repo/apps/web/.next/static ./apps/web/.next/static
# Fichiers statiques (robots.txt, cible du HEALTHCHECK et des sondes Kubernetes) : le serveur
# autonome ne les copie pas de lui-même.
COPY --from=build --chown=1000:1000 /repo/apps/web/public ./apps/web/public
# UID numérique : requis pour que runAsNonRoot puisse être vérifié par le kubelet.
USER 1000:1000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO /dev/null http://127.0.0.1:3000/robots.txt || exit 1
CMD ["node", "apps/web/server.js"]
