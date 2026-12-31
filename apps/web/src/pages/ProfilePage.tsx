import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAsync } from '../hooks/useAsync'
import { useAuth } from '../lib/auth'
import { useToast } from '../lib/toast'
import { formatCount, formatDate, formatRelative } from '../lib/format'
import * as books from '../data/books-api'
import * as gamification from '../data/gamification-api'
import * as usersApi from '../data/users-api'
import * as listsApi from '../data/reading-lists-api'
import { READING_STATUS_LABELS } from '../types/books'
import type { FollowPage, FollowState } from '../types/users'
import { Avatar } from '../components/ui/Avatar'
import { Button, ButtonLink } from '../components/ui/Button'
import { Card, SectionHead, StatTile } from '../components/ui/Card'
import { StatusBadge } from '../components/ui/Chip'
import { Icon } from '../components/ui/Icon'
import { Skeleton } from '../components/ui/Skeleton'
import { Lightbox } from '../components/ui/Lightbox'
import { Tabs, TabPanel } from '../components/ui/Tabs'
import { EmptyState, ErrorState } from '../components/ui/States'
import { ReportMenu } from '../components/moderation/ReportMenu'
import { BadgeTile, ClubCard } from '../components/story/Cards'
import { StoryCard } from '../components/story/StoryCard'
import { StoryCover } from '../components/story/StoryCover'
import { ListCard, ListCardSkeleton } from '../components/lists/ListCard'
import { MAX_LISTS_PER_USER } from '../types/reading-lists'
import './pages.css'

type ProfileTab =
  | 'overview'
  | 'stories'
  | 'followers'
  | 'following'
  | 'activity'
  | 'badges'
  | 'clubs'
  | 'lists'

/** A display name, falling back to the handle for password signups. */
function nameOf(user: { displayName: string | null; username: string }): string {
  return user.displayName || user.username
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'That did not work. Try again.'
}

/**
 * One reader's profile, public or their own.
 *
 * The same component serves `/profile/:username` and `/profile`; the only
 * difference is where the handle comes from. Everything below is then decided
 * by the API's answer rather than by which route was matched — including the
 * story list, which returns the caller's own drafts to them and nobody else's
 * to anybody.
 *
 * Two sections are the *caller's own* data and so are hidden on somebody
 * else's profile: currently-reading and reading activity. Both read the
 * signed-in reader's library, which cannot be asked about another person --
 * making a reading list public is a decision about what this product discloses
 * rather than a missing endpoint, and nobody has made it.
 *
 * Clubs used to be the third. `GET /api/users/:username/clubs` answers for
 * anybody now, so the tab is public: every club in this app is open and its
 * member list already readable, so the tab saves a stranger looking rather
 * than telling them anything new.
 *
 * Badges used to be the fourth. They are public now — the badge engine landed
 * `GET /api/users/:username/badges`, which answers for anybody with the badges
 * they have earned and no more.
 */
export function ProfilePage() {
  const { username: routeUsername } = useParams()
  const { session, initialising } = useAuth()
  const { showToast } = useToast()

  /**
   * `/profile` has no handle in the path, so it borrows the session's. The
   * route is behind `RequireAuth`, so there is always one by the time this
   * renders — but not necessarily before the stored session is revalidated,
   * which is what `initialising` gates the request on.
   */
  const handle = routeUsername ?? session?.user.username ?? ''

  const profile = useAsync(
    () =>
      handle && !initialising
        ? usersApi.getProfile(handle)
        : Promise.resolve(null),
    [handle, initialising],
  )

  const data = profile.data

  /**
   * Whether this is the caller's own profile. `/profile` says so by having no
   * handle at all; `/profile/<your own handle>` — which is what clicking
   * yourself in a followers list gives — says so only once the API answers, so
   * both are folded into one flag rather than letting the two routes to the
   * same page behave differently.
   */
  const isMe = !routeUsername || data?.isMe === true

  const [viewingPicture, setViewingPicture] = useState(false)
  const [followBusy, setFollowBusy] = useState(false)
  const [unblocking, setUnblocking] = useState(false)

  /**
   * The open tab, and the follow button's state after a write — null while it
   * still reflects what the profile said. Both belong to *one* profile, so
   * they are stored with the handle they were derived from and reset during
   * render when it changes. That is the pattern `hooks/useAsync.ts` uses and
   * what React recommends over resetting in an effect; carrying them across a
   * navigation would show the previous person's follow state on this one, and
   * leave a tab open that this profile may not even have.
   *
   * `follow` is kept apart from `profile.data` rather than folded into it so
   * an optimistic flip has exactly one value to roll back to.
   */
  const [view, setView] = useState<{
    handle: string
    tab: ProfileTab
    follow: FollowState | null
  }>({ handle, tab: 'overview', follow: null })

  if (view.handle !== handle) {
    setView({ handle, tab: 'overview', follow: null })
  }

  const { tab, follow } = view

  function setTab(next: ProfileTab): void {
    setView((current) => ({ ...current, tab: next }))
  }

  function setFollow(next: FollowState | null): void {
    setView((current) => ({ ...current, follow: next }))
  }

  const following = follow?.following ?? data?.isFollowing ?? false
  const followerCount = follow?.followerCount ?? data?.followerCount ?? 0

  /**
   * The handle, once the profile has said somebody holds it. Every list below
   * waits for this rather than firing alongside the profile: a handle nobody
   * holds then costs one 404 instead of five, at the price of one round trip
   * before the Stories tab fills.
   */
  const found = data ? handle : ''

  const stories = useAsync(
    () =>
      found
        ? usersApi.listUserStories(found, { limit: 24 })
        : Promise.resolve(null),
    [found],
  )

  /**
   * The follow lists load when their tab is opened rather than with the page:
   * the counts come from the profile, so the tabs can be labelled without
   * them, and most visits never open either.
   */
  const followers = useAsync(
    () =>
      found && tab === 'followers'
        ? usersApi.listFollowers(found, { limit: 48 })
        : Promise.resolve(null),
    [found, tab === 'followers'],
  )
  const followingList = useAsync(
    () =>
      found && tab === 'following'
        ? usersApi.listFollowing(found, { limit: 48 })
        : Promise.resolve(null),
    [found, tab === 'following'],
  )

  /**
   * Badges are public: `GET /api/users/:username/badges` answers for anybody,
   * and returns only what they have *earned* -- a stranger's progress toward a
   * locked badge is theirs. So this tab is the one of the four below that is
   * not gated on the profile being the caller's own.
   */
  const badges = useAsync(
    () =>
      found
        ? gamification.getUserBadges(found)
        : Promise.resolve([]),
    [found],
  )

  /**
   * Public now, so this asks about whoever the page is showing rather than
   * about the caller.
   */
  const clubs = useAsync(
    () =>
      found
        ? usersApi.listUserClubs(found, { limit: 24 }).then((page) => page.items)
        : Promise.resolve([]),
    [found],
  )
  /**
   * Reading lists: the public ones for anybody, every one of their own for
   * the owner. Loaded with the page, since the tab shows the count; a reader
   * keeps at most fifty, so one request holds them all.
   */
  const lists = useAsync(
    () =>
      found
        ? listsApi
            .listReadingLists({ owner: found, limit: MAX_LISTS_PER_USER })
            .then((page) => page.items)
        : Promise.resolve([]),
    [found],
  )
  const reading = useAsync(
    () =>
      isMe
        ? books.getLibrary({ status: 'READING' }).then((shelf) => shelf.items)
        : Promise.resolve([]),
    [isMe],
  )
  const completed = useAsync(
    () =>
      isMe
        ? books.getLibrary({ status: 'FINISHED' }).then((shelf) => shelf.items)
        : Promise.resolve([]),
    [isMe],
  )

  async function toggleFollow() {
    if (!data || followBusy) return

    const next = !following
    const previous = follow

    // Optimistic: the button flips now and the count moves with it, because a
    // follow that waits for a round trip reads as a button that did nothing.
    setFollow({
      following: next,
      followerCount: Math.max(0, followerCount + (next ? 1 : -1)),
    })
    setFollowBusy(true)

    try {
      // The server's count replaces the guess: somebody else may have followed
      // in the meantime, and it is the one that knows.
      setFollow(
        next
          ? await usersApi.followUser(handle)
          : await usersApi.unfollowUser(handle),
      )
    } catch (cause) {
      setFollow(previous)
      showToast({ message: messageOf(cause), tone: 'error' })
    } finally {
      setFollowBusy(false)
    }
  }

  /** Blocking removes follows both ways, so the profile is read again. */
  function onBlockChanged() {
    setFollow(null)
    profile.reload()
  }

  async function onUnblock() {
    setUnblocking(true)
    try {
      await usersApi.unblockUser(handle)
      onBlockChanged()
      showToast({ message: `You unblocked @${handle}.` })
    } catch (cause) {
      showToast({ message: messageOf(cause), tone: 'error' })
    } finally {
      setUnblocking(false)
    }
  }

  async function onShare() {
    const url = window.location.href
    try {
      if (navigator.share) {
        await navigator.share({ title: data ? nameOf(data) : handle, url })
        return
      }
      await navigator.clipboard.writeText(url)
      showToast({ message: 'Link copied to your clipboard.' })
    } catch (cause) {
      // Closing the share sheet is a choice, not a failure.
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      showToast({ tone: 'error', message: 'We could not share that link.' })
    }
  }

  if (!data) {
    return (
      <>
        {profile.status === 'error' ? (
          <ErrorState
            title="We couldn't find that profile"
            message={profile.error}
            onRetry={profile.reload}
          />
        ) : (
          <Skeleton height="12rem" radius="var(--radius-lg)" />
        )}
      </>
    )
  }

  const displayName = nameOf(data)
  // Everything the endpoint returns is earned; there is no locked half here.
  const earnedBadges = badges.data ?? []
  const myClubs = clubs.data ?? []
  const earnedReading = reading.data ?? []
  /**
   * The activity feed is two shelves interleaved, so it is only whole once
   * both have answered and only honest if neither failed. Read as a pair
   * rather than per-list: half a reading history looks exactly like a complete
   * one, and nothing on the row says which shelf it came from.
   */
  const activityState =
    reading.status === 'error'
      ? reading
      : completed.status === 'error'
        ? completed
        : reading.status === 'loading' || completed.status === 'loading'
          ? null
          : undefined
  const activity = [...earnedReading, ...(completed.data ?? [])]

  const tabs = [
    { id: 'overview' as const, label: 'Overview' },
    { id: 'stories' as const, label: 'Stories', count: data.storyCount },
    { id: 'followers' as const, label: 'Followers', count: followerCount },
    { id: 'following' as const, label: 'Following', count: data.followingCount },
    { id: 'badges' as const, label: 'Badges', count: earnedBadges.length },
    // Clubs are public; the reading shelves are still the caller's own.
    { id: 'clubs' as const, label: 'Clubs', count: myClubs.length },
    { id: 'lists' as const, label: 'Lists', count: lists.data?.length ?? 0 },
    ...(isMe ? [{ id: 'activity' as const, label: 'Reading activity' }] : []),
  ]

  return (
    <>
      {/* Header --------------------------------------------------------- */}
      <header className="profile">
        <div className="profile__identity">
          {data.avatarUrl ? (
            /* A picture is worth opening at full size; a generated monogram
               is not, so only the former becomes a button. */
            <button
              type="button"
              className="profile__picture"
              onClick={() => setViewingPicture(true)}
              aria-label={`View ${isMe ? 'your' : `${displayName}'s`} profile picture`}
            >
              <Avatar user={data} size="xl" />
              <span className="profile__picture-hint" aria-hidden="true">
                <Icon name="maximize" size="1.1rem" />
              </span>
            </button>
          ) : (
            <Avatar user={data} size="xl" />
          )}
          <div className="profile__ident-text">
            <div className="profile__name-row">
              <h1>{displayName}</h1>
              {data.isAuthor ? <StatusBadge tone="brand">Author</StatusBadge> : null}
            </div>
            <p className="profile__handle">@{data.username}</p>
            <p className="profile__bio">{data.bio || 'No bio yet.'}</p>
            <p className="profile__meta">
              <span>
                <Icon name="calendar" size="0.9em" />
                Joined {formatDate(data.joinedAt)}
              </span>
              <span>
                <Icon name="medal" size="0.9em" />
                Reader level {data.readerLevel}
              </span>
              {data.isAuthor ? (
                <span>
                  <Icon name="pen" size="0.9em" />
                  Author level {data.authorLevel}
                </span>
              ) : null}
            </p>
          </div>
        </div>

        <div className="profile__actions">
          {isMe ? (
            <>
              <ButtonLink
                to="/settings?section=account"
                startIcon={<Icon name="settings" size="1em" />}
              >
                Edit profile
              </ButtonLink>
              {data.isAuthor ? (
                <ButtonLink variant="primary" to="/author" startIcon={<Icon name="pen" size="1em" />}>
                  Author studio
                </ButtonLink>
              ) : null}
            </>
          ) : (
            <>
              {data.isBlocked ? (
                <Button loading={unblocking} onClick={() => void onUnblock()}>
                  Unblock
                </Button>
              ) : (
                <Button
                  variant={following ? 'secondary' : 'primary'}
                  onClick={toggleFollow}
                  startIcon={<Icon name={following ? 'check' : 'user-plus'} size="1em" />}
                >
                  {following ? 'Following' : 'Follow'}
                </Button>
              )}
              <Button
                iconOnly
                aria-label="Share profile"
                startIcon={<Icon name="share" />}
                onClick={onShare}
              />
              <ReportMenu
                targetType="PROFILE"
                targetId={data.id}
                noun="profile"
                size="md"
                hidden={!session}
                {...(data.isBlocked
                  ? {}
                  : { block: { username: data.username, onBlocked: onBlockChanged } })}
              />
            </>
          )}
        </div>
      </header>

      {/* Stats ----------------------------------------------------------
          Every tile is a column the API really carries. The mock's reading
          aggregates — chapters read, minutes this week, total views — are
          gone rather than faked: nothing records a view or a chapter read
          yet, which is what the analytics task adds. */}
      <div className="stat-row">
        <StatTile
          label={data.isAuthor ? 'Stories' : 'Stories published'}
          value={formatCount(data.storyCount)}
          icon="book"
        />
        <StatTile label="Followers" value={formatCount(followerCount)} icon="users" />
        <StatTile
          label="Following"
          value={formatCount(data.followingCount)}
          icon="user"
        />
        <StatTile
          label="Reading streak"
          value={`${data.readingStreak} ${data.readingStreak === 1 ? 'day' : 'days'}`}
          icon="flame"
        />
      </div>

      <div className="page-tabs">
        <Tabs items={tabs} active={tab} onChange={setTab} label="Profile sections" />
      </div>

      {/* Overview ------------------------------------------------------- */}
      {tab === 'overview' ? (
        <TabPanel id="overview">
          {data.storyCount > 0 ? (
            <section className="page-section">
              <SectionHead
                title={isMe ? 'Your stories' : 'Stories'}
                subtitle={`${formatCount(data.storyCount)} on Scribe`}
                action={
                  data.storyCount > 5 ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setTab('stories')}
                      endIcon={<Icon name="arrow-right" size="0.9em" />}
                    >
                      See all
                    </Button>
                  ) : undefined
                }
              />
              <div className="story-grid">
                {stories.data?.items.slice(0, 5).map((story) => (
                  <StoryCard key={story.id} story={story} hideAuthor />
                ))}
              </div>
            </section>
          ) : null}

          {isMe ? (
            <>
              {/*
                `reading.data?.length === 0` was the whole test here, which
                reads as "the shelf is empty" and is in fact only true once the
                request has answered. A failure left `data` null, so neither
                branch matched the reader's situation and the page rendered an
                empty `<ul>`: no covers, no empty state, no error — a heading
                over nothing at all.
              */}
              <section className="page-section">
                <SectionHead title="Currently reading" to="/library" linkLabel="Library" />
                {reading.status === 'error' ? (
                  <ErrorState message={reading.error} onRetry={reading.reload} />
                ) : reading.status === 'loading' ? (
                  <ul className="mini-shelf">
                    {Array.from({ length: 4 }, (_, index) => (
                      <li key={index}>
                        <Skeleton height="6.5rem" radius="var(--radius-md)" />
                      </li>
                    ))}
                  </ul>
                ) : earnedReading.length === 0 ? (
                  <EmptyState size="sm" icon="book-open" title="Nothing in progress" />
                ) : (
                  <ul className="mini-shelf">
                    {earnedReading.slice(0, 6).map((entry) => (
                      <li key={entry.id}>
                        <Link to={`/book/${entry.book.id}`}>
                          <StoryCover story={entry.book} size="sm" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="page-section">
                <SectionHead title="Recent badges" />
                {badges.status === 'error' ? (
                  <ErrorState message={badges.error} onRetry={badges.reload} />
                ) : badges.status === 'loading' ? (
                  <div className="card-grid card-grid--tight">
                    {Array.from({ length: 4 }, (_, index) => (
                      <Skeleton key={index} height="12rem" radius="var(--radius-lg)" />
                    ))}
                  </div>
                ) : earnedBadges.length === 0 ? (
                  <EmptyState
                    size="sm"
                    icon="medal"
                    title="No badges yet"
                    description="Read, write and join in — they arrive on their own."
                  />
                ) : (
                  <div className="card-grid card-grid--tight">
                    {earnedBadges.slice(0, 4).map((entry) => (
                      <BadgeTile key={entry.badge.code} entry={entry} />
                    ))}
                  </div>
                )}
              </section>
            </>
          ) : data.storyCount === 0 ? (
            <EmptyState
              icon="user"
              title={`${displayName} is reading quietly`}
              description="Nothing published yet. Follow along and their stories will show up here."
            />
          ) : null}
        </TabPanel>
      ) : null}

      {/* Stories -------------------------------------------------------- */}
      {tab === 'stories' ? (
        <TabPanel id="stories">
          {stories.status === 'error' ? (
            <ErrorState message={stories.error} onRetry={stories.reload} />
          ) : stories.status === 'loading' ? (
            <Skeleton height="14rem" radius="var(--radius-lg)" />
          ) : stories.data?.items.length === 0 ? (
            <EmptyState
              icon="pen"
              title="No published stories"
              description={
                isMe
                  ? 'Your published stories will appear here.'
                  : `${displayName} hasn't published anything yet.`
              }
              action={
                isMe && data.isAuthor ? (
                  <ButtonLink variant="primary" to="/author/stories/new">
                    Start a story
                  </ButtonLink>
                ) : undefined
              }
            />
          ) : (
            <div className="story-grid">
              {stories.data?.items.map((story) => (
                <StoryCard key={story.id} story={story} hideAuthor />
              ))}
            </div>
          )}
        </TabPanel>
      ) : null}

      {/* Followers and following ---------------------------------------- */}
      {tab === 'followers' ? (
        <TabPanel id="followers">
          <PeopleList
            state={followers}
            emptyTitle={
              isMe ? 'No followers yet' : `Nobody follows ${displayName} yet`
            }
            emptyDescription={
              isMe
                ? 'Publish a story or join a club and readers will find you.'
                : undefined
            }
          />
        </TabPanel>
      ) : null}

      {tab === 'following' ? (
        <TabPanel id="following">
          <PeopleList
            state={followingList}
            emptyTitle={
              isMe ? 'You follow nobody yet' : `${displayName} follows nobody yet`
            }
            emptyDescription={
              isMe ? 'Follow an author and their new stories find you.' : undefined
            }
          />
        </TabPanel>
      ) : null}

      {/* The caller's own sections -------------------------------------- */}
      {/*
        Had no states at all: two shelves spread into one list, and whatever
        came out was rendered. Loading, failed and genuinely empty were one
        outcome on screen — an empty card with a border round it.
      */}
      {tab === 'activity' ? (
        <TabPanel id="activity">
          {activityState ? (
            <ErrorState message={activityState.error} onRetry={activityState.reload} />
          ) : activityState === null ? (
            <Skeleton height="14rem" radius="var(--radius-lg)" />
          ) : activity.length === 0 ? (
            <EmptyState
              icon="book-open"
              title="Nothing read yet"
              description="Shelve a book and everything you read shows up here."
              action={
                <ButtonLink variant="primary" to="/discover">
                  Find a book
                </ButtonLink>
              }
            />
          ) : (
            <Card padded={false}>
              <ul className="activity">
                {activity.map((entry) => (
                  <li key={entry.id}>
                    <span className="activity__icon">
                      <Icon
                        name={entry.status === 'FINISHED' ? 'check-circle' : 'book-open'}
                        size="1rem"
                      />
                    </span>
                    <span className="activity__body">
                      <span>
                        {READING_STATUS_LABELS[entry.status]}{' '}
                        <Link to={`/book/${entry.book.id}`}>{entry.book.title}</Link>
                      </span>
                      <span className="activity__when">
                        {formatRelative(entry.updatedAt)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </TabPanel>
      ) : null}

      {tab === 'badges' ? (
        <TabPanel id="badges">
          {badges.status === 'error' ? (
            <ErrorState message={badges.error} onRetry={badges.reload} />
          ) : badges.status === 'loading' ? (
            <div className="card-grid card-grid--tight">
              {Array.from({ length: 4 }, (_, index) => (
                <Skeleton key={index} height="12rem" radius="var(--radius-lg)" />
              ))}
            </div>
          ) : earnedBadges.length === 0 ? (
            <EmptyState
              icon="medal"
              title={isMe ? 'No badges yet' : `${displayName} has no badges yet`}
              description={
                isMe
                  ? 'Read, write and join in — these unlock as you go.'
                  : undefined
              }
              action={isMe ? <ButtonLink to="/badges">See what is on offer</ButtonLink> : undefined}
            />
          ) : (
            <>
              <div className="card-grid card-grid--tight">
                {earnedBadges.map((entry) => (
                  <BadgeTile key={entry.badge.code} entry={entry} />
                ))}
              </div>
              {isMe ? (
                <div className="page-section">
                  <ButtonLink to="/badges" variant="ghost">
                    See every badge and how close you are
                  </ButtonLink>
                </div>
              ) : null}
            </>
          )}
        </TabPanel>
      ) : null}

      {tab === 'clubs' ? (
        <TabPanel id="clubs">
          {/* Status first: an empty list, a list still loading and a list that
              failed are three different things, and this tab said "not in any
              clubs" to all three. */}
          {clubs.status === 'loading' ? (
            <div className="card-grid card-grid--wide" aria-busy="true">
              {[0, 1, 2].map((slot) => (
                <Skeleton key={slot} height="9rem" radius="var(--radius-lg)" />
              ))}
            </div>
          ) : clubs.status === 'error' ? (
            <ErrorState
              title="We couldn't load those clubs"
              message={clubs.error}
              onRetry={clubs.reload}
            />
          ) : myClubs.length === 0 ? (
            <EmptyState
              icon="users"
              title={isMe ? 'Not in any clubs' : `${displayName} isn't in any clubs`}
              action={isMe ? <ButtonLink to="/clubs">Browse clubs</ButtonLink> : undefined}
            />
          ) : (
            <div className="card-grid card-grid--wide">
              {myClubs.map((club) => (
                <ClubCard key={club.id} club={club} />
              ))}
            </div>
          )}
        </TabPanel>
      ) : null}

      {tab === 'lists' ? (
        <TabPanel id="lists">
          {lists.status === 'loading' ? (
            <div className="card-grid card-grid--wide" aria-busy="true">
              {[0, 1, 2].map((slot) => (
                <ListCardSkeleton key={slot} />
              ))}
            </div>
          ) : lists.status === 'error' ? (
            <ErrorState
              title="We couldn't load those lists"
              message={lists.error}
              onRetry={lists.reload}
            />
          ) : (lists.data ?? []).length === 0 ? (
            <EmptyState
              icon="list"
              title={isMe ? 'No reading lists yet' : `${displayName} has no public lists`}
              description={
                isMe ? 'Gather stories around a theme and share them.' : undefined
              }
              action={isMe ? <ButtonLink to="/lists?tab=mine">Start a list</ButtonLink> : undefined}
            />
          ) : (
            <div className="card-grid card-grid--wide">
              {(lists.data ?? []).map((list) => (
                <ListCard key={list.id} list={list} hideOwner />
              ))}
            </div>
          )}
        </TabPanel>
      ) : null}

      {data.avatarUrl ? (
        <Lightbox
          open={viewingPicture}
          onClose={() => setViewingPicture(false)}
          src={data.avatarUrl}
          alt={`${displayName}'s profile picture`}
        >
          {isMe ? (
            <ButtonLink
              to="/settings?section=account"
              startIcon={<Icon name="image" size="1em" />}
            >
              Change picture
            </ButtonLink>
          ) : null}
        </Lightbox>
      ) : null}
    </>
  )
}

/**
 * One side of the follow graph.
 *
 * Deliberately has no follow button of its own: the row already links to each
 * person's profile, where the button lives with the count it changes. A second
 * copy would have to keep its own optimistic state in step with that one.
 */
function PeopleList({
  state,
  emptyTitle,
  emptyDescription,
}: {
  state: ReturnType<typeof useAsync<FollowPage | null>>
  emptyTitle: string
  emptyDescription?: string
}) {
  if (state.status === 'error') {
    return <ErrorState message={state.error} onRetry={state.reload} />
  }

  if (state.status === 'loading' || !state.data) {
    return <Skeleton height="10rem" radius="var(--radius-lg)" />
  }

  if (state.data.items.length === 0) {
    return (
      <EmptyState icon="users" title={emptyTitle} description={emptyDescription} />
    )
  }

  return (
    <ul className="people-list">
      {state.data.items.map((entry) => (
        <li key={entry.user.id}>
          <Link to={`/profile/${entry.user.username}`} className="people-list__row">
            <Avatar user={entry.user} size="md" />
            <span className="people-list__text">
              <strong>{nameOf(entry.user)}</strong>
              <span>@{entry.user.username}</span>
            </span>
            {entry.isFollowing ? (
              <StatusBadge tone="neutral">Following</StatusBadge>
            ) : null}
          </Link>
        </li>
      ))}
    </ul>
  )
}
