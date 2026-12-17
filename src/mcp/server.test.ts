import { describe, expect, it } from 'vitest'
import { handle } from './server'
import { TOOLS } from './tools'

const rpc = (body: unknown) =>
  handle(new Request('https://arbipool.de/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(body) }))
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await rpc({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } })
  return ((await r.json()) as { result: { isError: boolean; structuredContent: any; content: { text: string }[] } }).result
}

describe('MCP protocol', () => {
  it('initializes with a protocol it knows', async () => {
    const r = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })
    const j = (await r.json()) as any
    expect(r.status).toBe(200)
    expect(j.result.protocolVersion).toBe('2025-06-18')
    expect(j.result.capabilities.tools).toBeTruthy()
    expect(j.result.serverInfo.name).toBe('arbipool')
  })
  it('answers notifications with 202 and no body', async () => {
    const r = await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(r.status).toBe(202)
  })
  it('lists every tool as read-only', async () => {
    const j = (await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json()) as any
    expect(j.result.tools.map((t: { name: string }) => t.name)).toEqual(TOOLS.map((t) => t.name))
    for (const t of j.result.tools) expect(t.annotations.readOnlyHint).toBe(true)
  })
  it('rejects unknown methods and tools', async () => {
    const a = (await (await rpc({ jsonrpc: '2.0', id: 3, method: 'nope' })).json()) as any
    expect(a.error.code).toBe(-32601)
    const b = (await (await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'trade' } })).json()) as any
    expect(b.error.code).toBe(-32602)
  })
  it('answers GET with 405 and a pointer to POST', async () => {
    const r = await handle(new Request('https://arbipool.de/api/mcp'))
    expect(r.status).toBe(405)
  })
  it('reports bad arguments as a tool error', async () => {
    const r = await call('funding_history', { asset: 'BTC' })
    expect(r.isError).toBe(true)
  })
  it('lists the contracts without the network', async () => {
    const r = await call('robinhood_chain_contracts')
    expect(r.structuredContent.chain.chain_id).toBe(4663)
  })
})

// Live venue APIs: LIVE_API=1 npx vitest run src/mcp
describe.skipIf(!process.env.LIVE_API)('MCP tools on live data', () => {
  it('funding_gaps', async () => {
    const r = await call('funding_gaps', { limit: 3 })
    expect(r.isError).toBe(false)
    expect(r.structuredContent.pairs.length).toBeGreaterThan(0)
    console.log(JSON.stringify(r.structuredContent.pairs[0]))
  }, 30_000)
  it('price_gaps', async () => {
    const r = await call('price_gaps', { limit: 2, asset_class: 'stock' })
    expect(r.isError).toBe(false)
  }, 30_000)
  it('get_market, funding_history and backtest_pair on the top pair', async () => {
    const top = (await call('funding_gaps', { limit: 1 })).structuredContent.pairs[0].asset
    const m = await call('get_market', { asset: top })
    expect(m.structuredContent.markets.length).toBeGreaterThan(1)
    const h = await call('funding_history', { asset: top, venue: 'arcus', days: 2 })
    expect(h.isError).toBe(false)
    expect(h.structuredContent.hours).toBeGreaterThan(10)
    const b = await call('backtest_pair', { asset: top, days: 3 })
    expect(b.isError).toBe(false)
    console.log(top, JSON.stringify(b.structuredContent))
  }, 60_000)
})
