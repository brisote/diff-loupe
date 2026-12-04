import { describe, expect, it } from "vitest";
import {
  DEFAULT_PREVIEW_HEIGHT,
  formatMatchSummary,
  MAX_PREVIEW_HEIGHT,
  MIN_PREVIEW_HEIGHT,
  parseHistory,
  parsePreviewHeight,
  previewMatchRange,
  pushHistory,
  splitMatchLine,
  validateSearchDirectory,
} from "./findInFiles";

describe("findInFiles helpers", () => {
  it("formats match summaries for empty, singular, plural, and truncated results", () => {
    expect(formatMatchSummary(null, "foo")).toBe("");
    expect(
      formatMatchSummary({ matches: [], matchCount: 0, fileCount: 0, truncated: false }, ""),
    ).toBe("");
    expect(
      formatMatchSummary({ matches: [], matchCount: 0, fileCount: 0, truncated: false }, "foo"),
    ).toBe("Nothing found");
    expect(
      formatMatchSummary({ matches: [], matchCount: 1, fileCount: 1, truncated: false }, "foo"),
    ).toBe("1 match in 1 file");
    expect(
      formatMatchSummary({ matches: [], matchCount: 2, fileCount: 2, truncated: false }, "foo"),
    ).toBe("2 matches in 2 files");
    expect(
      formatMatchSummary({ matches: [], matchCount: 100, fileCount: 12, truncated: true }, "foo"),
    ).toBe("100+ matches in 12 files");
  });

  it("splits match lines safely including out-of-bounds offsets", () => {
    expect(
      splitMatchLine({
        file: "a.ts",
        line: 1,
        column: 7,
        length: 3,
        lineText: "const foo = 1;",
        matchStart: 6,
        matchEnd: 9,
      }),
    ).toEqual({ before: "const ", hit: "foo", after: " = 1;" });

    expect(
      splitMatchLine({
        file: "a.ts",
        line: 1,
        column: 1,
        length: 50,
        lineText: "short",
        matchStart: 2,
        matchEnd: 99,
      }),
    ).toEqual({ before: "sh", hit: "ort", after: "" });
  });

  it("parses and updates deduplicated history bounded to limit", () => {
    expect(parseHistory(null)).toEqual([]);
    expect(parseHistory("not-json")).toEqual([]);
    expect(parseHistory(JSON.stringify(["a", "", "b", "a", 42]))).toEqual(["a", "b"]);
    expect(pushHistory(["a", "b"], "b", 3)).toEqual(["b", "a"]);
    expect(pushHistory(["a", "b"], "c", 2)).toEqual(["c", "a"]);
    expect(pushHistory(["a"], "")).toEqual(["a"]);
  });

  it("parses and clamps preview height", () => {
    expect(parsePreviewHeight(null)).toBe(DEFAULT_PREVIEW_HEIGHT);
    expect(parsePreviewHeight("abc")).toBe(DEFAULT_PREVIEW_HEIGHT);
    expect(parsePreviewHeight("50")).toBe(MIN_PREVIEW_HEIGHT);
    expect(parsePreviewHeight("999")).toBe(MAX_PREVIEW_HEIGHT);
    expect(parsePreviewHeight("240")).toBe(240);
  });

  it("computes preview match range safely within text bounds", () => {
    const text = "first line\n  second match here\nthird";
    expect(
      previewMatchRange(text, {
        file: "a.txt",
        line: 2,
        column: 10,
        length: 5,
        lineText: "second match here",
        matchStart: 7,
        matchEnd: 12,
      }),
    ).toEqual({ from: 20, to: 25 });
    expect(text.slice(20, 25)).toBe("match");

    expect(
      previewMatchRange(text, {
        file: "a.txt",
        line: 99,
        column: 1,
        length: 5,
        lineText: "missing",
        matchStart: 0,
        matchEnd: 5,
      }),
    ).toBeNull();
  });

  it("validates and normalizes directory paths", () => {
    expect(validateSearchDirectory("")).toEqual({ ok: true, value: "" });
    expect(validateSearchDirectory("  src\\main\\  ")).toEqual({ ok: true, value: "src/main" });
    expect(validateSearchDirectory("/etc/passwd").ok).toBe(false);
    expect(validateSearchDirectory("C:\\repo\\src").ok).toBe(false);
    expect(validateSearchDirectory("../secret").ok).toBe(false);
    expect(validateSearchDirectory("src/../other").ok).toBe(false);
    expect(validateSearchDirectory(".git/hooks").ok).toBe(false);
    expect(validateSearchDirectory(".GIT/config").ok).toBe(false);
  });
});
