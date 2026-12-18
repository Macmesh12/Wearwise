import type { IncomingMessage, ServerResponse } from "node:http";

function esc(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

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

  const requestUrl = new URL(request.url ?? "/", "https://wearwise.invalid");
  const slug = requestUrl.searchParams.get("slug") ?? "";
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    response.statusCode = 404;
    response.end("Affiliate product not found.");
    return;
  }

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    response.statusCode = 503;
    response.end("Affiliate product preview is temporarily unavailable.");
    return;
  }

  const productUrl = new URL("/rest/v1/affiliate_products", supabaseUrl);
  productUrl.search = new URLSearchParams({
    select: "id,name,slug,description,brand,category,image_urls",
    slug: `eq.${slug}`,
    status: "eq.active",
    limit: "1",
  }).toString();
  const offersUrl = new URL("/rest/v1/affiliate_offers", supabaseUrl);
  offersUrl.search = new URLSearchParams({
    select:
      "id,product_id,retailer_name,price,currency_code,is_available,last_verified_at,status",
    status: "eq.active",
    is_available: "eq.true",
    order: "last_verified_at.desc",
    limit: "100",
  }).toString();

  try {
    const headers = { apikey: anonKey, Authorization: `Bearer ${anonKey}` };
    const [productResponse, offersResponse] = await Promise.all([
      fetch(productUrl, { headers }),
      fetch(offersUrl, { headers }),
    ]);
    if (!productResponse.ok || !offersResponse.ok)
      throw new Error("Affiliate catalogue unavailable.");

    const [products, offers] = (await Promise.all([
      productResponse.json(),
      offersResponse.json(),
    ])) as [Array<Record<string, unknown>>, Array<Record<string, unknown>>];
    const product = products[0];
    const offer = offers.find(
      (row) =>
        row.product_id === product?.id &&
        typeof row.last_verified_at === "string" &&
        Date.now() - new Date(row.last_verified_at).getTime() < 90 * 86400000,
    );
    if (!product || !offer) {
      response.statusCode = 404;
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.setHeader("X-Robots-Tag", "noindex, follow");
      response.end(
        '<!doctype html><html lang="en"><meta charset="utf-8"><title>Offer unavailable | WearWise</title><body><main><h1>Offer unavailable</h1><p>We do not have a current retailer offer for this product.</p><a href="/shop">Browse WearWise</a></main></body></html>',
      );
      return;
    }

    const name = String(product.name ?? "WearWise fashion pick");
    const description = String(
      product.description ?? "A fashion pick curated by WearWise.",
    );
    const retailer = String(offer.retailer_name ?? "retailer");
    const canonical = `https://wearwise-gold.vercel.app/affiliate/${encodeURIComponent(slug)}`;
    const image = Array.isArray(product.image_urls)
      ? product.image_urls.find(
          (candidate): candidate is string =>
            typeof candidate === "string" && /^https:\/\//i.test(candidate),
        )
      : undefined;
    const price =
      offer.price == null ? undefined : Number(offer.price).toFixed(2);
    const currency = String(offer.currency_code ?? "USD");
    const outbound = `/go/${encodeURIComponent(String(offer.id))}`;
    const productJsonLd = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Product",
      name,
      description,
      image: image ? [image] : [],
      brand: product.brand
        ? { "@type": "Brand", name: String(product.brand) }
        : undefined,
      category: String(product.category ?? ""),
      offers: {
        "@type": "Offer",
        url: `${new URL(outbound, canonical)}`,
        price,
        priceCurrency: currency,
        availability: "https://schema.org/InStock",
        seller: { "@type": "Organization", name: retailer },
      },
    }).replaceAll("<", "\\u003c");
    const breadcrumbJsonLd = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: "Home",
          item: "https://wearwise-gold.vercel.app/",
        },
        {
          "@type": "ListItem",
          position: 2,
          name: "Shop",
          item: "https://wearwise-gold.vercel.app/shop",
        },
        { "@type": "ListItem", position: 3, name, item: canonical },
      ],
    }).replaceAll("<", "\\u003c");
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(name)} | WearWise</title><meta name="description" content="${esc(`${description} Sold by ${retailer}.`)}"><link rel="canonical" href="${esc(canonical)}"><meta name="robots" content="index,follow"><meta property="og:site_name" content="WearWise"><meta property="og:type" content="product"><meta property="og:title" content="${esc(name)} | WearWise"><meta property="og:description" content="${esc(`${description} Sold by ${retailer}.`)}"><meta property="og:url" content="${esc(canonical)}">${image ? `<meta property="og:image" content="${esc(image)}"><meta name="twitter:image" content="${esc(image)}">` : ""}<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(name)} | WearWise"><meta name="twitter:description" content="${esc(`${description} Sold by ${retailer}.`)}"><script type="application/ld+json">${productJsonLd}</script><script type="application/ld+json">${breadcrumbJsonLd}</script><style>*{box-sizing:border-box}body{margin:0;background:#f7f7f3;color:#111;font:16px/1.55 Inter,Arial,sans-serif}main{max-width:1040px;margin:auto;padding:28px}.layout{display:grid;grid-template-columns:1fr 1fr;gap:40px;align-items:center;margin:42px 0}.photo{width:100%;aspect-ratio:1/1.1;object-fit:cover;border-radius:12px;background:#eee}.copy h1{font-size:clamp(36px,6vw,64px);line-height:1;margin:12px 0}.price{font-size:24px;font-weight:800}.disclosure{padding:14px 16px;background:#eee;border-radius:8px;font-size:13px}.cta{display:inline-block;margin:12px 0;padding:14px 20px;background:#111;color:#fff;text-decoration:none;font-weight:800}@media(max-width:700px){main{padding:20px}.layout{grid-template-columns:1fr;gap:24px;margin-top:24px}}</style></head><body><main><a href="/" aria-label="WearWise home">WEARWISE</a><article class="layout">${image ? `<img class="photo" src="${esc(image)}" alt="${esc(`${String(product.brand ?? "")} ${name}`.trim())}">` : ""}<section class="copy"><span>CURATED BY WEARWISE</span><h1>${esc(name)}</h1>${product.brand ? `<p><strong>${esc(String(product.brand))}</strong></p>` : ""}<p>${esc(description)}</p><p>Sold by <strong>${esc(retailer)}</strong></p>${price ? `<p class="price">${esc(new Intl.NumberFormat("en", { style: "currency", currency }).format(Number(price)))}</p>` : ""}<a class="cta" href="${esc(outbound)}" rel="sponsored noreferrer">Shop at ${esc(retailer)}</a><p class="disclosure">Affiliate disclosure: WearWise may earn a commission if you purchase through this link. Retailer handles checkout, delivery, returns, and current stock.</p></section></article></main></body></html>`;
    response.statusCode = 200;
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.setHeader(
      "Cache-Control",
      "public, s-maxage=300, stale-while-revalidate=3600",
    );
    response.end(html);
  } catch {
    response.statusCode = 503;
    response.end("Affiliate product preview is temporarily unavailable.");
  }
}
