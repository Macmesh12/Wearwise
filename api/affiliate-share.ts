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
  const reqUrl = new URL(request.url ?? "/", "https://wearwise.invalid");
  const slug = reqUrl.searchParams.get("slug") ?? "";
  const country = reqUrl.searchParams.get("market") ?? "";
  const pathCountry: Record<string, string> = {
    gh: "GH",
    uk: "GB",
    us: "US",
    ca: "CA",
  };
  const marketPath: Record<string, string> = {
    GH: "gh",
    GB: "uk",
    US: "us",
    CA: "ca",
  };
  const currency: Record<string, string> = {
    GH: "GHS",
    GB: "GBP",
    US: "USD",
    CA: "CAD",
  };
  const requestedMarket = country ? pathCountry[country.toLowerCase()] : null;
  if (
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
    (country && !requestedMarket)
  ) {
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
  const offerUrl = new URL("/rest/v1/affiliate_offers", supabaseUrl);
  offerUrl.search = new URLSearchParams({
    select:
      "id,product_id,country_code,retailer_name,price,currency_code,is_available,last_verified_at,status",
    ...(requestedMarket ? { country_code: `eq.${requestedMarket}` } : {}),
    status: "eq.active",
    is_available: "eq.true",
    order: "last_verified_at.desc",
    limit: "100",
  }).toString();
  try {
    const headers = { apikey: anonKey, Authorization: `Bearer ${anonKey}` };
    const [productsResult, offersResult] = await Promise.all([
      fetch(productUrl, { headers }),
      fetch(offerUrl, { headers }),
    ]);
    if (!productsResult.ok || !offersResult.ok)
      throw new Error("Affiliate catalogue unavailable");
    const [products, offers] = (await Promise.all([
      productsResult.json(),
      offersResult.json(),
    ])) as [Array<Record<string, unknown>>, Array<Record<string, unknown>>];
    const product = products[0];
    const offer = offers.find(
      (row) =>
        row.product_id === product?.id &&
        row.last_verified_at &&
        Date.now() - new Date(String(row.last_verified_at)).getTime() <
          90 * 86400000,
    );
    if (!product || !offer) {
      response.statusCode = 404;
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.end(
        `<!doctype html><html lang="en"><meta charset="utf-8"><title>Not currently available | WearWise</title><meta name="robots" content="noindex,follow"><body><main><h1>Not currently available</h1><p>We do not have a recently verified retailer offer for this item.</p><a href="/shop">Browse WearWise</a></main></body></html>`,
      );
      return;
    }
    const market = String(offer.country_code ?? requestedMarket ?? "GH");
    const productName = String(product.name ?? "WearWise recommendation");
    const brand = String(product.brand ?? "");
    const description = String(
      product.description ?? "A fashion recommendation curated by WearWise.",
    );
    const retailer = String(offer.retailer_name ?? "retailer");
    const price =
      offer.price == null
        ? ""
        : new Intl.NumberFormat("en", {
            style: "currency",
            currency: currency[market],
          }).format(Number(offer.price));
    const candidateImage = Array.isArray(product.image_urls)
      ? product.image_urls.find(
          (item): item is string =>
            typeof item === "string" && /^https:\/\//i.test(item),
        )
      : "";
    const hostHeader =
      request.headers["x-forwarded-host"] ?? request.headers.host;
    const host =
      typeof hostHeader === "string" &&
      /^[a-z0-9.-]+(?::\d+)?$/i.test(hostHeader)
        ? hostHeader
        : "wearwise-gold.vercel.app";
    const origin = `${request.headers["x-forwarded-proto"] === "http" ? "http" : "https"}://${host}`;
    const canonical = `${origin}/affiliate/${encodeURIComponent(slug)}`;
    const outbound = `/go/${encodeURIComponent(String(offer.id))}?country=${market}`;
    const jsonLd = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Product",
      name: productName,
      description,
      image: candidateImage ? [candidateImage] : [],
      brand: brand ? { "@type": "Brand", name: brand } : undefined,
      category: String(product.category ?? ""),
    }).replaceAll("<", "\\u003c");
    const breadcrumbLd = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${origin}/` },
        {
          "@type": "ListItem",
          position: 2,
          name: "Shop",
          item: `${origin}/shop`,
        },
        {
          "@type": "ListItem",
          position: 3,
          name: productName,
          item: canonical,
        },
      ],
    }).replaceAll("<", "\\u003c");
    response.statusCode = 200;
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.setHeader(
      "Cache-Control",
      "public, s-maxage=300, stale-while-revalidate=3600",
    );
    response.end(
      `<!doctype html><html lang="${market === "GB" ? "en-GB" : market === "US" ? "en-US" : market === "CA" ? "en-CA" : "en-GH"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(productName)} | WearWise</title><meta name="description" content="${esc(`${description} Sold by ${retailer} in ${market}.`)}"><link rel="canonical" href="${esc(canonical)}"><meta name="robots" content="index,follow"><meta property="og:site_name" content="WearWise"><meta property="og:type" content="product"><meta property="og:title" content="${esc(productName)} | WearWise"><meta property="og:description" content="${esc(`${description} ${retailer} · ${market}`)}"><meta property="og:url" content="${esc(canonical)}">${candidateImage ? `<meta property="og:image" content="${esc(candidateImage)}"><meta name="twitter:image" content="${esc(candidateImage)}">` : ""}<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(productName)} | WearWise"><meta name="twitter:description" content="${esc(`${description} Sold by ${retailer} in ${market}.`)}"><script type="application/ld+json">${jsonLd}</script><script type="application/ld+json">${breadcrumbLd}</script><style>*{box-sizing:border-box}body{margin:0;background:#f7f7f3;color:#111;font:16px/1.55 Inter,Arial,sans-serif}main{max-width:1040px;margin:auto;padding:28px}.brand{font-weight:900;letter-spacing:-1px;color:#111;text-decoration:none}.layout{display:grid;grid-template-columns:1fr 1fr;gap:40px;align-items:center;margin:50px 0}.photo{width:100%;aspect-ratio:1/1.1;object-fit:cover;border-radius:16px;background:#eee}.eyebrow{font-size:11px;font-weight:800;letter-spacing:.14em;color:#666}.copy h1{font-size:clamp(36px,6vw,72px);line-height:.97;letter-spacing:-.06em;margin:12px 0}.copy p{color:#666}.retailer{font-weight:700}.price{font-size:24px;font-weight:800}.disclosure{padding:14px 16px;background:#eee;border-radius:10px;font-size:13px}.cta{display:inline-block;margin:20px 0;padding:14px 20px;border-radius:999px;background:#111;color:white;text-decoration:none;font-weight:800}.back{color:#333}@media(max-width:700px){main{padding:20px}.layout{grid-template-columns:1fr;gap:24px;margin-top:32px}}</style></head><body><main><a class="brand" href="/${marketPath[market]}/">WEAR<span style="color:#777">WISE</span></a><article class="layout">${candidateImage ? `<img class="photo" src="${esc(candidateImage)}" alt="${esc(`${brand} ${productName}`.trim())}">` : ""}<div class="copy"><span class="eyebrow">CURATED FOR ${market}</span><h1>${esc(productName)}</h1>${brand ? `<p class="retailer">${esc(brand)}</p>` : ""}<p>${esc(description)}</p><p class="retailer">Sold by ${esc(retailer)}</p>${price ? `<p class="price">${esc(price)}</p>` : ""}<a class="cta" href="${esc(outbound)}" rel="sponsored noreferrer" target="_blank">Shop at ${esc(retailer)} ↗</a><p class="disclosure">Affiliate disclosure: WearWise may earn a commission if you buy through this link. The retailer handles checkout, payment, delivery, returns and current stock.</p><a class="back" href="/${marketPath[market]}/shop">Back to ${market} shopping</a></div></article></main></body></html>`,
    );
  } catch {
    response.statusCode = 503;
    response.end("Affiliate product preview is temporarily unavailable.");
  }
}
