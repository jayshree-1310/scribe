import { Navigate } from "react-router-dom";
import { PublicShell } from "../components/layout/PublicShell";
import { ButtonAnchor, Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Icon, type IconName } from "../components/ui/Icon";
import { InlineNotice } from "../components/ui/States";
import { getDesktop } from "../lib/desktop";
import {
  DESKTOP_DOWNLOAD_BASE,
  DESKTOP_LINUX_APPIMAGE,
  desktopDownloadUrl,
  detectDesktopPlatform,
  useDesktopRelease,
  type DesktopPlatform,
} from "../lib/downloads";
import { cn } from "../lib/cn";
import "./landing.css";
import "./pages.css";
import "./download.css";

const PLATFORMS: Array<{
  id: DesktopPlatform;
  name: string;
  requirement: string;
  steps: string[];
}> = [
  {
    id: "mac",
    name: "Mac",
    requirement: "macOS 11 or later · Apple silicon and Intel",
    steps: [
      "Open the downloaded file.",
      "Drag Scribe to Applications.",
      "Start it from there.",
    ],
  },
  {
    id: "windows",
    name: "Windows",
    requirement: "Windows 10 or later · 64-bit",
    steps: ["Run the downloaded file.", "Scribe installs itself and opens."],
  },
  {
    id: "linux",
    name: "Linux",
    requirement: "64-bit · Ubuntu, Debian and most others",
    steps: [
      "Ubuntu or Debian: install the .deb.",
      "Anywhere else: make the AppImage executable and run it.",
      "Signing in with Google works best from the .deb.",
    ],
  },
];

const PERKS: Array<{ icon: IconName; title: string; body: string }> = [
  {
    icon: "monitor",
    title: "Its own window",
    body: "Scribe in the Dock, the taskbar or your launcher, not lost among browser tabs.",
  },
  {
    icon: "user",
    title: "Stays signed in",
    body: "Sign in once, with email or Google, and pick up where you left off.",
  },
  {
    icon: "download",
    title: "Keeps itself current",
    body: "The stories load live from Scribe; the app itself updates quietly in the background.",
  },
];

/** Where people get the desktop app. Public, and pointless inside the app. */
export function DownloadPage() {
  const release = useDesktopRelease();
  // Someone who is already in the app has nothing to download.
  if (getDesktop()) return <Navigate to="/home" replace />;

  const mine =
    typeof navigator === "undefined"
      ? null
      : detectDesktopPlatform(navigator.userAgent, navigator.maxTouchPoints);
  const mineInfo = PLATFORMS.find((p) => p.id === mine);
  const ready = release.state === "available";
  const version = release.state === "available" ? release.version : null;

  return (
    <PublicShell>
      <section className="hero download__hero">
        <div className="container hero__inner hero__inner--single">
          <div className="hero__copy">
            <p className="hero__eyebrow">
              <Icon name="monitor" size="0.95em" />
              Desktop app
            </p>
            <h1 className="hero__title">Scribe, in its own window.</h1>
            <p className="hero__lede">
              The same stories, clubs and library, without a browser tab to
              lose. It stays signed in and keeps itself up to date.
            </p>

            <div className="download__main">
              {mineInfo ? (
                ready ? (
                  <ButtonAnchor
                    variant="primary"
                    size="lg"
                    href={desktopDownloadUrl(mineInfo.id)}
                    startIcon={<Icon name="download" />}
                  >
                    {mineInfo.id === "linux"
                      ? "Download for Linux (.deb)"
                      : `Download for ${mineInfo.name}`}
                  </ButtonAnchor>
                ) : (
                  <Button
                    variant="primary"
                    size="lg"
                    disabled
                    loading={release.state === "checking"}
                    startIcon={<Icon name="download" />}
                  >
                    {release.state === "checking"
                      ? "Checking…"
                      : `Download for ${mineInfo.name}`}
                  </Button>
                )
              ) : (
                <p className="download__meta" data-testid="download-other">
                  The desktop app is for Mac, Windows and Linux computers. On a
                  phone, use Scribe in your browser.
                </p>
              )}
              {mineInfo ? (
                <span className="download__meta">
                  {mineInfo.requirement}
                  {version ? ` · version ${version}` : ""}
                </span>
              ) : null}
            </div>

            {release.state === "unavailable" ? (
              <div className="download__soon">
                <InlineNotice>
                  The first desktop release is not out yet, so there is nothing
                  to download today. Scribe works in your browser in the
                  meantime.
                </InlineNotice>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <section className="container section">
        <h2 className="download__heading">All downloads</h2>
        <div className="download__cards">
          {PLATFORMS.map((platform) => (
            <Card
              key={platform.id}
              className={cn(
                "download__card",
                platform.id === mine && "is-mine",
              )}
            >
              <div className="download__card-head">
                <span className="writers__icon">
                  <Icon name="monitor" size="1.3rem" />
                </span>
                <h3 className="writers__title">Scribe for {platform.name}</h3>
                {platform.id === mine ? (
                  <span className="download__mine">Your computer</span>
                ) : null}
              </div>
              <p className="download__req">{platform.requirement}</p>
              <ol className="download__steps">
                {platform.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <div className="download__actions">
                {ready ? (
                  <>
                    <ButtonAnchor
                      variant={platform.id === mine ? "primary" : "secondary"}
                      href={desktopDownloadUrl(platform.id)}
                      startIcon={<Icon name="download" />}
                    >
                      {platform.id === "linux"
                        ? "Download .deb"
                        : `Download for ${platform.name}`}
                    </ButtonAnchor>
                    {platform.id === "linux" ? (
                      <ButtonAnchor
                        variant="secondary"
                        href={`${DESKTOP_DOWNLOAD_BASE}/${DESKTOP_LINUX_APPIMAGE}`}
                        startIcon={<Icon name="download" />}
                      >
                        Download AppImage
                      </ButtonAnchor>
                    ) : null}
                  </>
                ) : (
                  <Button variant="secondary" disabled>
                    {release.state === "checking"
                      ? "Checking…"
                      : "Not released yet"}
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      </section>

      <section className="container section">
        <ul className="download__perks">
          {PERKS.map((perk) => (
            <li key={perk.title}>
              <span className="writers__icon">
                <Icon name={perk.icon} size="1.3rem" />
              </span>
              <h3>{perk.title}</h3>
              <p>{perk.body}</p>
            </li>
          ))}
        </ul>
      </section>
    </PublicShell>
  );
}
