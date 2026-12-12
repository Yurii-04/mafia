import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  // A second dev server (e.g. the scripted one for testing) needs its own build folder.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // TypeScript 7 has no JS compiler API, so `next build` type-checks with the project's `tsc` CLI.
  // (Default in Next 16.5; kept explicit because the project depends on it.)
  experimental: { useTypeScriptCli: true },
};

export default withNextIntl(nextConfig);
