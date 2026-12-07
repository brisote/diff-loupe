import type { ProjectSearchMatch, ProjectSearchResult } from "../api";
import { lineStarts } from "../diff/search";

export const FIND_HISTORY_KEY = "findInFilesHistory";
export const FIND_MASKS_KEY = "findInFilesMasks";
export const FIND_PREVIEW_HEIGHT_KEY = "findInFilesPreviewHeight";
export const MAX_HISTORY_ITEMS = 20;
export const DEFAULT_PREVIEW_HEIGHT = 272;
export const MIN_PREVIEW_HEIGHT = 120;
export const MAX_PREVIEW_HEIGHT = 420;
export const MAX_PREVIEW_CACHE = 30;

export type DirectoryValidation = { ok: true; value: string } | { ok: false; error: string };

export function validateSearchDirectory(raw: string): DirectoryValidation {
  const normalized = raw.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (normalized.length === 0) return { ok: true, value: "" };
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    return { ok: false, error: "Directory path must be relative to the repository root." };
  }
  const segments = normalized.split("/");
  if (segments.some((segment) => segment === "..")) {
    return { ok: false, error: "Directory path cannot contain '..' segments." };
  }
  if (segments.some((segment) => segment.toLowerCase() === ".git")) {
    return { ok: false, error: "Directory path cannot search inside '.git'." };
  }
  return { ok: true, value: normalized };
}

export function formatMatchSummary(result: ProjectSearchResult | null, query: string): string {
  if (!query || !result) return "";
  if (result.matchCount === 0) return "Nothing found";
  const matchWord = result.matchCount === 1 ? "match" : "matches";
  const fileWord = result.fileCount === 1 ? "file" : "files";
  const count = result.truncated ? `${result.matchCount}+` : String(result.matchCount);
  return `${count} ${matchWord} in ${result.fileCount} ${fileWord}`;
}

export function splitMatchLine(match: ProjectSearchMatch): {
  before: string;
  hit: string;
  after: string;
} {
  const chars = Array.from(match.lineText);
  const start = Math.max(0, Math.min(match.matchStart, chars.length));
  const end = Math.max(start, Math.min(match.matchEnd, chars.length));
  return {
    before: chars.slice(0, start).join(""),
    hit: chars.slice(start, end).join(""),
    after: chars.slice(end).join(""),
  };
}

export function parseHistory(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const items: string[] = [];
    for (const item of parsed) {
      if (typeof item === "string" && item.length > 0 && !seen.has(item)) {
        seen.add(item);
        items.push(item);
        if (items.length >= MAX_HISTORY_ITEMS) break;
      }
    }
    return items;
  } catch {
    return [];
  }
}

export function pushHistory(items: string[], entry: string, limit = MAX_HISTORY_ITEMS): string[] {
  if (entry.length === 0) return items;
  const next = [entry, ...items.filter((item) => item !== entry)];
  return next.slice(0, limit);
}

export function parsePreviewHeight(raw: string | null): number {
  if (!raw) return DEFAULT_PREVIEW_HEIGHT;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) return DEFAULT_PREVIEW_HEIGHT;
  return Math.max(MIN_PREVIEW_HEIGHT, Math.min(MAX_PREVIEW_HEIGHT, value));
}

export function previewMatchRange(
  text: string,
  match: ProjectSearchMatch,
): { from: number; to: number } | null {
  if (!text || match.line < 1 || match.length <= 0) return null;
  const starts = lineStarts(text);
  const lineIndex = match.line - 1;
  const lineStart = starts[lineIndex];
  if (lineStart === undefined) return null;
  const nextStart = starts[lineIndex + 1];
  const lineEnd = nextStart !== undefined ? nextStart - 1 : text.length;
  const lineSlice = text.slice(lineStart, lineEnd);
  const chars = Array.from(lineSlice);
  const colIndex = Math.max(0, Math.min(match.column - 1, chars.length));
  const endColIndex = Math.max(colIndex, Math.min(colIndex + match.length, chars.length));
  const prefixLen = chars.slice(0, colIndex).join("").length;
  const matchLen = chars.slice(colIndex, endColIndex).join("").length;
  if (matchLen <= 0) return null;
  const from = lineStart + prefixLen;
  const to = from + matchLen;
  if (to > text.length) return null;
  return { from, to };
}
