import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const pdfjsTracedAssets = [
  "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
  "./node_modules/pdfjs-dist/standard_fonts/**/*",
  "./node_modules/pdfjs-dist/cmaps/**/*",
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Native / worker-based packages must be loaded from node_modules at runtime.
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas", "@prisma/client", "bcryptjs"],
  // Ensure Vercel's serverless bundler retains pdf.js worker, standard fonts, and CMaps.
  outputFileTracingIncludes: {
    "/api/admin/documents": pdfjsTracedAssets,
    "/api/view/[slug]/page/[n]": pdfjsTracedAssets,
  },
  turbopack: { root: __dirname },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/view/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    ];
  },
};

export default nextConfig;
