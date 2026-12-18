// server/mcp-budget.ts
// Valid-JSON response budgeting for MCP tools. Output is always parseable:
// long arrays are trimmed with { items, total, truncated } instead of being
// cut mid-string.

export const MAX_CHARS = 8000

export function json(data: unknown, maxChars = MAX_CHARS): string {
  const text = JSON.stringify(data)
  if (text.length <= maxChars) return text
  return JSON.stringify({
    ok: false,
    error: "response_too_large",
    chars: text.length,
    limit: maxChars,
    hint: "Narrow the query (category, component, or limit).",
  })
}

type ArrayJsonOptions = {
  limit?: number
  extra?: Record<string, unknown>
  maxChars?: number
}

/**
 * Serialize an array as `{ ...extra, [rootKey]: [...], total, truncated }`.
 * Trims items until the JSON fits maxChars. Always returns valid JSON.
 */
export function arrayJson<T>(
  items: T[],
  rootKey: string,
  { limit, extra = {}, maxChars = MAX_CHARS }: ArrayJsonOptions = {},
): string {
  const capped = limit === undefined ? items.length : Math.max(0, Math.min(Math.floor(limit), items.length))
  let n = capped

  for (;;) {
    const payload = {
      ...extra,
      [rootKey]: items.slice(0, n),
      total: items.length,
      truncated: n < items.length,
    }
    const text = JSON.stringify(payload)
    if (text.length <= maxChars || n === 0) return text
    const scaled = Math.floor((n * maxChars) / text.length)
    n = Math.max(0, Math.min(n - 1, scaled))
  }
}
