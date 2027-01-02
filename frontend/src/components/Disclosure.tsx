import { IconChevronDown } from '@tabler/icons-react'
import type { ReactNode } from 'react'
import { Button as AriaButton, Disclosure as AriaDisclosure, DisclosurePanel } from 'react-aria-components'
import styles from './Disclosure.module.css'
import { cx } from './utils'

export interface DisclosureProps {
  title: ReactNode
  /** What it holds, in one line next to the title while it is folded. */
  summary?: ReactNode
  /** `row`: a section of a form, between two lines · `inline`: small print, such as help. Default `row`. */
  variant?: 'row' | 'inline'
  isExpanded?: boolean
  defaultExpanded?: boolean
  onExpandedChange?: (isExpanded: boolean) => void
  className?: string
  children: ReactNode
}

/** Content folded behind a button (react-aria Disclosure); uncontrolled unless `isExpanded` is given. */
export function Disclosure({ title, summary, variant = 'row', className, children, ...props }: DisclosureProps) {
  return (
    <AriaDisclosure {...props} className={cx(styles.disclosure, styles[variant], className)}>
      {({ isExpanded }) => (
        <>
          <AriaButton slot="trigger" className={styles.trigger}>
            <span className={styles.title}>{title}</span>{' '}
            {summary && !isExpanded && <span className={styles.summary}>{summary}</span>}
            <IconChevronDown size={variant === 'row' ? 20 : 16} stroke={2.2} aria-hidden="true" className={styles.chevron} />
          </AriaButton>
          <DisclosurePanel className={styles.panel}>{children}</DisclosurePanel>
        </>
      )}
    </AriaDisclosure>
  )
}
