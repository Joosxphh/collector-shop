# ADR 0003 : TypeScript, NestJS et Next.js

- Statut : acceptée
- Date : 2026-12-16

## Contexte

L'équipe doit produire rapidement des services HTTP et une interface web, avec un code testable et homogène. Partager les types des événements entre le front et les services réduit les erreurs d'intégration.

## Décision

- **TypeScript 5.9** partout, en mode `strict`.
- **NestJS 11** pour les services : injection de dépendances, modules, intégrations prêtes pour RabbitMQ, la santé et la configuration. La version 12 est écartée pour l'instant : elle est distribuée uniquement en ESM, ce qui casse l'exécution des tests avec Jest et ts-jest.
- **Jest, ts-jest et supertest** pour les tests unitaires et d'intégration HTTP.
- **Next.js (App Router)** pour l'application web : rendu serveur, routage par fichiers et bonne intégration avec React.

## Alternatives écartées

- **Express ou Fastify seuls** : plus légers, mais il faudrait reconstruire l'architecture (modules, injection, validation) que NestJS fournit.
- **Java Spring Boot ou Go** : solides en production, mais deux langages entre front et back empêchent le partage direct des contrats et augmentent la charge cognitive de l'équipe.
- **Vitest** : plus rapide et natif ESM, mais l'écosystème NestJS (schémas, documentation, `@nestjs/testing`) est pensé pour Jest.
- **React avec Vite (SPA)** : pas de rendu serveur, moins adapté au référencement des fiches articles.

## Conséquences

- Un seul langage et un seul outillage de qualité (ESLint, Prettier) pour tout le dépôt.
- Le paquet `@collector/contracts` est importable tel quel par les services et le front.
- Le passage à NestJS 12 devra être planifié avec une migration des tests (Jest en mode ESM ou Vitest).
