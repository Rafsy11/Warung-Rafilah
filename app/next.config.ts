import type { NextConfig } from "next";
import { getSecurityHeaders } from "./lib/security-headers";

const isDev = process.env.NODE_ENV !== 'production';

const nextConfig: NextConfig = {
  output: 'standalone',
  serverExternalPackages: ['exceljs'],
  allowedDevOrigins: ['127.0.0.1', 'localhost', '*.ts.net', 'cvcpei.tail37dd12.ts.net', '*.trycloudflare.com'],
  productionBrowserSourceMaps: false,
  compress: true, // Enable gzip/brotli HTTP response compression
  images: {
    // Next.js Image Optimization enabled — serves WebP/AVIF automatically
    remotePatterns: [],
  },
  reactStrictMode: true,
  experimental: {
    optimizePackageImports: ['lucide-react'],
    webpackMemoryOptimizations: true, // Reduces peak memory during builds
  },
  poweredByHeader: false,

  // Security Headers (unified source of truth shared with proxy.ts)
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/(.*)',
        headers: getSecurityHeaders(isDev),
      },
    ];
  },
};

export default nextConfig;
