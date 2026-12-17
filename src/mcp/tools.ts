/**
 * The ArbiPool MCP server's tools, shared by the server (src/mcp/server.ts, served at
 * https://arbipool.de/api/mcp) and the Developers page that lists them. Every tool only reads.
 */

export const MCP_URL = 'https://arbipool.de/api/mcp'
export const MCP_NAME = 'arbipool'

const CLASS = {
  type: 'string',
  enum: ['all', 'stock', 'index', 'commodity', 'preipo', 'crypto'],
  description: 'Asset class to keep. stock, index, commodity and preipo are tokenized real-world assets. Default all.',
} as const
const LIMIT = { type: 'integer', minimum: 1, maximum: 50, description: 'How many rows to return, best first. Default 10.' } as const
const ASSET = { type: 'string', description: 'Ticker as the venues list it, e.g. TSLA, NVDA, SPY, BTC. Case does not matter.' } as const
const DAYS = { type: 'integer', minimum: 1, maximum: 30, description: 'Days of hourly history. Default 7.' } as const
const VENUE = { type: 'string', enum: ['lighter', 'arcus'], description: 'lighter = Lighter RH, arcus = Arcus.' } as const

export interface ToolDef {
  name: string
  title: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false }
}

export const TOOLS: ToolDef[] = [
  {
    name: 'funding_gaps',
    title: 'Funding gaps',
    description:
      'Live funding-rate arbitrage pairs on Robinhood Chain: for each asset listed on both Lighter RH and Arcus, long the venue that pays less funding and short the one that pays more. Returns the hourly spread as % per 8h and APR, round-trip taker fees, breakeven hours, the price gap between the legs, volume and open interest. Sorted by spread, best first.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: LIMIT,
        asset_class: CLASS,
        min_apr: { type: 'number', description: 'Only pairs whose funding spread is at least this APR, in percent (e.g. 20).' },
        include_spot: { type: 'boolean', description: 'Also include spot + perp carries (buy the Lighter RH spot book, short a perp). Default false.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'price_gaps',
    title: 'Price gaps',
    description:
      'Live price arbitrage between Lighter RH and Arcus perps on the same asset: buy the cheaper mark, sell the richer one. Returns the gap, round-trip fees and the gap net of fees, plus the funding you collect or pay holding that direction. Sorted by net gap, best first.',
    inputSchema: { type: 'object', properties: { limit: LIMIT, asset_class: CLASS }, additionalProperties: false },
  },
  {
    name: 'get_market',
    title: 'Market',
    description:
      'Everything both venues report for one asset: mark, index and last price, 24h change and volume, open interest, current funding (per hour, per 8h, APR) and next funding time, max leverage, maker and taker fees, and the funding pairs it forms.',
    inputSchema: { type: 'object', properties: { asset: ASSET }, required: ['asset'], additionalProperties: false },
  },
  {
    name: 'funding_history',
    title: 'Funding history',
    description:
      'Settled hourly funding for one asset on one venue, as % per hour (positive: longs pay shorts), with a summary: average, APR, range and the share of hours that were positive.',
    inputSchema: { type: 'object', properties: { asset: ASSET, venue: VENUE, days: DAYS }, required: ['asset', 'venue'], additionalProperties: false },
  },
  {
    name: 'backtest_pair',
    title: 'Backtest a pair',
    description:
      'Replays a funding pair over settled hourly history: long one venue, short the other, same size, fees taken once. Returns dollars earned, fees, the average spread, APR and the share of hours the spread was positive. Price moves cancel between the legs; slippage and margin costs are left out. Without venues it uses today’s best orientation.',
    inputSchema: {
      type: 'object',
      properties: {
        asset: ASSET,
        long_venue: VENUE,
        short_venue: VENUE,
        days: DAYS,
        size_usd: { type: 'number', minimum: 10, maximum: 10_000_000, description: 'Notional of one leg in USD. Default 10,000.' },
      },
      required: ['asset'],
      additionalProperties: false,
    },
  },
  {
    name: 'robinhood_chain_contracts',
    title: 'Contracts and funding routes',
    description:
      'Robinhood Chain (chain id 4663) addresses ArbiPool uses: USDG, WETH, the Lighter RH and Arcus deposit contracts, Uniswap v4, and $ARBIPOOL once it is live, with how each venue is funded from a wallet and the minimum deposits.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
]
