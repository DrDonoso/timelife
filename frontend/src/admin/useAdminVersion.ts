import { useVersion, useVersionStatus } from '../api/queries'
import { useI18n } from '../i18n'

/** Show the installed build without waiting for GitHub, then use the build the server checked. */
export function useAdminVersion({ enabled = true } = {}) {
  const { t, formatDate } = useI18n()
  const check = useVersionStatus({ enabled })
  const local = useVersion({ enabled: enabled && !check.data })
  const build = check.data ?? local.data
  const version = build?.version
  const date = build?.build_date && formatDate(build.build_date, 'medium')
  const label = version ? t('admin.version', { version }) : t('whatsNew.title')
  const latest = check.data?.latest
  const unknown = check.isError || (check.data?.status === 'outdated' && !latest)
  const status = unknown ? 'unknown' : (check.data?.status ?? 'checking')
  const description = t(`admin.versionStatus.${status}`, latest ? { latest } : undefined)
  const datedLabel = version && date ? t('admin.versionWithDate', { version, date }) : label
  const details = version ? `${datedLabel} · ${description}` : description
  return { label, status, description, details }
}
