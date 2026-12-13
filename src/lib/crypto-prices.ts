import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase-admin";
import { COINGECKO_API_KEY } from "astro:env/server";

const CACHE_TTL_SECONDS = 3600;

// CoinGecko's keyless public API is rate-limited per source IP. Cloudflare Workers
// egress shares datacenter IPs across all tenants, so keyless calls get 429'd
// constantly (surfacing as PRICE_UNAVAILABLE / 404). A free Demo key is rate-limited
// per-key instead, sidestepping the shared-IP throttle. Sent via header so it never
// lands in URLs, cache keys, or logs.
const cgHeaders: HeadersInit = COINGECKO_API_KEY ? { "x-cg-demo-api-key": COINGECKO_API_KEY } : {};

// Hardcoded coin ID map for top coins
const COIN_ID_MAP: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  USDT: "tether",
  BNB: "binancecoin",
  SOL: "solana",
  XRP: "ripple",
  USDC: "usd-coin",
  ADA: "cardano",
  AVAX: "avalanche-2",
  DOGE: "dogecoin",
  TRX: "tron",
  DOT: "polkadot",
  LINK: "chainlink",
  MATIC: "matic-network",
  SHIB: "shiba-inu",
  LTC: "litecoin",
  BCH: "bitcoin-cash",
  UNI: "uniswap",
  ATOM: "cosmos",
  XLM: "stellar",
  NEAR: "near",
  APT: "aptos",
  ARB: "arbitrum",
  OP: "optimism",
  PEPE: "pepe",
};

export interface PriceResult {
  price: number;
  isCached: boolean;
  fetchedAt: string;
  cachedAge?: string;
}

function cachedAge(fetchedAt: string): string {
  const diffMs = Date.now() - new Date(fetchedAt).getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}

interface CoinListEntry {
  id: string;
  symbol: string;
}

async function lookupCoinIdViaApi(symbol: string): Promise<string | null> {
  const res = await fetch("https://api.coingecko.com/api/v3/coins/list?include_platform=false", {
    headers: cgHeaders,
  });
  if (!res.ok) return null;
  const coins = (await res.json()) as CoinListEntry[];
  const match = coins.find((c) => c.symbol.toLowerCase() === symbol.toLowerCase());
  return match?.id ?? null;
}

async function getCoinId(supabase: SupabaseClient, symbol: string): Promise<string | null> {
  const upper = symbol.toUpperCase();
  if (COIN_ID_MAP[upper]) return COIN_ID_MAP[upper];
  return lookupCoinIdViaApi(symbol);
}

type LivePriceResult = { price: number } | { upstreamStatus?: number };

async function fetchLivePrice(coinId: string): Promise<LivePriceResult> {
  // CoinGecko simple/price — keyed by the resolved coin id (e.g. "bitcoin"), so it
  // sidesteps ticker→pair mapping entirely. Unlike Binance, CoinGecko is reachable
  // from Cloudflare Workers egress IPs (Binance returns HTTP 451 from datacenter /
  // US regions, which surfaced in the app as "Price unavailable").
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(coinId)}&vs_currencies=usd`;

  const res = await fetch(url, { headers: cgHeaders });
  if (!res.ok) return { upstreamStatus: res.status };
  const json = (await res.json()) as Record<string, { usd?: number } | undefined>;
  const price = json[coinId]?.usd;
  return typeof price === "number" && !isNaN(price) ? { price } : {};
}

async function getCachedPrice(
  supabase: SupabaseClient,
  coinId: string,
): Promise<{ price: number; fetched_at: string } | null> {
  const { data } = await supabase
    .from("crypto_price_cache")
    .select("price_usd, fetched_at")
    .eq("coin_id", coinId)
    .maybeSingle();

  if (!data) return null;

  const age = (Date.now() - new Date(String(data.fetched_at)).getTime()) / 1000;
  if (age > CACHE_TTL_SECONDS) return null;

  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  return { price: data.price_usd, fetched_at: data.fetched_at };
}

// The cache write goes through the service-role admin client: the upsert RPC
// is not executable by anon/authenticated (NB-1051), so the request client
// cannot write. A missing admin client or a failed write never costs the
// caller its price: the write is best-effort, the live price is returned.
async function upsertCache(coinId: string, symbol: string, price: number): Promise<void> {
  const admin = createAdminClient();
  if (!admin) return;
  const { error } = await admin.rpc("upsert_crypto_price_cache", {
    p_coin_id: coinId,
    p_coin_symbol: symbol.toUpperCase(),
    p_price_usd: price,
  });
  if (error) {
    // eslint-disable-next-line no-console
    console.warn(`crypto-prices: cache write failed: ${error.message}`);
  }
}

export async function getPrice(
  supabase: SupabaseClient,
  symbol: string,
): Promise<PriceResult | { error: { code: string; message: string; context?: unknown } }> {
  const upper = symbol.toUpperCase().trim();
  if (!upper) {
    return { error: { code: "INVALID_SYMBOL", message: "Symbol is required" } };
  }

  const coinId = await getCoinId(supabase, upper);
  if (!coinId) {
    return { error: { code: "COIN_NOT_FOUND", message: `No coin found for symbol "${upper}"` } };
  }

  const cached = await getCachedPrice(supabase, coinId);
  if (cached) {
    return {
      price: cached.price,
      isCached: true,
      fetchedAt: cached.fetched_at,
      cachedAge: cachedAge(cached.fetched_at),
    };
  }

  const fetched = await fetchLivePrice(coinId);
  if ("price" in fetched) {
    await upsertCache(coinId, upper, fetched.price);
    return { price: fetched.price, isCached: false, fetchedAt: new Date().toISOString() };
  }

  return {
    error: {
      code: "PRICE_UNAVAILABLE",
      message: `Could not fetch price for "${upper}"`,
      context: { coinId, upstreamStatus: fetched.upstreamStatus },
    },
  };
}
