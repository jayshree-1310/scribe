import { describe, expect, it } from "vitest";
import { parseTitleBarColors, safeCssColor } from "./titlebar";

describe("title bar colours", () => {
  it("accepts plain colours", () => {
    expect(safeCssColor("#0b1610")).toBe("#0b1610");
    expect(safeCssColor("rgb(11, 22, 16)")).toBe("rgb(11, 22, 16)");
    expect(safeCssColor("rgba(0, 0, 0, 0.5)")).toBe("rgba(0, 0, 0, 0.5)");
  });
  it("refuses anything else", () => {
    for (const bad of [
      "red; x",
      "url(http://x)",
      "var(--bg)",
      "",
      5,
      null,
      "#12",
      "rgb(1,2)",
    ]) {
      expect(safeCssColor(bad)).toBeNull();
    }
  });
  it("needs both colours", () => {
    expect(parseTitleBarColors({ color: "#000", symbolColor: "#fff" })).toEqual(
      { color: "#000", symbolColor: "#fff" },
    );
    expect(parseTitleBarColors({ color: "#000" })).toBeNull();
    expect(parseTitleBarColors("x")).toBeNull();
  });
});
