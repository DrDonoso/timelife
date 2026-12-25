import { describe, expect, it } from 'vitest'
import { matchingPreset, presetRange } from './datePresets'
import { foldText, highlightSegments, matchesTokens, normalizeQuery, searchTimeline, searchTokens } from './searchText'

const marked = (text: string, query: string) =>
  highlightSegments(text, searchTokens(query))
    .map((segment) => (segment.match ? `[${segment.text}]` : segment.text))
    .join('')

describe('normalizeQuery', () => {
  it('trims, collapses whitespace and caps the length at 200 characters', () => {
    expect(normalizeQuery('  primeros   pasos \n')).toBe('primeros pasos')
    expect(normalizeQuery(null)).toBe('')
    expect(normalizeQuery('   ')).toBe('')
    expect(Array.from(normalizeQuery('😀'.repeat(250)))).toHaveLength(200)
  })
})

describe('search tokens and matching (mirror of the backend)', () => {
  it('folds accents, case and compatibility characters', () => {
    expect(foldText('Jardín ÑANDÚ Straße ﬁesta')).toBe('jardin nandu strasse fiesta')
    expect(searchTokens('  Pasos  pasos JARDÍN ')).toEqual(['pasos', 'jardin'])
  })

  it('requires every token to be contained in the searched text', () => {
    expect(matchesTokens('Primeros pasos en el jardín', ['jard', 'paso'])).toBe(true)
    expect(matchesTokens('Primeros pasos', ['pasos', 'luna'])).toBe(false)
    expect(matchesTokens('Cualquier cosa', [])).toBe(true)
  })

  it('ranks title word starts, substrings and mixed matches without changing timeline order', () => {
    const items = [
      { id: 1, title: 'Luna', notes: 'De paseo', location: 'Jardín' },
      { id: 2, title: 'Repaso del jardín' },
      { id: 3, title: 'Paseo', location: 'Jardín' },
      { id: 4, title: 'Primeros pasos en el jardín' },
      { id: 5, title: 'Pasos sin ayuda' },
    ]
    const { events, suggestions } = searchTimeline(items, searchTokens('pas JARDIN'))
    expect(events.map((event) => event.id)).toEqual([1, 2, 3, 4])
    expect(suggestions).toEqual([
      { event_id: 4, title_match: true, notes_excerpt: null, location: null },
      { event_id: 2, title_match: true, notes_excerpt: null, location: null },
      { event_id: 3, title_match: true, notes_excerpt: null, location: 'Jardín' },
      { event_id: 1, title_match: false, notes_excerpt: 'De paseo', location: 'Jardín' },
    ])
    expect(searchTimeline(items, [])).toEqual({ events: items, suggestions: [] })
  })

  it('keeps accents and expansions in a short excerpt near the end of long notes', () => {
    const notes = `${'😀ß '.repeat(1000)}Una Straße con un Cafe\u0301.`
    const { suggestions } = searchTimeline([{ id: 1, title: 'Viaje', notes }], searchTokens('strasse cafe'))
    const excerpt = suggestions[0].notes_excerpt ?? ''
    expect(excerpt).toMatch(/^….*Straße con un Cafe\u0301\.$/u)
    expect(Array.from(excerpt).length).toBeLessThanOrEqual(121)
  })
})

describe('highlightSegments', () => {
  it('highlights accent-insensitively on the original characters', () => {
    expect(marked('Primeros pasos en el jardín', 'JARDIN pasos')).toBe('Primeros [pasos] en el [jardín]')
    expect(marked('Árbol', 'arb')).toBe('[Árb]ol')
  })

  it('handles decomposed accents, expansions and overlapping tokens', () => {
    expect(marked('Cafe\u0301 con leche', 'cafe')).toBe('[Cafe\u0301] con leche')
    expect(marked('Große Straße', 'strasse')).toBe('Große [Straße]')
    expect(marked('Mamá y papá', 'ma ama')).toBe('[Mamá] y papá')
  })

  it('marks every occurrence and leaves non-matching text whole', () => {
    expect(marked('papá y papá', 'pa')).toBe('[papá] y [papá]')
    expect(marked('Luna', 'sol')).toBe('Luna')
    expect(highlightSegments('', ['a'])).toEqual([])
  })
})

describe('date presets', () => {
  const today = '2026-10-20'

  it('computes the quick ranges relative to today', () => {
    expect(presetRange('thisYear', today)).toEqual({ from: '2026-01-01', to: '2026-12-31' })
    expect(presetRange('last12Months', today)).toEqual({ from: '2025-10-21', to: '2026-10-20' })
    expect(presetRange('lastYear', today)).toEqual({ from: '2025-01-01', to: '2025-12-31' })
    // Leap day: 12 months back clamps to 28 Feb, so the range starts on 1 March.
    expect(presetRange('last12Months', '2028-02-29')).toEqual({ from: '2027-03-01', to: '2028-02-29' })
  })

  it('recognises the preset matching a range', () => {
    expect(matchingPreset('2026-01-01', '2026-12-31', today)).toBe('thisYear')
    expect(matchingPreset('2025-10-21', '2026-10-20', today)).toBe('last12Months')
    expect(matchingPreset('2026-01-01', null, today)).toBeNull()
    expect(matchingPreset('2026-02-01', '2026-12-31', today)).toBeNull()
  })
})
