import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
const text = (value: unknown, max = 2048) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json(405, { error: "Use POST." });

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey)
    return json(503, {
      error: "Store notifications are temporarily unavailable.",
    });

  const input = await request.json().catch(() => null);
  if (!input || typeof input !== "object")
    return json(400, { error: "Invalid notification preference." });

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const action = text(input.action, 20);

  if (action === "subscribe") {
    const subscription = input.subscription;
    if (!subscription || typeof subscription !== "object")
      return json(400, { error: "A browser push subscription is required." });
    const endpoint = text(subscription.endpoint);
    const keys = subscription.keys;
    if (
      !endpoint ||
      !/^https:\/\//i.test(endpoint) ||
      !keys ||
      typeof keys !== "object" ||
      !text(keys.p256dh, 256) ||
      !text(keys.auth, 256) ||
      text(input.consentTextVersion, 80) !== "daily-marketing-v1"
    ) {
      return json(400, {
        error: "Explicit daily marketing consent is required.",
      });
    }

    const { error } = await admin
      .from("customer_marketing_push_subscriptions")
      .upsert(
        {
          endpoint,
          subscription,
          user_agent: text(request.headers.get("user-agent"), 500),
          consent_text_version: "daily-marketing-v1",
          consented_at: new Date().toISOString(),
          is_active: true,
          unsubscribed_at: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "endpoint" },
      );
    if (error)
      return json(500, { error: "Could not save your notification choice." });
    return json(200, { ok: true, subscribed: true });
  }

  if (action === "unsubscribe") {
    const endpoint = text(input.endpoint);
    if (!endpoint || !/^https:\/\//i.test(endpoint))
      return json(400, { error: "A valid browser subscription is required." });
    const { error } = await admin
      .from("customer_marketing_push_subscriptions")
      .update({
        is_active: false,
        unsubscribed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("endpoint", endpoint);
    if (error)
      return json(500, { error: "Could not update your notification choice." });
    return json(200, { ok: true, subscribed: false });
  }

  return json(400, { error: "Choose subscribe or unsubscribe." });
});
