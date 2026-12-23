import { describe, expect, it } from "vitest";
import { restoreBounds } from "./window-state";

const screen = { x: 0, y: 0, width: 1920, height: 1080 };

describe("restoreBounds", () => {
  it("falls back to the default size when nothing usable was saved", () => {
    expect(restoreBounds(null, [screen])).toEqual({
      size: { width: 1280, height: 860 },
      maximized: false,
    });
    expect(restoreBounds({ width: "wide" }, [screen]).size.width).toBe(1280);
  });
  it("restores size, position and maximised state", () => {
    expect(
      restoreBounds(
        { x: 100, y: 80, width: 1000, height: 700, maximized: true },
        [screen],
      ),
    ).toEqual({
      size: { width: 1000, height: 700 },
      position: { x: 100, y: 80 },
      maximized: true,
    });
  });
  it("drops a position that is now off every screen", () => {
    const r = restoreBounds({ x: 3000, y: 100, width: 1000, height: 700 }, [
      screen,
    ]);
    expect(r.position).toBeUndefined();
    expect(r.size).toEqual({ width: 1000, height: 700 });
  });
  it("keeps a position on a second screen that is still there", () => {
    const second = { x: 1920, y: 0, width: 1920, height: 1080 };
    expect(
      restoreBounds({ x: 2100, y: 50, width: 900, height: 700 }, [
        screen,
        second,
      ]).position,
    ).toEqual({ x: 2100, y: 50 });
  });
  it("never goes below the minimum size", () => {
    expect(restoreBounds({ width: 10, height: 10 }, [screen]).size).toEqual({
      width: 420,
      height: 600,
    });
  });
});
