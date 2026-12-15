import type { IncomingMessage, ServerResponse } from "node:http";

export default async function handler(request: IncomingMessage, response: ServerResponse) {
  if (request.method !== "GET") {
    response.statusCode = 405;
    response.setHeader("Allow", "GET");
    response.end("Use GET.");
    return;
  }
  const requestUrl = new URL(request.url ?? "/", "https://wearwise.invalid");
  const offer = requestUrl.searchParams.get("id") ?? "";
  const country = requestUrl.searchParams.get("country") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(offer) || !["GH", "GB", "US", "CA"].includes(country)) {
    response.statusCode = 400;
    response.end("This affiliate link is invalid.");
    return;
  }
  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    response.statusCode = 503;
    response.end("Affiliate links are temporarily unavailable.");
    return;
  }
  try {
    const edgeUrl = new URL("/functions/v1/affiliate-redirect", supabaseUrl);
    edgeUrl.searchParams.set("offer", offer);
    edgeUrl.searchParams.set("country", country);
    const result = await fetch(edgeUrl, {
      method: "GET",
      redirect: "manual",
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, Accept: "text/plain" },
    });
    if (result.status !== 302) {
      response.statusCode = result.status;
      response.setHeader("Content-Type", "text/plain; charset=utf-8");
      response.end(await result.text());
      return;
    }
    const destination = result.headers.get("location");
    if (!destination || !destination.startsWith("https://")) {
      response.statusCode = 502;
      response.end("The retailer link is unavailable.");
      return;
    }
    response.statusCode = 302;
    response.setHeader("Location", destination);
    response.setHeader("Cache-Control", "no-store");
    response.end();
  } catch {
    response.statusCode = 503;
    response.end("Affiliate links are temporarily unavailable.");
  }
}
