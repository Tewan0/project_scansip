import type { MetadataRoute } from "next";
import { publicAppOrigin } from "@/lib/public-origin";

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = publicAppOrigin();
  return [
    {
      url: origin,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 1,
    },
  ];
}
