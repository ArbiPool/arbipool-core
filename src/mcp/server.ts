/**
 * ArbiPool's MCP server: Streamable HTTP, stateless, read-only. One POST per JSON-RPC message;
 * answers are plain JSON. Bundled by scripts/build-mcp.mjs into api/mcp.js, a Vercel Function
 * served at https://arbipool.de/api/mcp.
 *
 * It reads the same public venue APIs the site reads. Nothing here trades, signs or moves funds.
 */
import { BRAND, PRO, VENUES, type VenueId } from '../config'
import { fetchSnapshot, fundingHistory } from '../lib/api'
import { backtest, fundingPairs, pricePairs } from '../lib/model'
import type { AssetClass, FundingPair, Market, Snapshot } from '../lib/types'
import { ETH_USDG, FUND, WETH_USDG } from './addresses'
import { MCP_NAME, TOOLS } from './tools'

export const SERVER_VERSION = '1.0.0'
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const SITE = BRAND.url

const INSTRUCTIONS = `ArbiPool reads Lighter RH and Arcus, the two perp exchanges on Robinhood Chain (chain id 4663), and finds where the same asset pays different funding or trades at different prices. Funding settles every hour on both venues; positive funding means longs pay shorts. Tools quote rates in percent per 8 hours and as APR (hourly x 8,760). A funding pair is long the venue that pays less and short the one that pays more, at the same size, so price moves cancel and the spread is collected. Fees are taker fees to open and close both legs. All tools only read public data; to trade, use ${SITE}/#/engine with your own wallet.`

/* ------------------------------------------------------------------ */
/* Data                                                                */
/* ------------------------------------------------------------------ */

let cached: { at: number; snap: Promise<Snapshot> } | null = null

/** One venue snapshot per 15 seconds per warm instance. */
function snapshot(): Promise<Snapshot> {
  if (!cached || Date.now() - cached.at > 15_000) {
    const snap = fetchSnapshot()
    cached = { at: Date.now(), snap }
    snap.catch(() => (cached = null))
  }
  return cached.snap
}

const r = (x: number, d = 4) => (Number.isFinite(x) ? Number(x.toFixed(d)) : null)
const pct = (x: number, d = 4) => r(x * 100, d)
const apr = (f1h: number) => r(f1h * 8760 * 100, 2)
const venueLabel = (v: VenueId) => VENUES[v].name
const pairUrl = (p: { asset: string; long: Market; short: Market }) =>
  `${SITE}/#/pair/${encodeURIComponent(p.asset)}?long=${p.long.venue}&short=${p.short.venue}`

function keepClass(cls: AssetClass, want: unknown) {
  return !want || want === 'all' || cls === want
}

function leg(m: Market) {
  return {
    venue: venueLabel(m.venue),
    kind: m.kind,
    symbol: m.symbol,
    price: m.price,
    funding_8h_pct: pct(m.funding1h * 8),
    funding_apr_pct: apr(m.funding1h),
    trade_url: m.tradeUrl,
  }
}

function fundingRow(p: FundingPair) {
  return {
    asset: p.asset,
    class: p.cls,
    long: leg(p.long),
    short: leg(p.short),
    spread_8h_pct: pct(p.spread1h * 8),
    spread_apr_pct: apr(p.spread1h),
    fees_round_trip_pct: pct(p.feeRoundTrip),
    breakeven_hours: p.spread1h > 0 ? r(p.feeRoundTrip / p.spread1h, 1) : null,
    price_gap_pct: pct(p.priceSpread),
    volume_24h_usd: Math.round(p.vol24h),
    open_interest_usd: Math.round(p.oi),
    spot_perp: p.spotPerp,
    url: pairUrl(p),
  }
}

function findAsset(markets: Market[], asset: string): Market[] {
  const want = asset.trim().toLowerCase()
  return markets.filter((m) => m.asset.toLowerCase() === want || m.symbol.toLowerCase() === want)
}

/* ------------------------------------------------------------------ */
/* Tools                                                               */
/* ------------------------------------------------------------------ */

class ToolError extends Error {}

type Args = Record<string, unknown>

function int(a: Args, k: string, d: number, lo: number, hi: number): number {
  const v = a[k]
  if (v === undefined || v === null) return d
  const n = Number(v)
  if (!Number.isFinite(n)) throw new ToolError(`${k} must be a number`)
  return Math.min(hi, Math.max(lo, Math.round(n)))
}

function str(a: Args, k: string): string {
  const v = a[k]
  if (typeof v !== 'string' || !v.trim()) throw new ToolError(`${k} is required`)
  return v.trim()
}

function venueArg(a: Args, k: string): 'lighter' | 'arcus' | undefined {
  const v = a[k]
  if (v === undefined || v === null || v === '') return undefined
  if (v !== 'lighter' && v !== 'arcus') throw new ToolError(`${k} must be lighter or arcus`)
  return v
}

async function marketsFor(asset: string) {
  const snap = await snapshot()
  const list = findAsset(snap.markets, asset)
  if (!list.length) throw new ToolError(`No market for ${asset} on Lighter RH or Arcus. Check the ticker with funding_gaps or get_market.`)
  return { snap, list }
}

const run: Record<string, (a: Args) => Promise<unknown>> = {
  async funding_gaps(a) {
    const snap = await snapshot()
    const limit = int(a, 'limit', 10, 1, 50)
    const minApr = a.min_apr === undefined ? null : Number(a.min_apr)
    const pairs = fundingPairs(snap.markets, { spot: a.include_spot === true, perp: true })
      .filter((p) => keepClass(p.cls, a.asset_class))
      .filter((p) => minApr === null || p.spread1h * 8760 * 100 >= minApr)
      .sort((x, y) => y.spread1h - x.spread1h)
    return { fetched_at: new Date(snap.fetchedAt).toISOString(), venue_errors: snap.errors, count: pairs.length, pairs: pairs.slice(0, limit).map(fundingRow) }
  },

  async price_gaps(a) {
    const snap = await snapshot()
    const limit = int(a, 'limit', 10, 1, 50)
    const rows = pricePairs(snap.markets)
      .filter((p) => keepClass(p.cls, a.asset_class))
      .sort((x, y) => y.spread - y.feeRoundTrip - (x.spread - x.feeRoundTrip))
      .slice(0, limit)
      .map((p) => ({
        asset: p.asset,
        class: p.cls,
        buy: { venue: venueLabel(p.long.venue), symbol: p.long.symbol, price: p.long.price, trade_url: p.long.tradeUrl },
        sell: { venue: venueLabel(p.short.venue), symbol: p.short.symbol, price: p.short.price, trade_url: p.short.tradeUrl },
        gap_pct: pct(p.spread),
        fees_round_trip_pct: pct(p.feeRoundTrip),
        net_pct: pct(p.spread - p.feeRoundTrip),
        carry_8h_pct: pct(p.carry1h * 8),
        volume_24h_usd: Math.round(p.vol24h),
        url: pairUrl(p),
      }))
    return { fetched_at: new Date(snap.fetchedAt).toISOString(), venue_errors: snap.errors, gaps: rows }
  },

  async get_market(a) {
    const { snap, list } = await marketsFor(str(a, 'asset'))
    const asset = list[0].asset
    return {
      asset,
      name: list.find((m) => m.name)?.name ?? null,
      class: list[0].cls,
      fetched_at: new Date(snap.fetchedAt).toISOString(),
      markets: list.map((m) => ({
        venue: venueLabel(m.venue),
        kind: m.kind,
        symbol: m.symbol,
        price: m.price,
        index_price: m.index,
        last_price: m.last,
        change_24h_pct: r(m.change24h, 2),
        volume_24h_usd: Math.round(m.vol24h),
        open_interest_usd: Math.round(m.oi),
        funding_1h_pct: m.kind === 'perp' ? pct(m.funding1h, 5) : null,
        funding_8h_pct: m.kind === 'perp' ? pct(m.funding1h * 8) : null,
        funding_apr_pct: m.kind === 'perp' ? apr(m.funding1h) : null,
        next_funding: m.kind === 'perp' && m.nextFundingAt ? new Date(m.nextFundingAt).toISOString() : null,
        max_leverage: m.maxLev,
        taker_fee_pct: pct(m.takerFee),
        maker_fee_pct: pct(m.makerFee),
        trade_url: m.tradeUrl,
      })),
      funding_pairs: fundingPairs(list).sort((x, y) => y.spread1h - x.spread1h).map(fundingRow),
      url: `${SITE}/#/pair/${encodeURIComponent(asset)}`,
    }
  },

  async funding_history(a) {
    const venue = venueArg(a, 'venue')
    if (!venue) throw new ToolError('venue is required')
    const days = int(a, 'days', 7, 1, 30)
    const { list } = await marketsFor(str(a, 'asset'))
    const m = list.find((x) => x.venue === venue && x.kind === 'perp')
    if (!m) throw new ToolError(`${list[0].asset} has no perp on ${venueLabel(venue)}.`)
    const pts = await fundingHistory(m, days)
    const vals = pts.map((p) => p.v)
    const avg = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0
    return {
      asset: m.asset,
      venue: venueLabel(venue),
      symbol: m.symbol,
      days,
      hours: pts.length,
      summary: {
        avg_1h_pct: pct(avg, 5),
        avg_8h_pct: pct(avg * 8),
        apr_pct: apr(avg),
        min_1h_pct: vals.length ? pct(Math.min(...vals), 5) : null,
        max_1h_pct: vals.length ? pct(Math.max(...vals), 5) : null,
        positive_share: vals.length ? r(vals.filter((v) => v > 0).length / vals.length, 3) : null,
      },
      points: pts.map((p) => ({ time: new Date(p.t * 1000).toISOString(), funding_1h_pct: pct(p.v, 5) })),
    }
  },

  async backtest_pair(a) {
    const days = int(a, 'days', 7, 1, 30)
    const size = a.size_usd === undefined ? 10_000 : Math.min(10_000_000, Math.max(10, Number(a.size_usd) || 10_000))
    const { list } = await marketsFor(str(a, 'asset'))
    const perps = list.filter((m) => m.kind === 'perp')
    let lv = venueArg(a, 'long_venue')
    let sv = venueArg(a, 'short_venue')
    if (!lv || !sv) {
      if (perps.length < 2) throw new ToolError(`${list[0].asset} is listed on one venue only, so it has no pair.`)
      const [lo, hi] = perps[0].funding1h <= perps[1].funding1h ? [perps[0], perps[1]] : [perps[1], perps[0]]
      lv = lv ?? (lo.venue as 'lighter' | 'arcus')
      sv = sv ?? (lv === lo.venue ? (hi.venue as 'lighter' | 'arcus') : (lo.venue as 'lighter' | 'arcus'))
    }
    if (lv === sv) throw new ToolError('long_venue and short_venue must differ')
    const long = perps.find((m) => m.venue === lv)
    const short = perps.find((m) => m.venue === sv)
    if (!long || !short) throw new ToolError(`${list[0].asset} needs a perp on both venues.`)
    const fee = 2 * (long.takerFee + short.takerFee)
    const [lf, sf] = await Promise.all([fundingHistory(long, days), fundingHistory(short, days)])
    const b = backtest(lf, sf, size, fee)
    return {
      asset: long.asset,
      long: venueLabel(long.venue),
      short: venueLabel(short.venue),
      days,
      hours: b.hours,
      size_usd: size,
      result_usd: r(b.total, 2),
      funding_usd: r(b.gross, 2),
      fees_usd: r(b.fees, 2),
      avg_spread_8h_pct: pct(b.avg1h * 8),
      spread_apr_pct: apr(b.avg1h),
      positive_hours_share: r(b.hitRate, 3),
      note: 'Settled hourly funding from both venues; taker fees to open and close both legs taken once; price moves cancel between the legs; slippage and margin costs left out.',
      url: pairUrl({ asset: long.asset, long, short }) + `&tab=backtest&days=${days}`,
    }
  },

  async robinhood_chain_contracts() {
    const token = PRO.token || null
    return {
      chain: { name: BRAND.chainName, chain_id: PRO.chainId, rpc: PRO.rpcUrls[0], explorer: PRO.explorer },
      tokens: { USDG: FUND.usdg, WETH: FUND.weth, ARBIPOOL: token ?? 'not launched yet' },
      venues: {
        lighter_rh: {
          deposit_contract: FUND.lighter,
          call: 'deposit(address to, uint16 assetIndex = 3 (USDG), uint8 routeType = 0 (perps), uint256 amount) after USDG approve',
          collateral: 'USDG',
          min_deposit: '1 USDG',
          api: VENUES.lighter.api,
        },
        arcus: {
          deposit_contract: FUND.arcusVault,
          call: 'initiateDeposit(address owner = msg.sender, uint16 accountIndex, address token = WETH, uint256 amount) after WETH approve',
          collateral: 'WETH (75% LTV); USDG is not taken on-chain',
          min_deposit: 'depositConfig(WETH).minAmount, read on-chain',
          access: 'Invite-only: the API answers 403 "address not on access whitelist" for wallets outside its list.',
          api: VENUES.arcus.api,
        },
      },
      uniswap_v4: {
        universal_router: FUND.router,
        permit2: FUND.permit2,
        v4_quoter: FUND.quoter,
        pool_manager: '0x8366a39CC670B4001A1121B8F6A443A643e40951',
        eth_usdg_pool: { ...ETH_USDG, note: 'native ETH / USDG, 0.01%, the deepest' },
        weth_usdg_pool: { ...WETH_USDG, note: 'WETH / USDG, 0.3%' },
        encoding_note:
          'The router here is a v4-periphery release with per-hop price limits: ExactInputSingleParams carries uint256 minHopPriceX36 before hookData, ExactInputParams carries uint256[] minHopPriceX36 after the path.',
      },
      arbipool: { staking: PRO.staking || 'not deployed yet', app: `${SITE}/#/engine`, docs: `${SITE}/#/docs` },
    }
  },
}

/* ------------------------------------------------------------------ */
/* JSON-RPC over HTTP                                                  */
/* ------------------------------------------------------------------ */

interface RpcMessage {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

const ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }

async function answer(msg: RpcMessage): Promise<object | null> {
  const isRequest = msg.id !== undefined && msg.id !== null
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id, result })
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } })
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid request')
  if (!isRequest) return null // notifications: nothing to say

  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '')
      return ok({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: MCP_NAME, title: 'ArbiPool', version: SERVER_VERSION, websiteUrl: SITE },
        instructions: INSTRUCTIONS,
      })
    }
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools: TOOLS.map((t) => ({ ...t, annotations: { title: t.title, ...ANNOTATIONS } })) })
    case 'tools/call': {
      const name = String(msg.params?.name ?? '')
      const fn = run[name]
      if (!fn) return fail(-32602, `Unknown tool: ${name}`)
      const args = (msg.params?.arguments ?? {}) as Args
      try {
        const data = await fn(typeof args === 'object' && args ? args : {})
        return ok({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false })
      } catch (e) {
        const text = e instanceof ToolError ? e.message : `The venue APIs did not answer: ${e instanceof Error ? e.message : String(e)}`
        return ok({ content: [{ type: 'text', text }], isError: true })
      }
    }
    case 'resources/list':
      return ok({ resources: [] })
    case 'prompts/list':
      return ok({ prompts: [] })
    default:
      return fail(-32601, `Method not found: ${msg.method}`)
  }
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, authorization, mcp-protocol-version, mcp-session-id, last-event-id',
  'access-control-expose-headers': 'mcp-protocol-version',
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS } })
}

/** Handles one HTTP request to the MCP endpoint. */
export async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') {
    // No server-to-client stream: Streamable HTTP servers without one answer GET with 405.
    return new Response(
      JSON.stringify({ name: 'ArbiPool MCP', endpoint: 'POST JSON-RPC here (Streamable HTTP, stateless, read-only)', tools: TOOLS.map((t) => t.name), docs: `${SITE}/#/developers` }),
      { status: 405, headers: { allow: 'POST, OPTIONS', 'content-type': 'application/json', ...CORS } },
    )
  }
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400)
  }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => answer(m as RpcMessage)))).filter(Boolean)
    return out.length ? json(out) : new Response(null, { status: 202, headers: CORS })
  }
  const out = await answer(body as RpcMessage)
  return out ? json(out) : new Response(null, { status: 202, headers: CORS })
}
