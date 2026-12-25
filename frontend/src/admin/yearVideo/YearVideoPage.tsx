import { IconCalendar, IconEdit, IconMovie, IconMusic, IconReplace, IconVolumeOff } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../api/client'
import { useAppearance, useChildren } from '../../api/queries'
import type { YearVideoCatalogOut, YearVideoIn } from '../../api/schema.gen'
import { Button } from '../../components/Button'
import { ChipMultiSelect } from '../../components/ChipMultiSelect'
import { IconButton } from '../../components/IconButton'
import { Modal } from '../../components/Modal'
import { PageHeader } from '../../components/PageHeader'
import { SegmentedControl } from '../../components/SegmentedControl'
import { Select } from '../../components/Select'
import { LoadingState, Spinner } from '../../components/Spinner'
import { Switch } from '../../components/Switch'
import { IS_DEMO } from '../../demo/config'
import { useErrorMessage, useI18n } from '../../i18n'
import { useDocumentTitle } from '../../utils/useDocumentTitle'
import { useMediaQuery } from '../../utils/useMediaQuery'
import { useToday } from '../../utils/useToday'
import { eligibleEvents } from '../annualEvents'
import { clock, frameCount, MAX_HIGHLIGHTS, suggestHighlights, type Cut, type Scene } from './montage'
import { useVideoJobs, VideoExport, type VideoJobs } from './VideoExport'
import { Thumbnail, VideoPreview } from './VideoPreview'
import styles from './YearVideoPage.module.css'

type Selection = ReadonlySet<number> | null
type Choices = Record<Cut, Selection>
type Track = NonNullable<YearVideoIn['music']>
const TRACKS: readonly Track[] = ['dawn', 'kites', 'fireflies', 'islands', 'sunday', 'horizon', 'orbit', 'tide', 'rain', 'stars']

function Review({ eligible, selected, cut, choose }: {
  eligible: Scene[]
  selected: Scene[]
  cut: Cut
  choose: (selection: Selection) => void
}) {
  const { t, formatDate } = useI18n()
  const [replacing, setReplacing] = useState<Scene | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const returnTo = useRef<number | null>(null)
  const ids = new Set(selected.map((scene) => scene.id))
  const highlights = cut === 'highlights'
  const atLimit = highlights && ids.size >= MAX_HIGHLIGHTS
  // Swapping replaces the entire set of focusable rows in the dialog.
  useLayoutEffect(() => {
    if (replacing) list.current?.querySelector('button')?.focus()
    else if (returnTo.current !== null) {
      list.current?.querySelector<HTMLInputElement>(`input[value="${returnTo.current}"]`)?.focus()
      returnTo.current = null
    }
  }, [replacing])
  return (
    <>
      <div className={styles.bulk}>
        {replacing ? (
          <>
            <p role="status">{t('admin.yearVideo.replacing', { title: replacing.title })}</p>
            <Button size="sm" onPress={() => setReplacing(null)}>{t('common.cancel')}</Button>
          </>
        ) : (
          <>
            <Button size="sm" onPress={() => choose(null)}>
              {t(highlights ? 'admin.yearVideo.suggestions' : 'admin.yearbook.selectAll')}
            </Button>
            <Button size="sm" isDisabled={!selected.length} onPress={() => choose(new Set())}>
              {t('admin.yearbook.clear')}
            </Button>
            {highlights && <p>{t('admin.yearVideo.limit')}</p>}
          </>
        )}
      </div>
      <ul className={styles.list} ref={list}>
        {eligible.map((scene) => {
          const { id, title } = scene
          const checked = ids.has(id)
          const details = (
            <>
              <Thumbnail scene={scene} />
              <span>{title} <small>{formatDate(scene.date, 'medium')}</small></span>
            </>
          )
          if (replacing) return checked ? null : (
            <li key={id}>
              <button type="button" className={styles.row} onClick={() => {
                const next = new Set(ids)
                next.delete(replacing.id)
                next.add(id)
                choose(next)
                returnTo.current = id
                setReplacing(null)
              }}>{details}</button>
            </li>
          )
          return (
            <li key={id} data-checked={checked || undefined}>
              <label className={styles.row}>
                <input type="checkbox" value={id} checked={checked} disabled={!checked && atLimit} onChange={() => {
                  const next = new Set(ids)
                  if (checked) next.delete(id)
                  else next.add(id)
                  choose(next)
                }} />
                {details}
              </label>
              {highlights && checked && ids.size < eligible.length && (
                <IconButton icon={IconReplace} label={t('admin.yearVideo.replace', { title })} onPress={() => {
                  returnTo.current = id
                  setReplacing(scene)
                }} />
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}

function Composer({ state }: { state: VideoJobs }) {
  const { lang, t } = useI18n()
  const errorMessage = useErrorMessage()
  const children = useChildren()
  const appearance = useAppearance()
  const currentYear = Number(useToday().slice(0, 4))
  const reduce = useMediaQuery('(prefers-reduced-motion: reduce)')
  const saved = state.job?.options
  const [year, setYear] = useState(saved?.year ?? currentYear)
  const [people, setPeople] = useState<number[] | null>(saved?.child_ids ?? null)
  const [cut, setCut] = useState<Cut>(saved?.cut ?? 'full')
  const [choices, setChoices] = useState<Choices>(() => ({
    full: saved?.cut === 'full' && saved.event_ids ? new Set(saved.event_ids) : null,
    highlights: saved?.cut === 'highlights' && saved.event_ids ? new Set(saved.event_ids) : null,
  }))
  const [intro, setIntro] = useState(saved?.intro ?? true)
  const [dates, setDates] = useState(saved?.dates ?? true)
  const [motion, setMotion] = useState(saved?.motion ?? !reduce)
  const [fades, setFades] = useState(saved?.fades ?? true)
  const [music, setMusic] = useState<YearVideoIn['music']>(saved?.music ?? null)
  const [resolution, setResolution] = useState<720 | 1080>(saved?.resolution ?? 1080)
  const [review, setReview] = useState(false)
  const [failed, setFailed] = useState<number | null>(null)
  const [musicFailed, setMusicFailed] = useState(false)
  const catalog = useQuery({
    queryKey: ['timeline', 'yearVideo', year],
    queryFn: ({ signal }) => api.get<YearVideoCatalogOut>('/api/admin/year-video/scenes', { params: { year }, signal }),
    refetchOnWindowFocus: false,
  })
  const years = [...new Set([year, currentYear, ...appearance.data?.event_years ?? []])].toSorted((a, b) => b - a)
  const ids = useMemo(() => {
    const available = children.data?.map((child) => child.id) ?? []
    return people ? available.filter((id) => people.includes(id)) : available
  }, [children.data, people])
  const locked = state.locked
  const pinned = state.job?.status !== 'failed' ? saved : undefined
  const posters = pinned?.poster_ids
  const eligible = useMemo(() => {
    const items = eligibleEvents(catalog.data?.scenes ?? [], ids)
    if (!posters?.length) return items
    const stills = new Set(posters)
    return items.map((item) => item.cover?.kind === 'video' && stills.has(item.id)
      ? { ...item, cover: { ...item.cover, kind: 'poster' as const, video_url: null } } : item)
  }, [catalog.data, ids, posters])
  const cuts = useMemo(() => {
    const visible = { ...choices }
    if (pinned?.event_ids) visible[pinned.cut] = new Set(pinned.event_ids)
    const { full, highlights } = visible
    return {
      full: full ? eligible.filter(({ id }) => full.has(id)) : eligible,
      highlights: highlights ? eligible.filter(({ id }) => highlights.has(id)) : suggestHighlights(eligible),
    }
  }, [choices, eligible, pinned])
  const selected = cuts[cut]
  const total = frameCount(selected.length, cut, intro)
  const failedScene = selected.find(({ id }) => id === failed)
  const error = catalog.error ?? children.error ?? appearance.error
  const loading = catalog.isPending || children.isPending || appearance.isPending
  const posterScenes = selected.filter(({ cover }) => cover?.kind === 'poster')
  const locale = pinned?.locale ?? lang
  const options: YearVideoIn | null = catalog.data && selected.length && !loading && !error && !failedScene && !musicFailed && !catalog.isFetching ? {
    year, child_ids: ids, revision: catalog.data.revision, cut, locale, intro, dates, motion, fades, music, resolution,
    event_ids: cut === 'full' && selected.length === eligible.length ? null : selected.map(({ id }) => id),
    poster_ids: posterScenes.map(({ id }) => id),
  } : null

  function changeFilters(nextYear: number, nextPeople: number[] | null) {
    setYear(nextYear)
    setPeople(nextPeople)
    setChoices({ full: null, highlights: null })
    setFailed(null)
  }

  return (
    <div className={styles.layout}>
      <div className={styles.player}>
        {loading ? <Spinner label={t('common.loading')} /> : error ? (
          <div role="alert" className={styles.error}>
            <p>{errorMessage(error)}</p>
            <Button size="sm" onPress={() => {
              if (catalog.error) void catalog.refetch()
              if (children.error) void children.refetch()
              if (appearance.error) void appearance.refetch()
            }}>{t('common.retry')}</Button>
          </div>
        ) : !selected.length ? (
          <div className={styles.empty}>
            <IconMovie size={52} aria-hidden="true" />
            <p>{t(!ids.length ? 'admin.yearbook.chooseChildren' : eligible.length ? 'admin.yearVideo.empty' : 'admin.yearbook.noMilestones')}</p>
          </div>
        ) : (
          <VideoPreview key={`${cut}:${intro}:${selected.map(({ id }) => id).join(',')}`} scenes={selected}
            year={year} intro={intro} total={total} dates={dates} fades={fades} motion={motion} locale={locale} music={music}
            suspended={review} failed={failedScene} onFailure={setFailed} musicFailed={musicFailed} onMusicFailure={setMusicFailed} />
        )}
        <Select<Track | 'none'> className={styles.music} label={t('admin.yearVideo.music')}
          description={t('admin.yearVideo.musicHint')} value={music ?? 'none'} isDisabled={locked}
          options={[
            { value: 'none', label: t('admin.yearVideo.noMusic'), icon: IconVolumeOff },
            ...TRACKS.map((value) => ({ value, label: t(`admin.yearVideo.tracks.${value}`), icon: IconMusic })),
          ]}
          onChange={(value) => {
            setMusicFailed(false)
            setMusic(value === 'none' ? null : value)
          }} />
      </div>
      <div className={styles.panel}>
        <Select label={t('admin.yearbook.year')} isDisabled={locked} value={year}
          options={years.map((value) => ({ value, label: String(value), icon: IconCalendar }))}
          onChange={(next) => changeFilters(next, people)} />
        <ChipMultiSelect label={t('admin.yearbook.children')} isDisabled={locked}
          options={[
            { id: 0, label: t('timeline.family.name') },
            ...(children.data ?? []).map((child) => ({ id: child.id, image: child.avatar, label: child.name })),
          ]}
          value={people ? ids : [0]}
          onChange={(next) => changeFilters(year, next.at(-1) === 0 ? null : next.filter((id) => id !== 0))} />
        <fieldset className={styles.cuts} disabled={locked}>
          <legend className="visually-hidden">{t('admin.yearVideo.cut')}</legend>
          {(['full', 'highlights'] as const).map((version) => (
            <label key={version}>
              <input type="radio" name="cut" checked={cut === version} onChange={() => setCut(version)} />
              <span>
                {t(`admin.yearVideo.${version}`)}
                <small>{t('admin.yearVideo.count', { count: cuts[version].length, total: eligible.length })}</small>
              </span>
              <strong>{clock(frameCount(cuts[version].length, version, intro))}</strong>
            </label>
          ))}
        </fieldset>
        <Button icon={IconEdit} variant="ghost" aria-haspopup="dialog" isDisabled={locked || !eligible.length || !!error}
          onPress={() => setReview(true)}>{t('admin.yearVideo.review')}</Button>
        {posterScenes.map(({ id, title }) => (
          <p key={id} className={styles.notice} role="status">{t('admin.yearVideo.poster', { title })}</p>
        ))}
        <div className={styles.effects}>
          <Switch isSelected={intro} isDisabled={locked} onChange={setIntro}>{t('admin.yearVideo.showCover')}</Switch>
          <Switch isSelected={fades} isDisabled={locked} onChange={setFades}>{t('admin.yearVideo.fades')}</Switch>
          <Switch isSelected={motion} isDisabled={locked} onChange={setMotion}>{t('admin.yearVideo.motion')}</Switch>
          <Switch isSelected={dates} isDisabled={locked} onChange={setDates}>{t('admin.yearbook.dates')}</Switch>
        </div>
        <div className={styles.quality}>
          <strong>{t('admin.yearVideo.resolution')}</strong>
          <SegmentedControl aria-label={t('admin.yearVideo.resolution')} value={String(resolution)}
            isDisabled={locked} size="sm" options={[{ value: '1080', label: '1080p' }, { value: '720', label: '720p' }]}
            onChange={(value) => setResolution(value === '1080' ? 1080 : 720)} />
          <small>{t('admin.yearVideo.economy')}</small>
        </div>
        <VideoExport state={state} options={options} />
      </div>
      <Modal isOpen={review} onOpenChange={setReview} title={t('admin.yearVideo.review')} fullScreenOnMobile
        footer={
          <>
            <strong className={styles.summary} aria-live="polite">
              {t('admin.yearVideo.count', { count: selected.length, total: eligible.length })} · {clock(total)}
            </strong>
            <Button variant="primary" onPress={() => setReview(false)}>{t('admin.yearbook.done')}</Button>
          </>
        }>
        <Review cut={cut} eligible={eligible} selected={selected} choose={(selection) => setChoices({ ...choices, [cut]: selection })} />
      </Modal>
    </div>
  )
}

export function YearVideoPage() {
  const { t } = useI18n()
  const state = useVideoJobs()
  const [restored, setRestored] = useState<string>()
  // A job discovered on a retry or from another tab needs its own initial selection. A job
  // submitted in this editor must not reset the other cut or discard choices on cancellation.
  if (state.job && !state.action.isPending && state.job.id !== state.action.data?.id && state.job.id !== restored) {
    setRestored(state.job.id)
  }
  useDocumentTitle(t('admin.nav.yearVideo'), t('admin.title'))
  return (
    <>
      <PageHeader icon={IconMovie} title={t('admin.nav.yearVideo')} description={t('admin.yearVideo.description')} />
      {!IS_DEMO && state.jobs.isPending ? <LoadingState message={t('common.loading')} /> : <Composer key={restored} state={state} />}
    </>
  )
}
