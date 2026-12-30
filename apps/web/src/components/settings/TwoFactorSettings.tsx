import { useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'
import { useAsync } from '../../hooks/useAsync'
import { ApiError } from '../../lib/api-client'
import { useToast } from '../../lib/toast'
import {
  disableTwoFactor,
  enableTwoFactor,
  getTwoFactorStatus,
  regenerateRecoveryCodes,
  setupTwoFactor,
} from '../../data/auth-api'
import { Button } from '../ui/Button'
import { InlineNotice } from '../ui/States'
import { TextField } from '../ui/TextField'
import { GoogleConfirm } from './GoogleConfirm'

type Step = 'idle' | 'password' | 'scan' | 'disable' | 'regenerate'

/** The QR code an authenticator app reads, drawn here so the secret never leaves the page. */
function QrCode({ value }: { value: string }) {
  const { size, path } = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(value)
    qr.make()

    const count = qr.getModuleCount()
    let cells = ''
    for (let row = 0; row < count; row += 1) {
      for (let column = 0; column < count; column += 1) {
        if (qr.isDark(row, column)) cells += `M${column} ${row}h1v1h-1z`
      }
    }
    return { size: count, path: cells }
  }, [value])

  return (
    <svg
      className="two-factor__qr"
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="QR code for your authenticator app"
      shapeRendering="crispEdges"
    >
      <path d={path} fill="currentColor" />
    </svg>
  )
}

/**
 * Turning two-step sign-in on and off, from Settings.
 *
 * Recovery codes exist only in the response that made them, so they are shown
 * until the reader says they have saved them.
 */
export function TwoFactorSettings({ hasPassword }: { hasPassword: boolean }) {
  const { showToast } = useToast()
  const status = useAsync(getTwoFactorStatus)

  const [step, setStep] = useState<Step>('idle')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function go(next: Step) {
    setStep(next)
    setPassword('')
    setCode('')
    setErrors({})
    setFormError(null)
    if (next === 'idle') setSetup(null)
  }

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setErrors({})
    setFormError(null)
    try {
      await action()
    } catch (cause) {
      if (cause instanceof ApiError && Object.keys(cause.fieldErrors).length > 0) {
        setErrors(cause.fieldErrors)
      } else {
        setFormError(cause instanceof Error ? cause.message : 'Please try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  const begin = (googleIdToken?: string) =>
    run(async () => {
      setSetup(await setupTwoFactor(hasPassword ? password : undefined, googleIdToken))
      go('scan')
    })

  function onSubmit(event: React.FormEvent) {
    event.preventDefault()

    if (step === 'password') void begin()
    else if (step === 'scan') {
      void run(async () => {
        setCodes(await enableTwoFactor(code))
        go('idle')
        status.reload()
      })
    } else if (step === 'regenerate') {
      void run(async () => {
        setCodes(await regenerateRecoveryCodes(code))
        go('idle')
        status.reload()
      })
    } else if (step === 'disable') {
      void run(async () => {
        await disableTwoFactor({ code, ...(hasPassword ? { password } : {}) })
        go('idle')
        status.reload()
        showToast({ message: 'Two-step sign-in is off.' })
      })
    }
  }

  async function copyCodes(list: string[]) {
    try {
      await navigator.clipboard.writeText(list.join('\n'))
      showToast({ message: 'Recovery codes copied.' })
    } catch {
      setFormError('Copying did not work. Select the codes and copy them yourself.')
    }
  }

  function downloadCodes(list: string[]) {
    const url = URL.createObjectURL(
      new Blob([`Scribe recovery codes\n\n${list.join('\n')}\n`], { type: 'text/plain' }),
    )
    const link = document.createElement('a')
    link.href = url
    link.download = 'scribe-recovery-codes.txt'
    link.click()
    URL.revokeObjectURL(url)
  }

  const notice = formError ? <InlineNotice tone="danger">{formError}</InlineNotice> : null

  if (codes) {
    return (
      <div className="settings__form">
        {notice}
        <InlineNotice tone="info">
          Save these recovery codes somewhere safe. Each one signs you in once if you lose your
          phone, and they will not be shown again.
        </InlineNotice>
        <ul className="two-factor__codes" aria-label="Recovery codes">
          {codes.map((value) => (
            <li key={value}>{value}</li>
          ))}
        </ul>
        <div className="settings__actions">
          <Button onClick={() => void copyCodes(codes)}>Copy</Button>
          <Button onClick={() => downloadCodes(codes)}>Download</Button>
          <Button variant="primary" onClick={() => setCodes(null)}>
            I have saved them
          </Button>
        </div>
      </div>
    )
  }

  if (status.status === 'loading') return <p className="settings-row__desc">Checking…</p>

  if (status.status === 'error' || !status.data) {
    return (
      <div className="settings__form">
        <InlineNotice tone="danger">{status.error}</InlineNotice>
        <div className="settings__actions">
          <Button onClick={status.reload}>Try again</Button>
        </div>
      </div>
    )
  }

  const { enabled, recoveryCodesRemaining } = status.data

  if (step === 'idle') {
    return (
      <div className="settings__form">
        {notice}
        <p className="settings-row__desc">
          {enabled
            ? `On. ${recoveryCodesRemaining} recovery ${recoveryCodesRemaining === 1 ? 'code' : 'codes'} left.`
            : 'Off.'}
        </p>
        <div className="settings__actions">
          {enabled ? (
            <>
              <Button onClick={() => go('regenerate')}>New recovery codes</Button>
              <Button variant="danger" onClick={() => go('disable')}>
                Turn off
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              loading={busy}
              onClick={() => go('password')}
            >
              Turn on
            </Button>
          )}
        </div>
      </div>
    )
  }

  const passwordField = (
    <TextField
      label="Your password"
      type="password"
      autoComplete="current-password"
      value={password}
      error={errors['password']}
      disabled={busy}
      onChange={(event) => setPassword(event.target.value)}
    />
  )

  const codeField = (
    <TextField
      label="Authentication code"
      autoComplete="one-time-code"
      maxLength={32}
      hint={step === 'scan' ? undefined : 'From your app, or a recovery code.'}
      value={code}
      error={errors['code']}
      disabled={busy}
      onChange={(event) => setCode(event.target.value)}
    />
  )

  const submitLabel = {
    password: 'Continue',
    scan: 'Turn on',
    regenerate: 'Make new codes',
    disable: 'Turn off',
  }[step]

  return (
    <form className="settings__form" onSubmit={onSubmit} noValidate>
      {notice}

      {step === 'password' && hasPassword ? passwordField : null}
      {step === 'password' && !hasPassword ? (
        // A Google-only account has no password, so Google vouches instead.
        <GoogleConfirm token={null} error={errors['google']} onToken={(token) => void begin(token)} />
      ) : null}

      {step === 'scan' && setup ? (
        <>
          <p className="settings-row__desc">
            Scan this with Google Authenticator, Microsoft Authenticator, 1Password or any similar
            app, then type the 6-digit code it shows. Turning this on signs you out on every other
            device.
          </p>
          <QrCode value={setup.otpauthUri} />
          <p className="settings-row__desc">
            Cannot scan? Enter this key in the app:{' '}
            <span className="two-factor__secret">{setup.secret}</span>
          </p>
          {codeField}
        </>
      ) : null}

      {step === 'regenerate' ? (
        <>
          <p className="settings-row__desc">The codes you have now will stop working.</p>
          {codeField}
        </>
      ) : null}

      {step === 'disable' ? (
        <>
          {hasPassword ? passwordField : null}
          {codeField}
        </>
      ) : null}

      <div className="settings__actions">
        {step === 'password' && !hasPassword ? null : (
          <Button
            variant={step === 'disable' ? 'danger' : 'primary'}
            type="submit"
            loading={busy}
          >
            {submitLabel}
          </Button>
        )}
        <Button variant="ghost" disabled={busy} onClick={() => go('idle')}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
