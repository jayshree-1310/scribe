import { describe, expect, it, vi } from 'vitest'

describe('renderGoogleButton', () => {
  it('gives the token to the button that was pressed, not the last one drawn', async () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'client')
    let callback: (response: { credential: string }) => void = () => {}
    const clicks: Array<() => void> = []
    window.google = {
      accounts: {
        id: {
          initialize: (config) => {
            callback = config.callback
          },
          renderButton: (_parent, options) => {
            clicks.push(options['click_listener'] as () => void)
          },
          prompt: () => {},
          cancel: () => {},
        },
      },
    }
    const { renderGoogleButton } = await import('./google-identity')
    const first = vi.fn()
    const second = vi.fn()
    await renderGoogleButton(document.createElement('div'), first)
    await renderGoogleButton(document.createElement('div'), second)

    clicks[0]!()
    callback({ credential: 'token' })

    expect(first).toHaveBeenCalledWith('token')
    expect(second).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })
})
