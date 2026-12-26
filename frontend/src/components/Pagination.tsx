import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react'
import { useI18n } from '../i18n'
import { Button } from './Button'
import styles from './Pagination.module.css'

export interface PaginationProps {
  label: string
  page: number
  pages: number
  onPage: (page: number) => void
}

export function Pagination({ label, page, pages, onPage }: PaginationProps) {
  const { t } = useI18n()
  if (pages <= 1) return null
  return (
    <nav className={styles.pagination} aria-label={label}>
      <Button size="sm" icon={IconChevronLeft} isDisabled={page <= 1} onPress={() => onPage(page - 1)}>
        {t('components.pagination.previous')}
      </Button>
      <span className={styles.pageInfo} aria-current="page">
        {t('components.pagination.page', { page, pages })}
      </span>
      <Button size="sm" iconEnd={IconChevronRight} isDisabled={page >= pages} onPress={() => onPage(page + 1)}>
        {t('components.pagination.next')}
      </Button>
    </nav>
  )
}
