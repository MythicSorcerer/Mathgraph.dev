import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // We use the OpenAI SDK on the server. Marking it as an external
  // package here means Next.js won't try to bundle it for the edge
  // runtime, which is what we want for the Node-only /api/chat route.
  serverExternalPackages: ["openai"],
};

export default nextConfig;
