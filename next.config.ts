import type { NextConfig } from "next";
import { UPLOAD_BODY_BYTES } from "./lib/image-upload";

function buildContentSecurityPolicy() {
  const turnstileEnabled = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim());
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self' https://*.supabase.co https://accounts.google.com",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "img-src 'self' data: blob: https://*.supabase.co https://lh3.googleusercontent.com",
    "style-src 'self' 'unsafe-inline'",
    turnstileEnabled
      ? "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com"
      : "script-src 'self' 'unsafe-inline'",
    turnstileEnabled
      ? "connect-src 'self' https://*.supabase.co https://challenges.cloudflare.com"
      : "connect-src 'self' https://*.supabase.co",
    ...(turnstileEnabled ? ["frame-src https://challenges.cloudflare.com"] : []),
    "font-src 'self'",
  ].join("; ");
}

function buildSecurityHeaders() {
  return [
    { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    // Keep Referer strictly same-origin: external origins receive zero Referer (protecting ?token= URLs),
    // while same-origin HTML <form method="post"> (e.g. /auth/signout) sends the real Origin instead of "Origin: null".
    { key: "Referrer-Policy", value: "same-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    { key: "Content-Security-Policy", value: buildContentSecurityPolicy() },
  ];
}

const nextConfig: NextConfig = {
  experimental: {
    serverActions: { bodySizeLimit: UPLOAD_BODY_BYTES },
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
      },
      {
        protocol: "https",
        hostname: "**.supabase.co",
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: buildSecurityHeaders(),
      },
    ];
  },
};

export default nextConfig;
