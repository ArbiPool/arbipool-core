// One place to rename the product or point at other endpoints.
import launch from './launch.json'

/**
 * On-chain addresses that arrive at launch. scripts/go-live.sh writes src/launch.json once
 * $ARBIPOOL is live and ArbiStaking is deployed; everything else reads them from here.
 */
const LAUNCH = launch as { token: string; tokenPool: null | { fee: number; tickSpacing: number; hooks: string }; staking: string }

export const BRAND = {
  name: 'Arbi',
  domain: 'arbipool.de',
  url: 'https://arbipool.de',
  x: 'https://x.com/TryArbipool',
  github: 'https://github.com/ArbiPool',
  token: { label: '$ARBIPOOL', url: LAUNCH.token ? `https://ponsfamily.com/launchpad/${LAUNCH.token}` : 'https://ponsfamily.com' },
  tagline: 'Perp arbitrage on Robinhood Chain',
  chainName: 'Robinhood Chain',
  chainId: 4663,
  chainLogo: '/logos/venues/robinhood-chain.svg',
  collateral: 'USDG',
  collateralLogo: '/logos/venues/usdg.svg',
}

export type VenueId = 'lighter' | 'arcus' | 'lspot'

export interface VenueInfo {
  id: VenueId
  name: string
  short: string
  kind: 'perp' | 'spot'
  site: string
  api: string
  tradeUrl: (symbol: string) => string
  color: string
  logo: string
  kyc: string
  collateral: string
  note: string
}

export const VENUES: Record<VenueId, VenueInfo> = {
  lighter: {
    id: 'lighter',
    name: 'Lighter RH',
    short: 'LTR',
    kind: 'perp',
    site: 'https://robinhoodchain.lighter.xyz',
    api: 'https://api.rh.lighter.xyz',
    tradeUrl: (s) => `https://robinhoodchain.lighter.xyz/trade/${encodeURIComponent(s)}`,
    color: '#e6bb79',
    logo: '/logos/venues/lighter.png',
    kyc: 'None. Wallet connect only.',
    collateral: 'USDG',
    note: 'Lighter’s order book deployed on Robinhood Chain. Zero maker and taker fees on standard accounts.',
  },
  arcus: {
    id: 'arcus',
    name: 'Arcus',
    short: 'ARC',
    kind: 'perp',
    site: 'https://app.arcus.xyz',
    api: 'https://api.arcus.xyz',
    tradeUrl: (s) => `https://app.arcus.xyz/trade/perpetuals/${encodeURIComponent(s)}`,
    color: '#9fb6ff',
    logo: '/logos/venues/arcus.png',
    kyc: 'None. Not available in the US, Canada, the UK or sanctioned regions.',
    collateral: 'USDG',
    note: 'Perps and tokenized-stock spot on Robinhood Chain. Fees by tier; stock markets carry a lower base fee.',
  },
  lspot: {
    id: 'lspot',
    name: 'Lighter RH Spot',
    short: 'SPOT',
    kind: 'spot',
    site: 'https://robinhoodchain.lighter.xyz',
    api: 'https://api.rh.lighter.xyz',
    tradeUrl: (s) => `https://robinhoodchain.lighter.xyz/trade/${encodeURIComponent(s.replace('/', '_'))}`,
    color: '#c9c3b6',
    logo: '/logos/venues/lighter.png',
    kyc: 'None. Wallet connect only.',
    collateral: 'USDG',
    note: 'Spot books for tokenized stocks and ETH against USDG.',
  },
}

export const PERP_VENUES: VenueId[] = ['lighter', 'arcus']

export const REFRESH_MS = 20_000

/* ------------------------------------------------------------------ */
/* Arbi Pro: wallet, staking and the arbistocks engine                 */
/* ------------------------------------------------------------------ */

export const PRO = {
  chainId: 4663,
  chainName: 'Robinhood Chain',
  // dRPC first: the official endpoint is blocked by some ISPs (Telkomsel's Internet Positif among them).
  rpcUrls: ['https://robinhood.drpc.org', 'https://robinhood-mainnet.gateway.tatum.io', 'https://rpc.mainnet.chain.robinhood.com'],
  explorer: 'https://robinhoodchain.blockscout.com',
  /** $ARBIPOOL, from src/launch.json. */
  token: LAUNCH.token,
  tokenSymbol: 'ARBIPOOL',
  /**
   * $ARBIPOOL's Uniswap v4 launch pool against WETH (from the PoolManager Initialize event at launch).
   * Funding venues with $ARBIPOOL opens once this and `token` are set.
   */
  tokenPool: LAUNCH.tokenPool,
  /** ArbiStaking (contracts/), from src/launch.json. */
  staking: LAUNCH.staking,
  /** WalletConnect (Reown) project id, needed for Robinhood Wallet's QR flow on desktop. */
  walletConnectProjectId: '',
  /** Wallets with Pro without staking: the Arbi deployer, so the team can run the engine before staking exists. */
  allowlist: ['0xdB7d091a030034554D4f1cc306b2cA1cE3c30af1'],
  /** Chain id Lighter RH signs transactions with (not the EVM chain id). */
  lighterChainId: 466324,
  /** Lighter API key slots Arbi picks from; slots 0 and 1 belong to Lighter's own apps. */
  lighterKeySlots: [120, 254] as const,
}
