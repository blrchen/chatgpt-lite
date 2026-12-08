import type { NextConfig } from 'next'

const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
  { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), payment=(), usb=()' }
]

const nextConfig: NextConfig = {
  poweredByHeader: false,
  logging: {
    browserToTerminal: 'warn'
  },
  reactCompiler: true,
  output: process.env.VERCEL ? undefined : 'standalone',
  async headers() {
    return [
      {
        source: '/:path*',
        headers: SECURITY_HEADERS
      }
    ]
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'www.google.com',
        pathname: '/s2/favicons'
      }
    ]
  },
  serverExternalPackages: ['@napi-rs/canvas', 'pdf-parse', 'pdfjs-dist'],
  experimental: {
    optimizePackageImports: ['lucide-react', 'radix-ui']
  }
}

export default nextConfig
