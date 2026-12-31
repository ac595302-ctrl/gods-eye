/** Display strings belong to the provider. Only compare numbers with like definitions and units. */
export interface SportsStat {
  category: string
  label: string
  short?: string
  value: string
  rank?: string
  categoryKey?: string
  metric?: string
  unit?: string
  sampleSize?: number
  numericValue?: number
}

export function sportsScalar(input: unknown): string {
  if (typeof input === 'number') return Number.isFinite(input) ? String(input) : ''
  return typeof input === 'string' ? input.trim() : ''
}

export function sportsNumber(input: unknown): number | undefined {
  const raw = sportsScalar(input)
  if (!/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)$/.test(raw)) return
  const n = Number(raw.replace(/,/g, ''))
  return Number.isFinite(n) ? n : undefined
}

export function sportsYear(value: unknown): number | undefined {
  const s = sportsScalar(value)
  return /^(?:19|20|21)\d{2}$/.test(s) ? Number(s) : undefined
}

export function calendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const millis = Date.parse(value + 'T00:00:00Z')
  return Number.isFinite(millis) && new Date(millis).toISOString().slice(0, 10) === value
}

/** An undated kickoff, a day alone, or a wall time with no zone cannot establish the next game. */
export function sportsInstant(value: unknown): number | undefined {
  const s = sportsScalar(value)
  if (!calendarDay(s.slice(0, 10)) || !/^T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(s.slice(10))) return
  const n = Date.parse(s)
  return Number.isFinite(n) ? n : undefined
}

export function uniqueSportsStats<T extends Pick<SportsStat, 'value'> & Partial<SportsStat>>(rows: T[]): T[] {
  const seen = new Set<string>()
  return rows.filter(({ category, label, value, short, rank, categoryKey, metric, unit, sampleSize, numericValue }) => {
    if (!sportsScalar(value)) return false
    const key = JSON.stringify([category, label, value, short, rank, categoryKey, metric, unit, sampleSize, numericValue])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

type Fixture = { date: string; status: string; result?: string; statusDetail?: string }

export function scheduleWindow<T extends Fixture>(events: T[], at = Date.now()) {
  const playedGames: T[] = [], upcomingGames: T[] = [], liveGames: T[] = []
  for (const game of events) {
    const stamp = sportsInstant(game.date)
    if (/cancel|postpon|suspend|abandon|delay/i.test(game.statusDetail || '')) continue
    if (/^live$/i.test(game.status)) liveGames.push(game)
    if (stamp === undefined) continue
    if (/^final$/i.test(game.status) && stamp <= at) playedGames.push(game)
    if (/^(scheduled|pre)$/i.test(game.status) && !game.result && stamp > at &&
        !/tbd|tba|to be (?:announced|determined)/i.test(game.statusDetail || '')) upcomingGames.push(game)
  }
  playedGames.sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
  upcomingGames.sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
  return { playedGames, upcomingGames, liveGames }
}

/** Acquisition belongs to the upstream read, not to a later request served from cache. */
export interface SportsCheck {
  endpoint: string
  league: string
  resource: 'scoreboard' | 'summary' | 'standings' | 'teams' | 'headlines' | 'moves'
  scope: string
  provider: string
  state: 'ok' | 'empty' | 'partial' | 'unavailable'
  count: number
  omitted?: number
  requestedAt?: string
  checkedAt?: string
  expiresAt?: string
  retryAt?: number
  issue?: string
}
