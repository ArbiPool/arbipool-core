import type { VenueId } from '../config'

export type AssetClass = 'crypto' | 'stock' | 'index' | 'commodity' | 'preipo'

export interface Market {
  key: string
  venue: VenueId
  kind: 'perp' | 'spot'
  asset: string
  symbol: string
  marketId: number
  cls: AssetClass
  name?: string
  /** Mark price for perps, last trade for spot. */
  price: number
  index: number
  last: number
  /** 24h change in percent units (3.2 = +3.2%). */
  change24h: number
  /** 24h volume in USD. */
  vol24h: number
  /** Open interest in USD, one side. */
  oi: number
  /** Funding per hour as a decimal fraction. Positive: longs pay shorts. */
  funding1h: number
  fundingIntervalH: number
  nextFundingAt: number
  maxLev: number
  takerFee: number
  makerFee: number
  tradeUrl: string
}

export interface Snapshot {
  markets: Market[]
  fetchedAt: number
  errors: Partial<Record<VenueId, string>>
}

export interface FundingPair {
  id: string
  asset: string
  cls: AssetClass
  long: Market
  short: Market
  /** Net funding per hour you collect: short.f − long.f. */
  spread1h: number
  /** (short price − long price) / long price. Positive = you enter at a premium. */
  priceSpread: number
  /** Round-trip taker fees on both legs as a fraction of one leg's notional. */
  feeRoundTrip: number
  vol24h: number
  oi: number
  spotPerp: boolean
}

export interface PricePair {
  id: string
  asset: string
  cls: AssetClass
  long: Market
  short: Market
  /** (short price − long price) / long price. */
  spread: number
  feeRoundTrip: number
  /** Funding you collect per hour holding this direction. */
  carry1h: number
  vol24h: number
}

export interface Point {
  t: number // seconds
  v: number
}

export interface Candle {
  t: number // seconds
  o: number
  h: number
  l: number
  c: number
  vol: number
}
