import { IconAlertTriangle, IconCheck, IconHeart, IconLock, IconSparkles } from '@tabler/icons-react'
import { useEffect, useState } from 'react'
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components'
import { Link, Outlet, useLocation, useMatch, useSearchParams } from 'react-router'
import { useChildren } from '../api/queries'
import type { ChildOut, EventSummaryOut } from '../api/schema.gen'
import { Avatar } from '../components/Avatar'
import { Button, LinkButton } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { Pagination } from '../components/Pagination'
import { Select } from '../components/Select'
import { LoadingState } from '../components/Spinner'
import { useErrorMessage, useI18n } from '../i18n'
import { TimelineBackground } from '../timeline/TimelineBackground'
import { useDocumentTitle } from '../utils/useDocumentTitle'
import { FavoriteButton } from './FavoriteButton'
import { useFavorites, type FavoriteSort } from './favoritesApi'
import styles from './FavoritesPage.module.css'

function listParams(childId: number | null, sort: FavoriteSort, page = 1) {
  const params = new URLSearchParams()
  if (childId !== null) params.set('child', String(childId))
  if (sort !== 'saved') params.set('sort', sort)
  if (page > 1) params.set('page', String(page))
  return params
}

function FavoriteCard({ item, people }: { item: EventSummaryOut; people: ChildOut[] }) {
  const { formatDate, locale } = useI18n()
  const { search } = useLocation()
  const [failed, setFailed] = useState<string | null>(null)
  const photo = item.cover?.thumb_url
  return (
    <li className={styles.card}>
      <Link className={styles.open} to={`e/${item.id}${search}`}>
        <div className={styles.cover} aria-hidden="true">
          {photo && photo !== failed ? (
            <img src={photo} loading="lazy" decoding="async" alt="" onError={() => setFailed(photo)} />
          ) : (
            <IconSparkles size={64} stroke={1.5} />
          )}
        </div>
        <div className={styles.caption}>
          <h2>{item.title}</h2>
          <p>{new Intl.ListFormat(locale).format(people.map((person) => person.name))}</p>
          <time dateTime={item.date}>{formatDate(item.date, 'medium')}</time>
        </div>
      </Link>
      <FavoriteButton eventId={item.id} listedTitle={item.title} className={styles.remove} />
    </li>
  )
}

export function FavoritesPage() {
  const { t, formatNumber } = useI18n()
  const errorMessage = useErrorMessage()
  const [params, setParams] = useSearchParams()
  const detailOpen = useMatch('/favorites/e/:eventId') !== null
  const children = useChildren()
  const family = children.data ?? []
  const selected = family.find((child) => String(child.id) === params.get('child'))
  const childId = selected?.id ?? null
  const sort = params.get('sort') === 'date' ? 'date' : 'saved'
  const requested = Number(params.get('page'))
  const page = Number.isInteger(requested) && requested > 0 && requested <= 100_000 ? requested : 1
  const favorites = useFavorites({ childId, sort, page }, children.isSuccess && !detailOpen)
  const failure = children.isError ? children : favorites.isError ? favorites : null
  const data = failure ? undefined : favorites.data
  const pages = data && Math.max(1, Math.ceil(data.total / data.page_size))
  useDocumentTitle(t('favorites.title'))

  // Removing the last card or returning from the trash can make the requested page disappear.
  useEffect(() => {
    if (!detailOpen && pages !== undefined && page > pages) {
      setParams(listParams(childId, sort, pages), { replace: true })
    }
  }, [detailOpen, page, pages, childId, sort, setParams])

  function goToPage(next: number) {
    setParams(listParams(childId, sort, next))
    window.scrollTo({ top: 0 })
  }

  let content
  if (failure) {
    content = (
      <EmptyState
        tone="error"
        icon={IconAlertTriangle}
        title={t('favorites.loadError')}
        description={errorMessage(failure.error)}
        actions={<Button onPress={() => void failure.refetch()}>{t('common.retry')}</Button>}
      />
    )
  } else if (!data || !pages || page > pages) {
    content = <LoadingState fill message={t('common.loading')} />
  } else if (data.total === 0) {
    content = selected ? (
      <EmptyState
        icon={IconHeart}
        title={t('favorites.noMatches', { name: selected.name })}
        actions={<Button onPress={() => setParams(listParams(null, sort), { replace: true })}>{t('favorites.showAll')}</Button>}
      />
    ) : (
      <EmptyState
        icon={IconHeart}
        title={t('favorites.empty')}
        description={t('favorites.hint')}
        actions={<LinkButton href="/" variant="primary">{t('shell.childNotFound.action')}</LinkButton>}
      />
    )
  } else {
    content = (
      <>
        <ul role="list" aria-label={t('favorites.title')} className={styles.grid}>
          {data.items.map((item) => (
            <FavoriteCard key={item.id} item={item} people={family.filter((child) => item.child_ids.includes(child.id))} />
          ))}
        </ul>
        <Pagination label={t('favorites.pagination')} page={page} pages={pages} onPage={goToPage} />
      </>
    )
  }

  return (
    <>
      <TimelineBackground />
      <div className={styles.page}>
        <div className={styles.heading}>
          <h1>{t('favorites.title')}</h1>
          <span className={styles.privacy}><IconLock size={18} aria-hidden="true" />{t('favorites.privacy')}</span>
        </div>
        <div className={styles.controls}>
          <ToggleButtonGroup
            aria-label={t('favorites.filter')}
            className={styles.filters}
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[childId ?? 'all']}
            onSelectionChange={(keys) => {
              const [next] = keys
              setParams(listParams(typeof next === 'number' ? next : null, sort), { replace: true })
            }}
          >
            {[null, ...family].map((child) => {
              const id = child?.id ?? 'all'
              const active = (child?.id ?? null) === childId
              return (
                <ToggleButton key={id} id={id} className={styles.filter}>
                  {active && <IconCheck size={18} aria-hidden="true" />}
                  {child && <Avatar name={child.name} image={child.avatar} size={28} decorative />}
                  <span>{child?.name ?? t('timeline.family.name')}</span>
                  {active && data && <span aria-hidden="true">· {formatNumber(data.total)}</span>}
                </ToggleButton>
              )
            })}
          </ToggleButtonGroup>
          <span role="status" className="visually-hidden">{data && t('favorites.count', { count: data.total })}</span>
          <Select<FavoriteSort>
            className={styles.sort}
            aria-label={t('favorites.sort')}
            value={sort}
            onChange={(value) => setParams(listParams(childId, value), { replace: true })}
            options={[
              { value: 'saved', label: t('favorites.savedFirst') },
              { value: 'date', label: t('favorites.dateFirst') },
            ]}
          />
        </div>
        {content}
      </div>
      <Outlet />
    </>
  )
}
