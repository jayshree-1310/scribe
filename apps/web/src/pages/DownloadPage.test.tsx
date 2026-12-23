import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DownloadPage } from "./DownloadPage";
import { AuthContext, type AuthContextValue } from "../lib/auth";
import { ThemeContext, type ThemeContextValue } from "../lib/theme";
import { detectDesktopPlatform, desktopDownloadUrl } from "../lib/downloads";
import { fakeApi } from "../test/fake-api";

const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";
const WIN =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148";

describe("detectDesktopPlatform", () => {
  it("tells Mac, Windows and everything else apart", () => {
    expect(detectDesktopPlatform(MAC)).toBe("mac");
    expect(detectDesktopPlatform(WIN)).toBe("windows");
    expect(detectDesktopPlatform(IPHONE, 5)).toBeNull();
    expect(
      detectDesktopPlatform(
        "Mozilla/5.0 (X11; Ubuntu; Linux x86_64) Chrome/130",
      ),
    ).toBe("linux");
    expect(
      detectDesktopPlatform(
        "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/130",
      ),
    ).toBeNull();
    expect(
      detectDesktopPlatform("Mozilla/5.0 (Linux; Android 14) Mobile"),
    ).toBeNull();
  });
  it("does not take an iPad that calls itself a Mac for a Mac", () => {
    expect(detectDesktopPlatform(MAC, 5)).toBeNull();
  });
});

describe("DownloadPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as { scribeDesktop?: unknown }).scribeDesktop;
  });

  function show(release: "found" | "none" = "found") {
    fakeApi();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        release === "found"
          ? new Response(JSON.stringify({ tag_name: "desktop-v0.1.0" }), {
              status: 200,
            })
          : new Response("{}", { status: 404 }),
      ),
    );
    const auth = {
      session: null,
      initialising: false,
    } as unknown as AuthContextValue;
    const theme = {
      resolved: "light",
      toggle: () => {},
    } as unknown as ThemeContextValue;
    return render(
      <ThemeContext.Provider value={theme}>
        <AuthContext.Provider value={auth}>
          <MemoryRouter initialEntries={["/download"]}>
            <DownloadPage />
          </MemoryRouter>
        </AuthContext.Provider>
      </ThemeContext.Provider>,
    );
  }

  it("offers both installers from the release address", async () => {
    show();
    const mac = await screen.findByRole("link", { name: /download for mac/i });
    const win = screen.getByRole("link", { name: /download for windows/i });
    expect(mac.getAttribute("href")).toBe(desktopDownloadUrl("mac"));
    const linux = screen.getAllByRole("link", { name: /\.deb/i })[0]!;
    expect(linux.getAttribute("href")).toMatch(/Scribe-linux-amd64\.deb$/);
    expect(
      screen.getByRole("link", { name: /appimage/i }).getAttribute("href"),
    ).toMatch(/Scribe-linux-x64\.AppImage$/);
    expect(win.getAttribute("href")).toBe(desktopDownloadUrl("windows"));
    expect(desktopDownloadUrl("mac")).toMatch(
      /\/latest\/download\/Scribe-mac-universal\.dmg$/,
    );
  });

  it("says so, and links nowhere, until a release exists", async () => {
    show("none");
    expect(
      await screen.findByText(/first desktop release is not out yet/i),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: /download/i })).toBeNull();
    expect(
      screen.getAllByRole("button", { name: /not released yet/i }).length,
    ).toBe(3);
  });

  it("does not show itself inside the desktop app", () => {
    (window as { scribeDesktop?: unknown }).scribeDesktop = {
      platform: "darwin",
      openSignIn: () => Promise.reject(new Error("unused")),
    };
    show();
    expect(
      screen.queryByRole("link", { name: /download for mac/i }),
    ).toBeNull();
  });
});
