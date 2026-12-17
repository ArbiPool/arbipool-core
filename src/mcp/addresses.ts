// On-chain addresses the MCP server reports (robinhood_chain_contracts). The deposit and swap
// flows that use them live in ArbiPool's closed execution layer.
import { getAddress, zeroAddress, type Address } from 'viem'

export interface PoolKey {
  currency0: Address
  currency1: Address
  fee: number
  tickSpacing: number
  hooks: Address
}

export const FUND = {
  usdg: getAddress('0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168'),
  weth: getAddress('0x0bd7d308f8e1639fab988df18a8011f41eacad73'),
  /** ZkLighter on Robinhood Chain (api.rh.lighter.xyz/info). */
  lighter: getAddress('0x94bAB9693Ba2f6358507eFfcbd372b0660AFfF9d'),
  /** Arcus BridgeVault, mainnet (docs.arcus.xyz). */
  arcusVault: getAddress('0x14b107cf534239c59571b066cb6497a321da897c'),
  /** Uniswap on Robinhood Chain, from Uniswap's v4 deployments page. */
  router: getAddress('0x8876789976dEcBfCbBbe364623C63652db8C0904'),
  permit2: getAddress('0x000000000022D473030F116dDEE9F6B43aC78BA3'),
  quoter: getAddress('0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94'),
}

/** ETH/USDG 0.01%, the route from ETH to Lighter RH margin. */
export const ETH_USDG: PoolKey = { currency0: zeroAddress, currency1: FUND.usdg, fee: 100, tickSpacing: 1, hooks: zeroAddress }
/** WETH/USDG, the second hop when $ARBIPOOL goes to Lighter RH. */
export const WETH_USDG: PoolKey = { currency0: FUND.weth, currency1: FUND.usdg, fee: 3000, tickSpacing: 60, hooks: zeroAddress }
