import type { VenueId } from '../config'
import type { FundingPair, Market, Point, PricePair } from './types'

export type Period = '1h' | '8h' | '1d' | 'apr'

export interface Settings {
  period: Period
  size: number
  net: boolean
  holdDays: number
}

export const DEFAULT_SETTINGS: Settings = { period: '8h', size: 10_000, net: true, holdDays: 7 }

export const PERIOD_HOURS: Record<Period, number> = { '1h': 1, '8h': 8, '1d': 24, apr: 24 * 365 }
export const PERIOD_LABEL: Record<Period, string> = { '1h': '/1h', '8h': '/8h', '1d': '/day', apr: 'APR' }

export const scaleRate = (f1h: number, p: Period) => f1h * PERIOD_HOURS[p]

export function byAsset(markets: Market[]): Map<string, Market[]> {
  const g = new Map<string, Market[]>()
  for (const m of markets) {
    const arr = g.get(m.asset)
    if (arr) arr.push(m)
    else g.set(m.asset, [m])
  }
  return g
}

const feeRT = (a: Market, b: Market) => 2 * (a.takerFee + b.takerFee)

/** Every perp–perp pair on the same asset, oriented to collect funding, plus spot–perp carries. */
export function fundingPairs(markets: Market[], opts: { spot: boolean; perp: boolean } = { spot: true, perp: true }): FundingPair[] {
  const out: FundingPair[] = []
  for (const [asset, list] of byAsset(markets)) {
    const perps = list.filter((m) => m.kind === 'perp')
    if (opts.perp) {
      for (let i = 0; i < perps.length; i++)
        for (let j = i + 1; j < perps.length; j++) {
          const a = perps[i]
          const b = perps[j]
          // Long the leg that pays less (or receives more), short the other.
          const [long, short] = a.funding1h <= b.funding1h ? [a, b] : [b, a]
          out.push(makePair(asset, long, short, false))
        }
    }
    if (opts.spot) {
      const spot = list.find((m) => m.kind === 'spot')
      if (spot) for (const p of perps) if (p.funding1h > 0) out.push(makePair(asset, spot, p, true))
    }
  }
  return out
}

function makePair(asset: string, long: Market, short: Market, spotPerp: boolean): FundingPair {
  return {
    id: `${asset}|${long.venue}|${short.venue}`,
    asset,
    cls: short.cls,
    long,
    short,
    spread1h: short.funding1h - long.funding1h,
    priceSpread: long.price > 0 ? (short.price - long.price) / long.price : 0,
    feeRoundTrip: feeRT(long, short),
    vol24h: long.vol24h + short.vol24h,
    oi: long.oi + short.oi,
    spotPerp,
  }
}

/** Perp–perp price gaps, oriented long the cheap venue and short the rich one. */
export function pricePairs(markets: Market[]): PricePair[] {
  const out: PricePair[] = []
  for (const [asset, list] of byAsset(markets)) {
    const perps = list.filter((m) => m.kind === 'perp' && m.price > 0)
    for (let i = 0; i < perps.length; i++)
      for (let j = i + 1; j < perps.length; j++) {
        const [long, short] = perps[i].price <= perps[j].price ? [perps[i], perps[j]] : [perps[j], perps[i]]
        out.push({
          id: `${asset}|${long.venue}|${short.venue}`,
          asset,
          cls: short.cls,
          long,
          short,
          spread: (short.price - long.price) / long.price,
          feeRoundTrip: feeRT(long, short),
          carry1h: short.funding1h - long.funding1h,
          vol24h: long.vol24h + short.vol24h,
        })
      }
  }
  return out
}

/** Estimated dollars over `hours` of holding a funding pair at today's rates. */
export function pairPnl(p: FundingPair, s: Settings, hours = s.holdDays * 24) {
  const gross = p.spread1h * hours * s.size
  const fees = p.feeRoundTrip * s.size
  const net = gross - fees
  const breakevenH = p.spread1h > 0 ? fees / (p.spread1h * s.size) : Infinity
  return { gross, fees, net, value: s.net ? net : gross, breakevenH }
}

export function priceNet(p: PricePair) {
  return p.spread - p.feeRoundTrip
}

/** Backtest of a funding pair on hourly history. */
export function backtest(longF: Point[], shortF: Point[], size: number, fee: number) {
  const lm = new Map(longF.map((p) => [p.t, p.v]))
  const sm = new Map(shortF.map((p) => [p.t, p.v]))
  const ts = [...new Set([...lm.keys(), ...sm.keys()])].sort((a, b) => a - b)
  let cum = -fee * size
  const curve: Point[] = []
  const spread: Point[] = []
  let hoursPos = 0
  let sum = 0
  for (const t of ts) {
    const l = lm.get(t) ?? 0
    const s = sm.get(t) ?? 0
    const d = s - l
    cum += d * size
    sum += d
    if (d > 0) hoursPos++
    curve.push({ t, v: cum })
    spread.push({ t, v: d })
  }
  const n = ts.length || 1
  return {
    curve,
    spread,
    total: cum,
    gross: sum * size,
    fees: fee * size,
    avg1h: sum / n,
    hitRate: hoursPos / n,
    hours: ts.length,
  }
}

export function venueTotals(markets: Market[], v: VenueId) {
  const list = markets.filter((m) => m.venue === v)
  return {
    vol: list.reduce((a, m) => a + m.vol24h, 0),
    oi: list.reduce((a, m) => a + m.oi, 0),
    count: list.length,
    maxLev: list.reduce((a, m) => Math.max(a, m.maxLev), 0),
    minTaker: list.length ? Math.min(...list.map((m) => m.takerFee)) : 0,
    maxTaker: list.length ? Math.max(...list.map((m) => m.takerFee)) : 0,
    minMaker: list.length ? Math.min(...list.map((m) => m.makerFee)) : 0,
    maxMaker: list.length ? Math.max(...list.map((m) => m.makerFee)) : 0,
  }
}
