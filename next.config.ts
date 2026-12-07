import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native/server-only packages: keep them out of the client bundle.
  serverExternalPackages: ["better-sqlite3", "exceljs"],
  experimental: {
    // Imports accept files up to 5 MB (lib/import/table.ts); Server Actions allow 1 MB by default.
    // The margin lets a 5-10 MB file reach the import's own "larger than 5 MB" message.
    serverActions: { bodySizeLimit: "10mb" },
  },
};

export default nextConfig;
