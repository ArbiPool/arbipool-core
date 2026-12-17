const MINUS = '−'

export function signed(s: string, n: number): string {
  if (n > 0) return '+' + s
  if (n < 0) return MINUS + s
  return s
}

/** Decimal fraction → percent text, e.g. 0.000125 → "+0.0125%". */
export function pct(x: number, digits = 4, withSign = true): string {
  if (!Number.isFinite(x)) return '—'
  const body = Math.abs(x * 100).toFixed(digits) + '%'
  return withSign ? signed(body, roundTo(x * 100, digits)) : (x < 0 ? MINUS : '') + body
}

/** Percent already in percent units, e.g. 3.66 → "+3.66%". */
export function pctUnits(x: number, digits = 2): string {
  if (!Number.isFinite(x)) return '—'
  return signed(Math.abs(x).toFixed(digits) + '%', roundTo(x, digits))
}

function roundTo(x: number, d: number) {
  const m = Math.pow(10, d)
  return Math.round(x * m) / m
}

export function usd(n: number, opts: { sign?: boolean; cents?: boolean } = {}): string {
  if (!Number.isFinite(n)) return '—'
  const a = Math.abs(n)
  let s: string
  if (a >= 1e9) s = '$' + (a / 1e9).toFixed(2) + 'B'
  else if (a >= 1e6) s = '$' + (a / 1e6).toFixed(1) + 'M'
  else if (a >= 1e4) s = '$' + Math.round(a / 1e3) + 'K'
  else if (a >= 1e3) s = '$' + (a / 1e3).toFixed(1) + 'K'
  else if (opts.cents && a < 100) s = '$' + a.toFixed(2)
  else s = '$' + Math.round(a).toString()
  if (opts.sign) return signed(s, n)
  return n < 0 ? MINUS + s : s
}

export function price(p: number): string {
  if (!Number.isFinite(p) || p === 0) return '—'
  const a = Math.abs(p)
  if (a >= 10000) return p.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  if (a >= 1000) return p.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
  if (a >= 10) return p.toFixed(2)
  if (a >= 1) return p.toFixed(4)
  const digits = Math.min(10, Math.max(4, 3 - Math.floor(Math.log10(a)) + 1))
  return p.toFixed(digits)
}

export function num(n: number, d = 0): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
}

export function countdown(ms: number): string {
  if (!Number.isFinite(ms)) return '—'
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  return `${m}m ${String(sec).padStart(2, '0')}s`
}

export function utcTime(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')} UTC`
}

export function hours(h: number): string {
  if (!Number.isFinite(h) || h < 0) return 'never'
  if (h < 1) return '<1h'
  if (h < 48) return Math.ceil(h) + 'h'
  if (h < 24 * 60) return Math.ceil(h / 24) + 'd'
  return '60d+'
}

export function tone(n: number): 'pos' | 'neg' | 'flat' {
  if (n > 1e-12) return 'pos'
  if (n < -1e-12) return 'neg'
  return 'flat'
}
