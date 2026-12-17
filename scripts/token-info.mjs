// Reads a token on Robinhood Chain and finds its Uniswap v4 launch pool against WETH.
//
//   node scripts/token-info.mjs 0xTOKEN [out.json]
//
// The public RPCs serve logs only 100 blocks at a time, so it first finds the block the token was
// created in (binary search on its code), then reads the PoolManager's Initialize events there.
// It quotes a buy through the pool, so a pool that cannot trade is not wired in.
// Prints a summary; writes {token, name, symbol, decimals, supply, createdAt, pool, quotes} to out.json.
import { writeFileSync } from 'node:fs'
import { createPublicClient, formatUnits, getAddress, http, isAddress, parseAbi, parseAbiItem, zeroAddress } from 'viem'

const RPC = process.env.RPC ?? 'https://robinhood.drpc.org'
const POOL_MANAGER = '0x8366a39CC670B4001A1121B8F6A443A643e40951'
const QUOTER = '0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94'
const WETH = getAddress('0x0bd7d308f8e1639fab988df18a8011f41eacad73')
const USDG = getAddress('0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168')
const WETH_USDG = { fee: 3000, tickSpacing: 60, hooks: zeroAddress }

const [, , arg, out] = process.argv
if (!arg || !isAddress(arg)) {
  console.error('Usage: node scripts/token-info.mjs 0xTOKEN [out.json]')
  process.exit(2)
}
const token = getAddress(arg)
const pc = createPublicClient({ transport: http(RPC, { retryCount: 4, retryDelay: 400, timeout: 20_000 }) })

const chain = await pc.getChainId()
if (chain !== 4663 && !process.env.ALLOW_CHAIN) throw new Error(`RPC is chain ${chain}, not Robinhood Chain (4663)`)

const erc20 = parseAbi([
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
])
const code = await pc.getCode({ address: token })
if (!code || code === '0x') throw new Error(`${token} has no code on Robinhood Chain`)
const [name, symbol, decimals, supply] = await Promise.all(['name', 'symbol', 'decimals', 'totalSupply'].map((f) => pc.readContract({ address: token, abi: erc20, functionName: f })))

// The first block with code at the token address.
const head = await pc.getBlockNumber()
let lo = 0n
let hi = head
while (lo < hi) {
  const mid = (lo + hi) / 2n
  const c = await pc.getCode({ address: token, blockNumber: mid }).catch(() => undefined)
  if (c && c !== '0x') hi = mid
  else lo = mid + 1n
}
const created = lo

// Its pool against WETH (or native ETH), initialized at launch or soon after.
const initialize = parseAbiItem(
  'event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)',
)
const [c0, c1] = BigInt(token) < BigInt(WETH) ? [token, WETH] : [WETH, token]
let found = null
const WINDOWS = Number(process.env.POOL_WINDOWS ?? 60) // 100 blocks each, about 11 minutes after creation
for (let i = 0; i < WINDOWS && !found; i++) {
  const fromBlock = created + BigInt(i * 100)
  if (fromBlock > head) break
  const toBlock = fromBlock + 99n > head ? head : fromBlock + 99n
  const [weth, eth] = await Promise.all([
    pc.getLogs({ address: POOL_MANAGER, event: initialize, args: { currency0: c0, currency1: c1 }, fromBlock, toBlock }),
    pc.getLogs({ address: POOL_MANAGER, event: initialize, args: { currency0: zeroAddress, currency1: token }, fromBlock, toBlock }),
  ])
  const log = weth[0] ?? eth[0]
  if (log) found = { pair: weth[0] ? 'WETH' : 'ETH', block: log.blockNumber, id: log.args.id, fee: Number(log.args.fee), tickSpacing: Number(log.args.tickSpacing), hooks: getAddress(log.args.hooks) }
}

const quoterAbi = [
  {
    type: 'function',
    name: 'quoteExactInputSingle',
    stateMutability: 'view',
    inputs: [{ type: 'tuple', components: [{ name: 'poolKey', type: 'tuple', components: [{ name: 'currency0', type: 'address' }, { name: 'currency1', type: 'address' }, { name: 'fee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' }, { name: 'hooks', type: 'address' }] }, { name: 'zeroForOne', type: 'bool' }, { name: 'exactAmount', type: 'uint128' }, { name: 'hookData', type: 'bytes' }] }],
    outputs: [{ type: 'uint256' }, { type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'quoteExactInput',
    stateMutability: 'view',
    inputs: [{ type: 'tuple', components: [{ name: 'exactCurrency', type: 'address' }, { name: 'path', type: 'tuple[]', components: [{ name: 'intermediateCurrency', type: 'address' }, { name: 'fee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' }, { name: 'hooks', type: 'address' }, { name: 'hookData', type: 'bytes' }] }, { name: 'exactAmount', type: 'uint128' }] }],
    outputs: [{ type: 'uint256' }, { type: 'uint256' }],
  },
]

// Is the pool live? Quote a 0.001 WETH buy. Then a sell of a tenth of that back to USDG: a fresh
// Pons launch holds only the token until someone buys, so selling can fail at first and work later.
const quotes = {}
let usable = false
if (found && found.pair === 'WETH') {
  const key = { currency0: c0, currency1: c1, fee: found.fee, tickSpacing: found.tickSpacing, hooks: found.hooks }
  const why = (e) => (/7a5ed734/i.test(JSON.stringify(e, (_k, v) => (typeof v === 'bigint' ? String(v) : v)) + e.message) ? 'NotEnoughLiquidity' : String(e.shortMessage ?? e.message).split('\n')[0])
  try {
    const buyIn = 10n ** 15n
    const [got] = await pc.readContract({ address: QUOTER, abi: quoterAbi, functionName: 'quoteExactInputSingle', args: [{ poolKey: key, zeroForOne: c0 === WETH, exactAmount: buyIn, hookData: '0x' }] })
    quotes.buy = `0.001 WETH -> ${formatUnits(got, decimals)} ${symbol}`
    usable = got > 0n
    const sellIn = got / 10n
    try {
      const [u] = await pc.readContract({
        address: QUOTER,
        abi: quoterAbi,
        functionName: 'quoteExactInput',
        args: [{ exactCurrency: token, path: [{ intermediateCurrency: WETH, fee: found.fee, tickSpacing: found.tickSpacing, hooks: found.hooks, hookData: '0x' }, { intermediateCurrency: USDG, ...WETH_USDG, hookData: '0x' }], exactAmount: sellIn }],
      })
      quotes.sell = `${formatUnits(sellIn, decimals)} ${symbol} -> ${formatUnits(u, 6)} USDG`
    } catch (e) {
      quotes.sell = `not yet (${why(e)}): the pool holds no WETH to pay sellers until people buy`
    }
  } catch (e) {
    quotes.buy = `failed: ${why(e)}`
  }
}

const result = {
  token,
  name,
  symbol,
  decimals: Number(decimals),
  supply: formatUnits(supply, decimals),
  createdAt: Number(created),
  pool: found ? { ...found, block: Number(found.block) } : null,
  // What the app needs; null keeps paying with the token switched off.
  tokenPool: found && found.pair === 'WETH' && usable ? { fee: found.fee, tickSpacing: found.tickSpacing, hooks: found.hooks } : null,
  quotes,
}

console.log(`Token      ${name} (${symbol}), ${result.decimals} decimals, supply ${result.supply}`)
console.log(`Created    block ${created}`)
if (!found) console.log(`Pool       none found against WETH or ETH within ${WINDOWS * 100} blocks of creation`)
else console.log(`Pool       ${found.pair} pair, fee ${found.fee}, tick spacing ${found.tickSpacing}, hooks ${found.hooks}, block ${found.block}`)
for (const [k, v] of Object.entries(quotes)) console.log(`Quote      ${k}: ${v}`)
console.log(result.tokenPool ? 'Paying with the token: ready' : 'Paying with the token: stays off (no tradable WETH pool)')
if (out) writeFileSync(out, JSON.stringify(result, null, 2) + '\n')
