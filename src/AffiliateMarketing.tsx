import {
    ChangeEvent,
    FormEvent,
    useCallback,
    useEffect,
    useMemo,
    useState,
} from "react";
import {
    publicSupabaseAnonKey,
    publicSupabaseUrl,
    supabase,
} from "./lib/supabase";

type Market = "GH" | "GB" | "US" | "CA";
type Currency = "GHS" | "GBP" | "USD" | "CAD";
type Network = {
  id: string;
  name: string;
  slug: string;
  website_url: string;
  status: string;
};
type Programme = {
  id: string;
  network_id: string;
  advertiser_name: string;
  slug: string;
  external_programme_id: string;
  description: string;
  supported_countries: string[];
  status: string;
  last_successful_import_at: string | null;
};
type AffiliateProduct = {
  id: string;
  programme_id: string;
  advertiser_product_id: string | null;
  original_product_url: string;
  name: string;
  slug: string;
  description: string;
  brand: string;
  category: string;
  image_urls: string[];
  status: string;
  last_feed_updated_at: string | null;
};
type Offer = {
  id: string;
  product_id: string;
  programme_id: string;
  country_code: Market;
  retailer_name: string;
  retailer_url: string;
  tracking_url: string;
  price: number | string | null;
  currency_code: Currency;
  is_available: boolean;
  affiliate_program: string;
  commission_type: string;
  commission_value: number | string | null;
  commission_currency: Currency | null;
  last_verified_at: string | null;
  status: string;
};
type Run = {
  id: string;
  programme_id: string;
  source: string;
  feed_name: string;
  status: string;
  rows_detected: number;
  rows_imported: number;
  rows_updated: number;
  duplicates_skipped: number;
  rows_failed: number;
  error_summary: string;
  created_at: string;
};
type Transaction = {
  id: string;
  programme_id: string;
  external_transaction_id: string;
  country_code: Market | null;
  transaction_date: string | null;
  order_amount: number | string | null;
  order_currency: Currency | null;
  commission_amount: number | string;
  commission_currency: Currency;
  status: string;
  source: string;
};
type Payout = {
  id: string;
  programme_id: string;
  payout_reference: string;
  payout_date: string;
  amount: number | string;
  currency_code: Currency;
  source: string;
  notes: string;
};
type LegacyReport = {
  id: string;
  offer_id: string;
  report_date: string;
  source: string;
  reported_clicks: number;
  conversions: number;
  commission_amount: number | string;
  commission_currency: Currency;
};
type FeedMeta = {
  id: string;
  feed_format: string;
  is_active: boolean;
  last_tested_at: string | null;
  last_successful_import_at: string | null;
  last_error: string;
  updated_at: string;
};
type Analytics = {
  programme_count: number;
  active_programme_count: number;
  product_count: number;
  published_product_count: number;
  pending_product_count: number;
  click_count: number;
  conversion_count: number;
  commission_by_currency: { currency: Currency; amount: number }[];
  clicks_by_country: { country: Market; clicks: number }[];
  clicks_by_programme: {
    programme_id: string;
    programme: string;
    network: string;
    clicks: number;
  }[];
  clicks_by_network: { network_id: string; network: string; clicks: number }[];
  transactions_by_programme: {
    programme_id: string;
    programme: string;
    network: string;
    currency: Currency;
    conversions: number;
    commission: number;
  }[];
  clicks_by_day: { day: string; clicks: number }[];
  top_products: {
    product_id: string;
    name: string;
    programme: string;
    clicks: number;
  }[];
};

const markets: { code: Market; name: string; currency: Currency }[] = [
  { code: "GH", name: "Ghana", currency: "GHS" },
  { code: "GB", name: "United Kingdom", currency: "GBP" },
  { code: "US", name: "United States", currency: "USD" },
  { code: "CA", name: "Canada", currency: "CAD" },
];
const money = (amount: number | string, currency: Currency) =>
  new Intl.NumberFormat("en", { style: "currency", currency }).format(
    Number(amount),
  );
const slugify = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const productMapFields = [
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
] as const;
const transactionMapFields = [
  "external_transaction_id",
  "transaction_date",
  "country_code",
  "order_amount",
  "order_currency",
  "commission_amount",
  "commission_currency",
  "transaction_status",
  "notes",
] as const;

async function callImport(body: Record<string, unknown>) {
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken)
    throw new Error("Your admin session has expired. Sign in again.");
  const response = await fetch(
    `${publicSupabaseUrl}/functions/v1/affiliate-import`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: publicSupabaseAnonKey,
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
    },
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(result.error ?? "Affiliate import could not be completed.");
  return result;
}

function slugFromName(value: string) {
  return slugify(value) || `programme-${Date.now()}`;
}

export default function AffiliateMarketing() {
  const [section, setSection] = useState<
    "overview" | "programmes" | "catalogue" | "imports" | "reports"
  >("overview");
  const [networks, setNetworks] = useState<Network[]>([]),
    [programmes, setProgrammes] = useState<Programme[]>([]);
  const [products, setProducts] = useState<AffiliateProduct[]>([]),
    [offers, setOffers] = useState<Offer[]>([]);
  const [runs, setRuns] = useState<Run[]>([]),
    [transactions, setTransactions] = useState<Transaction[]>([]),
    [payouts, setPayouts] = useState<Payout[]>([]),
    [legacyReports, setLegacyReports] = useState<LegacyReport[]>([]);
  const [analytics, setAnalytics] = useState<Analytics | null>(null),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [search, setSearch] = useState(""),
    [programmeFilter, setProgrammeFilter] = useState("all"),
    [statusFilter, setStatusFilter] = useState("all"),
    [countryFilter, setCountryFilter] = useState("all"),
    [categoryFilter, setCategoryFilter] = useState("all"),
    [retailerFilter, setRetailerFilter] = useState("all");
  const [networkDialog, setNetworkDialog] = useState<Network | false | null>(
      null,
    ),
    [programmeDialog, setProgrammeDialog] = useState<Programme | false | null>(
      null,
    ),
    [productDialog, setProductDialog] = useState<
      AffiliateProduct | false | null
    >(null),
    [offerDialog, setOfferDialog] = useState<Offer | false | null>(null),
    [payoutDialog, setPayoutDialog] = useState(false),
    [legacyReportDialog, setLegacyReportDialog] = useState(false);
  const [selectedProgram, setSelectedProgram] = useState(""),
    [csvText, setCsvText] = useState(""),
    [csvName, setCsvName] = useState(""),
    [csvFormat, setCsvFormat] = useState("csv"),
    [headers, setHeaders] = useState<string[]>([]),
    [preview, setPreview] = useState<Record<string, string>[]>([]),
    [rowCount, setRowCount] = useState(0),
    [mapping, setMapping] = useState<Record<string, string>>({}),
    [importKind, setImportKind] = useState<"products" | "transactions">(
      "products",
    );
  const [feedUrl, setFeedUrl] = useState(""),
    [feedMeta, setFeedMeta] = useState<FeedMeta | null>(null),
    [feedConfigured, setFeedConfigured] = useState(false),
    [feedPreview, setFeedPreview] = useState<Record<string, string>[]>([]),
    [feedHeaders, setFeedHeaders] = useState<string[]>([]),
    [feedRows, setFeedRows] = useState(0),
    [feedFormat, setFeedFormat] = useState("gzip"),
    [feedRowLimit, setFeedRowLimit] = useState(500),
    [checkedRows, setCheckedRows] = useState<string[]>([]),
    [selectedRun, setSelectedRun] = useState("");
  const [reportProgramme, setReportProgramme] = useState("all"),
    [reportNetwork, setReportNetwork] = useState("all"),
    [reportCountry, setReportCountry] = useState("all"),
    [reportFrom, setReportFrom] = useState(""),
    [reportTo, setReportTo] = useState("");

  const say = (text: string) => {
    setMessage(text);
    setError("");
    window.setTimeout(() => setMessage(""), 5000);
  };
  const fail = (text: string) => {
    setError(text);
    setMessage("");
  };
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const [n, pr, p, o, r, tx, py, old, dashboard] = await Promise.all([
      supabase
        .from("affiliate_networks")
        .select("id,name,slug,website_url,status")
        .order("name"),
      supabase
        .from("affiliate_programmes")
        .select(
          "id,network_id,advertiser_name,slug,external_programme_id,description,supported_countries,status,last_successful_import_at",
        )
        .order("advertiser_name"),
      supabase
        .from("affiliate_products")
        .select(
          "id,programme_id,advertiser_product_id,original_product_url,name,slug,description,brand,category,image_urls,status,last_feed_updated_at",
        )
        .order("created_at", { ascending: false })
        .limit(3000),
      supabase
        .from("affiliate_offers")
        .select(
          "id,product_id,programme_id,country_code,retailer_name,retailer_url,tracking_url,price,currency_code,is_available,affiliate_program,commission_type,commission_value,commission_currency,last_verified_at,status",
        )
        .order("created_at", { ascending: false })
        .limit(5000),
      supabase
        .from("affiliate_import_runs")
        .select(
          "id,programme_id,source,feed_name,status,rows_detected,rows_imported,rows_updated,duplicates_skipped,rows_failed,error_summary,created_at",
        )
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("affiliate_transactions")
        .select(
          "id,programme_id,external_transaction_id,country_code,transaction_date,order_amount,order_currency,commission_amount,commission_currency,status,source",
        )
        .order("transaction_date", { ascending: false })
        .limit(5000),
      supabase
        .from("affiliate_payouts")
        .select(
          "id,programme_id,payout_reference,payout_date,amount,currency_code,source,notes",
        )
        .order("payout_date", { ascending: false })
        .limit(1000),
      supabase
        .from("affiliate_network_reports")
        .select(
          "id,offer_id,report_date,source,reported_clicks,conversions,commission_amount,commission_currency",
        )
        .order("report_date", { ascending: false })
        .limit(2000),
      supabase.rpc("get_affiliate_analytics_summary"),
    ]);
    const firstError =
      n.error ??
      pr.error ??
      p.error ??
      o.error ??
      r.error ??
      tx.error ??
      py.error ??
      old.error ??
      dashboard.error;
    if (firstError)
      setError(`Affiliate data could not load: ${firstError.message}`);
    setNetworks((n.data ?? []) as Network[]);
    setProgrammes((pr.data ?? []) as Programme[]);
    setProducts((p.data ?? []) as AffiliateProduct[]);
    setOffers((o.data ?? []) as Offer[]);
    setRuns((r.data ?? []) as Run[]);
    setTransactions((tx.data ?? []) as Transaction[]);
    setPayouts((py.data ?? []) as Payout[]);
    setLegacyReports((old.data ?? []) as LegacyReport[]);
    setAnalytics((dashboard.data ?? null) as Analytics | null);
    if (!selectedProgram && pr.data?.[0]) setSelectedProgram(pr.data[0].id);
    setLoading(false);
  }, [selectedProgram]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const refreshAfterAiAction = () => {
      void load();
    };
    window.addEventListener(
      "wearwise-ai-action-completed",
      refreshAfterAiAction,
    );
    return () =>
      window.removeEventListener(
        "wearwise-ai-action-completed",
        refreshAfterAiAction,
      );
  }, [load]);
  useEffect(() => {
    if (!selectedProgram) {
      setFeedMeta(null);
      setFeedConfigured(false);
      return;
    }
    let alive = true;
    void callImport({ action: "get_feed_status", programmeId: selectedProgram })
      .then((result) => {
        if (alive) {
          setFeedMeta(result.feed);
          setFeedConfigured(Boolean(result.configured));
        }
      })
      .catch((cause) => {
        if (alive)
          fail(
            cause instanceof Error
              ? cause.message
              : "Could not load feed details.",
          );
      });
    return () => {
      alive = false;
    };
  }, [selectedProgram]);

  const networkMap = useMemo(
    () => new Map(networks.map((row) => [row.id, row])),
    [networks],
  );
  const programmeMap = useMemo(
    () => new Map(programmes.map((row) => [row.id, row])),
    [programmes],
  );
  const productMap = useMemo(
    () => new Map(products.map((row) => [row.id, row])),
    [products],
  );
  const offerMap = useMemo(
    () => new Map(offers.map((row) => [row.id, row])),
    [offers],
  );
  const categories = [
    ...new Set(products.map((row) => row.category).filter(Boolean)),
  ].sort();
  const retailers = [
    ...new Set(offers.map((row) => row.retailer_name).filter(Boolean)),
  ].sort();
  const filteredProducts = products.filter((row) => {
    const productOffers = offers.filter((offer) => offer.product_id === row.id);
    return (
      (programmeFilter === "all" || row.programme_id === programmeFilter) &&
      (statusFilter === "all" || row.status === statusFilter) &&
      (countryFilter === "all" ||
        productOffers.some((offer) => offer.country_code === countryFilter)) &&
      (categoryFilter === "all" || row.category === categoryFilter) &&
      (retailerFilter === "all" ||
        productOffers.some(
          (offer) => offer.retailer_name === retailerFilter,
        )) &&
      `${row.name} ${row.brand} ${row.category} ${row.advertiser_product_id ?? ""}`
        .toLowerCase()
        .includes(search.toLowerCase())
    );
  });
  const published = products.filter((row) => row.status === "active").length;
  const pending = products.filter(
    (row) => row.status === "pending_review",
  ).length;
  const trackedClickCount = analytics?.click_count ?? 0;
  const commissionText = analytics?.commission_by_currency?.length
    ? analytics.commission_by_currency
        .map((row) => money(row.amount, row.currency))
        .join(" · ")
    : "Not reported";
  const runErrors = runs.find((row) => row.id === selectedRun);
  const filteredTransactions = transactions.filter((row) => {
    const program = programmeMap.get(row.programme_id);
    const transactionDate = row.transaction_date?.slice(0, 10) ?? "";
    return (
      (reportProgramme === "all" || row.programme_id === reportProgramme) &&
      (reportNetwork === "all" || program?.network_id === reportNetwork) &&
      (reportCountry === "all" || row.country_code === reportCountry) &&
      (!reportFrom || transactionDate >= reportFrom) &&
      (!reportTo || transactionDate <= reportTo)
    );
  });

  async function submitNetwork(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget),
      id =
        networkDialog && typeof networkDialog === "object"
          ? networkDialog.id
          : null;
    const name = String(form.get("name") ?? "").trim(),
      website = String(form.get("website_url") ?? "").trim();
    const values = {
      name,
      slug: slugFromName(String(form.get("slug") ?? "").trim() || name),
      website_url: website,
      status: String(form.get("status") ?? "active"),
      updated_at: new Date().toISOString(),
    };
    const result = id
      ? await supabase.from("affiliate_networks").update(values).eq("id", id)
      : await supabase.from("affiliate_networks").insert(values);
    if (result.error) fail(result.error.message);
    else {
      say("Affiliate network saved.");
      setNetworkDialog(null);
      await load();
    }
    setBusy(false);
  }
  async function submitProgramme(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget),
      id =
        programmeDialog && typeof programmeDialog === "object"
          ? programmeDialog.id
          : null;
    const name = String(form.get("advertiser_name") ?? "").trim(),
      countryCodes = form.getAll("supported_countries").map(String);
    const externalId = String(form.get("external_programme_id") ?? "").trim();
    const values = {
      network_id: String(form.get("network_id")),
      advertiser_name: name,
      slug: slugFromName(String(form.get("slug") ?? "").trim() || name),
      external_programme_id: externalId,
      description: String(form.get("description") ?? "").trim(),
      supported_countries: countryCodes,
      status: String(form.get("status") ?? "pending"),
      updated_at: new Date().toISOString(),
    };
    const result = id
      ? await supabase.from("affiliate_programmes").update(values).eq("id", id)
      : await supabase.from("affiliate_programmes").insert(values);
    if (result.error) fail(result.error.message);
    else {
      say("Advertiser programme saved.");
      setProgrammeDialog(null);
      await load();
    }
    setBusy(false);
  }
  async function submitProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget),
      id =
        productDialog && typeof productDialog === "object"
          ? productDialog.id
          : null,
      name = String(form.get("name") ?? "").trim();
    const imageUrls = String(form.get("image_urls") ?? "")
      .split(/\r?\n/)
      .map((part) => part.trim())
      .filter((part) => {
        try {
          return new URL(part).protocol === "https:";
        } catch {
          return false;
        }
      });
    const values = {
      programme_id: String(form.get("programme_id")),
      advertiser_product_id:
        String(form.get("advertiser_product_id") ?? "").trim() || null,
      original_product_url: String(
        form.get("original_product_url") ?? "",
      ).trim(),
      name,
      slug: id
        ? (productDialog as AffiliateProduct).slug
        : `${slugFromName(name)}-${crypto.randomUUID().slice(0, 8)}`,
      description: String(form.get("description") ?? "").trim(),
      brand: String(form.get("brand") ?? "").trim(),
      category: String(form.get("category") ?? "").trim(),
      image_urls: imageUrls,
      status: String(form.get("status") ?? "draft"),
      updated_at: new Date().toISOString(),
    };
    const result = id
      ? await supabase.from("affiliate_products").update(values).eq("id", id)
      : await supabase.from("affiliate_products").insert(values);
    if (result.error) fail(result.error.message);
    else {
      say("Affiliate product saved.");
      setProductDialog(null);
      await load();
    }
    setBusy(false);
  }
  async function submitOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget),
      id =
        offerDialog && typeof offerDialog === "object" ? offerDialog.id : null,
      productId = String(form.get("product_id")),
      country = String(form.get("country_code")) as Market;
    const market = markets.find((row) => row.code === country)!;
    const lastDate = String(form.get("last_verified_at") ?? "");
    const available = form.get("is_available") === "on";
    const retailerUrl = String(form.get("retailer_url") ?? "").trim(),
      trackingUrl = String(form.get("tracking_url") ?? "").trim();
    if (
      ![retailerUrl, trackingUrl].every((value) => {
        try {
          return new URL(value).protocol === "https:";
        } catch {
          return false;
        }
      })
    ) {
      fail("Retailer and affiliate tracking URLs must use HTTPS.");
      setBusy(false);
      return;
    }
    const values = {
      product_id: productId,
      programme_id: productMap.get(productId)?.programme_id,
      country_code: country,
      retailer_name: String(form.get("retailer_name") ?? "").trim(),
      retailer_url: retailerUrl,
      tracking_url: trackingUrl,
      price: String(form.get("price") ?? "").trim()
        ? Number(form.get("price"))
        : null,
      currency_code: market.currency,
      is_available: available,
      affiliate_program:
        programmeMap.get(productMap.get(productId)?.programme_id ?? "")
          ?.advertiser_name ?? "",
      commission_type: String(form.get("commission_type") ?? "unknown"),
      commission_value: String(form.get("commission_value") ?? "").trim()
        ? Number(form.get("commission_value"))
        : null,
      commission_currency: market.currency,
      last_verified_at: lastDate
        ? new Date(`${lastDate}T12:00:00Z`).toISOString()
        : null,
      status: String(form.get("status") ?? "draft"),
      updated_at: new Date().toISOString(),
    };
    const result = id
      ? await supabase.from("affiliate_offers").update(values).eq("id", id)
      : await supabase
          .from("affiliate_offers")
          .upsert(values, {
            onConflict: "product_id,country_code,retailer_name",
          });
    if (result.error) {
      fail(result.error.message);
      setBusy(false);
      return;
    }
    const isVerified =
      available &&
      Boolean(lastDate) &&
      new Date(`${lastDate}T23:59:59Z`).getTime() > Date.now() - 90 * 86400000;
    const countrySave = await supabase
      .from("affiliate_product_countries")
      .upsert(
        {
          product_id: productId,
          country_code: country,
          eligibility: isVerified ? "verified" : "unverified",
          evidence_source: "manual admin verification",
          verified_at: isVerified
            ? new Date(`${lastDate}T12:00:00Z`).toISOString()
            : null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "product_id,country_code" },
      );
    if (countrySave.error) fail(countrySave.error.message);
    else {
      say("Country offer and eligibility saved.");
      setOfferDialog(null);
      await load();
    }
    setBusy(false);
  }
  async function changeProductStatus(row: AffiliateProduct, status: string) {
    const { error: updateError } = await supabase
      .from("affiliate_products")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    if (updateError) fail(updateError.message);
    else {
      say(`Product moved to ${status.replaceAll("_", " ")}.`);
      await load();
    }
  }
  async function bulkStatus(status: string) {
    if (!checkedRows.length) return;
    setBusy(true);
    const { error: updateError } = await supabase
      .from("affiliate_products")
      .update({ status, updated_at: new Date().toISOString() })
      .in("id", checkedRows);
    if (updateError) fail(updateError.message);
    else {
      say(`${checkedRows.length} product(s) updated.`);
      setCheckedRows([]);
      await load();
    }
    setBusy(false);
  }
  async function refreshFeedStatus(programmeId = selectedProgram) {
    if (!programmeId) return;
    try {
      const result = await callImport({
        action: "get_feed_status",
        programmeId,
      });
      setFeedMeta(result.feed);
      setFeedConfigured(Boolean(result.configured));
    } catch (cause) {
      fail(
        cause instanceof Error ? cause.message : "Could not load feed status.",
      );
    }
  }
  async function readCsv(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const isGzip =
      file.name.toLowerCase().endsWith(".gz") ||
      file.type === "application/gzip";
    if (file.size > (isGzip ? 25_000_000 : 8_000_000)) {
      fail(
        isGzip
          ? "Gzip feeds must be 25 MB or smaller."
          : "CSV/TSV files must be 8 MB or smaller.",
      );
      return;
    }
    try {
      if (isGzip) {
        if (typeof DecompressionStream === "undefined")
          throw new Error(
            "This browser cannot decompress gzip feeds. Use Chrome or Edge.",
          );
        const decompressed = file
          .stream()
          .pipeThrough(new DecompressionStream("gzip"));
        const text = await new Response(decompressed).text();
        if (new TextEncoder().encode(text).byteLength > 250_000_000)
          throw new Error("The decompressed feed is larger than 250 MB.");
        setCsvFormat("csv");
        setCsvName(file.name);
        setCsvText(text);
      } else {
        setCsvFormat(file.name.toLowerCase().endsWith(".tsv") ? "tsv" : "csv");
        setCsvName(file.name);
        setCsvText(await file.text());
      }
      setHeaders([]);
      setPreview([]);
      setMapping({});
      setRowCount(0);
    } catch (cause) {
      fail(
        cause instanceof Error
          ? cause.message
          : "Could not read the selected feed.",
      );
    }
  }
  async function previewUpload() {
    if (!csvText) {
      fail("Choose a CSV or TSV file first.");
      return;
    }
    setBusy(true);
    try {
      const result = await callImport({
        action: "preview_csv",
        csvText,
        format: csvFormat,
      });
      setHeaders(result.headers ?? []);
      setPreview(result.preview ?? []);
      setRowCount(Number(result.rowCount ?? 0));
      const guessed: Record<string, string> = {};
      const aliases: Record<string, string[]> = {
        advertiser_product_id: [
          "product id",
          "product_id",
          "aw_product_id",
          "id",
          "sku",
          "merchant_product_id",
        ],
        name: ["product name", "name", "title"],
        description: [
          "description",
          "product description",
          "product_short_description",
        ],
        brand: ["brand", "manufacturer", "brand_name"],
        category: [
          "category",
          "product category",
          "google_product_category",
          "merchant_category",
          "category_name",
        ],
        image_urls: [
          "image url",
          "image_url",
          "image",
          "image_urls",
          "merchant_image_url",
          "merchant_thumb_url",
          "aw_image_url",
          "large_image",
          "image_link",
          "lifestyle_image_link",
        ],
        retailer_name: [
          "retailer",
          "retailer name",
          "advertiser",
          "merchant_name",
          "advertiser_name",
        ],
        retailer_url: [
          "product url",
          "product_url",
          "retailer_url",
          "url",
          "merchant_deep_link",
          "merchant_link",
          "link",
        ],
        tracking_url: [
          "tracking url",
          "tracking_url",
          "affiliate url",
          "deeplink",
          "aw_deep_link",
          "aw_mobile_link",
        ],
        country_code: [
          "country",
          "country code",
          "country_code",
          "market",
          "ships_from_country",
          "language",
        ],
        price: [
          "price",
          "sale price",
          "search_price",
          "store_price",
          "display_price",
          "sale_price",
        ],
        currency_code: ["currency", "currency code", "currency_code"],
        is_available: [
          "available",
          "availability",
          "is_available",
          "in stock",
          "stock_status",
          "in_stock",
        ],
        external_transaction_id: [
          "transaction id",
          "transaction_id",
          "order id",
          "id",
        ],
        transaction_date: ["transaction date", "transaction_date", "date"],
        order_amount: ["order amount", "sale amount", "order_amount"],
        order_currency: ["order currency", "currency"],
        commission_amount: [
          "commission",
          "commission amount",
          "commission_amount",
        ],
        commission_currency: [
          "commission currency",
          "commission_currency",
          "currency",
        ],
        transaction_status: ["status", "transaction status"],
        notes: ["notes", "comment"],
      };
      for (const field of thisFields(importKind)) {
        const normalized = result.headers.map((header: string) =>
          header.toLowerCase().replaceAll("_", " "),
        );
        const found = aliases[field]
          ?.map((alias) => normalized.indexOf(alias))
          .find((index) => index >= 0);
        if (found !== undefined) guessed[field] = result.headers[found];
      }
      setMapping(guessed);
      say(
        `Read ${result.rowCount} rows from ${csvName || "the file"}. Check the field mapping before importing.`,
      );
    } catch (cause) {
      fail(
        cause instanceof Error ? cause.message : "Could not preview the file.",
      );
    }
    setBusy(false);
  }
  async function importUpload() {
    if (!csvText || !selectedProgram) {
      fail("Choose an advertiser programme and CSV file.");
      return;
    }
    const required =
      importKind === "products"
        ? ["name", "advertiser_product_id"]
        : [
            "external_transaction_id",
            "commission_amount",
            "commission_currency",
          ];
    if (required.some((field) => !mapping[field])) {
      fail(
        `Map the required ${importKind === "products" ? "product name and advertiser product ID" : "transaction ID, commission amount and currency"} first.`,
      );
      return;
    }
    setBusy(true);
    try {
      const result = await callImport({
        action:
          importKind === "products" ? "import_csv" : "import_transactions_csv",
        programmeId: selectedProgram,
        csvText,
        format: csvFormat,
        feedName: csvName,
        reportSource: programmes.find((row) => row.id === selectedProgram)
          ?.advertiser_name,
        mapping,
        defaultCountry: "US",
      });
      say(
        `Import complete: ${result.imported} new, ${result.updated} updated, ${result.failed} failed. The selected file and mapping remain available so you can review or retry it.`,
      );
      await load();
    } catch (cause) {
      fail(cause instanceof Error ? cause.message : "Import failed.");
    }
    setBusy(false);
  }
  async function saveFeed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProgram) {
      fail("Choose an advertiser programme first.");
      return;
    }
    setBusy(true);
    try {
      await callImport({
        action: "save_feed",
        programmeId: selectedProgram,
        feedUrl,
        format: feedFormat,
        mapping,
      });
      setFeedUrl("");
      say("Feed URL saved securely. It will not be returned to the browser.");
      await refreshFeedStatus();
    } catch (cause) {
      fail(cause instanceof Error ? cause.message : "Could not save feed URL.");
    }
    setBusy(false);
  }
  async function testOrRunFeed(action: "test_feed" | "run_feed") {
    if (!selectedProgram) return;
    setBusy(true);
    try {
      const result = await callImport({
        action,
        programmeId: selectedProgram,
        maxRows: feedRowLimit,
        defaultCountry: "US",
      });
      if (action === "test_feed") {
        setFeedHeaders(result.headers ?? []);
        setFeedPreview(result.preview ?? []);
        setFeedRows(Number(result.rowCount ?? 0));
        say(
          `Feed connection works: ${result.rowCount} rows found. Map its columns before importing.`,
        );
      } else {
        say(
          `Pilot feed import complete: ${result.imported} new, ${result.updated} updated, ${result.failed} failed. Only the first ${feedRowLimit} rows were processed.`,
        );
        setFeedPreview([]);
        await load();
        await refreshFeedStatus();
      }
    } catch (cause) {
      fail(cause instanceof Error ? cause.message : "Feed action failed.");
      await refreshFeedStatus();
    }
    setBusy(false);
  }
  async function saveFeedMapping() {
    if (!selectedProgram) return;
    setBusy(true);
    try {
      await callImport({
        action: "save_feed_mapping",
        programmeId: selectedProgram,
        mapping,
      });
      say("Feed field mapping saved securely.");
      await refreshFeedStatus();
    } catch (cause) {
      fail(
        cause instanceof Error ? cause.message : "Could not save feed mapping.",
      );
    }
    setBusy(false);
  }
  async function removeFeed() {
    if (
      !selectedProgram ||
      !window.confirm(
        "Remove this saved feed URL? Imported products will remain.",
      )
    )
      return;
    setBusy(true);
    try {
      await callImport({ action: "delete_feed", programmeId: selectedProgram });
      setFeedConfigured(false);
      setFeedMeta(null);
      say("Saved feed URL removed.");
    } catch (cause) {
      fail(cause instanceof Error ? cause.message : "Could not remove feed.");
    }
    setBusy(false);
  }
  async function submitPayout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget),
      currency = String(form.get("currency_code")) as Currency;
    const result = await supabase
      .from("affiliate_payouts")
      .insert({
        programme_id: String(form.get("programme_id")),
        payout_reference: String(form.get("payout_reference") ?? "").trim(),
        payout_date: String(form.get("payout_date")),
        amount: Number(form.get("amount")),
        currency_code: currency,
        source: String(form.get("source") ?? "manual"),
        notes: String(form.get("notes") ?? "").trim(),
      });
    if (result.error) fail(result.error.message);
    else {
      say("Payout recorded separately from reported commission.");
      setPayoutDialog(false);
      await load();
    }
    setBusy(false);
  }
  async function submitLegacyReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget),
      offer = offerMap.get(String(form.get("offer_id")));
    if (!offer) {
      fail("Choose the country offer covered by this report.");
      setBusy(false);
      return;
    }
    const result = await supabase
      .from("affiliate_network_reports")
      .upsert(
        {
          offer_id: offer.id,
          report_date: String(form.get("report_date")),
          source: String(form.get("source") ?? "").trim() || "manual",
          reported_clicks: Number(form.get("reported_clicks") ?? 0),
          conversions: Number(form.get("conversions") ?? 0),
          commission_amount: Number(form.get("commission_amount") ?? 0),
          commission_currency: offer.currency_code,
          notes: String(form.get("notes") ?? "").trim(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "offer_id,report_date,source" },
      );
    if (result.error) fail(result.error.message);
    else {
      say("Daily network totals saved as a separate report summary.");
      setLegacyReportDialog(false);
      await load();
    }
    setBusy(false);
  }

  return (
    <div className="affiliate-marketing">
      <div className="a-page-head">
        <div>
          <span>PARTNERSHIPS / AFFILIATE MARKETING</span>
          <h1>Affiliate Marketing</h1>
        </div>
        <div className="affiliate-head-actions">
          <button className="a-button light" onClick={() => void load()}>
            Refresh data
          </button>
          <button
            className="a-button dark"
            onClick={() => setProgrammeDialog(false)}
            disabled={!networks.length}
          >
            + Add programme
          </button>
        </div>
      </div>
      {message && (
        <div className="admin-data-notice" role="status">
          {message}
        </div>
      )}
      {error && (
        <div className="admin-data-error" role="alert">
          {error}
        </div>
      )}
      <nav className="affiliate-nav" aria-label="Affiliate marketing pages">
        {(
          [
            ["overview", "Overview"],
            ["programmes", "Programmes"],
            ["catalogue", "Products"],
            ["imports", "Feeds & imports"],
            ["reports", "Reports & payouts"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            className={section === id ? "active" : ""}
            onClick={() => setSection(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      {section === "overview" && (
        <>
          <section className="affiliate-summary">
            <Kpi
              label="PROGRAMMES"
              value={analytics?.programme_count ?? programmes.length}
              detail={`${analytics?.active_programme_count ?? 0} active`}
            />
            <Kpi
              label="IMPORTED PRODUCTS"
              value={analytics?.product_count ?? products.length}
              detail={`${published} published · ${pending} pending review`}
            />
            <Kpi
              label="TRACKED CLICKS"
              value={trackedClickCount}
              detail="Recorded by WearWise redirect links"
            />
            <Kpi
              label="REPORTED CONVERSIONS"
              value={analytics?.conversion_count ?? transactions.length}
              detail="From imported network reports"
            />
            <Kpi
              label="REPORTED COMMISSION"
              value={commissionText}
              detail="Shown per currency; not a payout total"
            />
          </section>
          <div className="affiliate-performance-grid">
            <section className="a-panel table-panel">
              <div className="panel-head">
                <h2>Performance by programme</h2>
              </div>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>NETWORK / PROGRAMME</th>
                      <th>CLICKS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(analytics?.clicks_by_programme ?? []).map((row) => (
                      <tr key={row.programme_id}>
                        <td>
                          {row.network}
                          <small className="affiliate-subline">
                            {row.programme}
                          </small>
                        </td>
                        <td>{row.clicks.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!analytics?.clicks_by_programme?.length && (
                  <p className="admin-empty-state">
                    No tracked clicks recorded yet.
                  </p>
                )}
              </div>
            </section>
            <section className="a-panel table-panel">
              <div className="panel-head">
                <h2>Performance by country</h2>
              </div>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>COUNTRY</th>
                      <th>CLICKS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(analytics?.clicks_by_country ?? []).map((row) => (
                      <tr key={row.country}>
                        <td>
                          {markets.find((m) => m.code === row.country)?.name ??
                            row.country}
                        </td>
                        <td>{row.clicks.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!analytics?.clicks_by_country?.length && (
                  <p className="admin-empty-state">
                    Country totals appear as real clicks are recorded.
                  </p>
                )}
              </div>
            </section>
            <section className="a-panel table-panel">
              <div className="panel-head">
                <h2>Most-clicked products</h2>
              </div>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>PRODUCT</th>
                      <th>CLICKS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(analytics?.top_products ?? []).map((row) => (
                      <tr key={row.product_id}>
                        <td>
                          {row.name}
                          <small className="affiliate-subline">
                            {row.programme}
                          </small>
                        </td>
                        <td>{row.clicks.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!analytics?.top_products?.length && (
                  <p className="admin-empty-state">
                    Product rankings appear after visitors use affiliate links.
                  </p>
                )}
              </div>
            </section>
            <section className="a-panel table-panel">
              <div className="panel-head">
                <h2>Performance by network</h2>
              </div>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>NETWORK</th>
                      <th>CLICKS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(analytics?.clicks_by_network ?? []).map((row) => (
                      <tr key={row.network_id}>
                        <td>{row.network}</td>
                        <td>{row.clicks.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!analytics?.clicks_by_network?.length && (
                  <p className="admin-empty-state">
                    Network clicks appear after retailer links are used.
                  </p>
                )}
              </div>
            </section>
            <section className="a-panel table-panel">
              <div className="panel-head">
                <h2>Conversions by programme</h2>
              </div>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>PROGRAMME / NETWORK</th>
                      <th>CONVERSIONS</th>
                      <th>COMMISSION</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(analytics?.transactions_by_programme ?? []).map(
                      (row, index) => (
                        <tr
                          key={`${row.programme_id}-${row.currency}-${index}`}
                        >
                          <td>
                            {row.programme}
                            <small className="affiliate-subline">
                              {row.network}
                            </small>
                          </td>
                          <td>{row.conversions.toLocaleString()}</td>
                          <td>{money(row.commission, row.currency)}</td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
                {!analytics?.transactions_by_programme?.length && (
                  <p className="admin-empty-state">
                    Conversions and commission appear after you import network
                    reports.
                  </p>
                )}
              </div>
            </section>
          </div>
          <section className="a-panel affiliate-chart-panel">
            <div className="panel-head">
              <h2>Clicks over the last 30 days</h2>
            </div>
            {analytics?.clicks_by_day?.length ? (
              <div className="affiliate-click-chart">
                {analytics.clicks_by_day.map((point) => (
                  <div
                    className="affiliate-click-day"
                    key={point.day}
                    title={`${point.day}: ${point.clicks} clicks`}
                  >
                    <span
                      style={{
                        height: `${Math.max(3, (point.clicks / Math.max(...analytics.clicks_by_day.map((item) => item.clicks), 1)) * 100)}%`,
                      }}
                    />
                    <small>{new Date(`${point.day}T12:00:00`).getDate()}</small>
                  </div>
                ))}
              </div>
            ) : (
              <p className="admin-empty-state">
                Daily activity will appear as affiliate clicks are tracked.
              </p>
            )}
          </section>
          <section className="a-panel table-panel">
            <div className="panel-head">
              <h2>Recent imports</h2>
              <button
                className="table-link"
                onClick={() => setSection("imports")}
              >
                Manage imports
              </button>
            </div>
            <RunTable
              runs={runs.slice(0, 8)}
              programmes={programmeMap}
              onInspect={setSelectedRun}
            />
          </section>
        </>
      )}

      {section === "programmes" && (
        <>
          <div className="affiliate-toolbar">
            <p>
              Keep each retailer programme and its products, feed and reporting
              separate.
            </p>
            <div>
              <button
                className="a-button light"
                onClick={() => setNetworkDialog(false)}
              >
                + Add network
              </button>
              <button
                className="a-button dark"
                onClick={() => setProgrammeDialog(false)}
                disabled={!networks.length}
              >
                + Add programme
              </button>
            </div>
          </div>
          <section className="a-panel table-panel">
            <div className="panel-head">
              <h2>Affiliate networks</h2>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>NETWORK</th>
                    <th>WEBSITE</th>
                    <th>PROGRAMMES</th>
                    <th>STATUS</th>
                    <th>ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {networks.map((network) => (
                    <tr key={network.id}>
                      <td>
                        <strong>{network.name}</strong>
                      </td>
                      <td>{network.website_url || "—"}</td>
                      <td>
                        {
                          programmes.filter(
                            (row) => row.network_id === network.id,
                          ).length
                        }
                      </td>
                      <td>
                        <StatusBadge value={network.status} />
                      </td>
                      <td>
                        <button
                          className="table-link"
                          onClick={() => setNetworkDialog(network)}
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!networks.length && !loading && (
                <p className="admin-empty-state">
                  Add a network such as Awin, Impact or CJ Affiliate.
                </p>
              )}
            </div>
          </section>
          <section className="a-panel table-panel">
            <div className="panel-head">
              <h2>Advertiser programmes</h2>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>ADVERTISER</th>
                    <th>NETWORK</th>
                    <th>PROGRAMME ID</th>
                    <th>COUNTRIES</th>
                    <th>PRODUCTS</th>
                    <th>CLICKS</th>
                    <th>STATUS / LAST IMPORT</th>
                    <th>ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {programmes.map((programme) => (
                    <tr key={programme.id}>
                      <td>
                        <strong>{programme.advertiser_name}</strong>
                      </td>
                      <td>
                        {networkMap.get(programme.network_id)?.name ?? "—"}
                      </td>
                      <td>{programme.external_programme_id || "—"}</td>
                      <td>
                        {programme.supported_countries.join(", ") ||
                          "Not specified"}
                      </td>
                      <td>
                        {
                          products.filter(
                            (product) => product.programme_id === programme.id,
                          ).length
                        }
                      </td>
                      <td>
                        {analytics?.clicks_by_programme.find(
                          (row) => row.programme_id === programme.id,
                        )?.clicks ?? 0}
                      </td>
                      <td>
                        <StatusBadge value={programme.status} />
                        <small className="affiliate-subline">
                          {programme.last_successful_import_at
                            ? new Date(
                                programme.last_successful_import_at,
                              ).toLocaleString()
                            : "No successful import yet"}
                        </small>
                      </td>
                      <td>
                        <button
                          className="table-link"
                          onClick={() => {
                            setSelectedProgram(programme.id);
                            setProgrammeDialog(programme);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          className="table-link"
                          onClick={() => {
                            setProgrammeFilter(programme.id);
                            setSection("catalogue");
                          }}
                        >
                          View products
                        </button>
                        <button
                          className="table-link"
                          onClick={() => {
                            setSelectedProgram(programme.id);
                            setSection("imports");
                          }}
                        >
                          Open imports
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!programmes.length && (
                <p className="admin-empty-state">
                  Add an advertiser programme under a network before importing
                  products.
                </p>
              )}
            </div>
          </section>
        </>
      )}

      {section === "catalogue" && (
        <>
          <div className="affiliate-toolbar">
            <div className="affiliate-filters">
              <input
                aria-label="Search affiliate products"
                placeholder="Search products, brand, advertiser ID…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <select
                value={programmeFilter}
                onChange={(event) => setProgrammeFilter(event.target.value)}
              >
                <option value="all">All programmes</option>
                {programmes.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.advertiser_name}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
              >
                <option value="all">All publication statuses</option>
                {[
                  "pending_review",
                  "active",
                  "draft",
                  "rejected",
                  "unavailable",
                  "hidden",
                  "archived",
                ].map((status) => (
                  <option key={status} value={status}>
                    {status.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
              <select
                value={retailerFilter}
                onChange={(event) => setRetailerFilter(event.target.value)}
              >
                <option value="all">All retailers</option>
                {retailers.map((retailer) => (
                  <option key={retailer} value={retailer}>
                    {retailer}
                  </option>
                ))}
              </select>
              <select
                value={categoryFilter}
                onChange={(event) => setCategoryFilter(event.target.value)}
              >
                <option value="all">All categories</option>
                {categories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
              <select
                value={countryFilter}
                onChange={(event) => setCountryFilter(event.target.value)}
              >
                <option value="all">All countries</option>
                {markets.map((market) => (
                  <option key={market.code} value={market.code}>
                    {market.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              className="a-button dark"
              onClick={() => setProductDialog(false)}
              disabled={!programmes.length}
            >
              + Add product
            </button>
          </div>
          {checkedRows.length > 0 && (
            <div className="bulk-bar">
              <span>{checkedRows.length} selected</span>
              <button onClick={() => void bulkStatus("active")} disabled={busy}>
                Approve & publish
              </button>
              <button
                onClick={() => void bulkStatus("rejected")}
                disabled={busy}
              >
                Reject
              </button>
              <button
                onClick={() => void bulkStatus("archived")}
                disabled={busy}
              >
                Archive
              </button>
            </div>
          )}
          <section className="a-panel table-panel">
            <div className="bulk-bar">
              <span>
                Affiliate catalogue <b>{filteredProducts.length}</b>
              </span>
              <span>WearWise shop products are managed separately.</span>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Select all visible products"
                        checked={
                          filteredProducts.length > 0 &&
                          checkedRows.length === filteredProducts.length
                        }
                        onChange={(event) =>
                          setCheckedRows(
                            event.target.checked
                              ? filteredProducts.map((row) => row.id)
                              : [],
                          )
                        }
                      />
                    </th>
                    <th>PRODUCT</th>
                    <th>NETWORK / PROGRAMME</th>
                    <th>COUNTRY OFFERS</th>
                    <th>STATUS</th>
                    <th>FEED UPDATED</th>
                    <th>ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredProducts.map((product) => {
                    const productOffers = offers.filter(
                      (offer) => offer.product_id === product.id,
                    );
                    const programme = programmeMap.get(product.programme_id);
                    return (
                      <tr key={product.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${product.name}`}
                            checked={checkedRows.includes(product.id)}
                            onChange={(event) =>
                              setCheckedRows((current) =>
                                event.target.checked
                                  ? [...current, product.id]
                                  : current.filter((id) => id !== product.id),
                              )
                            }
                          />
                        </td>
                        <td>
                          <div className="item-cell">
                            {product.image_urls[0] && (
                              <img src={product.image_urls[0]} alt="" />
                            )}
                            <div>
                              <strong>{product.name}</strong>
                              <small>
                                {product.advertiser_product_id || product.slug}
                              </small>
                            </div>
                          </div>
                        </td>
                        <td>
                          {networkMap.get(programme?.network_id ?? "")?.name ??
                            "—"}
                          <small className="affiliate-subline">
                            {programme?.advertiser_name ?? "Unassigned"}
                          </small>
                        </td>
                        <td>
                          {productOffers.length
                            ? productOffers
                                .map(
                                  (offer) =>
                                    `${offer.country_code} · ${offer.status}${offer.is_available ? "" : " unavailable"}`,
                                )
                                .join(" / ")
                            : "No retailer offers"}
                        </td>
                        <td>
                          <StatusBadge value={product.status} />
                        </td>
                        <td>
                          {product.last_feed_updated_at
                            ? new Date(
                                product.last_feed_updated_at,
                              ).toLocaleDateString()
                            : "Manual"}
                        </td>
                        <td>
                          <button
                            className="table-link"
                            onClick={() => setProductDialog(product)}
                          >
                            Edit
                          </button>
                          <button
                            className="table-link"
                            onClick={() => setOfferDialog(false)}
                          >
                            + Country offer
                          </button>
                          {product.status !== "active" && (
                            <button
                              className="table-link"
                              onClick={() =>
                                void changeProductStatus(product, "active")
                              }
                            >
                              Publish
                            </button>
                          )}
                          {product.status === "active" && (
                            <button
                              className="table-link"
                              onClick={() =>
                                void changeProductStatus(product, "hidden")
                              }
                            >
                              Hide
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!filteredProducts.length && !loading && (
                <p className="admin-empty-state">
                  No affiliate products match these filters.
                </p>
              )}
            </div>
          </section>
          <section className="a-panel table-panel">
            <div className="panel-head">
              <h2>Retailer offers by country</h2>
              <button
                className="a-button light"
                onClick={() => setOfferDialog(false)}
                disabled={!products.length}
              >
                + Add offer
              </button>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>PRODUCT / RETAILER</th>
                    <th>PROGRAMME</th>
                    <th>COUNTRY / PRICE</th>
                    <th>VERIFIED</th>
                    <th>STATUS</th>
                    <th>ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {offers
                    .filter(
                      (offer) =>
                        programmeFilter === "all" ||
                        offer.programme_id === programmeFilter,
                    )
                    .map((offer) => (
                      <tr key={offer.id}>
                        <td>
                          {productMap.get(offer.product_id)?.name ??
                            "Removed product"}
                          <small className="affiliate-subline">
                            {offer.retailer_name}
                          </small>
                        </td>
                        <td>
                          {programmeMap.get(offer.programme_id)
                            ?.advertiser_name ?? "—"}
                        </td>
                        <td>
                          {offer.country_code} ·{" "}
                          {offer.price == null
                            ? "Price not supplied"
                            : money(offer.price, offer.currency_code)}
                        </td>
                        <td>
                          {offer.last_verified_at
                            ? new Date(
                                offer.last_verified_at,
                              ).toLocaleDateString()
                            : "Not verified"}
                        </td>
                        <td>
                          <StatusBadge value={offer.status} />
                        </td>
                        <td>
                          <button
                            className="table-link"
                            onClick={() => setOfferDialog(offer)}
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {section === "imports" && (
        <>
          <section className="a-panel affiliate-import-panel">
            <div className="panel-head">
              <div>
                <h2>Import products from CSV</h2>
                <p>
                  Preview the fields and records first. Imported products stay
                  pending review.
                </p>
              </div>
            </div>
            <div className="affiliate-import-controls">
              <label>
                Advertiser programme
                <select
                  value={selectedProgram}
                  onChange={(event) => setSelectedProgram(event.target.value)}
                >
                  <option value="">Choose a programme</option>
                  {programmes.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.advertiser_name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                File format
                <select
                  value={csvFormat}
                  onChange={(event) => setCsvFormat(event.target.value)}
                >
                  <option value="csv">CSV</option>
                  <option value="tsv">TSV</option>
                </select>
              </label>
              <label>
                CSV / TSV / gzip file
                <input
                  type="file"
                  accept=".csv,.tsv,.gz,text/csv,text/tab-separated-values,application/gzip"
                  onChange={(event) => void readCsv(event)}
                />
              </label>
              <button
                className="a-button light"
                onClick={() => void previewUpload()}
                disabled={!csvText || busy}
              >
                {busy ? "Reading…" : "Preview file"}
              </button>
            </div>
            {headers.length > 0 && (
              <>
                <p className="affiliate-preview-meta">
                  {csvName} · {rowCount} rows · Showing first {preview.length}
                </p>
                <div className="affiliate-map-grid">
                  {(importKind === "products"
                    ? productMapFields
                    : transactionMapFields
                  ).map((field) => (
                    <label key={field}>
                      {field.replaceAll("_", " ")}{" "}
                      {(
                        [
                          "name",
                          "advertiser_product_id",
                          "external_transaction_id",
                          "commission_amount",
                          "commission_currency",
                        ] as string[]
                      ).includes(field) && <b>Required</b>}
                      <select
                        value={mapping[field] ?? ""}
                        onChange={(event) =>
                          setMapping((current) => ({
                            ...current,
                            [field]: event.target.value,
                          }))
                        }
                      >
                        <option value="">Not mapped</option>
                        {headers.map((header) => (
                          <option key={header} value={header}>
                            {header}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                <div className="affiliate-import-actions">
                  <button
                    className="a-button dark"
                    disabled={busy || !selectedProgram}
                    onClick={() => void importUpload()}
                  >
                    {busy
                      ? "Importing…"
                      : `Import ${rowCount} ${importKind === "products" ? "products" : "transactions"}`}
                  </button>
                  <button
                    className="a-button light"
                    onClick={() => {
                      setImportKind(
                        importKind === "products" ? "transactions" : "products",
                      );
                      setMapping({});
                    }}
                  >
                    Switch to{" "}
                    {importKind === "products"
                      ? "transaction report"
                      : "product feed"}
                  </button>
                </div>
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        {headers.slice(0, 8).map((header) => (
                          <th key={header}>{header}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.slice(0, 5).map((record, index) => (
                        <tr key={index}>
                          {headers.slice(0, 8).map((header) => (
                            <td key={header}>{record[header]}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
          <section className="a-panel affiliate-import-panel">
            <div className="panel-head">
              <div>
                <h2>Private feed URL</h2>
                <p>
                  The feed address is stored server-side and never returned to
                  this page.
                </p>
              </div>
              {feedConfigured && (
                <button
                  className="a-button danger"
                  onClick={() => void removeFeed()}
                  disabled={busy}
                >
                  Remove saved feed
                </button>
              )}
            </div>
            <form
              className="affiliate-feed-form"
              onSubmit={(event) => void saveFeed(event)}
            >
              <label>
                HTTPS CSV / TSV / gzip feed URL
                <input
                  type="url"
                  required
                  value={feedUrl}
                  onChange={(event) => setFeedUrl(event.target.value)}
                  placeholder="https://network.example/private-feed.csv.gz"
                />
              </label>
              <label>
                Format
                <select
                  value={feedFormat}
                  onChange={(event) => setFeedFormat(event.target.value)}
                >
                  <option value="csv">CSV</option>
                  <option value="tsv">TSV</option>
                  <option value="gzip">CSV gzip</option>
                </select>
              </label>
              <label>
                Pilot rows
                <select
                  value={feedRowLimit}
                  onChange={(event) =>
                    setFeedRowLimit(Number(event.target.value))
                  }
                >
                  <option value={500}>500 rows</option>
                  <option value={1000}>1,000 rows</option>
                  <option value={2500}>2,500 rows</option>
                  <option value={5000}>5,000 rows</option>
                </select>
              </label>
              <button
                className="a-button dark"
                disabled={busy || !selectedProgram}
              >
                Save securely
              </button>
            </form>
            {feedConfigured && (
              <div className="affiliate-feed-status">
                <span>
                  Saved feed {feedMeta?.is_active ? "active" : "inactive"}
                </span>
                <span>
                  Last checked:{" "}
                  {feedMeta?.last_tested_at
                    ? new Date(feedMeta.last_tested_at).toLocaleString()
                    : "Never"}
                </span>
                <span>
                  Last successful import:{" "}
                  {feedMeta?.last_successful_import_at
                    ? new Date(
                        feedMeta.last_successful_import_at,
                      ).toLocaleString()
                    : "Never"}
                </span>
                <button
                  className="a-button light"
                  onClick={() => void testOrRunFeed("test_feed")}
                  disabled={busy}
                >
                  Test feed
                </button>
                <button
                  className="a-button dark"
                  onClick={() => void testOrRunFeed("run_feed")}
                  disabled={busy}
                >
                  Import now
                </button>
              </div>
            )}
            {feedMeta?.last_error && (
              <p className="admin-data-error">
                Last feed issue: {feedMeta.last_error}
              </p>
            )}
            {feedHeaders.length > 0 && (
              <div className="affiliate-feed-preview">
                <p>Feed test found {feedRows} rows. First records:</p>
                <pre>{JSON.stringify(feedPreview, null, 2)}</pre>
              </div>
            )}
          </section>
          {feedHeaders.length > 0 && (
            <section className="a-panel affiliate-import-panel">
              <div className="panel-head">
                <div>
                  <h2>Map saved feed columns</h2>
                  <p>
                    Set which feed column contains each WearWise field. This
                    mapping is stored privately with the programme feed.
                  </p>
                </div>
              </div>
              <div className="affiliate-map-grid">
                {productMapFields.map((field) => (
                  <label key={field}>
                    {field.replaceAll("_", " ")}{" "}
                    {(["name", "advertiser_product_id"] as string[]).includes(
                      field,
                    ) && <b>Required</b>}
                    <select
                      value={mapping[field] ?? ""}
                      onChange={(event) =>
                        setMapping((current) => ({
                          ...current,
                          [field]: event.target.value,
                        }))
                      }
                    >
                      <option value="">Not mapped</option>
                      {feedHeaders.map((header) => (
                        <option key={header} value={header}>
                          {header}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <button
                className="a-button light"
                onClick={() => void saveFeedMapping()}
                disabled={busy}
              >
                Save field mapping
              </button>
              <div className="affiliate-feed-preview">
                <p>Feed test found {feedRows} rows. First records:</p>
                <pre>{JSON.stringify(feedPreview, null, 2)}</pre>
              </div>
            </section>
          )}
          <section className="a-panel table-panel">
            <div className="panel-head">
              <h2>Import history</h2>
              <select
                value={programmeFilter}
                onChange={(event) => setProgrammeFilter(event.target.value)}
              >
                <option value="all">All programmes</option>
                {programmes.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.advertiser_name}
                  </option>
                ))}
              </select>
            </div>
            <RunTable
              runs={runs.filter(
                (row) =>
                  programmeFilter === "all" ||
                  row.programme_id === programmeFilter,
              )}
              programmes={programmeMap}
              onInspect={setSelectedRun}
            />
          </section>
          {selectedRun && (
            <section className="a-panel table-panel">
              <div className="panel-head">
                <h2>Import error details</h2>
                <button
                  className="table-link"
                  onClick={() => setSelectedRun("")}
                >
                  Close
                </button>
              </div>
              <p>
                {runErrors?.error_summary ||
                  "No errors recorded for this import."}
              </p>
              <ImportErrors runId={selectedRun} />
            </section>
          )}
        </>
      )}

      {section === "reports" && (
        <>
          <section className="affiliate-summary">
            <Kpi
              label="REPORTED TRANSACTIONS"
              value={transactions.length}
              detail="Imported by unique network transaction ID"
            />
            <Kpi
              label="REPORTED COMMISSION"
              value={commissionText}
              detail="Network-reported, grouped by currency"
            />
            <Kpi
              label="RECORDED PAYOUTS"
              value={payouts.length}
              detail="Payments actually received"
            />
            <Kpi
              label="LEGACY REPORT TOTALS"
              value={legacyReports.reduce(
                (sum, row) => sum + Number(row.conversions),
                0,
              )}
              detail="Daily figures entered before transaction-level reports"
            />
          </section>
          <div className="affiliate-toolbar">
            <p>
              Imported commissions are not treated as received money. Record
              payouts separately.
            </p>
            <button
              className="a-button dark"
              onClick={() => setPayoutDialog(true)}
              disabled={!programmes.length}
            >
              + Record payout
            </button>
          </div>
          <section className="a-panel table-panel">
            <div className="panel-head">
              <h2>Network transactions</h2>
              <button
                className="a-button light"
                onClick={() => {
                  setSection("imports");
                  setImportKind("transactions");
                }}
              >
                Import report CSV
              </button>
            </div>
            <div className="affiliate-filters report-filters">
              <select
                value={reportNetwork}
                onChange={(event) => setReportNetwork(event.target.value)}
              >
                <option value="all">All networks</option>
                {networks.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
              <select
                value={reportProgramme}
                onChange={(event) => setReportProgramme(event.target.value)}
              >
                <option value="all">All programmes</option>
                {programmes.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.advertiser_name}
                  </option>
                ))}
              </select>
              <select
                value={reportCountry}
                onChange={(event) => setReportCountry(event.target.value)}
              >
                <option value="all">All countries</option>
                {markets.map((row) => (
                  <option key={row.code} value={row.code}>
                    {row.name}
                  </option>
                ))}
              </select>
              <label>
                From
                <input
                  type="date"
                  value={reportFrom}
                  onChange={(event) => setReportFrom(event.target.value)}
                />
              </label>
              <label>
                To
                <input
                  type="date"
                  value={reportTo}
                  onChange={(event) => setReportTo(event.target.value)}
                />
              </label>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>TRANSACTION</th>
                    <th>PROGRAMME</th>
                    <th>DATE / COUNTRY</th>
                    <th>ORDER AMOUNT</th>
                    <th>COMMISSION</th>
                    <th>STATUS</th>
                    <th>SOURCE</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTransactions.map((row) => (
                    <tr key={row.id}>
                      <td>{row.external_transaction_id}</td>
                      <td>
                        {programmeMap.get(row.programme_id)?.advertiser_name ??
                          "—"}
                      </td>
                      <td>
                        {row.transaction_date
                          ? new Date(row.transaction_date).toLocaleDateString()
                          : "—"}{" "}
                        · {row.country_code ?? "—"}
                      </td>
                      <td>
                        {row.order_amount == null || !row.order_currency
                          ? "—"
                          : money(row.order_amount, row.order_currency)}
                      </td>
                      <td>
                        {money(row.commission_amount, row.commission_currency)}
                      </td>
                      <td>
                        <StatusBadge value={row.status} />
                      </td>
                      <td>{row.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!filteredTransactions.length && (
                <p className="admin-empty-state">
                  No imported transactions match these filters.
                </p>
              )}
            </div>
          </section>
          <section className="a-panel table-panel">
            <div className="panel-head">
              <h2>Payouts received</h2>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>DATE</th>
                    <th>PROGRAMME</th>
                    <th>REFERENCE</th>
                    <th>AMOUNT RECEIVED</th>
                    <th>SOURCE</th>
                    <th>NOTES</th>
                  </tr>
                </thead>
                <tbody>
                  {payouts.map((row) => (
                    <tr key={row.id}>
                      <td>
                        {new Date(
                          `${row.payout_date}T12:00:00`,
                        ).toLocaleDateString()}
                      </td>
                      <td>
                        {programmeMap.get(row.programme_id)?.advertiser_name ??
                          "—"}
                      </td>
                      <td>{row.payout_reference || "—"}</td>
                      <td>{money(row.amount, row.currency_code)}</td>
                      <td>{row.source}</td>
                      <td>{row.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!payouts.length && (
                <p className="admin-empty-state">
                  No payouts have been recorded.
                </p>
              )}
            </div>
          </section>
          <section className="a-panel table-panel">
            <div className="panel-head">
              <div>
                <h2>Earlier daily report totals</h2>
                <span>
                  Kept separate to avoid combining summary figures with
                  transaction rows.
                </span>
              </div>
              <button
                className="a-button light"
                onClick={() => setLegacyReportDialog(true)}
                disabled={!offers.length}
              >
                + Add daily totals
              </button>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>DATE</th>
                    <th>PROGRAMME</th>
                    <th>SOURCE</th>
                    <th>CLICKS</th>
                    <th>CONVERSIONS</th>
                    <th>COMMISSION</th>
                  </tr>
                </thead>
                <tbody>
                  {legacyReports.map((row) => {
                    const offer = offerMap.get(row.offer_id);
                    return (
                      <tr key={row.id}>
                        <td>
                          {new Date(
                            `${row.report_date}T12:00:00`,
                          ).toLocaleDateString()}
                        </td>
                        <td>
                          {programmeMap.get(offer?.programme_id ?? "")
                            ?.advertiser_name ?? "—"}
                        </td>
                        <td>{row.source}</td>
                        <td>{row.reported_clicks}</td>
                        <td>{row.conversions}</td>
                        <td>
                          {money(
                            row.commission_amount,
                            row.commission_currency,
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {networkDialog !== null && (
        <Dialog
          title={
            networkDialog ? "Edit affiliate network" : "Add affiliate network"
          }
          onClose={() => setNetworkDialog(null)}
        >
          <form
            className="drawer-body admin-form-grid"
            onSubmit={(event) => void submitNetwork(event)}
          >
            <label>
              Network name
              <input
                name="name"
                required
                defaultValue={
                  networkDialog && typeof networkDialog === "object"
                    ? networkDialog.name
                    : ""
                }
              />
            </label>
            <label>
              URL slug
              <input
                name="slug"
                defaultValue={
                  networkDialog && typeof networkDialog === "object"
                    ? networkDialog.slug
                    : ""
                }
                placeholder="awin"
              />
            </label>
            <label className="admin-form-wide">
              Website
              <input
                name="website_url"
                type="url"
                placeholder="https://www.awin.com"
                defaultValue={
                  networkDialog && typeof networkDialog === "object"
                    ? networkDialog.website_url
                    : ""
                }
              />
            </label>
            <label>
              Status
              <select
                name="status"
                defaultValue={
                  networkDialog && typeof networkDialog === "object"
                    ? networkDialog.status
                    : "active"
                }
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </label>
            <div className="admin-form-actions admin-form-wide">
              <button
                type="button"
                className="drawer-secondary"
                onClick={() => setNetworkDialog(null)}
              >
                Cancel
              </button>
              <button className="a-button dark" disabled={busy}>
                Save network
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {programmeDialog !== null && (
        <Dialog
          title={
            programmeDialog
              ? "Edit advertiser programme"
              : "Add advertiser programme"
          }
          onClose={() => setProgrammeDialog(null)}
        >
          <form
            className="drawer-body admin-form-grid"
            onSubmit={(event) => void submitProgramme(event)}
          >
            <label>
              Network
              <select
                name="network_id"
                required
                defaultValue={
                  programmeDialog && typeof programmeDialog === "object"
                    ? programmeDialog.network_id
                    : (networks[0]?.id ?? "")
                }
              >
                {networks.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Advertiser name
              <input
                name="advertiser_name"
                required
                defaultValue={
                  programmeDialog && typeof programmeDialog === "object"
                    ? programmeDialog.advertiser_name
                    : ""
                }
              />
            </label>
            <label>
              URL slug
              <input
                name="slug"
                defaultValue={
                  programmeDialog && typeof programmeDialog === "object"
                    ? programmeDialog.slug
                    : ""
                }
              />
            </label>
            <label>
              Advertiser / programme ID
              <input
                name="external_programme_id"
                defaultValue={
                  programmeDialog && typeof programmeDialog === "object"
                    ? programmeDialog.external_programme_id
                    : ""
                }
              />
            </label>
            <label>
              Status
              <select
                name="status"
                defaultValue={
                  programmeDialog && typeof programmeDialog === "object"
                    ? programmeDialog.status
                    : "pending"
                }
              >
                <option value="pending">Pending approval</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="rejected">Rejected</option>
              </select>
            </label>
            <label className="admin-form-wide">
              Description
              <textarea
                name="description"
                rows={3}
                defaultValue={
                  programmeDialog && typeof programmeDialog === "object"
                    ? programmeDialog.description
                    : ""
                }
              />
            </label>
            <fieldset className="admin-form-wide affiliate-countries">
              <legend>
                Supported countries (only select when confirmed by the
                programme)
              </legend>
              {markets.map((market) => (
                <label key={market.code}>
                  <input
                    type="checkbox"
                    name="supported_countries"
                    value={market.code}
                    defaultChecked={
                      programmeDialog && typeof programmeDialog === "object"
                        ? programmeDialog.supported_countries.includes(
                            market.code,
                          )
                        : false
                    }
                  />
                  {market.name}
                </label>
              ))}
            </fieldset>
            <div className="admin-form-actions admin-form-wide">
              <button
                type="button"
                className="drawer-secondary"
                onClick={() => setProgrammeDialog(null)}
              >
                Cancel
              </button>
              <button className="a-button dark" disabled={busy}>
                Save programme
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {productDialog !== null && (
        <Dialog
          title={
            productDialog ? "Edit affiliate product" : "Add affiliate product"
          }
          onClose={() => setProductDialog(null)}
          wide
        >
          <form
            className="drawer-body admin-form-grid"
            onSubmit={(event) => void submitProduct(event)}
          >
            <label className="admin-form-wide">
              Advertiser programme
              <select
                name="programme_id"
                required
                defaultValue={
                  productDialog && typeof productDialog === "object"
                    ? productDialog.programme_id
                    : selectedProgram
                }
              >
                {programmes.map((row) => (
                  <option key={row.id} value={row.id}>
                    {networkMap.get(row.network_id)?.name} ·{" "}
                    {row.advertiser_name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Product name
              <input
                name="name"
                required
                defaultValue={
                  productDialog && typeof productDialog === "object"
                    ? productDialog.name
                    : ""
                }
              />
            </label>
            <label>
              Advertiser product ID
              <input
                name="advertiser_product_id"
                defaultValue={
                  productDialog && typeof productDialog === "object"
                    ? (productDialog.advertiser_product_id ?? "")
                    : ""
                }
              />
            </label>
            <label>
              Brand
              <input
                name="brand"
                defaultValue={
                  productDialog && typeof productDialog === "object"
                    ? productDialog.brand
                    : ""
                }
              />
            </label>
            <label>
              Category
              <input
                name="category"
                defaultValue={
                  productDialog && typeof productDialog === "object"
                    ? productDialog.category
                    : ""
                }
              />
            </label>
            <label className="admin-form-wide">
              Original product URL
              <input
                name="original_product_url"
                type="url"
                defaultValue={
                  productDialog && typeof productDialog === "object"
                    ? productDialog.original_product_url
                    : ""
                }
              />
            </label>
            <label className="admin-form-wide">
              Description
              <textarea
                name="description"
                rows={3}
                defaultValue={
                  productDialog && typeof productDialog === "object"
                    ? productDialog.description
                    : ""
                }
              />
            </label>
            <label className="admin-form-wide">
              Images (HTTPS URLs, one per line)
              <textarea
                name="image_urls"
                rows={3}
                defaultValue={
                  productDialog && typeof productDialog === "object"
                    ? productDialog.image_urls.join("\n")
                    : ""
                }
              />
            </label>
            <label>
              Publication status
              <select
                name="status"
                defaultValue={
                  productDialog && typeof productDialog === "object"
                    ? productDialog.status
                    : "draft"
                }
              >
                <option value="pending_review">Pending review</option>
                <option value="draft">Draft</option>
                <option value="active">Published</option>
                <option value="rejected">Rejected</option>
                <option value="unavailable">Unavailable</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            <div className="admin-form-actions admin-form-wide">
              <button
                type="button"
                className="drawer-secondary"
                onClick={() => setProductDialog(null)}
              >
                Cancel
              </button>
              <button className="a-button dark" disabled={busy}>
                Save product
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {offerDialog !== null && (
        <Dialog
          title={
            offerDialog
              ? "Edit retailer country offer"
              : "Add retailer country offer"
          }
          onClose={() => setOfferDialog(null)}
          wide
        >
          <form
            className="drawer-body admin-form-grid"
            onSubmit={(event) => void submitOffer(event)}
          >
            <label className="admin-form-wide">
              Affiliate product
              <select
                name="product_id"
                required
                defaultValue={
                  offerDialog && typeof offerDialog === "object"
                    ? offerDialog.product_id
                    : (products.find(
                        (row) =>
                          programmeFilter === "all" ||
                          row.programme_id === programmeFilter,
                      )?.id ?? "")
                }
              >
                {products.map((row) => (
                  <option key={row.id} value={row.id}>
                    {programmeMap.get(row.programme_id)?.advertiser_name} ·{" "}
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Country
              <select
                name="country_code"
                defaultValue={
                  offerDialog && typeof offerDialog === "object"
                    ? offerDialog.country_code
                    : "GH"
                }
              >
                {markets.map((market) => (
                  <option key={market.code} value={market.code}>
                    {market.name} ({market.currency})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Retailer name
              <input
                name="retailer_name"
                required
                defaultValue={
                  offerDialog && typeof offerDialog === "object"
                    ? offerDialog.retailer_name
                    : ""
                }
              />
            </label>
            <label className="admin-form-wide">
              Retailer product URL
              <input
                name="retailer_url"
                type="url"
                required
                defaultValue={
                  offerDialog && typeof offerDialog === "object"
                    ? offerDialog.retailer_url
                    : ""
                }
              />
            </label>
            <label className="admin-form-wide">
              Affiliate tracking URL
              <input
                name="tracking_url"
                type="url"
                required
                defaultValue={
                  offerDialog && typeof offerDialog === "object"
                    ? offerDialog.tracking_url
                    : ""
                }
              />
            </label>
            <label>
              Price (optional)
              <input
                name="price"
                type="number"
                min="0"
                step="0.01"
                defaultValue={
                  offerDialog && typeof offerDialog === "object"
                    ? (offerDialog.price ?? "")
                    : ""
                }
              />
            </label>
            <label>
              Last verified date
              <input
                name="last_verified_at"
                type="date"
                defaultValue={
                  offerDialog &&
                  typeof offerDialog === "object" &&
                  offerDialog.last_verified_at
                    ? offerDialog.last_verified_at.slice(0, 10)
                    : ""
                }
              />
            </label>
            <label>
              Commission type
              <select
                name="commission_type"
                defaultValue={
                  offerDialog && typeof offerDialog === "object"
                    ? offerDialog.commission_type
                    : "unknown"
                }
              >
                <option value="unknown">Not reported</option>
                <option value="percentage">Percentage</option>
                <option value="fixed">Fixed amount</option>
              </select>
            </label>
            <label>
              Commission value (private)
              <input
                name="commission_value"
                type="number"
                min="0"
                step="0.0001"
                defaultValue={
                  offerDialog && typeof offerDialog === "object"
                    ? (offerDialog.commission_value ?? "")
                    : ""
                }
              />
            </label>
            <label>
              Offer status
              <select
                name="status"
                defaultValue={
                  offerDialog && typeof offerDialog === "object"
                    ? offerDialog.status
                    : "draft"
                }
              >
                <option value="draft">Draft</option>
                <option value="active">Active</option>
                <option value="hidden">Hidden</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            <label className="admin-check">
              <input
                type="checkbox"
                name="is_available"
                defaultChecked={
                  offerDialog && typeof offerDialog === "object"
                    ? offerDialog.is_available
                    : false
                }
              />
              Availability confirmed by retailer/feed
            </label>
            <p className="admin-form-wide">
              Public display requires an active product, active offer, fresh
              verification, and verified country eligibility.
            </p>
            <div className="admin-form-actions admin-form-wide">
              <button
                type="button"
                className="drawer-secondary"
                onClick={() => setOfferDialog(null)}
              >
                Cancel
              </button>
              <button className="a-button dark" disabled={busy}>
                Save offer
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {payoutDialog && (
        <Dialog
          title="Record affiliate payout"
          onClose={() => setPayoutDialog(false)}
        >
          <form
            className="drawer-body admin-form-grid"
            onSubmit={(event) => void submitPayout(event)}
          >
            <label className="admin-form-wide">
              Programme
              <select name="programme_id" required>
                {programmes.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.advertiser_name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Received date
              <input
                name="payout_date"
                type="date"
                required
                defaultValue={new Date().toISOString().slice(0, 10)}
              />
            </label>
            <label>
              Amount received
              <input name="amount" type="number" min="0" step="0.01" required />
            </label>
            <label>
              Currency
              <select name="currency_code" required>
                {markets.map((market) => (
                  <option key={market.code} value={market.currency}>
                    {market.currency}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Network reference
              <input name="payout_reference" />
            </label>
            <label>
              Source
              <input name="source" defaultValue="manual" />
            </label>
            <label className="admin-form-wide">
              Notes
              <textarea name="notes" rows={3} />
            </label>
            <div className="admin-form-actions admin-form-wide">
              <button
                type="button"
                className="drawer-secondary"
                onClick={() => setPayoutDialog(false)}
              >
                Cancel
              </button>
              <button className="a-button dark" disabled={busy}>
                Save payout
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {legacyReportDialog && (
        <Dialog
          title="Record daily network totals"
          onClose={() => setLegacyReportDialog(false)}
        >
          <form
            className="drawer-body admin-form-grid"
            onSubmit={(event) => void submitLegacyReport(event)}
          >
            <label className="admin-form-wide">
              Country offer
              <select name="offer_id" required>
                {offers.map((offer) => (
                  <option key={offer.id} value={offer.id}>
                    {programmeMap.get(offer.programme_id ?? "")
                      ?.advertiser_name ?? "Programme"}{" "}
                    · {offer.country_code} ·{" "}
                    {products.find((product) => product.id === offer.product_id)
                      ?.name ?? "Product"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Report date
              <input
                name="report_date"
                type="date"
                required
                defaultValue={new Date().toISOString().slice(0, 10)}
              />
            </label>
            <label>
              Source
              <input name="source" defaultValue="manual" />
            </label>
            <label>
              Reported clicks
              <input
                name="reported_clicks"
                type="number"
                min="0"
                step="1"
                defaultValue="0"
              />
            </label>
            <label>
              Conversions
              <input
                name="conversions"
                type="number"
                min="0"
                step="1"
                defaultValue="0"
              />
            </label>
            <label>
              Commission amount
              <input
                name="commission_amount"
                type="number"
                min="0"
                step="0.01"
                defaultValue="0"
              />
            </label>
            <label className="admin-form-wide">
              Notes
              <textarea name="notes" rows={3} />
            </label>
            <div className="admin-form-actions admin-form-wide">
              <button
                type="button"
                className="drawer-secondary"
                onClick={() => setLegacyReportDialog(false)}
              >
                Cancel
              </button>
              <button className="a-button dark" disabled={busy}>
                Save daily totals
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}

function thisFields(kind: "products" | "transactions") {
  return kind === "products"
    ? (productMapFields as readonly string[])
    : (transactionMapFields as readonly string[]);
}
function Kpi({
  label,
  value,
  detail,
}: {
  label: string;
  value: string | number;
  detail: string;
}) {
  return (
    <div className="a-panel affiliate-kpi">
      <span>{label}</span>
      <strong>
        {typeof value === "number" ? value.toLocaleString() : value}
      </strong>
      <small>{detail}</small>
    </div>
  );
}
function StatusBadge({ value }: { value: string }) {
  return (
    <span className={`a-status ${value.replaceAll("_", "-")}`}>
      {value.replaceAll("_", " ")}
    </span>
  );
}
function Dialog({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div
      className="drawer-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className={`admin-drawer${wide ? " wide" : ""}`}>
        <header>
          <div>
            <span>PARTNERSHIPS / AFFILIATE MARKETING</span>
            <h2>{title}</h2>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </header>
        {children}
      </aside>
    </div>
  );
}
function RunTable({
  runs,
  programmes,
  onInspect,
}: {
  runs: Run[];
  programmes: Map<string, Programme>;
  onInspect: (id: string) => void;
}) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>
            <th>DATE / PROGRAMME</th>
            <th>FEED / SOURCE</th>
            <th>STATUS</th>
            <th>DETECTED</th>
            <th>NEW / UPDATED</th>
            <th>SKIPPED / FAILED</th>
            <th>DETAILS</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((row) => (
            <tr key={row.id}>
              <td>
                {new Date(row.created_at).toLocaleString()}
                <small className="affiliate-subline">
                  {programmes.get(row.programme_id)?.advertiser_name ?? "—"}
                </small>
              </td>
              <td>
                {row.feed_name}
                <small className="affiliate-subline">
                  {row.source.replaceAll("_", " ")}
                </small>
              </td>
              <td>
                <StatusBadge value={row.status} />
              </td>
              <td>{row.rows_detected}</td>
              <td>
                {row.rows_imported} / {row.rows_updated}
              </td>
              <td>
                {row.duplicates_skipped} / {row.rows_failed}
              </td>
              <td>
                <button
                  className="table-link"
                  onClick={() => onInspect(row.id)}
                >
                  Inspect
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!runs.length && (
        <p className="admin-empty-state">
          Import attempts will appear here with row counts and failures.
        </p>
      )}
    </div>
  );
}
function ImportErrors({ runId }: { runId: string }) {
  const [rows, setRows] = useState<
    {
      row_number: number;
      record_data: Record<string, string>;
      error_message: string;
    }[]
  >([]);
  useEffect(() => {
    let active = true;
    void supabase
      .from("affiliate_import_errors")
      .select("row_number,record_data,error_message")
      .eq("import_run_id", runId)
      .order("row_number")
      .then(({ data }) => {
        if (active) setRows(data ?? []);
      });
    return () => {
      active = false;
    };
  }, [runId]);
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>
            <th>CSV ROW</th>
            <th>ERROR</th>
            <th>RECORD</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.row_number}>
              <td>{row.row_number}</td>
              <td>{row.error_message}</td>
              <td>
                <code>{JSON.stringify(row.record_data)}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && (
        <p className="admin-empty-state">
          No failed rows are recorded for this import.
        </p>
      )}
    </div>
  );
}
