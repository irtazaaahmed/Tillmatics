/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  outputFileTracingRoot: import.meta.dirname,
  images: {
    unoptimized: true,
  },
  turbopack: {
    // Fix "Next.js package not found" error caused by pnpm detecting multiple lockfiles
    root: import.meta.dirname,
  },
}

export default nextConfig
