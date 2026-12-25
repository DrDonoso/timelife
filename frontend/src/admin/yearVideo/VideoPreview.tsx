import {
  IconChevronLeft, IconChevronRight, IconLock, IconPlayerPauseFilled, IconPlayerPlayFilled, IconTypography,
} from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import type { YearVideoIn } from '../../api/schema.gen'
import { Button } from '../../components/Button'
import { IconButton } from '../../components/IconButton'
import { formatDate, useI18n } from '../../i18n'
import { clock, END_FADE, FPS, photoScale, sceneAt, sceneTiming, type Scene } from './montage'
import styles from './VideoPreview.module.css'

type Effects = Pick<YearVideoIn, 'motion' | 'fades' | 'dates' | 'locale'>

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
        void element.play().catch((error: unknown) => {
          if (!(error instanceof DOMException && error.name === 'AbortError')) onError()
        })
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
}

export function VideoPreview({ scenes, total, fades, motion, dates, locale, suspended, failed, onFailure }: PreviewProps) {
  const { t } = useI18n()
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const screen = useRef<HTMLDivElement>(null)
  const count = scenes.length
  if (playing && (suspended || failed || position >= total)) setPlaying(false)

  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let request = requestAnimationFrame(tick)
    function tick(now: number) {
      request = requestAnimationFrame(tick)
      const steps = Math.floor((now - last) * FPS / 1000)
      if (steps < 1) return
      // Keep the clock still while buffering, rather than skipping past a slow scene.
      const visible = screen.current?.querySelectorAll<HTMLImageElement | HTMLVideoElement>('[data-visible] > img, [data-visible] > video')
      if (visible && Array.from(visible).some((item) => item instanceof HTMLVideoElement ? item.readyState < 2 : !item.complete)) {
        last = now
        return
      }
      last += steps * 1000 / FPS
      setPosition((frame) => Math.min(total, frame + steps))
    }
    const pause = () => { if (document.hidden) setPlaying(false) }
    document.addEventListener('visibilitychange', pause)
    return () => {
      cancelAnimationFrame(request)
      document.removeEventListener('visibilitychange', pause)
    }
  }, [playing, total])

  // Show a useful poster at rest. Playback itself starts with frame zero, including the fade.
  const frame = Math.min(position, total - 1)
  const { first, index, dissolve, caption, opacity } = sceneAt(frame, total, count, fades)
  const current = scenes[index]
  const strip = Math.max(0, Math.min(index - 2, count - 5))

  function jump(to: number) {
    setPlaying(false)
    setPosition(Math.floor(to * total / count) + (fades ? END_FADE : 0))
  }

  return (
    <section className={styles.preview} aria-label={t('admin.yearVideo.preview')}>
      <div className={styles.screen} ref={screen}>
        <div className={styles.film} style={{ opacity: !playing && !position ? 1 : opacity }} key={attempt}>
          {scenes.slice(first, first + 2).map(({ id, cover }, offset) => {
            const { start, length } = sceneTiming(first + offset, total, count, fades)
            const local = frame - start
            const visible = !offset || dissolve !== null
            return (
              <div key={id} className={styles.layer} data-visible={visible || undefined}
                style={{ opacity: offset ? dissolve ?? 0 : 1 }} aria-hidden="true">
                {cover?.video_url ? (
                  <Clip src={cover.video_url} poster={cover.display_url} frame={local} playing={playing && visible} onError={() => onFailure(id)} />
                ) : cover && (
                  <img src={cover.display_url} alt="" onError={() => onFailure(id)}
                    style={motion && visible ? { transform: `scale(${photoScale(local, length)})` } : undefined} />
                )}
              </div>
            )
          })}
          <div className={styles.caption} data-card={!current.cover || undefined}
            data-long={Array.from(current.title).length > 88 || undefined} style={{ opacity: caption }}>
            <span>{current.title}</span>
            {dates && <time dateTime={current.date}>{formatDate(locale, current.date, 'long')}</time>}
          </div>
        </div>
        <span className={styles.position} aria-live={playing ? 'off' : 'polite'}>
          {t('admin.yearVideo.position', { index: index + 1, total: count })}
        </span>
      </div>
      <div className={styles.controls}>
        <IconButton icon={playing ? IconPlayerPauseFilled : IconPlayerPlayFilled} variant="primary"
          label={t(playing ? 'admin.yearVideo.pause' : 'admin.yearVideo.play')} isDisabled={!!failed}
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
        <IconButton label={t('admin.yearVideo.previous')} icon={IconChevronLeft} isDisabled={!index} onPress={() => jump(index - 1)} />
        <div className={styles.thumbnails}>
          {scenes.slice(strip, strip + 5).map((scene, i) => (
            <button key={scene.id} type="button" onClick={() => jump(strip + i)}
              aria-label={t('admin.yearVideo.jump', { index: strip + i + 1, title: scene.title })}
              aria-current={strip + i === index ? 'step' : undefined}>
              <Thumbnail scene={scene} />
            </button>
          ))}
        </div>
        <IconButton label={t('admin.yearVideo.next')} icon={IconChevronRight} isDisabled={index + 1 === count} onPress={() => jump(index + 1)} />
      </div>
      {failed && (
        <div className={styles.error} role="alert">
          {t('admin.yearVideo.mediaError', { title: failed.title })}
          <Button size="sm" onPress={() => { setAttempt(attempt + 1); onFailure(null) }}>{t('common.retry')}</Button>
        </div>
      )}
      <p className={styles.privacy}><IconLock size={16} aria-hidden="true" />{t('admin.yearVideo.privacy')}</p>
    </section>
  )
}
