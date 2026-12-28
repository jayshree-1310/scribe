import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { useAuth } from "../../lib/auth";
import { useTheme } from "../../lib/theme";
import { getDesktop } from "../../lib/desktop";
import { SUPPORT_EMAIL } from "../../lib/support";
import { wipeOriginOf } from "../../lib/motion";
import { Button, ButtonLink } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Logo } from "./Logo";
import "./layout.css";

/** Header + footer chrome for the public marketing and auth pages. */
export function PublicShell({ children }: { children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { session } = useAuth();
  const { resolved, toggle } = useTheme();
  const location = useLocation();

  return (
    <div className="public">
      <a className="shell__skip" href="#main">
        Skip to content
      </a>

      <header className={cn("public__header", menuOpen && "is-open")}>
        <div className="public__header-inner container">
          <Logo to="/" />

          <div className="public__actions">
            <Button
              variant="ghost"
              iconOnly
              aria-label={
                resolved === "dark"
                  ? "Switch to light theme"
                  : "Switch to dark theme"
              }
              onClick={(event) => toggle(wipeOriginOf(event.currentTarget))}
              startIcon={
                <Icon
                  name={resolved === "dark" ? "sun" : "moon"}
                  size="1.15rem"
                />
              }
            />
            {session ? (
              <ButtonLink
                variant="primary"
                to="/home"
                endIcon={<Icon name="arrow-right" size="0.95em" />}
              >
                Your feed
              </ButtonLink>
            ) : (
              <>
                <ButtonLink variant="ghost" to="/login">
                  Login
                </ButtonLink>
                <ButtonLink variant="primary" to="/register">
                  Sign Up
                </ButtonLink>
              </>
            )}
            <Button
              className="public__menu-toggle"
              variant="ghost"
              iconOnly
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              startIcon={
                <Icon name={menuOpen ? "close" : "menu"} size="1.25rem" />
              }
            />
          </div>
        </div>
      </header>

      <main className="public__main" id="main" key={location.pathname}>
        {children}
      </main>

      <footer className="public__footer">
        <div className="container public__footer-inner">
          <div className="public__footer-brand">
            <Logo to="/" size="sm" />
            <p>
              A home for stories — read what you love, write what you can't stop
              thinking about, and find the people who feel the same.
            </p>
          </div>

          <nav className="public__footer-nav" aria-label="Footer">
            <div>
              <h3>Read</h3>
              <Link to="/discover">Discover</Link>
              <Link to="/clubs">Book clubs</Link>
              <Link to="/challenges">Challenges</Link>
            </div>
            {/* Nothing about writing for a reader who has not turned it on. */}
            {session && !session.user.isAuthor ? null : (
              <div>
                <h3>Write</h3>
                <Link to="/for-writers">For writers</Link>
                <Link to="/author">Author studio</Link>
                <Link to="/author/stories/new">Start a story</Link>
              </div>
            )}
            <div>
              <h3>Account</h3>
              <Link to="/login">Sign in</Link>
              <Link to="/register">Create account</Link>
              <Link to="/settings">Settings</Link>
              {getDesktop() ? null : <Link to="/download">Get the app</Link>}
              {getDesktop() ? null : (
                <a href={`mailto:${SUPPORT_EMAIL}`}>Contact support</a>
              )}
            </div>
          </nav>
        </div>
        <div className="container public__footer-legal">
          <span>© 2026 Scribe</span>
          <span>Made for readers and the people who write for them.</span>
        </div>
      </footer>
    </div>
  );
}
