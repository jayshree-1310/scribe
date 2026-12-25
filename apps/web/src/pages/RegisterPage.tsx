import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  isValidEmail,
  isValidUsername,
  passwordStrength,
  useAuth,
} from '../lib/auth'
import { TwoFactorRequiredError } from '../data/auth-api'
import { carryReturn, returnPathFrom } from '../lib/return-path'
import { Button } from '../components/ui/Button'
import { Checkbox } from '../components/ui/Checkbox'
import { Icon } from '../components/ui/Icon'
import { PasswordField, TextField } from '../components/ui/TextField'
import { PasswordStrength } from '../components/ui/PasswordStrength'
import { InlineNotice } from '../components/ui/States'
import { AuthLayout } from './AuthLayout'

interface FieldErrors {
  username?: string
  email?: string
  password?: string
  confirm?: string
  terms?: string
}

export function RegisterPage() {
  const { register, signInWithGoogle } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  /**
   * Where the visitor was headed before being asked for an account -- a beta
   * invite, say. Onboarding takes them there once it is done.
   */
  const returnState = carryReturn(location.state)

  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [accepted, setAccepted] = useState(false)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [googlePending, setGooglePending] = useState(false)

  const strength = passwordStrength(password)

  function validate(): FieldErrors {
    const next: FieldErrors = {}

    if (username.trim().length === 0) next.username = 'Pick a username.'
    else if (!isValidUsername(username)) {
      next.username = '3–24 letters, numbers or underscores.'
    }

    if (email.trim().length === 0) next.email = 'Enter your email address.'
    else if (!isValidEmail(email)) next.email = 'That email address does not look right.'

    if (password.length === 0) next.password = 'Choose a password.'
    else if (strength.score < 2) next.password = 'Please choose a stronger password.'

    if (confirm.length === 0) next.confirm = 'Re-enter your password.'
    else if (confirm !== password) next.confirm = 'These passwords do not match.'

    if (!accepted) next.terms = 'Please accept the terms to continue.'

    return next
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
      await register({ username, email, password })
      // New accounts go straight into onboarding to build the first feed.
      navigate('/onboarding', { replace: true, state: returnState })
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'We could not create your account. Please try again.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  async function onGoogle() {
    setGooglePending(true)
    try {
      const { created } = await signInWithGoogle()
      if (created) navigate('/onboarding', { replace: true, state: returnState })
      else navigate(returnPathFrom(location.state) ?? '/home', { replace: true })
    } catch (error) {
      // An existing account with two-factor on: the sign-in page asks for it.
      if (error instanceof TwoFactorRequiredError) {
        navigate('/login', {
          replace: true,
          state: { ...returnState, challenge: error.challenge },
        })
        return
      }
      setFormError(
        error instanceof Error
          ? error.message
          : 'Google sign-up did not complete. Please try again.',
      )
    } finally {
      setGooglePending(false)
    }
  }

  return (
    <AuthLayout
      variant="register"
      title="Create your account"
      subtitle="Free to read, free to publish. No card, no catch."
    >
      {formError ? <InlineNotice tone="danger">{formError}</InlineNotice> : null}

      <form className="auth__form" onSubmit={onSubmit} noValidate>
        <TextField
          label="Username"
          autoComplete="username"
          placeholder="quietreader"
          hint="This is how other readers will see you."
          value={username}
          error={errors.username}
          disabled={submitting}
          maxLength={24}
          onChange={(event) => {
            setUsername(event.target.value)
            setErrors((current) => ({ ...current, username: undefined }))
          }}
        />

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
          autoComplete="new-password"
          placeholder="Choose a password"
          value={password}
          error={errors.password}
          disabled={submitting}
          onChange={(event) => {
            setPassword(event.target.value)
            setErrors((current) => ({ ...current, password: undefined }))
          }}
          footer={<PasswordStrength value={password} />}
        />

        <PasswordField
          label="Confirm password"
          autoComplete="new-password"
          placeholder="Re-enter your password"
          value={confirm}
          error={errors.confirm}
          disabled={submitting}
          onChange={(event) => {
            setConfirm(event.target.value)
            setErrors((current) => ({ ...current, confirm: undefined }))
          }}
        />

        <Checkbox
          checked={accepted}
          onChange={(next) => {
            setAccepted(next)
            setErrors((current) => ({ ...current, terms: undefined }))
          }}
          error={errors.terms}
          disabled={submitting}
          label={
            <>
              I agree to the{' '}
              <Link to="/terms" target="_blank" rel="noopener noreferrer">
                Terms
              </Link>{' '}
              and{' '}
              <Link to="/privacy" target="_blank" rel="noopener noreferrer">
                Privacy Policy
              </Link>
            </>
          }
        />

        <Button variant="primary" size="lg" type="submit" fullWidth loading={submitting}>
          Create account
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
        Already have an account?{' '}
        <Link to="/login" state={returnState}>
          Sign in
        </Link>
      </p>
    </AuthLayout>
  )
}
