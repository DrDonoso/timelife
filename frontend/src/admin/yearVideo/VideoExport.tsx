import { IconDownload, IconMovie, IconTrash } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { ProgressBar } from 'react-aria-components'
import { api, ApiError, isApiError } from '../../api/client'
import { qk } from '../../api/queries'
import type { YearVideoIn, YearVideoJobOut } from '../../api/schema.gen'
import { Button, LinkButton } from '../../components/Button'
import { Modal } from '../../components/Modal'
import { IS_DEMO } from '../../demo/config'
import { useErrorMessage, useI18n } from '../../i18n'
import { clock } from './montage'
import styles from './YearVideoPage.module.css'

const JOBS = '/api/admin/year-video/jobs'
const JOB_KEY = ['admin', 'yearVideo', 'jobs'] as const

function refreshSelection(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ['timeline', 'yearVideo'] })
  void client.invalidateQueries({ queryKey: qk.children })
  void client.invalidateQueries({ queryKey: qk.appearance })
}

export function useVideoJobs() {
  const client = useQueryClient()
  const [downloading, setDownloading] = useState<string | null>(null)
  const jobs = useQuery({
    queryKey: JOB_KEY,
    queryFn: ({ signal }) => api.get<YearVideoJobOut[]>(JOBS, { signal }),
    enabled: !IS_DEMO,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: (query) => {
      const current = query.state.data?.[0]
      if (!current || current.status === 'failed') return false
      if (current.status === 'ready' && downloading !== current.id) return 60_000
      return 1000
    },
  })
  const job = jobs.data?.[0]
  useEffect(() => {
    if (job?.error === 'year_video_changed') refreshSelection(client)
  }, [job?.error, client])
  const action = useMutation({
    mutationFn: async (request: YearVideoIn | string) => {
      if (typeof request !== 'string') return api.post<YearVideoJobOut>(JOBS, request)
      await api.del(`${JOBS}/${request}`)
      return null
    },
    onSuccess: async (created) => {
      await client.cancelQueries({ queryKey: JOB_KEY })
      client.setQueryData(JOB_KEY, created ? [created] : [])
    },
    onError: (error) => {
      if (isApiError(error, 'year_video_changed')) refreshSelection(client)
      void jobs.refetch()
    },
  })
  const locked = action.isPending || (!!job && job.status !== 'failed')
  return { jobs, job, action, locked, setDownloading }
}

export type VideoJobs = ReturnType<typeof useVideoJobs>

function Rendering({ job }: { job: YearVideoJobOut }) {
  const { t, formatNumber } = useI18n()
  const phase = job.status === 'queued' || job.status === 'finalizing' ? job.status : 'rendering'
  const label = t(`admin.yearVideo.${phase}`)
  const percent = Math.min(99, Math.floor(100 * job.done / job.total))
  return (
    <>
      <ProgressBar className={styles.progress} aria-label={label} value={percent}>
        <span role="status">{label}</span>
        <strong>{formatNumber(percent / 100, { style: 'percent' })}</strong>
        <div className={styles.track}><div style={{ width: `${percent}%` }} /></div>
      </ProgressBar>
      <p>{t('admin.yearVideo.background')}</p>
    </>
  )
}

export function VideoExport({ state, options }: { state: VideoJobs; options: YearVideoIn | null }) {
  const { t, formatDate } = useI18n()
  const errorMessage = useErrorMessage()
  const [warning, setWarning] = useState(false)
  const { job, jobs, action, setDownloading } = state
  const ready = job?.status === 'ready'
  const failure = job?.error && new ApiError({ status: 0, code: job.error })
  const error = action.error ?? jobs.error ?? failure
  return (
    <div className={styles.export}>
      {error && <p role="alert" className={styles.error}>{errorMessage(error)}</p>}
      {jobs.isError && <Button onPress={() => void jobs.refetch()}>{t('common.retry')}</Button>}
      {job && job.status !== 'failed' ? (
        <>
          {ready ? (
            <>
              <strong role="status">
                {t('admin.yearVideo.ready', {
                  year: String(job.options.year), quality: String(job.options.resolution), duration: clock(job.total),
                })}
              </strong>
              {job.expires_at && <p>{t('admin.yearVideo.expires', { date: formatDate(job.expires_at, 'dateTime') })}</p>}
              <Button variant="primary" icon={IconDownload} aria-haspopup="dialog" onPress={() => setWarning(true)}>
                {t('admin.yearVideo.download')}
              </Button>
              <Modal isOpen={warning} onOpenChange={setWarning} size="sm" title={t('admin.yearVideo.warningTitle')}
                bodyLabel={t('admin.yearVideo.warningTitle')} footer={
                  <>
                    <Button variant="ghost" onPress={() => setWarning(false)}>{t('common.cancel')}</Button>
                    <LinkButton variant="primary" download href={`${JOBS}/${job.id}/download`} onPress={() => {
                      setDownloading(job.id)
                      setWarning(false)
                    }}>
                      {t('admin.yearVideo.download')}
                    </LinkButton>
                  </>
                }>
                {t('admin.yearVideo.warning')}
              </Modal>
            </>
          ) : <Rendering job={job} />}
          <Button variant="ghost" icon={ready ? IconTrash : undefined} isLoading={action.isPending}
            onPress={() => action.mutate(job.id)}>
            {t(ready ? 'admin.yearVideo.discard' : 'admin.yearVideo.cancel')}
          </Button>
        </>
      ) : (
        <>
          <Button variant="primary" icon={IconMovie} isDisabled={!options || jobs.isError || IS_DEMO}
            isLoading={action.isPending} onPress={() => { if (options) action.mutate(options) }}>
            {t('admin.yearVideo.create')}
          </Button>
          {IS_DEMO && <p>{t('admin.yearVideo.demo')}</p>}
        </>
      )}
    </div>
  )
}
