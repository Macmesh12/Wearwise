import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ownerId = "c219bece-37e4-4357-a61d-0cb75674ed4c";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
const clean = (value: unknown, max = 500) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";
const slugify = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const countryCurrencies: Record<string, string> = {
  GH: "GHS",
  GB: "GBP",
  US: "USD",
  CA: "CAD",
};
const fieldNames = [
  "advertiser_product_id",
  "name",
  "description",
  "brand",
  "category",
  "image_urls",
  "retailer_name",
  "retailer_url",
  "tracking_url",
  "country_code",
  "price",
  "currency_code",
  "is_available",
  "last_verified_at",
  "external_transaction_id",
  "transaction_date",
  "order_amount",
  "order_currency",
  "commission_amount",
  "commission_currency",
  "transaction_status",
  "notes",
];

function parseCsv(text: string, separator = ",") {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((part) => part.trim())) rows.push(row);
      row = [];
    } else cell += char;
  }
  if (quoted) throw new Error("The CSV has an unclosed quoted field.");
  row.push(cell);
  if (row.some((part) => part.trim())) rows.push(row);
  if (rows.length < 2)
    throw new Error(
      "The file needs a header row and at least one product row.",
    );
  const headers = rows[0].map((value) => value.replace(/^\uFEFF/, "").trim());
  if (!headers.some(Boolean)) throw new Error("The CSV header row is empty.");
  return {
    headers,
    records: rows
      .slice(1)
      .map((values) =>
        Object.fromEntries(headers.map((key, i) => [key, values[i] ?? ""])),
      ),
  };
}

function safeFeedUrl(value: string) {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || parsed.username || parsed.password)
    return false;
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".test") ||
    host.endsWith(".lan")
  )
    return false;
  // Feed URLs are admin supplied, but still reject IP literals so the edge
  // function cannot be pointed at a private service or link-local address.
  if (
    host.startsWith("[") ||
    host.includes(":") ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
  )
    return false;
  return true;
}

async function fetchCsv(url: string) {
  if (!safeFeedUrl(url)) throw new Error("Use a public HTTPS feed URL.");
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(30000),
      headers: {
        accept:
          "text/csv,text/tab-separated-values,application/gzip,application/octet-stream,*/*",
      },
    });
  } catch {
    throw new Error(
      "Could not reach the saved feed. Check its address and retry.",
    );
  }
  if (response.status >= 300 && response.status < 400)
    throw new Error(
      "The feed redirected. Save the final HTTPS feed URL instead.",
    );
  if (!response.ok)
    throw new Error(`The feed returned HTTP ${response.status}.`);

  const length = Number(response.headers.get("content-length") ?? 0);
  const isGzip =
    url.toLowerCase().endsWith(".gz") ||
    (response.headers.get("content-type") ?? "").includes("gzip") ||
    (response.headers.get("content-disposition") ?? "")
      .toLowerCase()
      .includes(".gz");
  if (length > (isGzip ? 25_000_000 : 250_000_000))
    throw new Error(
      isGzip
        ? "The compressed feed is larger than the 25 MB limit."
        : "The feed is larger than the 250 MB import limit.",
    );

  if (isGzip) {
    if (typeof DecompressionStream === "undefined")
      throw new Error("Gzip feeds are not supported by this Edge runtime.");
    const decompressed = response.body?.pipeThrough(
      new DecompressionStream("gzip"),
    );
    if (!decompressed)
      throw new Error("The gzip feed could not be decompressed.");
    const text = await new Response(decompressed).text();
    if (new TextEncoder().encode(text).byteLength > 250_000_000)
      throw new Error(
        "The decompressed feed is larger than the 250 MB import limit.",
      );
    return text;
  }

  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > 250_000_000)
    throw new Error("The feed is larger than the 250 MB import limit.");
  return text;
}

function mappingFrom(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return {} as Record<string, string>;
  const mapping: Record<string, string> = {};
  for (const key of fieldNames) {
    const header = clean((value as Record<string, unknown>)[key], 120);
    if (header) mapping[key] = header;
  }
  return mapping;
}

function isTrue(value: string) {
  return ["true", "yes", "1", "available", "in stock"].includes(
    value.trim().toLowerCase(),
  );
}
function isoDate(value: string) {
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS")
    return new Response("ok", { headers: cors });
  if (request.method !== "POST") return reply(405, { error: "Use POST." });
  const url = Deno.env.get("SUPABASE_URL"),
    serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey =
    Deno.env.get("SUPABASE_ANON_KEY") ??
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ??
    request.headers.get("apikey");
  if (!url || !serviceKey || !anonKey)
    return reply(503, { error: "Affiliate import is not configured." });
  const bearer = request.headers.get("authorization") ?? "";
  const token = bearer.replace(/^Bearer\s+/i, "");
  if (!token)
    return reply(401, { error: "Sign in to the WearWise admin account." });
  const auth = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await auth.auth.getUser(token);
  if (authError || authData.user?.id !== ownerId)
    return reply(403, {
      error: "Only the WearWise admin can manage affiliate imports.",
    });
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const input = await request.json().catch(() => null);
  if (!input || typeof input !== "object")
    return reply(400, { error: "Review the import details and try again." });
  const action = clean(input.action, 40);

  if (action === "save_feed") {
    const programmeId = clean(input.programmeId, 60),
      feedUrl = clean(input.feedUrl, 2000),
      mapping = mappingFrom(input.mapping);
    if (!/^[0-9a-f-]{36}$/i.test(programmeId) || !safeFeedUrl(feedUrl))
      return reply(400, {
        error: "Choose a programme and provide a public HTTPS feed URL.",
      });
    const requestedFormat = clean(input.format, 10).toLowerCase();
    const feedFormat =
      requestedFormat === "tsv"
        ? "tsv"
        : requestedFormat === "gzip"
          ? "gzip"
          : "csv";
    const { error } = await admin
      .from("affiliate_feed_configs")
      .upsert(
        {
          programme_id: programmeId,
          feed_url: feedUrl,
          feed_format: feedFormat,
          field_mapping: mapping,
          is_active: true,
          last_error: "",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "programme_id" },
      );
    if (error)
      return reply(400, { error: "Could not save this feed configuration." });
    return reply(200, { ok: true, message: "Feed URL saved securely." });
  }

  if (action === "delete_feed") {
    const programmeId = clean(input.programmeId, 60);
    if (!/^[0-9a-f-]{36}$/i.test(programmeId))
      return reply(400, { error: "Choose a valid programme." });
    const { error } = await admin
      .from("affiliate_feed_configs")
      .delete()
      .eq("programme_id", programmeId);
    if (error)
      return reply(400, { error: "Could not remove the feed configuration." });
    return reply(200, { ok: true });
  }

  if (action === "get_feed_status") {
    const programmeId = clean(input.programmeId, 60);
    if (!/^[0-9a-f-]{36}$/i.test(programmeId))
      return reply(400, { error: "Choose a valid programme." });
    const { data, error } = await admin
      .from("affiliate_feed_configs")
      .select(
        "id,feed_format,is_active,last_tested_at,last_successful_import_at,last_error,updated_at",
      )
      .eq("programme_id", programmeId)
      .maybeSingle();
    if (error) return reply(400, { error: "Could not load feed status." });
    return reply(200, { configured: Boolean(data), feed: data ?? null });
  }

  if (action === "save_feed_mapping") {
    const programmeId = clean(input.programmeId, 60),
      mapping = mappingFrom(input.mapping);
    if (!/^[0-9a-f-]{36}$/i.test(programmeId))
      return reply(400, { error: "Choose a valid programme." });
    if (!mapping.name || !mapping.advertiser_product_id)
      return reply(400, {
        error: "Map the product name and advertiser product ID before saving.",
      });
    const { error } = await admin
      .from("affiliate_feed_configs")
      .update({ field_mapping: mapping, updated_at: new Date().toISOString() })
      .eq("programme_id", programmeId);
    if (error)
      return reply(400, { error: "Could not save the field mapping." });
    return reply(200, { ok: true });
  }

  if (action === "preview_csv") {
    const csvText = clean(input.csvText, 8_000_000),
      separator = clean(input.format, 4) === "tsv" ? "\t" : ",";
    if (!csvText || new TextEncoder().encode(csvText).byteLength > 8_000_000)
      return reply(400, {
        error: "Choose a CSV/TSV file no larger than 8 MB.",
      });
    try {
      const { headers, records } = parseCsv(csvText, separator);
      return reply(200, {
        headers,
        rowCount: records.length,
        preview: records.slice(0, 12),
      });
    } catch (cause) {
      return reply(400, {
        error:
          cause instanceof Error ? cause.message : "Could not read the file.",
      });
    }
  }

  if (
    ![
      "test_feed",
      "run_feed",
      "import_csv",
      "import_transactions_csv",
    ].includes(action)
  )
    return reply(400, {
      error: "That affiliate import action is not available.",
    });
  const programmeId = clean(input.programmeId, 60);
  if (!/^[0-9a-f-]{36}$/i.test(programmeId))
    return reply(400, { error: "Choose a valid advertiser programme." });
  const { data: programme, error: programmeError } = await admin
    .from("affiliate_programmes")
    .select("id,slug,advertiser_name,status")
    .eq("id", programmeId)
    .maybeSingle();
  if (programmeError || !programme)
    return reply(404, { error: "Advertiser programme not found." });

  let sourceText = "",
    source = "csv_upload",
    feedName = clean(input.feedName, 120) || "CSV upload",
    mapping = mappingFrom(input.mapping);
  let feedConfig: Record<string, any> | null = null;
  if (action === "test_feed" || action === "run_feed") {
    const { data, error } = await admin
      .from("affiliate_feed_configs")
      .select("id,feed_url,feed_format,field_mapping")
      .eq("programme_id", programmeId)
      .eq("is_active", true)
      .maybeSingle();
    if (error || !data)
      return reply(404, {
        error: "No active feed URL is configured for this programme.",
      });
    feedConfig = data;
    try {
      sourceText = await fetchCsv(String(data.feed_url));
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "Feed request failed.";
      await admin
        .from("affiliate_feed_configs")
        .update({
          last_tested_at: new Date().toISOString(),
          last_error: message,
          updated_at: new Date().toISOString(),
        })
        .eq("id", data.id);
      return reply(502, { error: message });
    }
    const separator = data.feed_format === "tsv" ? "\t" : ",";
    try {
      const parsed = parseCsv(sourceText, separator);
      if (action === "test_feed") {
        await admin
          .from("affiliate_feed_configs")
          .update({
            last_tested_at: new Date().toISOString(),
            last_error: "",
            updated_at: new Date().toISOString(),
          })
          .eq("id", data.id);
        return reply(200, {
          ok: true,
          headers: parsed.headers,
          rowCount: parsed.records.length,
          preview: parsed.records.slice(0, 8),
        });
      }
      source = "feed_url";
      feedName = "Saved product feed";
      mapping = mappingFrom(data.field_mapping);
    } catch (cause) {
      return reply(400, {
        error:
          cause instanceof Error
            ? cause.message
            : "The feed file could not be parsed.",
      });
    }
  } else {
    sourceText = clean(input.csvText, 8_000_000);
    if (
      !sourceText ||
      new TextEncoder().encode(sourceText).byteLength > 8_000_000
    )
      return reply(400, {
        error: "Choose a CSV/TSV file no larger than 8 MB.",
      });
  }

  const separator =
    (feedConfig?.feed_format ?? clean(input.format, 10)) === "tsv" ? "\t" : ",";
  let parsed: ReturnType<typeof parseCsv>;
  try {
    parsed = parseCsv(sourceText, separator);
  } catch (cause) {
    return reply(400, {
      error:
        cause instanceof Error
          ? cause.message
          : "The file could not be parsed.",
    });
  }

  const requestedLimit = Number(input.maxRows ?? 0);
  const maxRows =
    Number.isFinite(requestedLimit) && requestedLimit > 0
      ? Math.min(Math.floor(requestedLimit), 5000)
      : 0;
  if (action === "run_feed" && maxRows > 0 && parsed.records.length > maxRows) {
    parsed = {
      headers: parsed.headers,
      records: parsed.records.slice(0, maxRows),
    };
  }

  const isTransactionImport = action === "import_transactions_csv";
  if (
    isTransactionImport &&
    (!mapping.external_transaction_id ||
      !mapping.commission_amount ||
      !mapping.commission_currency)
  )
    return reply(400, {
      error:
        "Map the transaction ID, commission amount and commission currency before importing.",
    });
  if (!isTransactionImport && (!mapping.name || !mapping.advertiser_product_id))
    return reply(400, {
      error:
        "Map at least product name and advertiser product ID before importing.",
    });

  const { data: run, error: runError } = await admin
    .from("affiliate_import_runs")
    .insert({
      programme_id: programmeId,
      source,
      feed_name: feedName,
      status: "running",
      rows_detected: parsed.records.length,
    })
    .select("id")
    .single();
  if (runError || !run)
    return reply(500, { error: "Could not start the import history record." });
  let imported = 0,
    updated = 0,
    duplicates = 0,
    failed = 0;
  const errors: {
    row_number: number;
    record_data: Record<string, string>;
    error_message: string;
  }[] = [];
  const processed = new Set<string>();
  const value = (record: Record<string, string>, field: string) =>
    clean(
      mapping[field] ? record[mapping[field]] : "",
      field === "description" ? 3000 : 1000,
    );

  if (isTransactionImport) {
    for (let i = 0; i < parsed.records.length; i++) {
      const record = parsed.records[i];
      try {
        const externalId = value(record, "external_transaction_id");
        const commissionText = value(record, "commission_amount").replace(
          /[^0-9.-]/g,
          "",
        );
        const commission = Number(commissionText);
        const commissionCurrency = value(
          record,
          "commission_currency",
        ).toUpperCase();
        const country = value(record, "country_code").toUpperCase();
        const orderCurrency = value(record, "order_currency").toUpperCase();
        const orderText = value(record, "order_amount").replace(
          /[^0-9.-]/g,
          "",
        );
        const orderAmount = orderText ? Number(orderText) : null;
        if (!externalId)
          throw new Error(
            "Transaction ID is required to prevent duplicate report rows.",
          );
        if (!commissionText || !Number.isFinite(commission) || commission < 0)
          throw new Error(
            "Commission amount must be provided as a non-negative value.",
          );
        if (
          !(Object.values(countryCurrencies) as string[]).includes(
            commissionCurrency,
          )
        )
          throw new Error(
            "Map a supported commission currency (GHS, GBP, USD or CAD).",
          );
        if (country && !countryCurrencies[country])
          throw new Error("Country must be GH, GB, US or CA.");
        if (
          orderCurrency &&
          !(Object.values(countryCurrencies) as string[]).includes(
            orderCurrency,
          )
        )
          throw new Error("Order currency must be GHS, GBP, USD or CAD.");
        if (
          orderAmount !== null &&
          (!Number.isFinite(orderAmount) || orderAmount < 0)
        )
          throw new Error("Order amount must be zero or greater.");
        const rawStatus = value(record, "transaction_status")
          .toLowerCase()
          .replaceAll(" ", "_");
        const status = [
          "pending",
          "approved",
          "rejected",
          "paid",
          "unknown",
        ].includes(rawStatus)
          ? rawStatus
          : "unknown";
        const { error } = await admin
          .from("affiliate_transactions")
          .upsert(
            {
              programme_id: programmeId,
              external_transaction_id: externalId,
              country_code: country || null,
              transaction_date: isoDate(value(record, "transaction_date")),
              order_amount: orderAmount,
              order_currency: orderCurrency || null,
              commission_amount: commission,
              commission_currency: commissionCurrency,
              status,
              source:
                clean(input.reportSource, 80) || programme.advertiser_name,
              notes: value(record, "notes"),
              updated_at: new Date().toISOString(),
            },
            { onConflict: "programme_id,external_transaction_id" },
          );
        if (error) throw new Error("Could not save this report transaction.");
        imported++;
      } catch (cause) {
        failed++;
        errors.push({
          row_number: i + 2,
          record_data: record,
          error_message:
            cause instanceof Error
              ? cause.message
              : "This report row could not be imported.",
        });
      }
    }
    if (errors.length)
      await admin
        .from("affiliate_import_errors")
        .insert(errors.map((error) => ({ import_run_id: run.id, ...error })));
    const status =
      failed === 0
        ? "completed"
        : imported > 0
          ? "completed_with_errors"
          : "failed";
    await admin
      .from("affiliate_import_runs")
      .update({
        status,
        rows_imported: imported,
        duplicates_skipped: duplicates,
        rows_failed: failed,
        error_summary: failed
          ? `${failed} row(s) failed. Open this run to review them.`
          : "",
        completed_at: new Date().toISOString(),
      })
      .eq("id", run.id);
    return reply(200, {
      ok: failed === 0,
      runId: run.id,
      status,
      rowsDetected: parsed.records.length,
      imported,
      updated: 0,
      duplicatesSkipped: 0,
      failed,
      errors: errors.slice(0, 50),
    });
  }

  for (let i = 0; i < parsed.records.length; i++) {
    const record = parsed.records[i];
    const externalId = value(record, "advertiser_product_id");
    const name = value(record, "name");
    const mappedCountry = value(record, "country_code").toUpperCase();
    const defaultCountry = clean(input.defaultCountry, 10).toUpperCase() || "US";
    const country = mappedCountry && countryCurrencies[mappedCountry]
      ? mappedCountry
      : defaultCountry;
    const key = `${externalId.toLowerCase()}|${country}`;
    if (externalId && country && processed.has(key)) {
      duplicates++;
      continue;
    }
    if (externalId && country) processed.add(key);
    try {
      if (!externalId || !name)
        throw new Error(
          "Map a product name and advertiser product ID for this row.",
        );
      if (country && !countryCurrencies[country])
        throw new Error("Country must be GH, GB, US or CA.");
      const imageText = value(record, "image_urls");
      const images = imageText
        .split(/[|\n;]/)
        .map((image) => image.trim())
        .filter((image) => {
          try {
            return new URL(image).protocol === "https:";
          } catch {
            return false;
          }
        });
      const productFields = {
        name,
        description: value(record, "description"),
        brand: value(record, "brand"),
        category: value(record, "category"),
        image_urls: images,
        original_product_url: value(record, "retailer_url"),
        last_feed_updated_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      const { data: existing, error: existingError } = await admin
        .from("affiliate_products")
        .select("id,slug,status")
        .eq("programme_id", programmeId)
        .eq("advertiser_product_id", externalId)
        .maybeSingle();
      if (existingError)
        throw new Error("Could not check for an existing advertiser product.");
      let productId: string;
      if (existing) {
        const { error } = await admin
          .from("affiliate_products")
          .update({ ...productFields, status: "active" })
          .eq("id", existing.id);
        if (error)
          throw new Error("Could not update the existing affiliate product.");
        productId = existing.id;
        updated++;
      } else {
        const digest = new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(`${programmeId}:${externalId}`),
          ),
        );
        const suffix = [...digest.slice(0, 5)]
          .map((part) => part.toString(16).padStart(2, "0"))
          .join("");
        const base =
          slugify(`${name}-${programme.slug}`) || "affiliate-product";
        const { data: created, error } = await admin
          .from("affiliate_products")
          .insert({
            ...productFields,
            programme_id: programmeId,
            advertiser_product_id: externalId,
            slug: `${base.slice(0, 120)}-${suffix}`,
            status: "active",
          })
          .select("id")
          .single();
        if (error || !created)
          throw new Error(
            "Could not add the affiliate product; check for a duplicate product ID or URL slug.",
          );
        productId = created.id;
        imported++;
      }

      if (country) {
        const retailerName =
          value(record, "retailer_name") || programme.advertiser_name;
        const retailerUrl = value(record, "retailer_url");
        const trackingUrl = value(record, "tracking_url");
        const availabilityValue = value(record, "is_available");
        const available = availabilityValue ? isTrue(availabilityValue) : true;
        const priceText = value(record, "price");
        const explicitCurrency = value(record, "currency_code").toUpperCase();
        if (explicitCurrency && explicitCurrency !== countryCurrencies[country])
          throw new Error(
            "Currency does not match the country; no conversion was made.",
          );
        const price = priceText
          ? Number(priceText.replace(/[^0-9.-]/g, ""))
          : null;
        if (price !== null && (!Number.isFinite(price) || price < 0))
          throw new Error("Price must be a valid non-negative number.");
        if (retailerUrl && trackingUrl) {
          let retailer: URL, tracker: URL;
          try {
            retailer = new URL(retailerUrl);
            tracker = new URL(trackingUrl);
          } catch {
            throw new Error(
              "Retailer and affiliate tracking URLs must be valid HTTPS links.",
            );
          }
          if (retailer.protocol !== "https:" || tracker.protocol !== "https:")
            throw new Error(
              "Retailer and affiliate tracking URLs must use HTTPS.",
            );
          const { error } = await admin
            .from("affiliate_offers")
            .upsert(
              {
                product_id: productId,
                programme_id: programmeId,
                country_code: country,
                retailer_name: retailerName,
                retailer_url: retailer.toString(),
                tracking_url: tracker.toString(),
                price,
                currency_code: countryCurrencies[country],
                is_available: available,
                affiliate_program: programme.advertiser_name,
                last_verified_at: available
                  ? (isoDate(value(record, "last_verified_at")) ??
                    new Date().toISOString())
                  : null,
                status: "active",
                updated_at: new Date().toISOString(),
              },
              { onConflict: "product_id,country_code,retailer_name" },
            );
          if (error)
            throw new Error(
              "Could not save the retailer offer for this country.",
            );
        }
        await admin
          .from("affiliate_product_countries")
          .upsert(
            {
              product_id: productId,
              country_code: country,
              eligibility: available ? "verified" : "unverified",
              evidence_source: source,
              verified_at: available ? new Date().toISOString() : null,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "product_id,country_code" },
          );
      }
    } catch (cause) {
      failed++;
      errors.push({
        row_number: i + 2,
        record_data: record,
        error_message:
          cause instanceof Error
            ? cause.message
            : "This row could not be imported.",
      });
    }
  }

  if (errors.length)
    await admin
      .from("affiliate_import_errors")
      .insert(errors.map((error) => ({ import_run_id: run.id, ...error })));
  const status =
    failed === 0
      ? "completed"
      : imported + updated > 0
        ? "completed_with_errors"
        : "failed";
  const now = new Date().toISOString();
  await admin
    .from("affiliate_import_runs")
    .update({
      status,
      rows_imported: imported,
      rows_updated: updated,
      duplicates_skipped: duplicates,
      rows_failed: failed,
      error_summary: failed
        ? `${failed} row(s) failed. Open this run to review them.`
        : "",
      completed_at: now,
    })
    .eq("id", run.id);
  await admin
    .from("affiliate_programmes")
    .update({
      last_successful_import_at: imported + updated > 0 ? now : undefined,
      updated_at: now,
    })
    .eq("id", programmeId);
  if (feedConfig)
    await admin
      .from("affiliate_feed_configs")
      .update({
        last_tested_at: now,
        last_successful_import_at: imported + updated > 0 ? now : null,
        last_error: failed ? `${failed} row(s) failed.` : "",
        updated_at: now,
      })
      .eq("id", feedConfig.id);
  return reply(200, {
    ok: failed === 0,
    runId: run.id,
    status,
    rowsDetected: parsed.records.length,
    imported,
    updated,
    duplicatesSkipped: duplicates,
    failed,
    errors: errors.slice(0, 50),
  });
});
