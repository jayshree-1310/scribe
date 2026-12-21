import { describe, expect, it, vi } from "vitest";
import { SignInCoordinator } from "./signin";
import { parseAuthLink } from "./links";

describe("parseAuthLink", () => {
  it("reads code and state", () => {
    expect(parseAuthLink("scribe://auth?code=abc&state=xyz")).toEqual({
      code: "abc",
      state: "xyz",
    });
  });
  it("refuses other links", () => {
    expect(parseAuthLink("scribe://other?code=abc&state=xyz")).toBeNull();
    expect(parseAuthLink("https://auth/?code=abc&state=xyz")).toBeNull();
    expect(parseAuthLink("scribe://auth?code=abc")).toBeNull();
    expect(parseAuthLink("nonsense")).toBeNull();
  });
});

describe("SignInCoordinator", () => {
  function start(c: SignInCoordinator) {
    let state = "";
    const promise = c.begin((s) => (state = s));
    return { promise, state };
  }

  it("resolves when the link carries its state", async () => {
    const c = new SignInCoordinator();
    const { promise, state } = start(c);
    expect(c.accept(`scribe://auth?code=c1&state=${state}`)).toBe(true);
    await expect(promise).resolves.toEqual({ code: "c1", state });
  });

  it("ignores a link with another state, and still accepts the right one", async () => {
    const c = new SignInCoordinator();
    const { promise, state } = start(c);
    expect(c.accept("scribe://auth?code=c1&state=wrong")).toBe(false);
    expect(c.accept(`scribe://auth?code=c2&state=${state}`)).toBe(true);
    await expect(promise).resolves.toMatchObject({ code: "c2" });
  });

  it("ignores links when no sign-in was started", () => {
    expect(new SignInCoordinator().accept("scribe://auth?code=c&state=s")).toBe(
      false,
    );
  });

  it("accepts a link only once", async () => {
    const c = new SignInCoordinator();
    const { promise, state } = start(c);
    const link = `scribe://auth?code=c1&state=${state}`;
    expect(c.accept(link)).toBe(true);
    await promise;
    expect(c.accept(link)).toBe(false);
  });

  it("cancels the earlier attempt when started again", async () => {
    const c = new SignInCoordinator();
    const first = start(c);
    const firstDone = expect(first.promise).rejects.toThrow("started again");
    start(c);
    await firstDone;
    expect(c.accept(`scribe://auth?code=c&state=${first.state}`)).toBe(false);
  });

  it("times out", async () => {
    vi.useFakeTimers();
    try {
      const c = new SignInCoordinator(1000);
      const { promise } = start(c);
      const done = expect(promise).rejects.toThrow("timed out");
      await vi.advanceTimersByTimeAsync(1001);
      await done;
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects when the browser cannot be opened", async () => {
    const c = new SignInCoordinator();
    await expect(
      c.begin(() => {
        throw new Error("no browser");
      }),
    ).rejects.toThrow("no browser");
  });
});
