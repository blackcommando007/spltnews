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
    const cdnCache = {
      key: "Cache-Control",
      value: "public, s-maxage=21600, stale-while-revalidate=86400",
    };
    return [
      { source: "/", headers: [cdnCache] },
      { source: "/facets/:path*", headers: [cdnCache] },
      { source: "/games/:path*", headers: [cdnCache] },
      { source: "/login", headers: [cdnCache] },
      { source: "/signup", headers: [cdnCache] },
    ];
  },
};

export default nextConfig;
