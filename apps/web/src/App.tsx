import { lazy } from 'react'
import {
  Navigate,
  Outlet,
  Route,
  RouterProvider,
  ScrollRestoration,
  createBrowserRouter,
  createRoutesFromElements,
} from 'react-router-dom'
import { AuthProvider } from './components/providers/AuthProvider'
import { NotificationsProvider } from './components/providers/NotificationsProvider'
import { ReaderPrefsProvider } from './components/providers/ReaderPrefsProvider'
import { ThemeProvider } from './components/providers/ThemeProvider'
import { TourProvider } from './components/providers/TourProvider'
import { ToastProvider } from './components/ui/ToastProvider'
import { OfflineSync } from './components/offline/OfflineSync'
import { RequireAuth } from './components/RequireAuth'
import { RequireAuthor } from './components/RequireAuthor'
import { ReaderShellLayout, ShellLayout } from './components/layout/ShellLayout'

import { LandingPage } from './pages/LandingPage'
import { LoginPage } from './pages/LoginPage'
import { RegisterPage } from './pages/RegisterPage'
import { ForgotPasswordPage } from './pages/ForgotPasswordPage'
import { ResetPasswordPage } from './pages/ResetPasswordPage'
import { DownloadPage } from './pages/DownloadPage'
import { DesktopSignInPage } from './pages/DesktopSignInPage'
import { VerifyEmailPage } from './pages/VerifyEmailPage'
import { OnboardingPage } from './pages/OnboardingPage'
import { ForWritersPage } from './pages/ForWritersPage'
import { PrivacyPage, TermsPage } from './pages/LegalPage'
import { HomePage } from './pages/HomePage'
import { DiscoverPage } from './pages/DiscoverPage'
import { BookDetailPage } from './pages/BookDetailPage'
import { ShareRedirect } from './pages/ShareRedirect'
import { StoryDetailPage } from './pages/StoryDetailPage'
import { ReaderPage } from './pages/ReaderPage'
import { MyLibraryPage } from './pages/MyLibraryPage'
import { ClubsPage } from './pages/ClubsPage'
import { ClubDetailPage } from './pages/ClubDetailPage'
import { ChallengesPage } from './pages/ChallengesPage'
import { ChallengeDetailPage } from './pages/ChallengeDetailPage'
import { BadgesPage } from './pages/BadgesPage'
import { NotificationsPage } from './pages/NotificationsPage'
import { ChannelsPage } from './pages/ChannelsPage'
import { ChannelDetailPage } from './pages/ChannelDetailPage'
import { ReadingListsPage } from './pages/ReadingListsPage'
import { ReadingListPage } from './pages/ReadingListPage'
import { ProfilePage } from './pages/ProfilePage'
import { BetaInvitePage } from './pages/BetaInvitePage'
import { SettingsPage } from './pages/SettingsPage'
import { NotFoundPage } from './pages/NotFoundPage'

/**
 * Pages most readers never open -- the author studio, the admin pages, the AI
 * workbench -- load on first visit instead of riding in the main bundle every
 * reader downloads. Each shell renders them inside a `Suspense` boundary
 * (`AppShell`), so the frame stays put while one arrives.
 */
const ModerationQueuePage = lazy(() => import('./pages/ModerationQueuePage').then((m) => ({ default: m.ModerationQueuePage })))
const AiSpendPage = lazy(() => import('./pages/AiSpendPage').then((m) => ({ default: m.AiSpendPage })))
const AiLabPage = lazy(() => import('./pages/AiLabPage').then((m) => ({ default: m.AiLabPage })))
const AuthorDashboardPage = lazy(() => import('./pages/author/AuthorDashboardPage').then((m) => ({ default: m.AuthorDashboardPage })))
const AuthorStoriesPage = lazy(() => import('./pages/author/AuthorStoriesPage').then((m) => ({ default: m.AuthorStoriesPage })))
const IdeaStudioPage = lazy(() => import('./pages/author/IdeaStudioPage').then((m) => ({ default: m.IdeaStudioPage })))
const AuthorAnalyticsPage = lazy(() => import('./pages/author/AuthorAnalyticsPage').then((m) => ({ default: m.AuthorAnalyticsPage })))
const AuthorChannelsPage = lazy(() => import('./pages/author/AuthorChannelsPage').then((m) => ({ default: m.AuthorChannelsPage })))
const StoryEditorPage = lazy(() => import('./pages/author/StoryEditorPage').then((m) => ({ default: m.StoryEditorPage })))
const StoryBiblePage = lazy(() => import('./pages/author/StoryBiblePage').then((m) => ({ default: m.StoryBiblePage })))
const BetaReadersPage = lazy(() => import('./pages/author/BetaReadersPage').then((m) => ({ default: m.BetaReadersPage })))

/**
 * A data router rather than `<BrowserRouter>`: `useBlocker` — which Settings
 * uses to hold a navigation while unsaved changes are resolved — is only
 * available to one.
 *
 * The signed-in routes are grouped under two layout routes rather than each
 * rendering its own shell, so navigating swaps the page and nothing else. See
 * `components/layout/ShellLayout.tsx` for what that fixed.
 */
/**
 * Everything hangs off this, for one reason: `ScrollRestoration`.
 *
 * Client-side navigation does not move the page the way a document load does,
 * so without this a reader who followed a link from halfway down a long list
 * arrived halfway down the next page. It restores the remembered position on
 * back and forward, and goes to the top on anything new, which is what a
 * browser would have done.
 *
 * The product tour lives here too, above both shells and the reader page,
 * because it walks across all three and has to survive every navigation it
 * makes. It needs the router to navigate, which is why it is not up in `App`
 * with the other providers. See `components/providers/TourProvider.tsx`.
 */
function RootLayout() {
  return (
    <TourProvider>
      <ScrollRestoration />
      <Outlet />
    </TourProvider>
  )
}

const router = createBrowserRouter(
  createRoutesFromElements(
    <Route element={<RootLayout />}>
      {/* Public ------------------------------------------- */}
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      {/* Reached from a link in an email, so these two must work signed out. */}
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
      {/* Signed in only: the link alone does not prove who registered. */}
      <Route
        path="/verify-email/:token"
        element={
          <RequireAuth>
            <VerifyEmailPage />
          </RequireAuth>
        }
      />
      {/* Opened in the browser by the desktop app, to sign it in. */}
      <Route path="/desktop-sign-in" element={<DesktopSignInPage />} />

      <Route path="/download" element={<DownloadPage />} />
      <Route path="/for-writers" element={<ForWritersPage />} />
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />

      {/* Browsing and reading require an account. --------- */}
      {/*
        Onboarding is gated in both directions: an account that has not
        finished it cannot reach anything else, and one that has cannot come
        back. See `RequireAuth`. It renders outside the shell, deliberately --
        somebody midway through signing up has no sidebar to navigate with.
      */}
      <Route
        path="/onboarding"
        element={
          <RequireAuth>
            <OnboardingPage />
          </RequireAuth>
        }
      />
      {/* The reader page brings its own chrome, so it too sits outside. */}
      <Route
        path="/read/:slug/:chapter"
        handle={{ tour: true }}
        element={
          // Open to signed-out visitors: a shared chapter link should read,
          // not land on a login wall. The API serves listed stories publicly.
          <RequireAuth allowSignedOut>
            <ReaderPage />
          </RequireAuth>
        }
      />

      {/*
        Everything below shares one shell, mounted once. `RequireAuth` moved
        onto the layout route with it: the gate is the same for every page in
        the group, and twenty copies of it was twenty chances to forget one.
        `handle` carries the only thing a page still says about its own frame.

        `tour: true` on this group, the studio's and the reader's is where the
        product tour may run. Anywhere else -- the public pages, onboarding --
        a tour in progress waits, rather than pulling somebody who is reading
        the terms back into the app. See `TourProvider`.
      */}
      <Route
        handle={{ tour: true }}
        element={<ReaderShellLayout />}
      >
        <Route path="/home" element={<HomePage />} />
        <Route path="/discover" element={<DiscoverPage />} />
        <Route path="/book/:id" element={<BookDetailPage />} />
        {/* `public`: open to anybody with the link -- see `ReaderShellLayout`. */}
        <Route
          path="/story/:slug"
          handle={{ public: true }}
          element={<StoryDetailPage />}
        />
        <Route path="/library" element={<MyLibraryPage />} />
        <Route path="/clubs" element={<ClubsPage />} />
        <Route path="/clubs/:slug" element={<ClubDetailPage />} />
        <Route path="/challenges" element={<ChallengesPage />} />
        <Route path="/challenges/:slug" element={<ChallengeDetailPage />} />
        <Route path="/channels" element={<ChannelsPage />} />
        <Route
          path="/channels/:slug"
          handle={{ width: 'narrow' }}
          element={<ChannelDetailPage />}
        />
        <Route path="/lists" element={<ReadingListsPage />} />
        {/* `public`: a shared list opens for anybody with the link, as a
            story's page does. The API answers only for public lists. */}
        <Route
          path="/lists/:slug"
          handle={{ public: true, width: 'narrow' }}
          element={<ReadingListPage />}
        />
        <Route path="/badges" element={<BadgesPage />} />
        {/* An author's invite link. Needs an account: a beta reader is a
            person the author can see and remove. */}
        <Route
          path="/beta/:token"
          handle={{ width: 'narrow' }}
          element={<BetaInvitePage />}
        />
        <Route
          path="/notifications"
          handle={{ width: 'narrow' }}
          element={<NotificationsPage />}
        />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/profile/:username" element={<ProfilePage />} />
        <Route
          path="/settings"
          handle={{ width: 'narrow' }}
          element={<SettingsPage />}
        />
        {/* Offered only to administrators; the page says so for anybody who
            arrives by typing the URL, and every request it makes is checked
            again by `assertAdmin`. */}
        <Route path="/moderation" element={<ModerationQueuePage />} />
        <Route path="/admin/ai-spend" element={<AiSpendPage />} />

        {/*
          A workbench for building AI features, not a feature: mounted in
          development only, and linked from nowhere. `import.meta.env.DEV` is
          a compile-time constant, so a production build drops this branch and
          tree-shakes the page with it — only its stylesheet rides along, which
          is a kilobyte of rules nothing renders. `createRoutesFromElements`
          skips a null child, which is what makes the conditional legal here.

          This is a convenience, not the security boundary. `/api/ai/chat`
          requires a session and is rate-limited whether or not a page exists
          to call it — a route hidden in the client would protect nothing.
        */}
        {import.meta.env.DEV ? (
          <Route path="/ai-lab" element={<AiLabPage />} />
        ) : null}
      </Route>

      {/* Author studio: the same shell, the other navigation. ------------- */}
      <Route
        handle={{ tour: true }}
        element={
          <RequireAuth>
            <RequireAuthor>
              <ShellLayout variant="author" />
            </RequireAuthor>
          </RequireAuth>
        }
      >
        <Route path="/author" element={<AuthorDashboardPage />} />
        <Route path="/author/stories" element={<AuthorStoriesPage />} />
        <Route path="/author/ideas" element={<IdeaStudioPage />} />
        <Route path="/author/stories/:slug" element={<StoryEditorPage />} />
        <Route path="/author/stories/:slug/bible" element={<StoryBiblePage />} />
        <Route path="/author/stories/:slug/beta" element={<BetaReadersPage />} />
        <Route path="/author/analytics" element={<AuthorAnalyticsPage />} />
        <Route path="/author/channels" element={<AuthorChannelsPage />} />
      </Route>

      {/* Convenience redirects ---------------------------- */}
      <Route path="/s/:slug" element={<ShareRedirect />} />
      <Route path="/s/:slug/:chapter" element={<ShareRedirect />} />
      <Route path="/stories" element={<Navigate to="/discover" replace />} />
      <Route path="/books" element={<Navigate to="/discover" replace />} />

      <Route path="*" element={<NotFoundPage />} />
    </Route>,
  ),
)

function App() {
  return (
    // Auth outside the theme: the birthday theme reads the signed-in reader.
    <AuthProvider>
      <ThemeProvider>
        <NotificationsProvider>
          <ReaderPrefsProvider>
            <ToastProvider>
              <OfflineSync />
              <RouterProvider router={router} />
            </ToastProvider>
          </ReaderPrefsProvider>
        </NotificationsProvider>
      </ThemeProvider>
    </AuthProvider>
  )
}

export default App
