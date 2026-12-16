import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Ne pas générer de fichier AGENTS.md au lancement de `next dev`.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
