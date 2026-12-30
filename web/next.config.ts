import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    // Static auth routes keep explicit CDN caching; data-backed routes (/, /facets/*, /games/*)
    // rely on Next.js App Router's native `export const revalidate = 21600` ISR headers so
    // Vercel background revalidation refreshes Supabase stories cleanly every 6h window.
    const cdnCache = {
      key: "Cache-Control",
      value: "public, s-maxage=21600, stale-while-revalidate=86400",
    };
    return [
      { source: "/login", headers: [cdnCache] },
      { source: "/signup", headers: [cdnCache] },
    ];
  },
};

export default nextConfig;
