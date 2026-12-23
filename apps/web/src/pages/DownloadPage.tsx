import { Navigate } from "react-router-dom";
import { PublicShell } from "../components/layout/PublicShell";
import { ButtonAnchor } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Icon } from "../components/ui/Icon";
import { getDesktop } from "../lib/desktop";
import {
  DESKTOP_DOWNLOAD_BASE,
  DESKTOP_LINUX_APPIMAGE,
  desktopDownloadUrl,
  detectDesktopPlatform,
  type DesktopPlatform,
} from "../lib/downloads";
import "./landing.css";
import "./pages.css";

const PLATFORMS: Array<{
  id: DesktopPlatform;
  name: string;
  requirement: string;
  note: string;
}> = [
  {
    id: "mac",
    name: "Mac",
    requirement: "macOS 11 or later · Apple silicon and Intel",
    note: "Open the download, drag Scribe to Applications, and start it from there.",
  },
  {
    id: "windows",
    name: "Windows",
    requirement: "Windows 10 or later · 64-bit",
    note: "Run the download. Scribe installs itself and starts.",
  },
  {
    id: "linux",
    name: "Linux",
    requirement: "64-bit · Ubuntu, Debian and most other distributions",
    note: "On Ubuntu or Debian, open the .deb and install it. Elsewhere, use the AppImage: make it executable, then run it. Signing in with Google works best from the .deb.",
  },
];

/** Where people get the Mac and Windows app. Public, and pointless inside the app. */
export function DownloadPage() {
  // Someone who is already in the app has nothing to download.
  if (getDesktop()) return <Navigate to="/home" replace />;

  const mine =
    typeof navigator === "undefined"
      ? null
      : detectDesktopPlatform(navigator.userAgent, navigator.maxTouchPoints);
  // The visitor's own system first.
  const ordered = [...PLATFORMS].sort(
    (a, b) => Number(b.id === mine) - Number(a.id === mine),
  );

  return (
    <PublicShell>
      <section className="hero">
        <div className="container hero__inner hero__inner--single">
          <div className="hero__copy">
            <p className="hero__eyebrow">
              <Icon name="monitor" size="0.95em" />
              Desktop app
            </p>

            <h1 className="hero__title">Scribe, in its own window.</h1>

            <p className="hero__lede">
              The same stories, clubs and library, without a browser tab to
              lose. It stays signed in and updates itself.
            </p>

            {mine === null ? (
              <p className="hero__lede" data-testid="download-other">
                The desktop app is for Mac, Windows and Linux computers. On a
                phone, use Scribe in your browser.
              </p>
            ) : null}
          </div>
        </div>
      </section>

      <section className="container section">
        <div className="card-grid">
          {ordered.map((platform) => (
            <Card key={platform.id}>
              <span className="writers__icon">
                <Icon name="monitor" size="1.3rem" />
              </span>
              <h2 className="writers__title">Scribe for {platform.name}</h2>
              <p className="writers__body">{platform.requirement}</p>
              <p className="writers__body">{platform.note}</p>
              <ButtonAnchor
                variant={platform.id === mine ? "primary" : "secondary"}
                size="lg"
                href={desktopDownloadUrl(platform.id)}
                startIcon={<Icon name="download" />}
              >
                {platform.id === "linux"
                  ? "Download .deb (Ubuntu, Debian)"
                  : `Download for ${platform.name}`}
              </ButtonAnchor>
              {platform.id === "linux" ? (
                <ButtonAnchor
                  variant="secondary"
                  size="lg"
                  href={`${DESKTOP_DOWNLOAD_BASE}/${DESKTOP_LINUX_APPIMAGE}`}
                  startIcon={<Icon name="download" />}
                >
                  Download AppImage
                </ButtonAnchor>
              ) : null}
            </Card>
          ))}
        </div>
      </section>

      <section className="container section">
        <Card>
          <h2 className="writers__title">Good to know</h2>
          <ul className="writers__body">
            <li>
              Sign in with email and password, or with Google. Google opens in
              your browser, then hands you back to the app.
            </li>
            <li>
              Everything is the same Scribe as the website, so your stories,
              lists and notes are already there.
            </li>
            <li>
              The app checks for updates on its own and installs them when you
              close it.
            </li>
          </ul>
        </Card>
      </section>
    </PublicShell>
  );
}
