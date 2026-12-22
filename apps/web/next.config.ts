import { existsSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';
import { securityHeaders } from './lib/security-headers';

// En développement, la configuration est lue dans le .env de la racine du monorepo (les
// variables déjà définies ne sont pas remplacées). En production, seul l'environnement compte.
const rootEnv = path.join(__dirname, '../../.env');
if (process.env.NODE_ENV === 'development' && existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Image Docker : serveur autonome avec ses seules dépendances (apps/web/Dockerfile). Le
  // traçage part de la racine du monorepo, où pnpm range les paquets.
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../..'),
  poweredByHeader: false,
  // Y compris sur /_next/static et robots.txt, que proxy.ts ne voit pas (scan OWASP ZAP).
  headers: async () => securityHeaders(),
  // Ne pas générer de fichier AGENTS.md au lancement de `next dev`.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
