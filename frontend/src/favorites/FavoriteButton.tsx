import { IconAlertTriangle, IconHeart, IconHeartFilled, IconLock } from '@tabler/icons-react'
import { Button } from '../components/Button'
import { IconButton, type IconButtonVariant } from '../components/IconButton'
import { Spinner } from '../components/Spinner'
import { cx } from '../components/utils'
import { useI18n } from '../i18n'
import styles from './FavoriteButton.module.css'
import { useFavorite } from './favoritesApi'

interface FavoriteButtonProps {
  eventId: number
  /** On a list card the heart is a remove action, named after the milestone. */
  listedTitle?: string
  variant?: IconButtonVariant
  className?: string
}

export function FavoriteButton({ eventId, listedTitle, variant, className }: FavoriteButtonProps) {
  const { t } = useI18n()
  const listed = listedTitle !== undefined
  const { saved, pending, readError, writeError, retryRead, toggle } = useFavorite(eventId, listed)
  const label = listed
    ? t('favorites.removeItem', { title: listedTitle })
    : saved === undefined
      ? t(readError ? 'favorites.readError' : 'common.loading')
      : t(saved ? 'favorites.remove' : 'favorites.save')
  const Icon = saved ? IconHeartFilled : readError && saved === undefined ? IconAlertTriangle : IconHeart
  const error = readError ? t('favorites.readError') : writeError ? t(saved ? 'favorites.removeError' : 'favorites.saveError') : null
  return (
    <>
      <IconButton
        label={label}
        icon={
          <span aria-hidden="true">
            <Icon size={22} />
            {(pending || !listed) && (
              <span className={styles.corner}>
                {pending ? <Spinner size={14} decorative /> : <IconLock size={12} stroke={2.5} />}
              </span>
            )}
          </span>
        }
        variant={saved ? 'secondary' : variant}
        className={cx(saved && styles.saved, className)}
        aria-pressed={listed ? undefined : saved}
        isPending={pending}
        isLoading={saved === undefined && !readError}
        isDisabled={readError && saved === undefined}
        onPress={toggle}
      />
      {error && (
        <div role="alert" className={cx(styles.error, !listed && styles.detailError)}>
          <span>{error}</span>
          <Button size="sm" onPress={readError ? () => void retryRead() : toggle}>{t('common.retry')}</Button>
        </div>
      )}
    </>
  )
}
