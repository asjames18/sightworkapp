import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/client/siteUrl";
import { EXAMPLES } from "@/lib/examples";

// The public pages, plus every example plan, so search engines can find them.
export default function sitemap(): MetadataRoute.Sitemap {
  const pages: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE_URL}/start`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${SITE_URL}/pricing`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/help/own-key`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${SITE_URL}/status`, changeFrequency: "daily", priority: 0.3 },
  ];
  const examples: MetadataRoute.Sitemap = EXAMPLES.map((e) => ({
    url: `${SITE_URL}/start/example/${e.id}`,
    changeFrequency: "monthly",
    priority: 0.7,
  }));
  return [...pages, ...examples];
}
