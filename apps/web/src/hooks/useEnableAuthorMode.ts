import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { updateMyAccount } from '../data/account-api'
import { useAuth } from '../lib/auth'
import { useToast } from '../lib/toast'

/**
 * Turns a reader's account into a writer's one, and opens the studio. Until
 * then (`isAuthor`), nothing about writing is offered to them.
 */
export function useEnableAuthorMode() {
  const { adoptProfile } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)

  async function enable(): Promise<void> {
    setBusy(true)
    try {
      adoptProfile(await updateMyAccount({ isAuthor: true }))
      showToast({ message: 'Author mode is on.' })
      navigate('/author')
    } catch {
      showToast({ tone: 'error', message: 'We could not turn on author mode.' })
    } finally {
      setBusy(false)
    }
  }

  return { enable, busy }
}
