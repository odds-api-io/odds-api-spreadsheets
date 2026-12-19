import { describe, it, expect } from 'vitest'
import events from './fixtures/events.json'
import odds from './fixtures/odds.json'
import summary from './fixtures/summary.json'
import arbs from './fixtures/arbs.json'
import value from './fixtures/value.json'
import dropping from './fixtures/dropping.json'
import movements from './fixtures/movements.json'
import settlements from './fixtures/settlements.json'
import closing from './fixtures/closing.json'
import exchange from './fixtures/odds-exchange.json'
import {
  eventsTable, oddsTable, marketOddsTable, onlyMarket, bestPricesFromOdds, bestPricesFromSummary, bestPricesTable, arbsTable, valueBetsTable,
  droppingTable, movementsTable, settlementsTable, genericTable, toCsv, aiPrompt, sheetName, type Table,
} from '../src/shape'

const rect = (t: Table) => t.rows.every((r) => r.length === t.headers.length) && t.types.length === t.headers.length
const col = (t: Table) => Object.fromEntries(t.headers.map((h, n) => [h, n]))
const a = (x: unknown) => x as any

describe('eventsTable', () => {
  it('has one typed row per event', () => {
    const t = eventsTable(a(events), 'src')
    expect(t.headers).toEqual(['event_id', 'date', 'sport', 'league', 'home', 'away', 'status', 'home_score', 'away_score'])
    expect(t.rows).toHaveLength(a(events).length)
    expect(t.rows[0][0]).toBe(72221406)
    expect(rect(t)).toBe(true)
  })
})

describe('oddsTable', () => {
  it('is long format with numeric odds and lines kept', () => {
    const t = oddsTable(a(odds), 'src')
    const i = col(t)
    const ml = t.rows.find((r) => r[i.bookmaker] === '888Sport' && r[i.market] === 'ML' && r[i.selection] === 'home')!
    expect(ml[i.odds]).toBe(1.44)
    const tot = t.rows.find((r) => r[i.bookmaker] === '888Sport' && r[i.market] === 'Totals' && r[i.line] === 2.5 && r[i.selection] === 'over')!
    expect(tot[i.odds]).toBe(1.44)
    expect(t.headers).toContain('bookmaker_url')
    expect(t.headers.some((h) => /bet_?(now|link)/.test(h))).toBe(false)
    expect(rect(t)).toBe(true)
  })
  it('accepts arrays (closing lines) and keeps event columns per row', () => {
    const t = oddsTable(a(closing), 'src')
    const i = col(t)
    expect(new Set(t.rows.map((r) => r[i.event_id])).size).toBe(a(closing).length)
    expect(rect(t)).toBe(true)
  })
})

describe('exchange and prediction-market odds', () => {
  const selections = (t: Table) => new Set(t.rows.map((r) => r[col(t).selection]))

  it('keeps lay prices, depth and order books out of the selections', () => {
    const t = oddsTable(a(exchange), 'src')
    for (const s of selections(t)) expect(s).not.toMatch(/^(lay|depth)[A-Z0-9]|^orderBook$/)
    expect(rect(t)).toBe(true)
  })
  it('shows lay, depth and lay_depth next to the back price', () => {
    const t = oddsTable(a(exchange), 'src')
    const i = col(t)
    expect(t.headers.slice(i.odds, i.odds + 4)).toEqual(['odds', 'lay', 'depth', 'lay_depth'])
    const row = (book: string, market: string, sel: string) => t.rows.find((r) => r[i.bookmaker] === book && r[i.market] === market && r[i.selection] === sel)!
    expect(row('Polymarket', 'ML', 'home').slice(i.odds, i.odds + 4)).toEqual([2.778, 2.857, 7818, 14387])
    expect(row('Kalshi', 'ML', 'draw').slice(i.odds, i.odds + 4)).toEqual([3.85, 4, 25855, 7013])
    expect(row('Betfair Exchange', 'Double Chance', 'X2').slice(i.odds, i.odds + 4)).toEqual([1.55, 1.57, 747.89, 7349.3])
    expect(row('Betfair Exchange', 'Half Time / Full Time', 'odds').slice(i.odds, i.odds + 4)).toEqual([4.3, 4.4, 9.84, 149.25])
    expect(row('Bet365', 'ML', 'home').slice(i.odds, i.odds + 4)).toEqual([2.625, null, null, null])
  })
  it('leaves sportsbook-only tables unchanged', () => {
    expect(oddsTable(a(odds), 'src').headers).not.toContain('lay')
  })
  it('best prices use back prices only', () => {
    const b = bestPricesFromOdds(a(exchange))
    expect(b.every((p) => !/^(lay|depth)|^orderBook$/.test(p.selection))).toBe(true)
    expect(b.find((p) => p.market === 'ML' && p.selection === 'home')).toMatchObject({ best: 2.78, bookmakers: ['Betfair Exchange'], books: 4 })
  })
})

describe('best prices', () => {
  it('from odds takes the max per selection', () => {
    const b = bestPricesFromOdds(a(odds))
    const home = b.find((x) => x.market === 'ML' && x.selection === 'home')!
    const all = Object.values(a(odds).bookmakers).flatMap((ms: any) =>
      ms.filter((m: any) => m.name === 'ML').map((m: any) => Number(m.odds[0].home)),
    )
    expect(home.best).toBe(Math.max(...all))
    expect(home.books).toBe(all.length)
  })
  it('from summary maps outcomes with fair price', () => {
    const b = bestPricesFromSummary(a(summary))
    expect(b.find((x) => x.market === 'ML' && x.selection === 'home')).toMatchObject({ best: 1.5, bookmakers: ['1xbet'], fair: 1.458, books: 215 })
  })
  it('table lists bookmakers joined', () => {
    const t = bestPricesTable({ id: 1, home: 'A', away: 'B', date: '2026-01-01T00:00:00Z' }, bestPricesFromSummary(a(summary)), 's')
    expect(rect(t)).toBe(true)
    expect(t.headers).toEqual(['event_id', 'date', 'home', 'away', 'market', 'line', 'selection', 'best_odds', 'best_bookmakers', 'fair_odds', 'books'])
  })
})

describe('feeds', () => {
  it('produce rectangular, non-empty tables', () => {
    const tables = [
      arbsTable(a(arbs), 's'), valueBetsTable(a(value), 's'), droppingTable(a(dropping), 's'),
      movementsTable(a(movements), 'ML', 's'), settlementsTable(a(settlements), 's'),
    ]
    for (const t of tables) {
      expect(rect(t)).toBe(true)
      expect(t.rows.length).toBeGreaterThan(0)
    }
  })
  it('arbs group tied legs by side', () => {
    const arb = {
      eventId: 1, profitMargin: 14.4, market: { name: 'ML' },
      legs: [{ bookmaker: 'SingBet', side: 'home', odds: '1.89' }, { bookmaker: 'Crown', side: 'home', odds: '1.89' }, { bookmaker: 'Fanatics', side: 'away', odds: '2.9' }],
      optimalStakes: [{ bookmaker: 'Crown', side: 'home', stake: 605.43 }, { bookmaker: 'Fanatics', side: 'away', stake: 394.57 }],
    }
    const t = arbsTable([arb as any], 's')
    const i = col(t)
    expect(t.headers).toContain('side1_bookmakers')
    expect(t.rows[0][i.side1]).toBe('home')
    expect(t.rows[0][i.side1_bookmakers]).toBe('SingBet, Crown')
    expect(t.rows[0][i.side1_odds]).toBe(1.89)
  })
  it('value bets compute EV percent and fair odds', () => {
    const t = valueBetsTable(a(value), 's')
    const i = col(t)
    const v = a(value)[0]
    expect(t.rows[0][i.expected_value_pct]).toBeCloseTo(v.expectedValue - 100, 6)
    expect(t.rows[0][i.fair_odds]).toBe(Number(v.market[v.betSide]))
  })
  it('movements convert ms timestamps to ISO', () => {
    const t = movementsTable(a(movements), 'ML', 's')
    expect(t.rows[0][0]).toBe(new Date(a(movements).movements[0].timestamp).toISOString())
    expect(t.headers).toEqual(['timestamp', 'home', 'draw', 'away'])
  })
  it('adds match columns when events carry details, string or object shaped', () => {
    const withEv = [{ ...a(arbs)[0], event: { home: 'H', away: 'A', date: '2026-01-01T00:00:00Z', sport: 'Basketball', league: 'USA - NBA' } }]
    const t = arbsTable(withEv, 's')
    expect(t.headers.slice(0, 5)).toEqual(['event_id', 'home', 'away', 'league', 'date'])
    expect(t.rows[0].slice(1, 4)).toEqual(['H', 'A', 'USA - NBA'])
    const d = droppingTable([{ ...a(dropping)[0], event: { home: 'X', away: 'Y', date: '2026-01-01T00:00:00Z', league: { name: 'Serie B', slug: 'b' } } }], 's')
    expect(d.rows[0][3]).toBe('Serie B')
  })
  it('empty input gives header-only table with a note', () => {
    const t = arbsTable([], 's')
    expect(t.rows).toEqual([])
    expect(t.headers.length).toBeGreaterThan(0)
    expect(t.notes.join(' ')).toMatch(/no rows/i)
  })
})

describe('generic and export', () => {
  it('flattens nested objects to dot paths', () => {
    const t = genericTable([{ a: 1, b: { c: 'x' } }, { a: 2, d: [1, 2] }], 'G', 's')
    expect(t.headers).toEqual(['a', 'b.c', 'd'])
    expect(t.rows[1]).toEqual([2, null, '[1,2]'])
  })
  it('unwraps an object holding one array', () => {
    const t = genericTable(a(settlements), 'S', 's')
    expect(t.headers).toContain('eventId')
  })
  it('turns a plain object into key/value rows', () => {
    expect(genericTable({ x: 1, y: { z: 2 } }, 'K', 's').rows).toEqual([['x', 1], ['y.z', 2]])
  })
  it('types numeric id columns as id and leaves other numbers alone', () => {
    const t = genericTable(
      [
        { id: 312345678901234, homeId: 899999999999999, away_id: 300000000000000, league: { id: 312345678901234 }, odds: 1.95, paid: 3 },
        { id: 899999999999999, homeId: 300000000000000, away_id: 312345678901234, league: { id: 899999999999999 }, odds: 2.1, paid: 4 },
      ],
      'G',
      's',
    )
    expect(t.headers).toEqual(['id', 'homeId', 'away_id', 'league.id', 'odds', 'paid'])
    expect(t.types).toEqual(['id', 'id', 'id', 'id', 'number', 'number'])
    expect(t.rows[0][0]).toBe(312345678901234)
  })
  it('keeps string ids as text', () => {
    expect(genericTable([{ eventId: 'abc' }], 'G', 's').types).toEqual(['text'])
  })
  it('marks id cells in a single object view', () => {
    const t = genericTable({ id: 312345678901234, name: 'Arsenal', sport: { id: 300000000000000 }, rating: 1.5, eventId: 899999999999999 }, 'P', 's')
    expect(t.rows).toEqual([['id', 312345678901234], ['name', 'Arsenal'], ['sport.id', 300000000000000], ['rating', 1.5], ['eventId', 899999999999999]])
    expect(t.cellTypes).toEqual([[null, 'id'], [null, null], [null, 'id'], [null, null], [null, 'id']])
  })
  it('a single object without ids has no cell types', () => {
    expect(genericTable({ x: 1 }, 'K', 's').cellTypes).toBeUndefined()
  })
  it('csv escapes quotes and commas', () => {
    expect(toCsv(genericTable([{ a: 'x,"y"' }], 'G', 's'))).toBe('a\n"x,""y"""')
  })
  it('ai prompt describes columns and caps rows', () => {
    const t = genericTable(Array.from({ length: 5 }, (_, n) => ({ n })), 'G', 's')
    const p = aiPrompt(t, 2)
    expect(p).toMatch(/Columns: n \(number\)/)
    expect(p).toMatch(/3 more rows/)
  })
  it('sanitises sheet names', () => {
    expect(sheetName('Odds: Man City v Fulham [ML]/x?')).toBe('Odds Man City v Fulham ML x')
  })
})

describe('review fixes', () => {
  it('genericTable of an empty array still has a column', () => {
    expect(genericTable([], 'G', 's').headers.length).toBeGreaterThan(0)
  })
  it('arbitrage has no stake columns', () => {
    expect(arbsTable(a(arbs), 's').headers.some((h) => h.includes('stake'))).toBe(false)
  })
  it('sheet names never start or end with a quote', () => {
    expect(sheetName("'Odds'")).toBe('Odds')
  })
})

describe('marketOddsTable', () => {
  const o = odds as any
  const marketsOf = (t: any) => new Set(t.rows.map((r: unknown[]) => r[t.headers.indexOf('market')]))
  it('keeps only the chosen market and names the sheet after it', () => {
    const t = marketOddsTable(o, 'Totals', 's')
    expect(marketsOf(t)).toEqual(new Set(['Totals']))
    expect(t.name).toBe(`Odds Totals ${o.home} v ${o.away}`.slice(0, 50))
    expect(t.notes[0]).toBe('Market: Totals.')
    expect(new Set(t.rows.map((r) => r[t.headers.indexOf('bookmaker')])).size).toBe(Object.values(o.bookmakers).filter((ms: any) => ms.some((m: any) => m.name === 'Totals')).length)
  })
  it('drops bookmakers that do not price the market', () => {
    expect(Object.keys(onlyMarket(o, 'Corners Totals').bookmakers)).toEqual(['LeoVegas IT'])
  })
  it('inserts every market when no market is chosen', () => {
    const t = marketOddsTable(o, null, 's')
    expect(marketsOf(t).size).toBeGreaterThan(3)
    expect(t.notes[0]).toBe('Markets: all.')
  })
})
