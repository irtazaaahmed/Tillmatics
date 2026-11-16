/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    unoptimized: true,
  },
  turbopack: {
    // Fix "Next.js package not found" error caused by pnpm detecting multiple lockfiles
    root: import.meta.dirname,
  },
}

export default nextConfig
