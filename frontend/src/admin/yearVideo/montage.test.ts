import { describe, expect, it } from 'vitest'
import { clock, frameCount, photoScale, sceneAt, sceneTiming, suggestHighlights, type Scene } from './montage'

describe('year video timing', () => {
  it.each([
    [0, '0:00'], [1, '0:03'], [8, '0:24'], [39, '1:57'], [40, '2:00'], [41, '2:00'],
    [50, '2:00'], [59, '2:00'], [60, '2:00'], [61, '2:02'], [75, '2:30'], [600, '20:00'],
  ] as const)('plays every scene of a %i-milestone year once, within %s', (count, time) => {
    const total = frameCount(count, 'full')
    expect(clock(total)).toBe(time)
    let position = 0
    for (let i = 0; i < count; i++) {
      const { start, length } = sceneTiming(i, total, count, false)
      expect(start).toBe(position)
      expect(length).toBeGreaterThanOrEqual(50)
      expect(sceneAt(start, total, count, true).index).toBe(i)
      position += length
      expect(sceneAt(position - 1, total, count, false).index).toBe(i)
    }
    expect(position).toBe(total)
  })

  it('overlaps only the pictures, fading to black only at the endpoints', () => {
    const at = (frame: number, fades = true) => sceneAt(frame, 150, 2, fades)
    expect(at(0).opacity).toBe(0)
    expect(at(6).opacity).toBe(0.5)
    expect(at(149).opacity).toBe(0)
    expect(sceneTiming(1, 150, 2, true)).toEqual({ start: 70, length: 80 })
    expect(at(69).dissolve).toBeNull()
    expect(at(74)).toMatchObject({ index: 0, first: 0, dissolve: 0.4, caption: 0.2 })
    expect(at(75)).toEqual({ index: 1, first: 0, dissolve: 0.5, caption: 0, opacity: 1 })
    expect(at(76)).toMatchObject({ index: 1, first: 0, dissolve: 0.6, caption: 0.2 })
    expect(at(80).dissolve).toBeNull()
    expect(at(75, false)).toEqual({ index: 1, first: 1, dissolve: null, caption: 1, opacity: 1 })
    expect(at(149, false).opacity).toBe(1)
    expect(photoScale(0, 51)).toBe(0.96)
    expect(photoScale(25, 51)).toBe(0.98)
    expect(photoScale(50, 51)).toBe(1)
    expect(photoScale(1, 51) - photoScale(0, 51)).toBeLessThan(photoScale(25, 51) - photoScale(24, 51))
  })
})

describe('highlights', () => {
  const events = Array.from({ length: 75 }, (_, i): Scene => ({
    id: i, date: i === 0 ? '2025-01-02' : i < 41 ? '2025-03-03' : '2025-12-31',
    created_at: '2025-12-31T13:00:00Z', day_order: i, child_ids: [1], title: `Event ${i}`, cover: null,
  }))

  it('spreads suggestions within active months and redistributes the places a quiet month cannot use', () => {
    const suggested = suggestHighlights(events)
    expect(suggested).toEqual(suggestHighlights([...events]))
    expect(new Set(suggested).size).toBe(30)
    expect(suggested).toEqual(events.filter((scene) => suggested.includes(scene)))
    expect(suggested[0]).toBe(events[0])
    expect(suggested.filter((scene) => scene.date.includes('-03-'))).toHaveLength(15)
    expect(suggested.filter((scene) => scene.date.includes('-12-'))).toHaveLength(14)
    expect(suggested.at(-1)?.id).toBeGreaterThan(71)
    expect(clock(frameCount(suggested.length, 'highlights'))).toBe('1:30')
  })

  it('does not pad a short selection', () => {
    const few = events.slice(0, 8)
    expect(suggestHighlights(few)).toEqual(few)
    expect(clock(frameCount(few.length, 'highlights'))).toBe('0:24')
  })
})
