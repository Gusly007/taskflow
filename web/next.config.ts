import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // .next/standalone: a minimal server.js plus only the node_modules it uses, for the Docker image (see Dockerfile).
  output: "standalone",
};

export default nextConfig;
