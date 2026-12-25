import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { isValidEmail, useAuth } from '../lib/auth'
import { TwoFactorRequiredError } from '../data/auth-api'
import { ApiError } from '../lib/api-client'
import { carryReturn, returnPathFrom } from '../lib/return-path'
import { useToast } from '../lib/toast'
import { Button } from '../components/ui/Button'
import { Checkbox } from '../components/ui/Checkbox'
import { Icon } from '../components/ui/Icon'
import { PasswordField, TextField } from '../components/ui/TextField'
import { InlineNotice } from '../components/ui/States'
import { AuthLayout } from './AuthLayout'

interface FieldErrors {
  email?: string
  password?: string
}

export function LoginPage() {
  const { signIn, signInWithGoogle, completeTwoFactor } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const location = useLocation()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [googlePending, setGooglePending] = useState(false)

  /**
   * Set once the password or Google has been accepted and a code is still
   * owed. The register page hands one over when its Google button meets an
   * existing account.
   */
  const [challenge, setChallenge] = useState<string | null>(
    () => (location.state as { challenge?: string } | null)?.challenge ?? null,
  )
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState<string | undefined>()

  /** Where the user was headed before being asked to sign in. */
  const returnState = carryReturn(location.state)
  const destination = returnPathFrom(location.state) ?? '/home'

  function validate(): FieldErrors {
    const next: FieldErrors = {}
    if (email.trim().length === 0) next.email = 'Enter your email address.'
    else if (!isValidEmail(email)) next.email = 'That email address does not look right.'
    if (password.length === 0) next.password = 'Enter your password.'
    return next
  }

  function welcome(user: { displayName: string | null; username: string }) {
    showToast({
      message: `Welcome back, ${(user.displayName || user.username).split(' ')[0]}.`,
    })
    navigate(destination, { replace: true })
  }

  function leaveCodeStep() {
    setChallenge(null)
    setCode('')
    setCodeError(undefined)
  }

  async function onSubmitCode(event: React.FormEvent) {
    event.preventDefault()
    if (submitting || !challenge) return

    setFormError(null)
    if (code.trim().length < 6) {
      setCodeError('Enter the 6-digit code, or a recovery code.')
      return
    }

    setSubmitting(true)
    try {
      welcome(await completeTwoFactor(challenge, code))
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors['code']) {
        setCodeError(error.fieldErrors['code'])
      } else {
        // 401: the challenge is spent or expired, so start over.
        if (error instanceof ApiError && error.status === 401) leaveCodeStep()
        setFormError(
          error instanceof Error ? error.message : 'We could not sign you in. Please try again.',
        )
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (submitting) return

    const nextErrors = validate()
    setErrors(nextErrors)
    setFormError(null)
    if (Object.keys(nextErrors).length > 0) return

    setSubmitting(true)
    try {
      welcome(await signIn({ email, password, remember }))
    } catch (error) {
      if (error instanceof TwoFactorRequiredError) {
        setChallenge(error.challenge)
        return
      }
      // The form keeps its values so nothing has to be retyped.
      setFormError(
        error instanceof Error ? error.message : 'We could not sign you in. Please try again.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  async function onGoogle() {
    setGooglePending(true)
    setFormError(null)
    try {
      const { created } = await signInWithGoogle()
      if (created) navigate('/onboarding', { replace: true, state: returnState })
      else navigate(destination, { replace: true })
    } catch (error) {
      if (error instanceof TwoFactorRequiredError) {
        setChallenge(error.challenge)
        return
      }
      setFormError(
        error instanceof Error
          ? error.message
          : 'Google sign-in did not complete. Please try again.',
      )
    } finally {
      setGooglePending(false)
    }
  }

  if (challenge) {
    return (
      <AuthLayout
        variant="login"
        title="Enter your code"
        subtitle="Open your authenticator app and type the code it shows for Scribe. Without your phone, use one of your recovery codes."
      >
        {formError ? <InlineNotice tone="danger">{formError}</InlineNotice> : null}

        <form className="auth__form" onSubmit={onSubmitCode} noValidate>
          <TextField
            label="Authentication code"
            autoComplete="one-time-code"
            autoFocus
            maxLength={32}
            value={code}
            error={codeError}
            disabled={submitting}
            onChange={(event) => {
              setCode(event.target.value)
              setCodeError(undefined)
            }}
          />

          <Button variant="primary" size="lg" type="submit" fullWidth loading={submitting}>
            Verify
          </Button>
        </form>

        <Button variant="ghost" fullWidth disabled={submitting} onClick={leaveCodeStep}>
          Back to sign in
        </Button>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      variant="login"
      title="Welcome back"
      subtitle="Your shelves, streaks and clubs are exactly where you left them."
    >
      {formError ? <InlineNotice tone="danger">{formError}</InlineNotice> : null}

      <form className="auth__form" onSubmit={onSubmit} noValidate>
        <TextField
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          error={errors.email}
          disabled={submitting}
          onChange={(event) => {
            setEmail(event.target.value)
            setErrors((current) => ({ ...current, email: undefined }))
          }}
        />

        <PasswordField
          label="Password"
          autoComplete="current-password"
          placeholder="Your password"
          value={password}
          error={errors.password}
          disabled={submitting}
          onChange={(event) => {
            setPassword(event.target.value)
            setErrors((current) => ({ ...current, password: undefined }))
          }}
        />

        <div className="auth__row">
          <Checkbox
            checked={remember}
            onChange={setRemember}
            label="Remember me"
            disabled={submitting}
          />
          <Link className="auth__link" to="/forgot-password">
            Forgot password?
          </Link>
        </div>

        <Button variant="primary" size="lg" type="submit" fullWidth loading={submitting}>
          Sign in
        </Button>
      </form>

      <div className="auth__divider">
        <span>or</span>
      </div>

      <Button
        size="lg"
        fullWidth
        loading={googlePending}
        onClick={onGoogle}
        startIcon={<Icon name="google" size="1.1rem" />}
      >
        Continue with Google
      </Button>

      <p className="auth__alt">
        New to Scribe?{' '}
        <Link to="/register" state={returnState}>
          Create an account
        </Link>
      </p>
    </AuthLayout>
  )
}
