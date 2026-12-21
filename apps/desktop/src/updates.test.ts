import { describe, expect, it } from "vitest";
import { shouldCheckForUpdates } from "./updates";

describe("shouldCheckForUpdates", () => {
  it("checks in an installed Mac or Windows app", () => {
    expect(
      shouldCheckForUpdates({ isPackaged: true, platform: "darwin" }),
    ).toBe(true);
    expect(shouldCheckForUpdates({ isPackaged: true, platform: "win32" })).toBe(
      true,
    );
  });
  it("does not check in development", () => {
    expect(
      shouldCheckForUpdates({ isPackaged: false, platform: "darwin" }),
    ).toBe(false);
  });
  it("does not check on Linux", () => {
    expect(shouldCheckForUpdates({ isPackaged: true, platform: "linux" })).toBe(
      false,
    );
  });
  it("can be switched off", () => {
    expect(
      shouldCheckForUpdates({
        isPackaged: true,
        platform: "win32",
        disabled: "1",
      }),
    ).toBe(false);
  });
});
