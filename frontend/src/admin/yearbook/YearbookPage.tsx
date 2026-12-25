import {
  IconBook, IconBook2, IconCalendar, IconChecklist, IconPhoto, IconPrinter, IconSettings, IconTypography,
} from '@tabler/icons-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button } from '../../components/Button'
import { ChipMultiSelect } from '../../components/ChipMultiSelect'
import { ConfirmDialog } from '../../components/ConfirmDialog'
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
import { AlbumPreview, PrintOutput, useAlbumPages } from './Album'
import { useYearbook } from './useYearbook'
import styles from './YearbookPage.module.css'

type Yearbook = ReturnType<typeof useYearbook>
type Pages = ReturnType<typeof useAlbumPages>['pages']
type PrintJob = { pages: Pages; controller: AbortController; phase: 'preparing' | 'ready' | 'printing' }

function usePrintBook(model: Yearbook, pages: Pages) {
  const [job, setJob] = useState<PrintJob | null>(null)
  const output = useRef<HTMLDivElement>(null)
  const { show } = useToast()
  const errorMessage = useErrorMessage()
  const { setNotice } = model
  const activeController = job?.controller
  useLayoutEffect(() => () => activeController?.abort(), [activeController])

  // Invalidate a stale review, but keep the confirmed snapshot while the system dialog opens.
  if (job && job.phase !== 'printing' && job.pages !== pages) {
    setJob(null)
    if (!model.notice) setNotice('changed')
  }

  async function prepare() {
    const controller = new AbortController()
    const { signal } = controller
    setNotice(null)
    flushSync(() => setJob({ pages, controller, phase: 'preparing' }))
    try {
      const difference = await model.verify(signal)
      signal.throwIfAborted()
      const target = output.current
      if (difference || !target) {
        setJob(null)
        setNotice(difference ?? 'changed')
        return
      }
      // Decode the actual print nodes, not detached copies that can succeed after a preview failed.
      const errors = await Promise.all(Array.from(target.querySelectorAll('img'), (image) => model.run(signal, async () => {
        const { src, event } = image.dataset
        if (!src || !event) throw new Error('Incomplete yearbook image')
        image.src = src
        try {
          await image.decode()
          return null
        } catch {
          return Number(event)
        }
      })))
      signal.throwIfAborted()
      const broken = errors.find((id) => id !== null)
      if (broken !== undefined) {
        setJob(null)
        model.setImageError(broken)
        return
      }
      setJob({ pages, controller, phase: 'ready' })
    } catch (error) {
      if (signal.aborted) return
      setJob(null)
      show({ tone: 'error', message: errorMessage(error) })
    }
  }

  function changeOpen(next: boolean) {
    if (next) void prepare()
    else setJob((current) => current?.phase === 'printing' ? current : null)
  }

  function confirm() {
    if (job?.phase !== 'ready' || job.controller.signal.aborted || output.current?.dataset.printing) return
    // Keep print() in the tap itself. WebKit can return before it fires beforeprint or takes its snapshot.
    flushSync(() => setJob({ ...job, phase: 'printing' }))
    const { signal } = job.controller
    const finish = () => setJob(null)
    const failed = () => {
      finish()
      setNotice('printError')
    }
    const startDeadline = window.setTimeout(failed, 60_000)
    const clearDeadline = () => window.clearTimeout(startDeadline)
    signal.addEventListener('abort', clearDeadline, { once: true })
    window.addEventListener('beforeprint', clearDeadline, { signal })
    window.addEventListener('afterprint', finish, { signal })
    window.matchMedia('print').addEventListener('change', (event) => event.matches ? clearDeadline() : finish(), { signal })
    // Don't leave a private copy available for a later Ctrl+P if the browser omits afterprint.
    for (const type of ['pagehide', 'pointerdown', 'keydown']) {
      window.addEventListener(type, finish, { signal, capture: true })
    }
    try {
      window.print()
    } catch {
      failed()
    }
  }

  return {
    open: job !== null && job.phase !== 'printing', preparing: job?.phase === 'preparing', changeOpen, confirm,
    output: <PrintOutput ref={output} pages={job?.pages ?? null} printing={job?.phase === 'printing'} />,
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
  const printer = usePrintBook(model, pages)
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
          <Button variant="primary" icon={IconPrinter} aria-haspopup="dialog" isDisabled={!pages.length} onPress={() => printer.changeOpen(true)} fullWidth>
            {t('admin.yearbook.print')}
          </Button>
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
      <ConfirmDialog isOpen={printer.open} onOpenChange={printer.changeOpen} tone="primary"
        title={t('admin.yearbook.warningTitle')} isConfirmDisabled={printer.preparing}
        confirmLabel={t(printer.preparing ? 'admin.yearbook.loading' : 'admin.yearbook.confirm')} onConfirm={printer.confirm}>
        {t('admin.yearbook.warning')}
      </ConfirmDialog>
      {ruler}
      {printer.output}
    </>
  )
}
