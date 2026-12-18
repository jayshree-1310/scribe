import { describe, expect, it } from "vitest";
import {
  DEFAULT_WEB_URL,
  externalUrlToOpen,
  findScribeLink,
  isInternalUrl,
  resolveWebUrl,
} from "./links";

describe("resolveWebUrl", () => {
  it("defaults to the deployed web app", () => {
    expect(resolveWebUrl(undefined)).toBe(DEFAULT_WEB_URL);
    expect(resolveWebUrl("")).toBe(DEFAULT_WEB_URL);
  });
  it("accepts a dev server address", () => {
    expect(resolveWebUrl("http://localhost:1302/some/path")).toBe(
      "http://localhost:1302",
    );
  });
  it("ignores anything that is not a web address", () => {
    expect(resolveWebUrl("not a url")).toBe(DEFAULT_WEB_URL);
    expect(resolveWebUrl("file:///etc/passwd")).toBe(DEFAULT_WEB_URL);
  });
});

describe("isInternalUrl", () => {
  const web = "https://scribe-web-7mpz.onrender.com";
  it("keeps the app's own pages in the window", () => {
    expect(isInternalUrl(`${web}/stories/1`, web)).toBe(true);
  });
  it("sends other sites, other schemes and look-alike hosts out", () => {
    expect(isInternalUrl("https://example.com", web)).toBe(false);
    expect(isInternalUrl("http://scribe-web-7mpz.onrender.com", web)).toBe(
      false,
    );
    expect(
      isInternalUrl("https://scribe-web-7mpz.onrender.com.evil.com", web),
    ).toBe(false);
    expect(isInternalUrl("garbage", web)).toBe(false);
  });
});

describe("externalUrlToOpen", () => {
  it("opens web addresses", () => {
    expect(externalUrlToOpen("https://example.com/a")).toBe(
      "https://example.com/a",
    );
  });
  it("refuses anything else", () => {
    expect(externalUrlToOpen("file:///etc/passwd")).toBeNull();
    expect(externalUrlToOpen("javascript:alert(1)")).toBeNull();
    expect(externalUrlToOpen("smb://host/share")).toBeNull();
    expect(externalUrlToOpen("nope")).toBeNull();
  });
});

describe("findScribeLink", () => {
  it("finds the link among the arguments", () => {
    expect(findScribeLink(["app", "--flag", "scribe://auth?code=1"])).toBe(
      "scribe://auth?code=1",
    );
    expect(findScribeLink(["app"])).toBeNull();
  });
});
