import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native/server-only packages: keep them out of the client bundle.
  serverExternalPackages: ["better-sqlite3", "exceljs"],
};

export default nextConfig;
