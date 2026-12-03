import { execSync } from "node:child_process";
import type { NextConfig } from "next";
import packageJson from "./package.json";

const skipBuildValidation = process.env.NEXT_SKIP_BUILD_VALIDATION === "1";

function resolveBuildSha(): string {
  const fromEnv = (
    process.env.NEXT_PUBLIC_GIT_SHA ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    process.env.COMMIT_SHA ||
    process.env.CF_PAGES_COMMIT_SHA ||
    process.env.RAILWAY_GIT_COMMIT_SHA ||
    process.env.RENDER_GIT_COMMIT ||
    ""
  ).trim();
  if (fromEnv) return fromEnv;

  if (process.env.NODE_ENV === "production") {
    try {
      return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    } catch {
      return "";
    }
  }
  return "";
}

function resolveBuildTime(): string {
  const fromEnv = (process.env.NEXT_PUBLIC_BUILD_TIME || process.env.BUILD_TIME || "").trim();
  if (fromEnv) return fromEnv;
  if (process.env.NODE_ENV === "production") {
    return new Date().toISOString();
  }
  return "";
}

const resolvedGitSha = resolveBuildSha();
const resolvedBuildTime = resolveBuildTime();

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-XSS-Protection", value: "1; mode=block" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "img-src 'self' data: https:",
      "font-src 'self' https://fonts.gstatic.com",
      "connect-src 'self' https://generativelanguage.googleapis.com https://api.openai.com https://api.anthropic.com https://fonts.googleapis.com https://*.basemaps.cartocdn.com https://tile.openstreetmap.org https://api.maptiler.com https://tiles.stadiamaps.com https://api.mapbox.com",
      "worker-src 'self' blob:",
      "frame-ancestors 'none'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_APP_VERSION: packageJson.version,
    ...(resolvedGitSha ? { NEXT_PUBLIC_GIT_SHA: resolvedGitSha } : {}),
    ...(resolvedBuildTime ? { NEXT_PUBLIC_BUILD_TIME: resolvedBuildTime } : {}),
  },
  // Vercel serverless functions have a 60s default timeout on Pro
  // Hobby plan: 10s — keep GCP calls fast with caching
  serverExternalPackages: ["googleapis"],
  // Standalone output bundles only what's needed — required for Docker/K8s/Cloud Run.
  // Vercel ignores this and uses its own build pipeline, so it's safe to always enable.
  output: "standalone",
  eslint: {
    ignoreDuringBuilds: skipBuildValidation,
  },
  typescript: {
    ignoreBuildErrors: skipBuildValidation,
  },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
