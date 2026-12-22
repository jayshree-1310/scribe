import { useEffect } from 'react'
import { useAuth } from '../../lib/auth'
import { useToast } from '../../lib/toast'
import { flushPending, refreshSavedStories } from '../../lib/offline'

const CHECK_EVERY_MS = 30 * 60 * 1000

/**
 * Keeps offline copies honest while the reader is online: on load and each
 * time the connection comes back, sends the reads and positions queued
 * offline, then checks saved stories for new, edited and withdrawn chapters
 * (`lib/offline.ts`), including highlights and notes made offline. A story that
 * can no longer be read is deleted from the device, and the reader is told
 * which. Chapters an author has published since are saved automatically, and
 * the reader is told that too.
 *
 * The check also runs when the tab comes back to the front and every
 * `CHECK_EVERY_MS` while it is open, so an ongoing story's new chapters arrive
 * without a reload; `refreshSavedStories` skips any copy checked in the last
 * hour, so these cost nothing for a story that was just looked at.
 *
 * Renders nothing; it sits beside the router so it runs on every page.
 */
export function OfflineSync() {
  const { session } = useAuth()
  const { showToast } = useToast()
  const userId = session?.user.id ?? null

  useEffect(() => {
    if (!userId) return
    let active = true

    const sync = async (reconnected: boolean) => {
      const { lostHighlights } = await flushPending()
      if (active && lostHighlights > 0) {
        showToast({
          message:
            lostHighlights === 1
              ? 'A highlight you made offline was not kept: the author changed that passage.'
              : `${lostHighlights} highlights you made offline were not kept: the author changed those passages.`,
        })
      }
      const { removed, added } = await refreshSavedStories({ reconnected })
      if (!active) return
      for (const { title, chapters } of added) {
        showToast({
          message: `${chapters === 1 ? 'A new chapter' : `${chapters} new chapters`} of “${title}” ${chapters === 1 ? 'was' : 'were'} saved for offline reading.`,
        })
      }
      for (const title of removed) {
        showToast({
          message: `“${title}” is no longer available, so its offline copy was removed.`,
        })
      }
    }

    void sync(false)
    const onOnline = () => void sync(true)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void sync(false)
    }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)
    const timer = window.setInterval(() => void sync(false), CHECK_EVERY_MS)
    return () => {
      active = false
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(timer)
    }
  }, [userId, showToast])

  return null
}
