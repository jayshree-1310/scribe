import { useEffect, useRef, useState, Suspense } from 'react'
import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { useAuth } from '../../lib/auth'
import { Spinner } from '../ui/Spinner'
import { useTour } from '../../lib/tour'
import { usePageTransition } from '../../hooks/usePageTransition'
import { Icon } from '../ui/Icon'
import { ScribbleWidget } from '../ai/ScribbleWidget'
import { MobileNav } from './MobileNav'
import { Sidebar } from './Sidebar'
import { TopBar } from './TopBar'
import { VerifyEmailBanner } from './VerifyEmailBanner'
import { OfflineBanner } from '../offline/OfflineBanner'
import { SeasonDecorProvider, SeasonSlot } from '../seasons/SeasonDecor'
import { SeasonNotice } from '../seasons/SeasonNotice'
import { ADMIN_NAV, AUTHOR_NAV, READER_NAV } from './nav-config'
import './layout.css'

interface AppShellProps {
  children: ReactNode
  /** Chooses the reader navigation or the author studio navigation. */
  variant?: 'reader' | 'author'
  /** Constrains content for text-heavy pages. */
  width?: 'default' | 'narrow'
}

export function AppShell({ children, variant = 'reader', width = 'default' }: AppShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const { session } = useAuth()
  const { registerReveal } = useTour()
  const mainRef = useRef<HTMLElement>(null)
  usePageTransition(mainRef)

  const base = variant === 'author' ? AUTHOR_NAV : READER_NAV
  // The one section that depends on who is looking. See `ADMIN_NAV`.
  const sections = session?.user.isAdmin
    ? [...base, ADMIN_NAV]
    : base

  // The product tour slides the drawer open on a tablet, where there is no
  // sidebar and no tab bar, to point at the link it is talking about.
  useEffect(() => registerReveal('drawer', setDrawerOpen), [registerReveal])

  // Esc closes the drawer; route changes close it via each link's onClick.
  useEffect(() => {
    if (!drawerOpen) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setDrawerOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [drawerOpen])

  const modeSwitch =
    variant === 'author' ? (
      <Link className="mode-switch" to="/home">
        <Icon name="book-open" size="1.05rem" />
        <span>
          <strong>Reading</strong>
          Back to your feed
        </span>
      </Link>
    ) : session && !session.user.isAuthor ? null : (
      <Link className="mode-switch" to="/author">
        <Icon name="pen" size="1.05rem" />
        <span>
          <strong>Author studio</strong>
          {session ? 'Manage your stories' : 'Start publishing'}
        </span>
      </Link>
    )

  return (
    // A festival season's decorations, if one is on: the app's frame is
    // where they belong. See `components/seasons/`.
    <SeasonDecorProvider>
      <div className={cn('shell', drawerOpen && 'has-drawer-open')}>
        {/* Behind everything: shows between the cards, never over them. */}
        <SeasonSlot name="Backdrop" />

        <a className="shell__skip" href="#main">
          Skip to content
        </a>

        <aside className="shell__sidebar">
          <Sidebar sections={sections} footer={modeSwitch} />
        </aside>

        {/* Drawer: same navigation for tablet and phone. */}
        <div
          className="shell__scrim"
          role="presentation"
          onClick={() => setDrawerOpen(false)}
        />
        <aside
          className="shell__drawer"
          aria-label="Navigation"
          data-tour-drawer=""
          aria-hidden={!drawerOpen}
          inert={drawerOpen ? undefined : true}
        >
          <Sidebar
            sections={sections}
            footer={modeSwitch}
            onNavigate={() => setDrawerOpen(false)}
          />
        </aside>

        <div className="shell__main">
          <TopBar onOpenNav={() => setDrawerOpen(true)} />
          <OfflineBanner />
          <VerifyEmailBanner />
          <SeasonNotice />
          {/* Deliberately not keyed on the path. This element persists across
              navigations — see `ShellLayout` — so CSS `page-in` runs on first
              load only; `usePageTransition` replays it on each new page
              without remounting anything. */}
          <main
            ref={mainRef}
            className={cn('shell__content', `shell__content--${width}`)}
            id="main"
            data-tour="app"
          >
            {/* Inside `<main>`, so a page loaded on demand (see `App.tsx`) keeps
                the sidebar and top bar on screen while it arrives. */}
            <Suspense
              fallback={
                <div className="shell__loading">
                  <Spinner label="Loading" />
                </div>
              }
            >
              {children}
            </Suspense>
          </main>
        </div>

        <MobileNav sections={sections} onOpenMore={() => setDrawerOpen(true)} />

        {/* Signed in only: `/api/ai/scribble` is behind `requireUser`, so the
            launcher would only ever produce a 401 for a signed-out reader.
            Mounted on the shell rather than per page so the conversation
            survives navigation, which it does now that the shell itself is a
            layout route rather than something each page renders. */}
        {session ? <ScribbleWidget /> : null}
      </div>
    </SeasonDecorProvider>
  )
}
