# ADR 0002 : Monorepo avec pnpm workspaces

- Statut : acceptée
- Date : 2026-12-16

## Contexte

Les trois services, l'application web et les contrats d'événements partagés évoluent ensemble pendant le POC. Une modification de contrat doit pouvoir être livrée en même temps que ses producteurs et consommateurs, dans une seule revue de code.

## Décision

Regrouper tout le code dans un unique dépôt Git géré avec **pnpm workspaces** :

- `apps/*` pour les services et l'application web ;
- `packages/*` pour le code partagé (`@collector/contracts`) ;
- outillage commun à la racine (TypeScript, ESLint, Prettier, EditorConfig).

## Alternatives écartées

- **Un dépôt par service (polyrepo)** : isolation forte, mais synchronisation des contrats pénible (publication de paquets versionnés, montées de version en cascade) et dispersion de la CI.
- **npm ou Yarn workspaces** : fonctionnels, mais pnpm est plus rapide, économise l'espace disque grâce à son store partagé et interdit l'accès aux dépendances non déclarées.
- **Nx ou Turborepo** : utiles sur de gros dépôts (cache de build, graphe de tâches), mais superflus à cette échelle ; ils pourront être ajoutés sans restructurer le dépôt.

## Conséquences

- Une seule commande installe, construit et teste l'ensemble (`pnpm install`, `pnpm build`, `pnpm test`).
- Les changements transverses tiennent dans une seule pull request.
- La CI devra filtrer les paquets modifiés (`pnpm --filter`) pour ne construire et déployer que les images concernées.
- La version de pnpm est figée via le champ `packageManager` du `package.json`.
