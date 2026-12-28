import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { useTheme } from '../../lib/theme'
import { wipeOriginOf } from '../../lib/motion'
import { useTour } from '../../lib/tour'
import { getDesktop } from '../../lib/desktop'
import { SUPPORT_EMAIL } from '../../lib/support'
import { useToast } from '../../lib/toast'
import { cn } from '../../lib/cn'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { DropdownMenu, MenuItem, MenuSeparator } from '../ui/DropdownMenu'
import { Icon } from '../ui/Icon'
import { SeasonMark, SeasonSlot } from '../seasons/SeasonDecor'
import { Logo } from './Logo'
import { NotificationBell } from './NotificationBell'
import { Tooltip } from '../ui/Tooltip'

interface TopBarProps {
  /** Opens the nav drawer on tablet and mobile. */
  onOpenNav: () => void
  title?: string
}

export function TopBar({ onOpenNav, title }: TopBarProps) {
  const { session, signOut } = useAuth()
  const { resolved, toggle } = useTheme()
  const { startTour } = useTour()
  const navigate = useNavigate()
  const { showToast } = useToast()
  const [query, setQuery] = useState('')

  // The desktop shell only opens web links, so there the address is copied.
  function contactSupport() {
    if (!getDesktop()) {
      window.location.href = `mailto:${SUPPORT_EMAIL}`
      return
    }
    void navigator.clipboard.writeText(SUPPORT_EMAIL).then(
      () => showToast({ message: `Copied ${SUPPORT_EMAIL}` }),
      () => showToast({ message: `Write to us at ${SUPPORT_EMAIL}`, tone: 'error' }),
    )
  }
  /**
   * Phones only: the search box folds into an icon so the bar has room for
   * the logo and the buttons, and opens across the whole bar when tapped.
   * From 48rem up the box is always there and this stays false.
   */
  const [searchOpen, setSearchOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const searchToggleRef = useRef<HTMLButtonElement>(null)

  const user = session?.user

  function onSearch(event: React.FormEvent) {
    event.preventDefault()
    const term = query.trim()
    navigate(term ? `/discover?q=${encodeURIComponent(term)}` : '/discover')
    if (searchOpen) {
      setSearchOpen(false)
      inputRef.current?.blur()
    }
  }

  function openSearch() {
    // Flushed so the box is visible before `focus()`, inside the same tap:
    // iOS only raises the keyboard for a focus the gesture itself made.
    flushSync(() => setSearchOpen(true))
    inputRef.current?.focus()
  }

  function closeSearch() {
    setSearchOpen(false)
    searchToggleRef.current?.focus()
  }

  return (
    <header className="topbar">
      <Button
        className="topbar__nav-toggle"
        variant="ghost"
        iconOnly
        aria-label="Open navigation"
        onClick={onOpenNav}
        startIcon={<Icon name="menu" size="1.25rem" />}
      />

      {/* The sidebar carries the full lockup from 64rem up; below that the
          header would otherwise show no branding at all. */}
      <Logo
        to="/home"
        size="sm"
        markOnly
        className="topbar__brand"
        adornment={<SeasonMark />}
      />

      {title ? <h1 className="topbar__title">{title}</h1> : null}

      <form
        id="topbar-search"
        className={cn('topbar__search', searchOpen && 'is-open')}
        role="search"
        onSubmit={onSearch}
        data-tour="search"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && searchOpen) {
            event.preventDefault()
            closeSearch()
          }
        }}
        onBlur={(event) => {
          // Tapping away from an empty box folds it back up; one with words
          // in it stays open, so they are not lost to a stray tap.
          if (!searchOpen || query.trim()) return
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
          setSearchOpen(false)
        }}
      >
        <label className="visually-hidden" htmlFor="global-search">
          Search stories, authors and clubs
        </label>
        <Icon name="search" size="1.05rem" />
        <input
          id="global-search"
          type="search"
          placeholder="Search stories, authors, clubs…"
          value={query}
          ref={inputRef}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          type="button"
          className="topbar__search-close"
          aria-label="Close search"
          onClick={closeSearch}
        >
          <Icon name="close" size="1.05rem" />
        </button>
      </form>

      <div className="topbar__actions">
        <Button
          ref={searchToggleRef}
          className="topbar__search-toggle"
          variant="ghost"
          iconOnly
          aria-label="Search"
          aria-expanded={searchOpen}
          aria-controls="topbar-search"
          data-tour="search"
          onClick={openSearch}
          startIcon={<Icon name="search" size="1.15rem" />}
        />
        <Tooltip
          placement="bottom"
          label={resolved === 'dark' ? 'Switch to light' : 'Switch to dark'}
        >
          <Button
            variant="ghost"
            iconOnly
            aria-label={resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            onClick={(event) => toggle(wipeOriginOf(event.currentTarget))}
            startIcon={<Icon name={resolved === 'dark' ? 'sun' : 'moon'} size="1.15rem" />}
          />
        </Tooltip>

        <NotificationBell />

        {user ? (
          <DropdownMenu
            label="Account"
            trigger={(props) => (
              <button {...props} type="button" className="topbar__avatar-btn" data-tour="profile">
                <Avatar user={user} size="sm" />
                <span className="visually-hidden">Open account menu</span>
              </button>
            )}
          >
            <div className="dropdown__header">
              <p className="dropdown__name">{user.displayName || user.username}</p>
              <p className="dropdown__handle">@{user.username}</p>
            </div>
            <MenuSeparator />
            <MenuItem
              icon={<Icon name="user" size="1rem" />}
              onSelect={() => navigate(`/profile/${user.username}`)}
            >
              Profile
            </MenuItem>
            <MenuItem
              icon={<Icon name="pen" size="1rem" />}
              onSelect={() => navigate('/author')}
            >
              Author studio
            </MenuItem>
            <MenuItem
              icon={<Icon name="settings" size="1rem" />}
              onSelect={() => navigate('/settings')}
            >
              Settings
            </MenuItem>
            <MenuItem icon={<Icon name="compass" size="1rem" />} onSelect={startTour}>
              Take a tour
            </MenuItem>
            {/* Not a setting, so it lives here; pointless inside the app itself. */}
            {getDesktop() ? null : (
              <MenuItem
                icon={<Icon name="download" size="1rem" />}
                onSelect={() => navigate('/download')}
              >
                Get the app
              </MenuItem>
            )}
            <MenuItem icon={<Icon name="comment" size="1rem" />} onSelect={contactSupport}>
              Contact support
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon={<Icon name="logout" size="1rem" />}
              tone="danger"
              onSelect={() => {
                signOut()
                navigate('/')
              }}
            >
              Sign out
            </MenuItem>
          </DropdownMenu>
        ) : (
          <Link className="btn btn--primary btn--sm" to="/login">
            Sign in
          </Link>
        )}
      </div>

      <SeasonSlot name="TopBar" />
    </header>
  )
}
