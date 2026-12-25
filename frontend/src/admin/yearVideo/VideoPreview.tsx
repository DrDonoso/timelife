import {
  IconChevronLeft, IconChevronRight, IconLock, IconPlayerPauseFilled, IconPlayerPlayFilled, IconTypography,
} from '@tabler/icons-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isAbortError } from '../../api/client'
import type { YearVideoIn } from '../../api/schema.gen'
import { Button } from '../../components/Button'
import { IconButton } from '../../components/IconButton'
import { cssUrl } from '../../components/utils'
import { formatDate, translate, useI18n } from '../../i18n'
import { clock, END_FADE, FPS, INTRO_FRAMES, photoMoves, photoTransform, sceneAt, sceneTiming, type Scene } from './montage'
import styles from './VideoPreview.module.css'

type Effects = Pick<YearVideoIn, 'year' | 'intro' | 'motion' | 'fades' | 'dates' | 'locale' | 'music'>

function playMedia(element: HTMLMediaElement, onError: () => void) {
  void element.play().catch((error: unknown) => {
    if (!isAbortError(error)) onError()
  })
}

function syncMusic(track: HTMLAudioElement, position: number, total: number, playing: boolean) {
  const seconds = position / FPS
  const volume = Math.min(1, seconds / 0.4, (total - position) / FPS)
  if (track.volume !== volume) track.volume = volume
  if (!Number.isFinite(track.duration) || track.duration <= 0) return
  const target = seconds % track.duration
  const drift = Math.abs(track.currentTime - target)
  // Let the player run freely across the loop boundary; seek only on a jump or real drift.
  if (playing ? Math.min(drift, track.duration - drift) > 0.2 : drift > 0.001) track.currentTime = target
}

function Clip({ src, poster, frame, playing, onError }: {
  src: string
  poster: string
  frame: number
  playing: boolean
  onError: () => void
}) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = ref.current
    if (!video) return
    function sync(element: HTMLVideoElement) {
      const at = Math.max(0, frame) / FPS
      const target = Math.min(at, Math.max(0, element.duration - 0.001))
      const rolling = playing && frame >= 0 && at < element.duration
      if (Math.abs(element.currentTime - target) > (rolling ? 2 / FPS : 0.001)) element.currentTime = target
      if (!rolling) {
        if (!element.paused) element.pause()
      } else if (element.paused && !element.ended) {
        playMedia(element, onError)
      }
    }
    const ready = () => sync(video)
    if (video.readyState >= 1) ready()
    else video.addEventListener('loadedmetadata', ready)
    return () => video.removeEventListener('loadedmetadata', ready)
  }, [frame, playing, onError])
  return <video ref={ref} src={src} poster={poster} muted playsInline preload="auto" onError={onError} />
}

export function Thumbnail({ scene }: { scene: Scene }) {
  return scene.cover ? <img src={scene.cover.thumb_url} alt="" loading="lazy" /> : <IconTypography size={21} aria-hidden="true" />
}

interface PreviewProps extends Effects {
  scenes: Scene[]
  total: number
  suspended: boolean
  failed: Scene | undefined
  onFailure: (id: number | null) => void
  musicFailed: boolean
  onMusicFailure: (failed: boolean) => void
}

function Opening({ scenes, year, locale, onFailure }: Pick<PreviewProps, 'scenes' | 'year' | 'locale' | 'onFailure'>) {
  const pictures = useMemo(() => {
    const available = scenes.filter((scene) => scene.cover)
    return available.length > 1 ? [available[0], available[available.length - 1]] : available
  }, [scenes])
  const first = pictures[0]?.cover
  return (
    <div className={styles.opening} data-visible data-count={pictures.length}>
      {first && <div className={styles.backdrop} style={{ backgroundImage: cssUrl(first.display_url) }} />}
      {pictures.map(({ id, cover }) => cover && (
        <img key={id} src={cover.display_url} alt="" onError={() => onFailure(id)} />
      ))}
      <div className={styles.heading}>
        <span className={styles.heart} aria-hidden="true">&hearts;</span>
        <span>{translate(locale, 'admin.yearbook.cover')}</span>
        <strong>{year}</strong>
      </div>
    </div>
  )
}

export function VideoPreview({
  scenes, year, intro, total, fades, motion, dates, locale, music, suspended, failed, onFailure, musicFailed, onMusicFailure,
}: PreviewProps) {
  const { t } = useI18n()
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const screen = useRef<HTMLDivElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const moves = useMemo(() => photoMoves(scenes), [scenes])
  const steps = useMemo(() => intro ? [null, ...scenes] : scenes, [intro, scenes])
  const count = scenes.length
  const error = failed ? t('admin.yearVideo.mediaError', { title: failed.title }) : musicFailed ? t('admin.yearVideo.musicError') : null
  if (playing && (suspended || error || position >= total)) setPlaying(false)

  useLayoutEffect(() => {
    if (audio.current) syncMusic(audio.current, position, total, playing)
  }, [music, position, total, playing])

  useLayoutEffect(() => {
    if (!playing) return
    const track = audio.current
    function playMusic() {
      if (track) playMedia(track, () => {
        if (audio.current === track) onMusicFailure(true)
      })
    }
    playMusic()
    let buffering = false
    let last = performance.now()
    let request = requestAnimationFrame(tick)
    function tick(now: number) {
      request = requestAnimationFrame(tick)
      const steps = Math.floor((now - last) * FPS / 1000)
      if (steps < 1) return
      // Keep the clock still while buffering, rather than skipping past a slow scene.
      const visible = screen.current?.querySelectorAll<HTMLImageElement | HTMLVideoElement>('[data-visible] > img, [data-visible] > video')
      if (visible && Array.from(visible).some((item) => item instanceof HTMLVideoElement ? item.readyState < 2 : !item.complete)) {
        if (!buffering) track?.pause()
        buffering = true
        last = now
        return
      }
      if (buffering) {
        buffering = false
        playMusic()
      }
      if (track && track.readyState < 2) {
        last = now
        return
      }
      last += steps * 1000 / FPS
      setPosition((frame) => Math.min(total, frame + steps))
    }
    const pause = () => { if (document.hidden) setPlaying(false) }
    document.addEventListener('visibilitychange', pause)
    return () => {
      track?.pause()
      cancelAnimationFrame(request)
      document.removeEventListener('visibilitychange', pause)
    }
  }, [playing, total, music, onMusicFailure])

  // The cover is a separate step: it doesn't take time or a place away from any milestone.
  const lead = intro ? INTRO_FRAMES : 0
  const firstStep = intro ? 1 : 0
  const coverLabel = t('admin.yearVideo.cover', { year: String(year) })
  const onCover = position < lead
  const duration = total - lead
  const frame = Math.max(0, Math.min(position, total - 1) - lead)
  const { first, index, dissolve, caption, opacity } = sceneAt(frame, duration, count, fades)
  const current = scenes[index]
  const active = onCover ? 0 : index + firstStep
  const strip = Math.max(0, Math.min(active - 2, steps.length - 5))
  const visibility = onCover && fades ? Math.min(1, (lead - position) / END_FADE) : opacity

  function jump(step: number) {
    setPlaying(false)
    const scene = step - firstStep
    setPosition(scene < 0 ? 0 : lead + Math.floor(scene * duration / count) + (fades ? END_FADE : 0))
  }

  return (
    <section className={styles.preview} aria-label={t('admin.yearVideo.preview')}>
      {music && (
        // oxlint-disable-next-line jsx-a11y/media-has-caption -- Instrumental only, named and described in the music selector.
        <audio ref={audio} key={`${music}:${attempt}`} src={`/music/${music}.mp3`} preload="metadata" loop
          onLoadedMetadata={(event) => syncMusic(event.currentTarget, position, total, playing)}
          onError={() => onMusicFailure(true)} />
      )}
      <div className={styles.screen} ref={screen}>
        <div className={styles.film} style={{ opacity: !playing && !position ? 1 : visibility }} key={attempt}>
          {onCover && <Opening scenes={scenes} year={year} locale={locale} onFailure={onFailure} />}
          {scenes.slice(first, first + (onCover ? 1 : 2)).map(({ id, cover }, offset) => {
            const { start, length } = sceneTiming(first + offset, duration, count, fades)
            const local = frame - start
            const visible = !onCover && (!offset || dissolve !== null)
            const move = moves[first + offset]
            return (
              <div key={id} className={styles.layer} hidden={onCover} data-visible={visible || undefined}
                style={{ opacity: offset ? dissolve ?? 0 : 1 }} aria-hidden="true">
                {cover && <div className={styles.backdrop} style={{ backgroundImage: cssUrl(cover.display_url) }} />}
                {cover?.video_url ? (
                  <Clip src={cover.video_url} poster={cover.display_url} frame={local} playing={playing && visible} onError={() => onFailure(id)} />
                ) : cover && (
                  <img src={cover.display_url} alt="" onError={() => onFailure(id)}
                    style={motion && visible && move ? { transform: photoTransform(move, local, length) } : undefined} />
                )}
              </div>
            )
          })}
          {!onCover && (
            <div className={styles.caption} data-card={!current.cover || undefined}
              data-long={Array.from(current.title).length > 88 || undefined} style={{ opacity: caption }}>
              <span>{current.title}</span>
              {dates && <time dateTime={current.date}>{formatDate(locale, current.date, 'long')}</time>}
            </div>
          )}
        </div>
        <span className={onCover ? 'visually-hidden' : styles.position} aria-live={playing ? 'off' : 'polite'}>
          {onCover ? coverLabel : t('admin.yearVideo.position', { index: index + 1, total: count })}
        </span>
      </div>
      <div className={styles.controls}>
        <IconButton icon={playing ? IconPlayerPauseFilled : IconPlayerPlayFilled} variant="primary"
          label={t(playing ? 'admin.yearVideo.pause' : 'admin.yearVideo.play')} isDisabled={!!error}
          onPress={() => {
            if (position === total) setPosition(0)
            setPlaying(!playing)
          }} />
        <span>{clock(position)}</span>
        <input type="range" min={0} max={total} value={position} aria-label={t('admin.yearVideo.seek')}
          aria-valuetext={`${clock(position)} / ${clock(total)}`} onChange={(event) => {
            setPlaying(false)
            setPosition(event.target.valueAsNumber)
          }} />
        <span>{clock(total)}</span>
      </div>
      <div className={styles.filmstrip}>
        <IconButton label={t('admin.yearVideo.previous')} icon={IconChevronLeft} isDisabled={!active} onPress={() => jump(active - 1)} />
        <div className={styles.thumbnails}>
          {steps.slice(strip, strip + 5).map((scene, i) => (
            <button key={scene?.id ?? 'cover'} type="button" onClick={() => jump(strip + i)}
              aria-label={scene ? t('admin.yearVideo.jump', { index: strip + i + 1 - firstStep, title: scene.title }) : coverLabel}
              aria-current={strip + i === active ? 'step' : undefined} className={scene ? undefined : styles.coverThumb}>
              {scene ? <Thumbnail scene={scene} /> : year}
            </button>
          ))}
        </div>
        <IconButton label={t('admin.yearVideo.next')} icon={IconChevronRight} isDisabled={active + 1 === steps.length} onPress={() => jump(active + 1)} />
      </div>
      {error && (
        <div className={styles.error} role="alert">
          {error}
          <Button size="sm" onPress={() => { setAttempt(attempt + 1); onFailure(null); onMusicFailure(false) }}>{t('common.retry')}</Button>
        </div>
      )}
      <p className={styles.privacy}><IconLock size={16} aria-hidden="true" />{t('admin.yearVideo.privacy')}</p>
    </section>
  )
}
