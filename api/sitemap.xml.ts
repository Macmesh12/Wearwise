import type { IncomingMessage, ServerResponse } from "node:http";

const xml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

export default async function handler(
  request: IncomingMessage,
  response: ServerResponse,
) {
  if (request.method !== "GET") {
    response.statusCode = 405;
    response.setHeader("Allow", "GET");
    response.end("Use GET.");
    return;
  }
  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL,
    anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    response.statusCode = 503;
    response.end("Sitemap is temporarily unavailable.");
    return;
  }
  const hostValue = request.headers["x-forwarded-host"] ?? request.headers.host;
  const host =
    typeof hostValue === "string" && /^[a-z0-9.-]+(?::\d+)?$/i.test(hostValue)
      ? hostValue
      : "wearwise-gold.vercel.app";
  const origin = `https://${host}`;
  const marketSlug: Record<string, string> = {
    GH: "gh",
    GB: "uk",
    US: "us",
    CA: "ca",
  };
  const url = (path: string) => `${origin}${path}`;
  const fetchRows = async (path: string) => {
    const result = await fetch(new URL(path, supabaseUrl), {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    });
    if (!result.ok) throw new Error("Sitemap source unavailable");
    return (await result.json()) as Record<string, unknown>[];
  };
  try {
    const [items, affiliateProducts, offers] = await Promise.all([
      fetchRows(
        `/rest/v1/store_items?select=seo_slug,updated_at&is_published=eq.true&is_available=eq.true&order=updated_at.desc`,
      ),
      fetchRows(
        `/rest/v1/affiliate_products?select=id,slug,updated_at&status=eq.active`,
      ),
      fetchRows(
        `/rest/v1/affiliate_offers?select=product_id,last_verified_at&status=eq.active&is_available=eq.true`,
      ),
    ]);
    const entries: string[] = [];
    const included = new Set<string>();
    const add = (
      path: string,
      changefreq: string,
      priority: string,
      lastmod?: string,
    ) => {
      const loc = url(path);
      if (included.has(loc)) return;
      included.add(loc);
      const date =
        lastmod && Number.isFinite(new Date(lastmod).getTime())
          ? `<lastmod>${new Date(lastmod).toISOString().slice(0, 10)}</lastmod>`
          : "";
      entries.push(
        `<url><loc>${xml(loc)}</loc>${date}<changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>`,
      );
    };
    add("/", "daily", "1.0");
    add("/shop", "daily", "0.9");
    add("/explore", "weekly", "0.7");
    for (const item of items) {
      const slug = String(item.seo_slug ?? "");
      if (slug)
        add(
          `/product/${encodeURIComponent(slug)}`,
          "weekly",
          "0.8",
          String(item.updated_at ?? ""),
        );
    }
    for (const offer of offers) {
      const product = affiliateProducts.find((p) => p.id === offer.product_id);
      if (product)
        add(
          `/affiliate/${encodeURIComponent(String(product.slug))}`,
          "weekly",
          "0.7",
          String(offer.last_verified_at ?? ""),
        );
    }
    response.statusCode = 200;
    response.setHeader("Content-Type", "application/xml; charset=utf-8");
    response.setHeader(
      "Cache-Control",
      "public, s-maxage=1800, stale-while-revalidate=86400",
    );
    response.end(
      `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.join("")}</urlset>`,
    );
  } catch {
    response.statusCode = 503;
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.end("Sitemap is temporarily unavailable.");
  }
}
