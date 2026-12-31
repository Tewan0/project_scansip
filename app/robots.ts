import type { MetadataRoute } from "next";
import { publicAppOrigin } from "@/lib/public-origin";

export default function robots(): MetadataRoute.Robots {
  const origin = publicAppOrigin();
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/admin/",
        "/api/",
        "/auth/",
        "/dashboard/",
        "/frontdesk/",
        "/kitchen/",
        "/owner/",
        "/workspace",
        "/access-denied",
        "/onboarding",
        "/r/",
        "/table/",
      ],
    },
    sitemap: `${origin}/sitemap.xml`,
  };
}
