// Bundles the MCP server (src/mcp) into one file, api/mcp.js, which Vercel serves as a Function at
// /api/mcp. One self-contained file avoids Node ESM's rule that relative imports carry extensions.
// Run after changing src/mcp, src/lib or src/config: npm run build:mcp
import { build } from 'esbuild'

await build({
  entryPoints: ['src/mcp/vercel.ts'],
  outfile: 'api/mcp.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  minify: true,
  legalComments: 'none',
  banner: { js: '// Built from src/mcp by scripts/build-mcp.mjs. Do not edit.' },
  logLevel: 'info',
})
