/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  transpilePackages: [
    '@ai-video-studio/shared-types',
    '@ai-video-studio/timeline-engine',
    '@ai-video-studio/video-schema',
  ],
  images: {
    remotePatterns: [
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '4000',
        pathname: '/**',
      },
    ],
  },
  async rewrites() {
    const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
    return [
      {
        source: '/storage/:path*',
        destination: `${apiBase}/storage/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;

