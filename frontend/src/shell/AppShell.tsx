import { IconArrowLeft, IconHeart, IconHeartFilled, IconSearch, IconX } from '@tabler/icons-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { TooltipTrigger } from 'react-aria-components'
import { Link, Outlet, useLocation, useMatch } from 'react-router'
import { LinkButton } from '../components/Button'
import { IconButton } from '../components/IconButton'
import { Tooltip } from '../components/Tooltip'
import { FAMILY_PATH } from '../contexts/CurrentChildContext'
import { useI18n } from '../i18n'
import { MemoriesAnnouncer } from '../memories/MemoriesAnnouncer'
import { MemoriesButton } from '../memories/MemoriesButton'
import { MemoriesProvider } from '../memories/MemoriesContext'
import { PushInvite } from '../push/PushInvite'
import { FilterPanelProvider } from '../search/FilterPanelContext'
import { FilterToggleButton } from '../search/FilterToggleButton'
import { SearchBar } from '../search/SearchBar'
import { useIsMobile, useMediaQuery } from '../utils/useMediaQuery'
import styles from './AppShell.module.css'
import { ChildSwitcher } from './ChildSwitcher'
import { LanguageMenu } from './LanguageMenu'
import { Logo } from './Logo'
import { ThemeMenu } from './ThemeMenu'
import { UserMenu } from './UserMenu'

/**
 * Signed-in app frame: sticky translucent header (brand, child switcher, search + filters on
 * timeline routes, memories, favorites, theme, language, account) and the routed page. Mobile: compact
 * header, search expands from an icon, theme/language move into the account panel. Today's
 * memories are told once a day on the timelines (see MemoriesAnnouncer), and the installed app
 * offers once to notify them (PushInvite).
 */
export function AppShell() {
  const { t } = useI18n()
  const isMobile = useIsMobile()
  const compactBrand = useMediaQuery('(max-width: 899px)')
  const location = useLocation()
  const onTimeline = location.pathname.startsWith('/c/') || location.pathname === FAMILY_PATH || location.pathname.startsWith(`${FAMILY_PATH}/`)
  const onFavorites = useMatch('/favorites/*') !== null
  const [searchOpen, setSearchOpen] = useState(false)
  const searchRef = useRef<HTMLDivElement>(null)
  const searchButtonRef = useRef<HTMLButtonElement>(null)
  const mobileSearch = isMobile && onTimeline && searchOpen

  useEffect(() => {
    if (!mobileSearch) return
    const container = searchRef.current
    container?.querySelector('input')?.focus()
    // Esc on an empty field closes the expanded search (the field clears itself first).
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !container?.contains(document.activeElement)) return
      const input = container.querySelector('input')
      if (!input?.value) {
        setSearchOpen(false)
        searchButtonRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [mobileSearch])

  function closeSearch() {
    setSearchOpen(false)
    window.requestAnimationFrame(() => searchButtonRef.current?.focus())
  }

  return (
    <FilterPanelProvider>
      <MemoriesProvider>
        <div className={styles.shell}>
          <a href="#main" className={styles.skip}>
            {t('shell.skipToContent')}
          </a>
          <header className={styles.header}>
            <div className={styles.bar}>
              <div className={styles.start}>
                <Link to="/" className={styles.brand} aria-label={t('shell.home')}>
                  <Logo size={isMobile ? 30 : 34} withName={!compactBrand} />
                </Link>
                {onFavorites ? (
                  <LinkButton href="/" icon={IconArrowLeft} size="sm">{t('shell.userMenu.timeline')}</LinkButton>
                ) : (
                  <ChildSwitcher compact={compactBrand} />
                )}
              </div>
              {onTimeline && !isMobile && (
                <div className={styles.center}>
                  <SearchBar />
                </div>
              )}
              <div className={styles.end}>
                {(onTimeline || onFavorites) && (
                  <>
                    <MemoriesButton />
                    <TooltipTrigger delay={600} closeDelay={80}>
                      <LinkButton
                        href="/favorites"
                        aria-label={t('favorites.title')}
                        aria-current={onFavorites ? 'page' : undefined}
                        icon={onFavorites ? IconHeartFilled : IconHeart}
                        variant="ghost"
                        className={styles.favorites}
                      />
                      <Tooltip placement="bottom">{t('favorites.title')}</Tooltip>
                    </TooltipTrigger>
                  </>
                )}
                {onTimeline && isMobile && (
                  <IconButton
                    ref={searchButtonRef}
                    label={t('shell.search.open')}
                    icon={IconSearch}
                    aria-expanded={searchOpen}
                    onPress={() => setSearchOpen(true)}
                  />
                )}
                {onTimeline && <FilterToggleButton />}
                {!isMobile && (
                  <>
                    <ThemeMenu />
                    <LanguageMenu />
                  </>
                )}
                <UserMenu showPreferences={isMobile} />
              </div>
            </div>
            <AnimatePresence>
              {mobileSearch && (
                <motion.div
                  ref={searchRef}
                  className={styles.mobileSearch}
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                >
                  <div className={styles.mobileSearchField}>
                    <SearchBar />
                  </div>
                  <IconButton label={t('shell.search.close')} icon={IconX} onPress={closeSearch} tooltip={false} />
                </motion.div>
              )}
            </AnimatePresence>
          </header>
          <main id="main" className={styles.main} tabIndex={-1}>
            <Outlet />
          </main>
          {onTimeline && <MemoriesAnnouncer />}
          {onTimeline && <PushInvite />}
        </div>
      </MemoriesProvider>
    </FilterPanelProvider>
  )
}
