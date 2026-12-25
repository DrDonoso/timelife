import type { YearVideoIn, YearVideoSceneOut } from '../../api/schema.gen'

export type Cut = YearVideoIn['cut']
export type Scene = YearVideoSceneOut
export const FPS = 25
export const MAX_HIGHLIGHTS = 30
export const END_FADE = 12
const HALF_DISSOLVE = 5

/** One place per active month per round; sample the middle of each equal slice within a month. */
export function suggestHighlights(eligible: readonly Scene[]): Scene[] {
  if (eligible.length <= MAX_HIGHLIGHTS) return [...eligible]
  const months = Array.from({ length: 12 }, () => ({ scenes: [] as Scene[], places: 0 }))
  for (const scene of eligible) months[Number(scene.date.slice(5, 7)) - 1].scenes.push(scene)
  let left = MAX_HIGHLIGHTS
  while (left) {
    for (const month of months) {
      if (month.places < month.scenes.length) {
        month.places++
        if (!--left) break
      }
    }
  }
  return months.flatMap(({ scenes, places }) => Array.from({ length: places }, (_, i) =>
    scenes[Math.floor((i + 0.5) * scenes.length / places)]))
}

/** Same integer frame grid as year_video_render.py. Round boundaries, not individual durations. */
export function frameCount(count: number, cut: Cut): number {
  if (cut === 'highlights' || count <= 40) return count * 3 * FPS
  return Math.max(120, count * 2) * FPS
}

export function clock(frames: number): string {
  const seconds = Math.floor(frames / FPS)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function sceneAt(frame: number, total: number, count: number, fades: boolean) {
  const index = Math.ceil((frame + 1) * count / total) - 1
  const start = Math.floor(index * total / count)
  const end = Math.floor((index + 1) * total / count)
  const overlap = fades ? HALF_DISSOLVE : 0
  const before = index > 0 && frame < start + overlap
  const after = index < count - 1 && frame >= end - overlap
  const offset = before ? frame - start : frame - end
  return {
    index,
    first: before ? index - 1 : index,
    dissolve: before || after ? (offset + overlap) / (2 * overlap) : null,
    caption: before || after ? Math.abs(offset) / overlap : 1,
    opacity: fades ? Math.min(1, frame / END_FADE, (total - frame - 1) / END_FADE) : 1,
  }
}

export function sceneTiming(index: number, total: number, count: number, fades: boolean) {
  const overlap = fades ? HALF_DISSOLVE : 0
  const start = Math.floor(index * total / count) - (index ? overlap : 0)
  const end = Math.floor((index + 1) * total / count) + (index + 1 < count ? overlap : 0)
  return { start, length: end - start }
}

export function photoScale(frame: number, length: number): number {
  const t = frame / (length - 1)
  return 0.96 + 0.04 * t * t * (3 - 2 * t)
}
