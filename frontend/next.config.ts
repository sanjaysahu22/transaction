import type { NextConfig } from "next";

// Origin of the Go ledger API. Requests to /api/* are proxied here, so the
// browser never talks to the backend directly (no CORS needed).
//
// Default target is the EC2 instance (nginx on port 80 → API on 127.0.0.1:8080).
// Override with BACKEND_URL in Vercel Project Settings when you move to a
// domain + HTTPS, e.g. https://api.example.com
//
// NOTE: never use port 3000 or append /api here. Port 3000 is the Next.js dev
// server, and the Go API has no /api prefix.
const DEFAULT_BACKEND_URL =
  "http://ec2-13-50-240-72.eu-north-1.compute.amazonaws.com";

const backendUrl = (process.env.BACKEND_URL ?? DEFAULT_BACKEND_URL).replace(
  /\/+$/,
  "",
);

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${backendUrl}/:path*`,
      },
    ];
  },
};

export default nextConfig;
