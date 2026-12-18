import type { IncomingMessage, ServerResponse } from "node:http";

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

  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.authorization !== `Bearer ${cronSecret}`) {
    response.statusCode = 401;
    response.end("Not authorized.");
    return;
  }

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    response.statusCode = 503;
    response.end("Daily marketing is not configured.");
    return;
  }

  try {
    const result = await fetch(
      `${supabaseUrl}/functions/v1/daily-customer-marketing`,
      {
        method: "POST",
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
          "Content-Type": "application/json",
          "x-marketing-cron-secret": cronSecret,
        },
        body: "{}",
      },
    );
    const payload = await result.json().catch(() => ({}));
    response.statusCode = result.status;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify(payload));
  } catch {
    response.statusCode = 502;
    response.end(
      JSON.stringify({ error: "Daily marketing sender unavailable." }),
    );
  }
}
