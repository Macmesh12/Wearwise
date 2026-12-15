import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, OPTIONS" };
const message = (status: number, text: string) => new Response(text, { status, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "GET") return message(405, "Use GET.");
  const url = Deno.env.get("SUPABASE_URL"), serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return message(503, "Affiliate link is temporarily unavailable.");
  const input = new URL(request.url), offerId = input.searchParams.get("offer") ?? "", country = input.searchParams.get("country") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(offerId) || !["GH", "GB", "US", "CA"].includes(country)) return message(400, "This affiliate link is invalid.");

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: offer, error } = await admin.from("affiliate_offers")
    .select("id,product_id,country_code,tracking_url,is_available,last_verified_at,status,affiliate_products!inner(status)")
    .eq("id", offerId).eq("country_code", country).eq("status", "active").eq("is_available", true)
    .eq("affiliate_products.status", "active").maybeSingle();
  if (error || !offer || !offer.last_verified_at || new Date(offer.last_verified_at).getTime() < Date.now() - 90 * 86400000) {
    return message(404, "This item is not currently verified for your selected country.");
  }
  const { data: eligibility, error: eligibilityError } = await admin.from("affiliate_product_countries")
    .select("id")
    .eq("product_id", offer.product_id)
    .eq("country_code", offer.country_code)
    .eq("eligibility", "verified")
    .maybeSingle();
  if (eligibilityError || !eligibility) return message(404, "This item is not currently verified for your selected country.");
  let destination: URL;
  try { destination = new URL(offer.tracking_url); } catch { return message(503, "The retailer link needs to be updated."); }
  if (destination.protocol !== "https:") return message(503, "The retailer link needs to be updated.");

  const sourcePath = (() => {
    try { return new URL(request.headers.get("referer") ?? "/", url).pathname.slice(0, 240); }
    catch { return "/"; }
  })();
  await admin.from("affiliate_clicks").insert({ offer_id: offer.id, country_code: offer.country_code, source_path: sourcePath });
  return new Response(null, { status: 302, headers: { ...headers, Location: destination.toString(), "Cache-Control": "no-store" } });
});
