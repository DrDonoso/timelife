import {
  IconArrowLeft,
  IconBook,
  IconCalendarEvent,
  IconCategory,
  IconDatabaseExport,
  IconMenu2,
  IconMoodKid,
  IconMovie,
  IconPalette,
  IconTrash,
  IconUsers,
  type TablerIcon,
} from '@tabler/icons-react'
import { motion } from 'motion/react'
import { Suspense, useState } from 'react'
import { TooltipTrigger } from 'react-aria-components'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { Button } from '../components/Button'
import { Drawer } from '../components/Drawer'
import { IconButton } from '../components/IconButton'
import { LoadingState } from '../components/Spinner'
import { Tooltip } from '../components/Tooltip'
import { cx, renderIcon } from '../components/utils'
import { useI18n } from '../i18n'
import { LanguageMenu } from '../shell/LanguageMenu'
import { Logo } from '../shell/Logo'
import { ThemeMenu } from '../shell/ThemeMenu'
import { UserMenu } from '../shell/UserMenu'
import { useIsMobile } from '../utils/useMediaQuery'
import { useWhatsNewMenu } from '../whatsNew/WhatsNewLayout'
import styles from './AdminLayout.module.css'
import { useAdminVersion } from './useAdminVersion'

type NavKey = 'events' | 'yearbook' | 'yearVideo' | 'categories' | 'children' | 'appearance' | 'users' | 'trash' | 'backup'

const NAV: ReadonlyArray<{ key: NavKey; to: string; icon: TablerIcon }> = [
  { key: 'events', to: '/admin/events', icon: IconCalendarEvent },
  { key: 'yearbook', to: '/admin/yearbook', icon: IconBook },
  { key: 'yearVideo', to: '/admin/year-video', icon: IconMovie },
  { key: 'categories', to: '/admin/categories', icon: IconCategory },
  { key: 'children', to: '/admin/children', icon: IconMoodKid },
  { key: 'appearance', to: '/admin/appearance', icon: IconPalette },
  { key: 'users', to: '/admin/users', icon: IconUsers },
  { key: 'trash', to: '/admin/trash', icon: IconTrash },
  { key: 'backup', to: '/admin/backup', icon: IconDatabaseExport },
]

type AdminVersion = ReturnType<typeof useAdminVersion>

function SidebarContent({ version, inDrawer = false }: { version: AdminVersion; inDrawer?: boolean }) {
  const { t } = useI18n()
  const whatsNew = useWhatsNewMenu()
  const hint = `${version.description} · ${t('admin.viewWhatsNew')}`
  return (
    <div className={styles.sidebarInner}>
      {!inDrawer && (
        <Link to="/admin" className={styles.brand} aria-label={t('admin.home')}>
          <Logo size={34} withName />
        </Link>
      )}
      <p className={styles.sectionLabel} aria-hidden="true">
        {t('admin.title')}
      </p>
      <nav className={styles.nav} aria-label={t('admin.nav.label')}>
        <ul role="list" className={styles.navList}>
          {NAV.map((item) => (
            <li key={item.key}>
              <NavLink to={item.to} className={styles.navLink}>
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <motion.span
                        layoutId={inDrawer ? 'admin-nav-active-drawer' : 'admin-nav-active'}
                        className={styles.activeBg}
                        transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                      />
                    )}
                    <span className={styles.navIcon}>{renderIcon(item.icon, 20)}</span>
                    <span className={styles.navText}>{t(`admin.nav.${item.key}`)}</span>
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className={styles.sidebarFooter}>
        <Link to="/" className={styles.back}>
          <IconArrowLeft size={18} aria-hidden="true" />
          {t('admin.backToTimeline')}
        </Link>
        {whatsNew && (
          <TooltipTrigger delay={600} closeDelay={80}>
            <Button
              variant="ghost"
              size="sm"
              fullWidth
              className={styles.version}
              data-status={version.status}
              aria-label={`${version.label} · ${hint}`}
              aria-haspopup="dialog"
              onPress={whatsNew.openAll}
            >
              {version.label}
            </Button>
            <Tooltip placement="top">{hint}</Tooltip>
          </TooltipTrigger>
        )}
      </div>
    </div>
  )
}

/** Keyed by the page: dismissing What's new returns to the menu, following a note's link leaves it. */
function MobileMenu({ version }: { version: AdminVersion }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <>
      <IconButton label={t('admin.openMenu')} icon={IconMenu2} aria-expanded={open} onPress={() => setOpen(true)} />
      <Drawer isOpen={open} onOpenChange={setOpen} side="left" title={<Logo size={30} withName />} aria-label={t('admin.title')}>
        <SidebarContent version={version} inDrawer />
      </Drawer>
    </>
  )
}

/** Admin frame: sidebar (desktop) or top bar + drawer (mobile), account controls, lazy pages. */
export function AdminLayout() {
  const { t } = useI18n()
  const isMobile = useIsMobile()
  const version = useAdminVersion()
  const location = useLocation()

  return (
    <div className={styles.layout}>
      <a href="#admin-main" className={styles.skip}>
        {t('shell.skipToContent')}
      </a>
      {!isMobile && (
        <aside className={styles.sidebar}>
          <SidebarContent version={version} />
        </aside>
      )}
      <div className={styles.content}>
        <header className={cx(styles.topbar, isMobile && styles.topbarMobile)}>
          {isMobile && (
            <>
              <MobileMenu key={location.key} version={version} />
              <Link to="/admin" className={styles.mobileBrand} aria-label={t('admin.title')}>
                <Logo size={28} />
                <span className={styles.mobileTitle}>{t('admin.title')}</span>
              </Link>
            </>
          )}
          <div className={styles.topbarEnd}>
            {!isMobile && (
              <>
                <ThemeMenu />
                <LanguageMenu />
              </>
            )}
            <UserMenu context="admin" showPreferences={isMobile} />
          </div>
        </header>
        <main id="admin-main" className={styles.main} tabIndex={-1}>
          <div className={styles.container}>
            <Suspense fallback={<LoadingState fill />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  )
}
