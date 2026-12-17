<p align="center">
  <img src="https://arbipool.de/brand/arbipool-256.png" width="120" alt="ArbiPool" />
</p>

<h1 align="center">ArbiPool core</h1>

<p align="center">
  Cross-venue funding and price arbitrage on <b>Robinhood Chain</b>.<br />
  <a href="https://arbipool.de">arbipool.de</a> ·
  <a href="https://x.com/TryArbipool">@TryArbipool</a> ·
  <a href="https://arbipool.de/#/docs">Docs</a> ·
  <a href="https://arbipool.de/#/developers">Developers</a>
</p>

---

The same perpetual can trade on more than one exchange at once, at different funding rates and
different prices. On Robinhood Chain that is **Lighter RH** and **Arcus**: both list tokenized
stocks, indices, commodities and crypto, both pay funding every hour, and they rarely agree.
Holding the same size long on one venue and short on the other collects the difference while
price moves cancel out.

ArbiPool reads both venues live, ranks every pair net of fees, replays them over history, and runs
the **Arbistocks engine**, which opens and closes those pairs from the user's own venue accounts.

This repository is ArbiPool's **open half**: the market data layer, the arbitrage math, the public
MCP server that serves it to AI agents, and the staking contract. The execution layer (the engine,
the venue order signing, key storage and the app itself) stays closed for now.

## Contents

| Path | What it is |
| --- | --- |
| [`src/lib/api.ts`](src/lib/api.ts) | Live adapters for Lighter RH and Arcus: markets, marks, funding, volume, open interest, hourly funding history and candles, normalized into one `Market` shape |
| [`src/lib/model.ts`](src/lib/model.ts) | Funding pairs, price pairs, fees, breakeven and net estimates |
| [`src/lib/types.ts`](src/lib/types.ts), [`src/lib/format.ts`](src/lib/format.ts) | Shared types and number formatting |
| [`src/config.ts`](src/config.ts) | Venues, chain, RPCs and the launch addresses ([`src/launch.json`](src/launch.json)) |
| [`src/mcp/`](src/mcp) | The MCP server live at `https://arbipool.de/api/mcp` (JSON-RPC over HTTP, read-only tools) |
| [`scripts/build-mcp.mjs`](scripts/build-mcp.mjs) | Bundles the MCP server into one file, `api/mcp.js`, for a serverless function |
| [`scripts/token-info.mjs`](scripts/token-info.mjs) | Reads a token on Robinhood Chain: metadata, creation block, its Uniswap v4 launch pool and live quotes |
| [`contracts/`](contracts) | `ArbiStaking`: stake $ARBIPOOL to unlock ArbiPool Pro (Foundry project, tests included) |

Not in this repository: the Arbistocks engine, the Lighter RH and Arcus brokers (order signing,
API key registration), the encrypted key vault, the deposit and swap flows, and the web app.

## How the numbers work

### Funding arbitrage

Funding is paid every hour; positive funding means longs pay shorts. For each asset listed on
both venues, ArbiPool goes **long where funding is lower and short where it is higher**, the same
size on each leg. What the pair collects each hour is the short leg's rate minus the long leg's
rate, on one leg's notional.

| Number | How it is worked out |
| --- | --- |
| Spread | `short funding − long funding`, per hour; shown per 8h, per day, or as APR (hourly × 8,760) |
| Fees | `2 × (long taker fee + short taker fee)`: opening and closing both legs |
| Net estimate | `spread × hours held × leg size − fees`, at today's rates |
| Breakeven | `fees ÷ hourly spread`, in hours |

Rates change every hour. A pair that pays today can flip, which is why the engine has an exit rule.

### Price arbitrage

The same asset can trade at different marks on the two venues. The gap is
`(rich mark − cheap mark) ÷ cheap mark`. When it is wider than the round-trip fees, buying the cheap
venue and selling the rich one locks in the difference as the prices meet. ArbiPool also shows the
funding the position collects or pays while it waits.

### The Arbistocks engine (closed source)

For context, the engine's published rules, all adjustable by the user:

| Rule | Default | What it does |
| --- | --- | --- |
| Enter at | 30% APR | Opens a pair when the funding spread annualizes to at least this, net of the fee payback rule |
| Fees back within | 48 h | Skips pairs whose spread would take longer than this to earn the fees back |
| Max basis | 0.3% | Skips pairs where entering costs more than this in price gap |
| Exit below | 5% APR | Closes a pair after the spread stays below this for 3 checks in a row |
| Stop loss | 3% | Closes a pair when both legs together lose this share of one leg's notional |
| Size per leg / max pairs | $100 / 3 | How much each leg holds and how many pairs at once |
| Max leverage | 2× | Total notional on a venue stays within equity × this |
| Slippage limit | 0.4% | Orders are immediate-or-cancel within this of the mark |

It runs in the user's browser tab against the user's own venue accounts. ArbiPool never holds funds
or wallet keys, and nothing runs on a server.

## Architecture

```mermaid
flowchart LR
  subgraph Venues["Robinhood Chain venues"]
    L["Lighter RH<br/>api.rh.lighter.xyz"]
    A["Arcus<br/>api.arcus.xyz"]
  end
  subgraph Open["This repository"]
    API["src/lib/api.ts<br/>adapters"]
    M["src/lib/model.ts<br/>pairs, fees, breakeven"]
    MCP["src/mcp<br/>MCP server"]
  end
  subgraph Closed["Closed: app and execution"]
    UI["arbipool.de"]
    E["Arbistocks engine"]
    K["Encrypted keys<br/>(in the browser)"]
  end
  L --> API
  A --> API
  API --> M
  M --> MCP
  M --> UI
  UI --> E
  E --> K
  K -- "signed IOC orders" --> L
  K -- "signed IOC orders" --> A
  MCP -- "JSON-RPC" --> Agents["Claude, Cursor,<br/>any MCP client"]
```

## MCP server

ArbiPool's data is available to AI agents through a public, read-only MCP server.

**Endpoint:** `https://arbipool.de/api/mcp`

| Tool | What it returns |
| --- | --- |
| `funding_gaps` | Live funding-rate pairs: spread per 8h and APR, round-trip fees, breakeven hours, price gap, volume, open interest; best first |
| `price_gaps` | Live price gaps between the venues: gross gap, fees, net gap, and the funding carry while you wait |
| `get_market` | One asset on every venue: mark, index, funding, volume, open interest |
| `funding_history` | Hourly funding history for an asset on a venue |
| `backtest_pair` | Replays a funding pair over past days and reports what it would have earned after fees |
| `robinhood_chain_contracts` | Token, venue and Uniswap addresses on Robinhood Chain |

Add it to Claude Code:

```bash
claude mcp add --transport http arbipool https://arbipool.de/api/mcp
```

Cursor, Windsurf and other clients take the same URL as a remote (streamable HTTP) server:

```json
{
  "mcpServers": {
    "arbipool": { "url": "https://arbipool.de/api/mcp" }
  }
}
```

Or call it directly:

```bash
curl -s https://arbipool.de/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"funding_gaps","arguments":{"limit":5}}}'
```

## Contracts

`ArbiStaking` ([`contracts/src/ArbiStaking.sol`](contracts/src/ArbiStaking.sol)) holds $ARBIPOOL
stakes for ArbiPool Pro:

- Stakes belong to the staker. The owner cannot move, freeze or slash them. Owner powers are limited
  to the Pro threshold, the cooldown for future unstake requests (capped at 30 days), and recovering
  tokens sent to the contract by mistake (never stakers' tokens).
- Unstaking is two steps: `requestUnstake`, then `withdraw` once the cooldown (7 days at launch) has
  passed.
- No rewards and no yield: staking only unlocks access.

```bash
cd contracts
forge install            # forge-std and openzeppelin-contracts (git submodules)
forge test
```

### Addresses on Robinhood Chain (chain ID 4663)

| Contract | Address |
| --- | --- |
| $ARBIPOOL | [`0x2DB29E7025F0A0036668f2b8C972b92b5e29e759`](https://robinhoodchain.blockscout.com/address/0x2DB29E7025F0A0036668f2b8C972b92b5e29e759) |
| ArbiStaking | Deploys after the launch; it will be listed here and on [arbipool.de/#/docs](https://arbipool.de/#/docs) |
| USDG | [`0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`](https://robinhoodchain.blockscout.com/address/0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168) |
| WETH | [`0x0bd7d308f8e1639fab988df18a8011f41eacad73`](https://robinhoodchain.blockscout.com/address/0x0bd7d308f8e1639fab988df18a8011f41eacad73) |
| Lighter RH (ZkLighter) | [`0x94bAB9693Ba2f6358507eFfcbd372b0660AFfF9d`](https://robinhoodchain.blockscout.com/address/0x94bAB9693Ba2f6358507eFfcbd372b0660AFfF9d) |
| Arcus BridgeVault | [`0x14b107cf534239c59571b066cb6497a321da897c`](https://robinhoodchain.blockscout.com/address/0x14b107cf534239c59571b066cb6497a321da897c) |
| Uniswap v4 PoolManager | [`0x8366a39CC670B4001A1121B8F6A443A643e40951`](https://robinhoodchain.blockscout.com/address/0x8366a39CC670B4001A1121B8F6A443A643e40951) |
| Uniswap v4 Quoter | [`0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94`](https://robinhoodchain.blockscout.com/address/0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94) |

Always check the token address against [arbipool.de](https://arbipool.de) and
[@TryArbipool](https://x.com/TryArbipool) before buying: other tokens use the ArbiPool name.

## Run it

Requires Node 20+ and, for the contracts, [Foundry](https://getfoundry.sh).

```bash
npm install
npm run typecheck
npm test                                  # MCP server tests; LIVE_API=1 npm test also calls the venues
npm run build:mcp                         # writes api/mcp.js
node scripts/token-info.mjs 0xTOKEN       # inspect a Robinhood Chain token and its v4 pool
```

`api/mcp.js` exports Fetch API handlers (`GET`, `POST`, `OPTIONS`, `DELETE`) and runs as a Vercel
Function at `/api/mcp`; any runtime that speaks the Fetch API can serve it.

## Custody and security

- ArbiPool never holds user funds or wallet keys.
- Trading keys are created in the user's browser, registered with the venue by a wallet signature,
  and stored encrypted (AES-GCM) under a key only a wallet signature opens. Lighter RH keys can only
  withdraw to the user's own wallet; Arcus keys cannot withdraw at all.
- Every tool in this repository only reads.

Found a security issue? Message [@TryArbipool](https://x.com/TryArbipool) privately before
disclosing it publicly.

## Risks

Funding rates change every hour and can flip against an open pair. Perps can be liquidated if a
leg runs out of margin. Venues can halt, delist, or change fees. Arcus is invite-only. Tokenized
real-world assets follow their underlying market's hours and events. Nothing here is financial
advice; numbers shown are at the time they are read.

## Acknowledgements

Built on [Uniswap v4](https://github.com/Uniswap/v4-core), [viem](https://github.com/wevm/viem),
[OpenZeppelin Contracts](https://github.com/OpenZeppelin/openzeppelin-contracts),
[Foundry](https://github.com/foundry-rs/forge-std) and
[Lightweight Charts](https://github.com/tradingview/lightweight-charts), with market data from
[Lighter](https://lighter.xyz) and [Arcus](https://arcus.xyz) on Robinhood Chain. ArbiPool is
independent and not affiliated with Robinhood, Lighter or Arcus.

## License

Copyright © 2026 ArbiPool. All rights reserved. The contracts in `contracts/src` are MIT, as their
SPDX headers state. A license for the rest of this repository will follow.
