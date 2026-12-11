const path = require('path');
const { loadEnvConfig } = require('@next/env');

// NEXT_PUBLIC_* values live in the monorepo root .env
loadEnvConfig(path.resolve(__dirname, '../..'));

const apiBase = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/+$/, '');
const apiUrl = new URL(apiBase);

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  transpilePackages: [
    '@ai-video-studio/shared-types',
    '@ai-video-studio/timeline-engine',
    '@ai-video-studio/video-schema',
  ],
  // Linting runs as its own step (pnpm lint)
  eslint: { ignoreDuringBuilds: true },
  images: {
    remotePatterns: [
      {
        protocol: apiUrl.protocol.replace(':', ''),
        hostname: apiUrl.hostname,
        port: apiUrl.port,
        pathname: '/**',
      },
    ],
  },
  async rewrites() {
    return [{ source: '/storage/:path*', destination: `${apiBase}/storage/:path*` }];
  },
};

module.exports = nextConfig;
