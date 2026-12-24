import { describe, expect, it } from "vitest";
import {
  desktopEntry,
  isSystemInstall,
  launchCommand,
  quoteExecArg,
} from "./linux-protocol";

describe("linux scribe:// registration", () => {
  it("names the scheme and ends the command with the link placeholder", () => {
    const entry = desktopEntry([
      "/opt/electron",
      "/home/me/scribe/apps/desktop",
    ]);
    expect(entry).toContain("MimeType=x-scheme-handler/scribe;");
    expect(entry).toContain(
      'Exec="/opt/electron" "/home/me/scribe/apps/desktop" %U',
    );
    expect(entry).toContain("Icon=scribe");
    expect(entry).toContain("StartupWMClass=scribe");
    expect(entry).not.toContain("NoDisplay");
  });
  it("quotes paths with spaces and special characters", () => {
    expect(quoteExecArg("/home/a b/Scribe.AppImage")).toBe(
      '"/home/a b/Scribe.AppImage"',
    );
    expect(quoteExecArg('/x"y$z`w\\v%')).toBe('"/x\\"y\\$z\\`w\\\\v%%"');
  });
  it("leaves a .deb install to its own entry, but not a copy run from a folder", () => {
    expect(isSystemInstall("/opt/Scribe/scribe")).toBe(true);
    expect(
      isSystemInstall(
        "/home/me/scribe/apps/desktop/release/linux-unpacked/scribe",
      ),
    ).toBe(false);
  });
  it("carries a separate profile over to the link handler", () => {
    expect(
      launchCommand({
        execPath: "/x/scribe",
        argv: ["--user-data-dir=/tmp/p", "--other"],
      }),
    ).toEqual(["/x/scribe", "--user-data-dir=/tmp/p"]);
  });
  it("uses the AppImage when there is one", () => {
    expect(
      launchCommand({
        appImage: "/h/Scribe.AppImage",
        execPath: "/tmp/.mount/scribe",
        argv: [],
      }),
    ).toEqual(["/h/Scribe.AppImage"]);
  });
  it("uses electron and the app folder in development, keeping --no-sandbox", () => {
    expect(
      launchCommand({
        execPath: "/e/electron",
        appPath: "/a",
        argv: ["x", "--no-sandbox"],
      }),
    ).toEqual(["/e/electron", "--no-sandbox", "/a"]);
    expect(
      launchCommand({ execPath: "/e/electron", appPath: "/a", argv: [] }),
    ).toEqual(["/e/electron", "/a"]);
  });
});
