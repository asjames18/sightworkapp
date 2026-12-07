import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/client/siteUrl";

// Lets search engines crawl the public pages and points them at the sitemap. Account, billing and
// admin pages and the API stay out of search results.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/admin/", "/billing/", "/credits", "/settings"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
