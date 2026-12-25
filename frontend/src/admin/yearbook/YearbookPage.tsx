import {
  IconBook, IconBook2, IconCalendar, IconChecklist, IconDownload, IconPhoto, IconSettings, IconTypography,
} from '@tabler/icons-react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { isApiError } from '../../api/client'
import { Button } from '../../components/Button'
import { ChipMultiSelect } from '../../components/ChipMultiSelect'
import { Modal } from '../../components/Modal'
import { PageHeader } from '../../components/PageHeader'
import { SegmentedControl } from '../../components/SegmentedControl'
import { Select } from '../../components/Select'
import { Spinner } from '../../components/Spinner'
import { Switch } from '../../components/Switch'
import { useToast } from '../../contexts/ToastContext'
import { useErrorMessage, useI18n } from '../../i18n'
import { useDocumentTitle } from '../../utils/useDocumentTitle'
import { useMediaQuery } from '../../utils/useMediaQuery'
import { AlbumPreview, paperReady, PdfOutput, useAlbumPages } from './Album'
import { useYearbook } from './useYearbook'
import { BookImageError } from './yearbook'
import styles from './YearbookPage.module.css'

type Yearbook = ReturnType<typeof useYearbook>
type Pages = ReturnType<typeof useAlbumPages>['pages']
type PdfJob = { pages: Pages; controller: AbortController }

function savePdf(file: Blob, year: string) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(file)
  try {
    link.href = url
    link.download = `timelife-${year}.pdf`
    document.body.append(link)
    link.click()
  } finally {
    link.remove()
    // Allow the browser to open the blob before releasing the download URL.
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}

function useDownloadBook(model: Yearbook, pages: Pages) {
  const [job, setJob] = useState<PdfJob | null>(null)
  const [completed, setCompleted] = useState(0)
  const output = useRef<HTMLDivElement>(null)
  const { show } = useToast()
  const errorMessage = useErrorMessage()
  const { setNotice } = model
  useLayoutEffect(() => () => job?.controller.abort(), [job])

  if (job && job.pages !== pages) {
    setJob(null)
    if (!model.notice) setNotice('changed')
  }

  async function download() {
    if (job || !pages.length) return
    const controller = new AbortController()
    const { signal } = controller
    flushSync(() => {
      setNotice(null)
      setCompleted(0)
      setJob({ pages, controller })
    })
    const finish = () => {
      controller.abort()
      setJob(null)
    }
    window.addEventListener('pagehide', finish, { signal })
    try {
      const [difference, { createBookPdf }] = await Promise.all([model.verify(signal), import('./bookPdf'), paperReady()])
      signal.throwIfAborted()
      if (difference) {
        setNotice(difference)
        return
      }
      if (output.current?.childElementCount !== pages.length) throw new Error('Incomplete yearbook layout')
      const pdf = await createBookPdf(output.current, signal, model.run, setCompleted)
      signal.throwIfAborted()
      savePdf(pdf, model.year)
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof BookImageError) model.setImageError(error.eventId)
      else if (isApiError(error)) show({ tone: 'error', message: errorMessage(error) })
      else setNotice('pdfError')
    } finally {
      if (!signal.aborted) finish()
    }
  }

  return {
    download, active: job !== null, completed, cancel: () => setJob(null),
    output: <PdfOutput ref={output} pages={job?.pages ?? null} />,
  }
}

function Problems({ model }: { model: Yearbook }) {
  const { t } = useI18n()
  const { failed, imageError, loadError, notice } = model
  if (!failed && !loadError && !notice) return null
  return (
    <div className={styles.alert} role="alert">
      <p>{failed
        ? t(failed.id === imageError ? 'admin.yearbook.imageError' : 'admin.yearbook.entryError', { title: failed.title })
        : t(`admin.yearbook.${loadError || !notice ? 'loadError' : notice}`)}</p>
      {(loadError || failed) && <Button size="sm" onPress={model.retry}>{t('common.retry')}</Button>}
    </div>
  )
}

function Milestones({ model }: { model: Yearbook }) {
  const { t, formatDate } = useI18n()
  const { eligible, selection, selected, choose } = model
  return (
    <>
      <div className={styles.bulk}>
        <Button size="sm" isDisabled={!eligible.length || model.loading} onPress={() => choose(new Set(eligible.map(({ id }) => id)))}>
          {t('admin.yearbook.selectAll')}
        </Button>
        <Button size="sm" isDisabled={!selected.length} onPress={() => choose(new Set())}>
          {t('admin.yearbook.clear')}
        </Button>
      </div>
      <Problems model={model} />
      {!eligible.length && !model.loading && !model.loadError && <p>{t('admin.yearbook.noMilestones')}</p>}
      <ul className={styles.events}>
        {eligible.map((event) => (
          <li key={event.id}>
            <label className={styles.event}>
              <input type="checkbox" checked={selection.has(event.id)} onChange={({ target }) => {
                const next = new Set(selection)
                if (target.checked) next.add(event.id)
                else next.delete(event.id)
                choose(next)
              }} />
              {event.cover ? <img alt="" src={event.cover.thumb_url} loading="lazy" />
                : <IconTypography size={22} aria-hidden="true" />}
              <span>{event.title}<small>{formatDate(event.date, 'medium')}</small></span>
            </label>
          </li>
        ))}
      </ul>
    </>
  )
}

export function YearbookPage() {
  const { t } = useI18n()
  const compact = useMediaQuery('(max-width: 1099px)')
  const [view, setView] = useState<'settings' | 'preview'>('settings')
  const [choosing, setChoosing] = useState(false)
  const model = useYearbook()
  const { pages, ruler } = useAlbumPages(model.book)
  const pdf = useDownloadBook(model, pages)
  const warningId = useId()
  const { children, childIds, year, selected, failed, loadError } = model
  const count = selected.length
  const selectedText = t('admin.yearbook.selected', { count })
  const previewOnly = compact && view === 'preview'
  const busy = !failed && !loadError && count > 0 && !pages.length
  useDocumentTitle(t('admin.nav.yearbook'), t('admin.title'))

  return (
    <>
      <PageHeader icon={IconBook} title={t('admin.nav.yearbook')} description={!compact && t('admin.yearbook.description')} />
      {compact && (
        <SegmentedControl
          aria-label={t('admin.nav.yearbook')}
          options={[
            { value: 'settings', label: t('admin.yearbook.settings'), icon: IconSettings },
            { value: 'preview', label: t('admin.yearbook.read'), icon: IconBook2 },
          ]}
          value={view}
          onChange={setView}
          fullWidth
        />
      )}
      <div className={styles.layout}>
        <div className={styles.panel} data-reading={previewOnly || undefined}>
          {!previewOnly && (
            <>
              <Select
                label={t('admin.yearbook.year')}
                options={model.years.map((value) => ({ value, label: value, icon: IconCalendar }))}
                value={year}
                onChange={(value) => model.changeFilters(value, childIds)}
              />
              <ChipMultiSelect
                label={t('admin.yearbook.children')}
                options={children.map((child) => ({ id: child.id, label: child.name, image: child.avatar }))}
                value={childIds}
                onChange={(ids) => model.changeFilters(year, ids)}
                isRequired
              />
              <div className={styles.choices}>
                <Button icon={IconChecklist} fullWidth aria-haspopup="dialog" isDisabled={!model.eligible.length} onPress={() => setChoosing(true)}>
                  {t('admin.yearbook.choose')}
                </Button>
                {!childIds.length ? <p>{t('admin.yearbook.chooseChildren')}</p>
                  : model.loading ? <Spinner size="sm" />
                    : !model.eligible.length && !loadError && <p>{t('admin.yearbook.noMilestones')}</p>}
                <p className={styles.count} aria-live="polite">
                  <IconPhoto size={19} aria-hidden="true" />{selectedText}
                </p>
              </div>
              <div className={styles.options}>
                <Switch isSelected={model.dates} onChange={model.setDates}>{t('admin.yearbook.dates')}</Switch>
                <Switch isSelected={model.notes} onChange={model.setNotes}>{t('admin.yearbook.notes')}</Switch>
                <Switch isSelected={model.locations} onChange={model.setLocations}>{t('admin.yearbook.locations')}</Switch>
              </div>
            </>
          )}
          {!choosing && <Problems model={model} />}
          {busy && <p role="status">{t('admin.yearbook.progress', { count: model.loaded, total: count })}</p>}
          <div className={styles.download}>
            <Button variant="primary" icon={IconDownload} isDisabled={!pages.length} isLoading={pdf.active}
              aria-describedby={warningId} onPress={() => void pdf.download()} fullWidth>
              {t('admin.yearbook.download')}
            </Button>
            {pdf.active && (
              <div className={styles.progress}>
                <span role="status">{t('admin.yearbook.pdfProgress', { count: pdf.completed, total: pages.length })}</span>
                <Button size="sm" variant="ghost" onPress={pdf.cancel}>{t('common.cancel')}</Button>
              </div>
            )}
            <p id={warningId}>{t('admin.yearbook.warning')}</p>
          </div>
        </div>
        <section aria-label={t('admin.yearbook.preview')} className={styles.preview} hidden={compact && !previewOnly}>
          <AlbumPreview key={count ? year : 'empty'} pages={pages} single={compact} onImageError={model.setImageError} />
          {busy && <Spinner label={t('admin.yearbook.loading')} />}
          {!pages.length && !busy && (
            <div className={styles.empty}>
              <IconBook2 size={60} stroke={1.3} aria-hidden="true" />
              <p>{failed || loadError ? t('admin.yearbook.loadError') : t('admin.yearbook.empty')}</p>
            </div>
          )}
        </section>
      </div>
      <Modal
        isOpen={choosing}
        onOpenChange={setChoosing}
        title={t('admin.yearbook.milestones')}
        fullScreenOnMobile
        footer={
          <>
            <p className={styles.summary} aria-live="polite">
              {busy ? t('admin.yearbook.progress', { count: model.loaded, total: count }) : selectedText}
            </p>
            <Button variant="primary" onPress={() => {
              setChoosing(false)
              if (compact && count > 0) setView('preview')
            }}>{t(compact && count > 0 ? 'admin.yearbook.read' : 'admin.yearbook.done')}</Button>
          </>
        }
      >
        <Milestones model={model} />
      </Modal>
      {ruler}
      {pdf.output}
    </>
  )
}
