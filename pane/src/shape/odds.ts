import { build, num, sheetName, type Cell, type Col, type Table } from './table'
import type { ApiEvent, ApiOdds, ApiSummary, OddsLine } from './types'

const LINE_FIELDS = new Set(['hdp', 'label', 'max', 'limits', 'orderBook'])
const EXCHANGE_FIELD = /^(lay|depth)[A-Z0-9]/
const isSelection = (key: string) => !LINE_FIELDS.has(key) && !EXCHANGE_FIELD.test(key)

// Exchanges key Double Chance and label markets (correct score, HT/FT) lay/depth by position, not by selection name.
const EXCHANGE_SIDE: Record<string, string> = { '1X': 'Home', '12': 'Draw', X2: 'Away', odds: 'Home' }

function exchangeField(line: OddsLine, prefix: string, selection: string): number | null {
  const named = num(line[prefix + selection.charAt(0).toUpperCase() + selection.slice(1)])
  if (named !== null) return named
  const side = EXCHANGE_SIDE[selection]
  return side ? num(line[prefix + side]) : null
}

export interface OddsRow {
  event: ApiOdds
  bookmaker: string
  market: string
  line: number | string | null
  selection: string
  odds: number
  lay: number | null
  depth: number | null
  layDepth: number | null
  updatedAt?: string
}

export function oddsRows(o: ApiOdds): OddsRow[] {
  const out: OddsRow[] = []
  for (const [bookmaker, markets] of Object.entries(o.bookmakers ?? {})) {
    for (const m of markets) {
      for (const line of m.odds ?? []) {
        const l = num(line.hdp) ?? (line.label as string | undefined) ?? null
        for (const [selection, v] of Object.entries(line)) {
          if (!isSelection(selection)) continue
          const odds = num(v)
          if (odds === null) continue
          out.push({
            event: o,
            bookmaker,
            market: m.name,
            line: l,
            selection,
            odds,
            lay: exchangeField(line, 'lay', selection),
            depth: exchangeField(line, 'depth', selection),
            layDepth: exchangeField(line, 'depthLay', selection),
            updatedAt: m.updatedAt,
          })
        }
      }
    }
  }
  return out
}

export function oddsTable(input: ApiOdds | ApiOdds[], source: string, name?: string): Table {
  const list = Array.isArray(input) ? input : [input]
  const rows = list.flatMap(oddsRows)
  const first = list[0]
  const exchange = rows.some((r) => r.lay !== null || r.depth !== null || r.layDepth !== null)
  return build(name ?? (list.length === 1 && first ? `Odds ${first.home} v ${first.away}` : 'Odds'), rows, [
    ['event_id', 'id', (r) => r.event.id],
    ['date', 'datetime', (r) => r.event.date],
    ['league', 'text', (r) => r.event.league?.name],
    ['home', 'text', (r) => r.event.home],
    ['away', 'text', (r) => r.event.away],
    ['bookmaker', 'text', (r) => r.bookmaker],
    ['market', 'text', (r) => r.market],
    ['line', 'number', (r) => r.line],
    ['selection', 'text', (r) => r.selection],
    ['odds', 'odds', (r) => r.odds],
    ...(exchange
      ? ([
          ['lay', 'odds', (r) => r.lay],
          ['depth', 'number', (r) => r.depth],
          ['lay_depth', 'number', (r) => r.layDepth],
        ] satisfies Col<OddsRow>[])
      : []),
    ['updated_at', 'datetime', (r) => r.updatedAt],
    ['bookmaker_url', 'url', (r) => r.event.urls?.[r.bookmaker]],
  ], source, [
    'One row per bookmaker, market line and selection. Odds are decimal.',
    ...(exchange ? ['Exchanges and prediction markets: odds is the back price, lay the lay price, depth and lay_depth the stake available at each.'] : []),
  ])
}

export interface BestPrice {
  market: string
  line: number | string | null
  selection: string
  best: number
  bookmakers: string[]
  fair?: number
  books: number
}

export function bestPricesFromOdds(o: ApiOdds): BestPrice[] {
  const groups = new Map<string, BestPrice>()
  for (const r of oddsRows(o)) {
    const k = `${r.market}|${r.line}|${r.selection}`
    const g = groups.get(k)
    if (!g) groups.set(k, { market: r.market, line: r.line, selection: r.selection, best: r.odds, bookmakers: [r.bookmaker], books: 1 })
    else {
      g.books++
      if (r.odds > g.best) {
        g.best = r.odds
        g.bookmakers = [r.bookmaker]
      } else if (r.odds === g.best && !g.bookmakers.includes(r.bookmaker)) g.bookmakers.push(r.bookmaker)
    }
  }
  return [...groups.values()]
}

export function bestPricesFromSummary(s: ApiSummary): BestPrice[] {
  return s.markets.flatMap((m) =>
    [...m.lines]
      .sort((a, b) => Number(!!b.main) - Number(!!a.main))
      .flatMap((l) =>
        Object.entries(l.outcomes).map(([selection, o]) => ({
          market: m.name,
          line: l.hdp,
          selection,
          best: o.best,
          bookmakers: o.bestBookmakers ?? [],
          fair: o.fair,
          books: l.books,
        })),
      ),
  )
}

export const bestPricesTable = (event: Pick<ApiEvent, 'id' | 'home' | 'away' | 'date'>, prices: BestPrice[], source: string): Table =>
  build(`Best ${event.home} v ${event.away}`, prices, [
    ['event_id', 'id', () => event.id],
    ['date', 'datetime', () => event.date],
    ['home', 'text', () => event.home],
    ['away', 'text', () => event.away],
    ['market', 'text', (p) => p.market],
    ['line', 'number', (p) => p.line as Cell],
    ['selection', 'text', (p) => p.selection],
    ['best_odds', 'odds', (p) => p.best],
    ['best_bookmakers', 'text', (p) => p.bookmakers.join(', ')],
    ['fair_odds', 'odds', (p) => p.fair ?? null],
    ['books', 'number', (p) => p.books],
  ], source, ['Best available price per selection across bookmakers.'])

export function onlyMarket(o: ApiOdds, market: string): ApiOdds {
  const bookmakers: ApiOdds['bookmakers'] = {}
  for (const [b, markets] of Object.entries(o.bookmakers ?? {})) {
    const kept = markets.filter((m) => m.name === market)
    if (kept.length) bookmakers[b] = kept
  }
  return { ...o, bookmakers }
}

export function marketOddsTable(o: ApiOdds, market: string | null, source: string): Table {
  const t = market ? oddsTable(onlyMarket(o, market), source, `Odds ${market} ${o.home} v ${o.away}`) : oddsTable(o, source, `Odds all markets ${o.home} v ${o.away}`)
  return { ...t, notes: [market ? `Market: ${market}.` : 'Markets: all.', ...t.notes] }
}

export function marketBestPricesTable(event: Pick<ApiEvent, 'id' | 'home' | 'away' | 'date'>, prices: BestPrice[], market: string | null, source: string): Table {
  const t = bestPricesTable(event, market ? prices.filter((p) => p.market === market) : prices, source)
  return { ...t, name: sheetName(`Best ${market ?? 'all markets'} ${event.home} v ${event.away}`), notes: [market ? `Market: ${market}.` : 'Markets: all.', ...t.notes] }
}
