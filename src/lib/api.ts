import { VENUES, type VenueId } from '../config'
import type { AssetClass, Candle, Market, Point, Snapshot } from './types'

const LIGHTER = VENUES.lighter.api
const ARCUS = VENUES.arcus.api

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { signal, headers: { accept: 'application/json' } })
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} — ${new URL(url).host}`)
  return (await r.json()) as T
}

const n = (v: unknown): number => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(x) ? x : 0
}

/* ------------------------------------------------------------------ */
/* Asset naming and classes                                            */
/* ------------------------------------------------------------------ */

// Venue tickers that mean the same contract under different names.
const ALIASES: Record<string, string> = {
  '1000PEPE': 'kPEPE',
  KPEPE: 'kPEPE',
  KBONK: 'kBONK',
  '1000BONK': 'kBONK',
}

export function canonical(sym: string): string {
  const s = sym.replace(/\/USDG$|\/USDC$|-USD$/i, '').replace(/^rh(?=[A-Z])/, '')
  return ALIASES[s] ?? s
}

const PRE_IPO = new Set(['OPENAI', 'ANTHROPIC', 'SHEIN', 'SPCX'])
const COMMODITY = new Set(['XAU', 'XAG', 'WTI', 'BRENTOIL', 'NATGAS', 'GLD', 'SLV', 'USO', 'CPER'])
const INDEX = new Set(['SPY', 'QQQ', 'VT', 'SGOV', 'SOXL'])
const CRYPTO = new Set([
  'BTC', 'ETH', 'SOL', 'DOGE', 'HYPE', 'DYDX', 'ZEC', 'LIT', 'XRP', 'CASHCAT', 'ENA', 'PUMP', 'NEAR', 'PENGU',
  'FARTCOIN', 'SUI', 'WLFI', 'LINK', 'BNB', 'TAO', 'AAVE', 'UNI', 'USELESS', 'kBONK', 'PONS', 'W', 'ONDO', 'STRK',
  'PEPE', 'WLD', 'ADA', 'kPEPE', 'AVAX', 'ZRO', 'XPL', 'ARB', 'INJ', 'VVV', 'AI', 'ANSEM', 'ASTER', 'TRX', 'XMR',
])

const ARCUS_CLASS: Record<string, AssetClass> = {
  CRYPTO: 'crypto',
  EQUITIES: 'stock',
  INDICES: 'index',
  COMMODITIES: 'commodity',
}

export function classify(asset: string, hint?: string): AssetClass {
  if (PRE_IPO.has(asset)) return 'preipo'
  if (COMMODITY.has(asset)) return 'commodity'
  if (INDEX.has(asset)) return 'index'
  if (CRYPTO.has(asset)) return 'crypto'
  if (hint && ARCUS_CLASS[hint]) return ARCUS_CLASS[hint]
  return 'stock'
}

export const CLASS_LABEL: Record<AssetClass, string> = {
  crypto: 'Crypto',
  stock: 'Stocks',
  index: 'ETFs',
  commodity: 'Commodities',
  preipo: 'Pre-IPO',
}

export const isRwa = (c: AssetClass) => c !== 'crypto'

/* ------------------------------------------------------------------ */
/* Lighter RH                                                          */
/* ------------------------------------------------------------------ */

interface LighterPerp {
  symbol: string
  market_id: number
  market_type: string
  status: string
  taker_fee: string
  maker_fee: string
  min_initial_margin_fraction: number
  mark_price: string
  index_price: string
  last_trade_price: number
  daily_quote_token_volume: number
  daily_price_change: number
  open_interest: number
}

interface LighterSpot {
  symbol: string
  market_id: number
  status: string
  taker_fee: string
  maker_fee: string
  last_trade_price: number
  daily_quote_token_volume: number
  daily_price_change: number
}

interface LighterDetails {
  order_book_details: LighterPerp[]
  spot_order_book_details?: LighterSpot[]
}

interface LighterFunding {
  funding_rates: { market_id: number; exchange: string; symbol: string; rate: number }[]
}

const nextHour = (now: number) => Math.ceil((now + 1) / 3_600_000) * 3_600_000

async function fetchLighter(signal?: AbortSignal): Promise<Market[]> {
  const [details, funding] = await Promise.all([
    getJson<LighterDetails>(`${LIGHTER}/api/v1/orderBookDetails`, signal),
    getJson<LighterFunding>(`${LIGHTER}/api/v1/funding-rates`, signal),
  ])
  // The funding endpoint quotes Lighter's own rate per 8h; it also lists other venues, which we skip.
  const rate8h = new Map<number, number>()
  for (const f of funding.funding_rates) if (f.exchange === 'lighter') rate8h.set(f.market_id, n(f.rate))

  const now = Date.now()
  const out: Market[] = []
  for (const m of details.order_book_details) {
    if (m.status !== 'active' || m.market_type !== 'perp' || /DELISTED/i.test(m.symbol)) continue
    const asset = canonical(m.symbol)
    const mark = n(m.mark_price) || n(m.last_trade_price)
    out.push({
      key: `lighter:${m.symbol}`,
      venue: 'lighter',
      kind: 'perp',
      asset,
      symbol: m.symbol,
      marketId: m.market_id,
      cls: classify(asset),
      price: mark,
      index: n(m.index_price) || mark,
      last: n(m.last_trade_price) || mark,
      change24h: n(m.daily_price_change),
      vol24h: n(m.daily_quote_token_volume),
      oi: n(m.open_interest) * mark,
      funding1h: (rate8h.get(m.market_id) ?? 0) / 8,
      fundingIntervalH: 1,
      nextFundingAt: nextHour(now),
      maxLev: m.min_initial_margin_fraction > 0 ? Math.floor(10000 / m.min_initial_margin_fraction) : 1,
      takerFee: n(m.taker_fee) / 100,
      makerFee: n(m.maker_fee) / 100,
      tradeUrl: VENUES.lighter.tradeUrl(m.symbol),
    })
  }
  for (const s of details.spot_order_book_details ?? []) {
    if (s.status !== 'active') continue
    const asset = canonical(s.symbol)
    const p = n(s.last_trade_price)
    if (!p) continue
    out.push({
      key: `lspot:${s.symbol}`,
      venue: 'lspot',
      kind: 'spot',
      asset,
      symbol: s.symbol,
      marketId: s.market_id,
      cls: classify(asset),
      price: p,
      index: p,
      last: p,
      change24h: n(s.daily_price_change),
      vol24h: n(s.daily_quote_token_volume),
      oi: 0,
      funding1h: 0,
      fundingIntervalH: 0,
      nextFundingAt: 0,
      maxLev: 1,
      takerFee: n(s.taker_fee) / 100,
      makerFee: n(s.maker_fee) / 100,
      tradeUrl: VENUES.lspot.site,
    })
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Arcus                                                               */
/* ------------------------------------------------------------------ */

interface ArcusMarket {
  marketDisplayName: string
  fullAssetName: string
  marketId: number
  status: string
  type: string
  category: string
  baseAsset: string
  oraclePrice: string
  markPrice: string
  lastTradePrice: string
  fundingRate: string
  nextFundingAt: number
  priceChange24h: string
  volume24hNotional: string
  openInterest: string
  initialMarginFraction: string
  effectiveTakerFeePpm: number
  effectiveMakerFeePpm: number
}

async function fetchArcus(signal?: AbortSignal): Promise<Market[]> {
  const { markets } = await getJson<{ markets: ArcusMarket[] }>(`${ARCUS}/v1/markets`, signal)
  const out: Market[] = []
  for (const m of markets) {
    if (m.status !== 'ONLINE' || m.type !== 'PERPETUAL') continue
    const asset = canonical(m.baseAsset)
    const mark = n(m.markPrice) || n(m.lastTradePrice)
    const imf = n(m.initialMarginFraction)
    out.push({
      key: `arcus:${m.marketDisplayName}`,
      venue: 'arcus',
      kind: 'perp',
      asset,
      symbol: m.marketDisplayName,
      marketId: m.marketId,
      cls: classify(asset, m.category),
      name: m.fullAssetName,
      price: mark,
      index: n(m.oraclePrice) || mark,
      last: n(m.lastTradePrice) || mark,
      change24h: n(m.priceChange24h) * 100,
      vol24h: n(m.volume24hNotional),
      oi: n(m.openInterest) * mark,
      funding1h: n(m.fundingRate),
      fundingIntervalH: 1,
      nextFundingAt: m.nextFundingAt ? m.nextFundingAt * 1000 : nextHour(Date.now()),
      maxLev: imf > 0 ? Math.round(1 / imf) : 1,
      takerFee: n(m.effectiveTakerFeePpm) / 1e6,
      makerFee: n(m.effectiveMakerFeePpm) / 1e6,
      tradeUrl: VENUES.arcus.tradeUrl(m.marketDisplayName),
    })
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Snapshot                                                            */
/* ------------------------------------------------------------------ */

export async function fetchSnapshot(signal?: AbortSignal): Promise<Snapshot> {
  const errors: Snapshot['errors'] = {}
  const [l, a] = await Promise.allSettled([fetchLighter(signal), fetchArcus(signal)])
  const markets: Market[] = []
  if (l.status === 'fulfilled') markets.push(...l.value)
  else errors.lighter = String(l.reason?.message ?? l.reason)
  if (a.status === 'fulfilled') markets.push(...a.value)
  else errors.arcus = String(a.reason?.message ?? a.reason)
  // Fill names from Arcus for assets only Lighter lists under the same ticker.
  const names = new Map<string, string>()
  for (const m of markets) if (m.name) names.set(m.asset, m.name)
  for (const m of markets) if (!m.name && names.has(m.asset)) m.name = names.get(m.asset)
  return { markets, fetchedAt: Date.now(), errors }
}

/* ------------------------------------------------------------------ */
/* History                                                             */
/* ------------------------------------------------------------------ */

const HOUR = 3600

/** Hourly funding as decimal per hour, oldest first. */
export async function fundingHistory(m: Market, days: number, signal?: AbortSignal): Promise<Point[]> {
  const end = Math.floor(Date.now() / 1000)
  const start = end - days * 86400
  if (m.kind === 'spot') return []
  if (m.venue === 'lighter') {
    const url = `${LIGHTER}/api/v1/fundings?market_id=${m.marketId}&resolution=1h&start_timestamp=${start}&end_timestamp=${end}&count_back=${days * 24}`
    const d = await getJson<{ fundings: { timestamp: number; rate: string; direction: string }[] }>(url, signal)
    // `rate` is in percent per hour; `direction` says which side paid.
    return (d.fundings ?? [])
      .map((f) => ({ t: Math.floor(f.timestamp / HOUR) * HOUR, v: (f.direction === 'short' ? -1 : 1) * (n(f.rate) / 100) }))
      .sort((a, b) => a.t - b.t)
  }
  const out: Point[] = []
  let to = end * 1e6
  const from = start * 1e6
  for (let i = 0; i < 6; i++) {
    const url = `${ARCUS}/v1/fundingRates?market=${encodeURIComponent(m.symbol)}&from=${from}&to=${to}&limit=1000`
    const d = await getJson<{ fundingRates: { fundingRate: string; time: number }[] }>(url, signal)
    const rows = d.fundingRates ?? []
    for (const r of rows) out.push({ t: Math.floor(r.time / 1e6 / HOUR) * HOUR, v: n(r.fundingRate) })
    if (rows.length < 1000) break
    to = Math.min(...rows.map((r) => r.time)) - 1
  }
  return dedupe(out)
}

/** Hourly candles, oldest first. */
export async function candles(m: Market, days: number, signal?: AbortSignal): Promise<Candle[]> {
  const endS = Math.floor(Date.now() / 1000)
  const startS = endS - days * 86400
  if (m.venue === 'arcus') {
    const out: Candle[] = []
    let to = endS * 1e6
    for (let i = 0; i < 6; i++) {
      const url = `${ARCUS}/v1/candles?market=${encodeURIComponent(m.symbol)}&timeframe=1h&from=${startS * 1e6}&to=${to}`
      const d = await getJson<{ candles: { openTime: number; open: string; high: string; low: string; close: string; notionalVolume: string }[] }>(url, signal)
      const rows = d.candles ?? []
      for (const c of rows)
        out.push({ t: Math.floor(c.openTime / 1e6), o: n(c.open), h: n(c.high), l: n(c.low), c: n(c.close), vol: n(c.notionalVolume) })
      if (rows.length === 0) break
      const oldest = Math.min(...rows.map((r) => r.openTime))
      if (oldest <= startS * 1e6 + HOUR * 1e6) break
      to = oldest - 1
    }
    return dedupeCandles(out)
  }
  const out: Candle[] = []
  let endMs = endS * 1000
  for (let i = 0; i < 4; i++) {
    const url = `${LIGHTER}/api/v1/candles?market_id=${m.marketId}&resolution=1h&start_timestamp=${startS * 1000}&end_timestamp=${endMs}&count_back=500`
    const d = await getJson<{ c: { t: number; o: number; h: number; l: number; c: number; V: number }[] }>(url, signal)
    const rows = d.c ?? []
    for (const c of rows) out.push({ t: Math.floor(c.t / 1000), o: c.o, h: c.h, l: c.l, c: c.c, vol: c.V })
    if (rows.length < 500) break
    const oldest = Math.min(...rows.map((r) => r.t))
    if (oldest <= startS * 1000) break
    endMs = oldest - 1
  }
  return dedupeCandles(out)
}

function dedupe(p: Point[]): Point[] {
  const m = new Map<number, number>()
  for (const x of p) m.set(x.t, x.v)
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, v }))
}

function dedupeCandles(c: Candle[]): Candle[] {
  const m = new Map<number, Candle>()
  for (const x of c) m.set(x.t, x)
  return [...m.values()].sort((a, b) => a.t - b.t)
}

export const venueName = (v: VenueId) => VENUES[v].name
