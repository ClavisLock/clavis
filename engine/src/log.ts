type Level = 'info' | 'warn' | 'error'
const quiet = process.env.CLAVIS_QUIET === '1' || process.env.VITEST === 'true'
/** One line per event. Never pass addresses of visitors, keys or webhook secrets to this. */
export function log(level: Level, what: string, more: Record<string, unknown> = {}) {
  if (quiet) return
  console.log(JSON.stringify({ t: new Date().toISOString(), level, what, ...more }))
}
export const reason = (e: unknown): string => (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).slice(0, 300)
