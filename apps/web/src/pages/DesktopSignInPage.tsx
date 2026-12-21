import { useState } from "react";
import {
  Navigate,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { useAuth } from "../lib/auth";
import { ApiError } from "../lib/api-client";
import { createDesktopHandoff } from "../data/auth-api";
import {
  getDesktop,
  isValidHandoffState,
  openDesktopApp,
} from "../lib/desktop";
import { Button } from "../components/ui/Button";
import { InlineNotice } from "../components/ui/States";
import { AuthLayout } from "./AuthLayout";

/**
 * The browser half of signing in to the desktop app.
 *
 * The app cannot offer Google sign-in itself (Google refuses embedded
 * windows), so it opens this page in the person's own browser with a `state`
 * only it knows. Signed out, they sign in here the ordinary way, Google
 * included, and come back. Signed in, one click asks the API for a one-time
 * code and passes it to the app through a `scribe://` link.
 *
 * It asks first, rather than handing the code over on load: a link to this
 * page can be put in front of anyone, and a session should only be handed to
 * an app because the person said so.
 */
export function DesktopSignInPage() {
  const { session } = useAuth();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  const state = params.get("state");
  const [phase, setPhase] = useState<"ask" | "working" | "opened">("ask");
  const [error, setError] = useState<string | null>(null);

  // Inside the app itself this page does nothing: it is for the browser.
  if (getDesktop()) return <Navigate to="/home" replace />;

  if (!isValidHandoffState(state)) {
    return (
      <AuthLayout
        variant="login"
        showSwitch={false}
        title="That link didn't work"
        subtitle="Start again from the Scribe app."
      >
        <InlineNotice tone="danger">
          This page is opened by the Scribe desktop app. Press “Continue with
          Google” in the app and it will bring you back here.
        </InlineNotice>
      </AuthLayout>
    );
  }

  if (!session) {
    return (
      <AuthLayout
        variant="login"
        showSwitch={false}
        title="Sign in to open Scribe"
        subtitle="Sign in here, then we'll send you back to the app."
      >
        <Button
          variant="primary"
          size="lg"
          fullWidth
          onClick={() =>
            navigate("/login", {
              state: { from: `${location.pathname}${location.search}` },
            })
          }
        >
          Continue to sign in
        </Button>
      </AuthLayout>
    );
  }

  const name = session.user.displayName || session.user.username;

  async function open(handoffState: string) {
    setPhase("working");
    setError(null);
    try {
      const code = await createDesktopHandoff(handoffState);
      setPhase("opened");
      openDesktopApp(code, handoffState);
    } catch (cause) {
      setPhase("ask");
      setError(
        cause instanceof ApiError
          ? cause.message
          : "We could not reach Scribe. Please try again.",
      );
    }
  }

  if (phase === "opened") {
    return (
      <AuthLayout
        variant="login"
        showSwitch={false}
        title="Back to the Scribe app"
        subtitle={`Signing in as ${name}.`}
      >
        <InlineNotice tone="success" icon="check-circle">
          If your browser asks, allow it to open Scribe. You can close this tab
          afterwards.
        </InlineNotice>
        <p className="auth__alt">
          Nothing happened?{" "}
          <button
            className="auth__link"
            type="button"
            onClick={() => void open(state)}
          >
            Try again
          </button>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      variant="login"
      showSwitch={false}
      title={`Open Scribe as ${name}?`}
      subtitle="This signs the Scribe desktop app in to your account."
    >
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      <Button
        variant="primary"
        size="lg"
        fullWidth
        loading={phase === "working"}
        onClick={() => void open(state)}
      >
        Open Scribe
      </Button>
      <p className="auth__alt">
        Only continue if you started this from the Scribe app on your own
        computer.
      </p>
    </AuthLayout>
  );
}
