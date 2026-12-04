import type { Extension, Text } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type ProjectFile,
  type ProjectSearchArgs,
  type ProjectSearchMatch,
  type ProjectSearchResult,
  toApiError,
} from "../api";
import { fileIcon } from "../changes/fileIcons";
import { CodePane, type Decorate } from "../diff/CodePane";
import { layout, lineHeight } from "../diff/geometry";
import { LineNumbers } from "../diff/LineNumbers";
import { type PaneMatch, searchDecorations } from "../diff/search";
import { Dialog } from "../lib/dialog";
import { Checkbox } from "../lib/fields";
import { Icon } from "../lib/icon";
import { MenuRow } from "../lib/list";
import { splitPath } from "../lib/paths";
import { hasModifier, usePlatform } from "../lib/platform";
import { Popup, useBelow } from "../lib/popup";
import { Splitter } from "../main-window/Splitter";
import {
  DEFAULT_PREVIEW_HEIGHT,
  FIND_HISTORY_KEY,
  FIND_MASKS_KEY,
  FIND_PREVIEW_HEIGHT_KEY,
  formatMatchSummary,
  MAX_PREVIEW_CACHE,
  MAX_PREVIEW_HEIGHT,
  MIN_PREVIEW_HEIGHT,
  parseHistory,
  parsePreviewHeight,
  previewMatchRange,
  pushHistory,
  splitMatchLine,
  validateSearchDirectory,
} from "../project/findInFiles";
import { useApp } from "../state/context";

const rowHeight = 24;
const debounceMs = 150;
const targetLineDeco = Decoration.line({ class: "is-target-line" });

function Check({ on }: { on: boolean }) {
  return on ? (
    <svg className="app-check" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M4 8.2 6.8 11 12 5.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ) : (
    <span className="app-check" />
  );
}

export function FindInFilesDialog() {
  const platform = usePlatform();
  const backend = useApp((state) => state.backend);
  const repo = useApp((state) => state.repo);
  const initialDir = useApp((state) => state.findInFilesDir);
  const workspaceMode = useApp((state) => state.workspaceMode);
  const setWorkspaceMode = useApp((state) => state.setWorkspaceMode);
  const showDialog = useApp((state) => state.showDialog);
  const expandProjectParents = useApp((state) => state.expandProjectParents);
  const selectProjectFile = useApp((state) => state.selectProjectFile);

  const [query, setQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [multiline, setMultiline] = useState(false);
  const [scope, setScope] = useState<"project" | "directory">(
    initialDir !== null ? "directory" : "project",
  );
  const [directory, setDirectory] = useState(initialDir ?? "");
  const [recursive, setRecursive] = useState(true);
  const [maskEnabled, setMaskEnabled] = useState(false);
  const [fileMask, setFileMask] = useState("*.java");
  const [includeIgnored, setIncludeIgnored] = useState(false);
  const [pinned, setPinned] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [maskOpen, setMaskOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [maskHistory, setMaskHistory] = useState<string[]>([]);
  const [previewHeight, setPreviewHeight] = useState(DEFAULT_PREVIEW_HEIGHT);

  const [result, setResult] = useState<ProjectSearchResult | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [searchVersion, setSearchVersion] = useState(0);

  const [previewFile, setPreviewFile] = useState<ProjectFile | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewScroll, setPreviewScroll] = useState({ top: 0, height: 0 });

  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const historyButtonRef = useRef<HTMLButtonElement>(null);
  const maskButtonRef = useRef<HTMLButtonElement>(null);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const previewView = useRef<EditorView | null>(null);
  const previewObserver = useRef<ResizeObserver | null>(null);
  const previewFrame = useRef(0);
  const previewCache = useRef<Map<string, ProjectFile>>(new Map());
  const historyRef = useRef<string[]>([]);
  const maskHistoryRef = useRef<string[]>([]);
  const searchSeq = useRef(0);
  const previewSeq = useRef(0);
  const repoPath = repo?.path ?? null;
  const repoPathRef = useRef(repoPath);
  repoPathRef.current = repoPath;

  const historyStyle = useBelow(historyButtonRef, 320);
  const maskStyle = useBelow(maskButtonRef, 160);
  const filterStyle = useBelow(filterButtonRef, 220);

  const focusInput = useCallback(() => {
    if (multiline) {
      textareaRef.current?.focus();
    } else {
      inputRef.current?.focus();
    }
  }, [multiline]);

  useEffect(() => {
    focusInput();
  }, [focusInput]);

  useEffect(() => {
    if (initialDir !== null) {
      setScope("directory");
      setDirectory(initialDir);
    }
  }, [initialDir]);

  useEffect(() => {
    if (repoPath !== null) {
      previewCache.current.clear();
    }
  }, [repoPath]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      backend.call("get_ui_value", { key: FIND_HISTORY_KEY }).catch(() => null),
      backend.call("get_ui_value", { key: FIND_MASKS_KEY }).catch(() => null),
      backend.call("get_ui_value", { key: FIND_PREVIEW_HEIGHT_KEY }).catch(() => null),
    ]).then(([savedHistory, savedMasks, savedHeight]) => {
      if (cancelled) return;
      const parsedHistory = parseHistory(savedHistory);
      const parsedMasks = parseHistory(savedMasks);
      historyRef.current = parsedHistory;
      maskHistoryRef.current = parsedMasks;
      setHistory(parsedHistory);
      setMaskHistory(parsedMasks);
      if (parsedMasks[0]) setFileMask(parsedMasks[0]);
      setPreviewHeight(parsePreviewHeight(savedHeight));
    });
    return () => {
      cancelled = true;
    };
  }, [backend]);

  useEffect(() => {
    if (!repoPath || query.length === 0) {
      searchSeq.current += 1;
      setResult(null);
      setSearchError(null);
      setSelectedIndex(0);
      return;
    }
    const dirCheck = scope === "directory" ? validateSearchDirectory(directory) : null;
    if (dirCheck && !dirCheck.ok) {
      searchSeq.current += 1;
      setResult(null);
      setSelectedIndex(0);
      setSearchError(dirCheck.error);
      return;
    }
    const validatedDir = dirCheck?.ok ? dirCheck.value : undefined;
    const timer = window.setTimeout(() => {
      const req = ++searchSeq.current;
      const activeRepo = repoPath;
      const trimmedMask = fileMask.trim();
      previewCache.current.clear();
      const args: ProjectSearchArgs = {
        path: activeRepo,
        query,
        matchCase,
        wholeWord,
        regex,
        recursive: scope === "directory" ? recursive : true,
        includeIgnored,
        ...(scope === "directory" ? { directory: validatedDir } : {}),
        ...(maskEnabled && trimmedMask ? { fileMask: trimmedMask } : {}),
      };
      void backend
        .call("search_project_files", args)
        .then((next) => {
          if (req !== searchSeq.current || repoPathRef.current !== activeRepo) return;
          previewCache.current.clear();
          setResult(next);
          setSearchError(null);
          setSelectedIndex(0);
          setSearchVersion((version) => version + 1);
        })
        .catch((error) => {
          if (req !== searchSeq.current || repoPathRef.current !== activeRepo) return;
          setResult(null);
          setSelectedIndex(0);
          setSearchError(toApiError(error).message);
        });
    }, debounceMs);
    return () => {
      window.clearTimeout(timer);
      searchSeq.current += 1;
    };
  }, [
    backend,
    repoPath,
    query,
    matchCase,
    wholeWord,
    regex,
    scope,
    directory,
    recursive,
    maskEnabled,
    fileMask,
    includeIgnored,
  ]);

  const matches = result?.matches ?? [];
  const activeIndex = matches.length > 0 ? Math.min(selectedIndex, matches.length - 1) : -1;
  const selectedMatch = activeIndex >= 0 ? (matches[activeIndex] ?? null) : null;

  const virtualizer = useVirtualizer({
    count: matches.length,
    getScrollElement: () => resultsRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
    initialRect: { width: 800, height: 220 },
  });

  const selectedFile = selectedMatch?.file ?? null;

  useEffect(() => {
    if (searchVersion < 0 || !repoPath || !selectedFile) {
      previewSeq.current += 1;
      setPreviewFile(null);
      setPreviewError(null);
      return;
    }
    const cached = previewCache.current.get(selectedFile);
    if (cached) {
      previewSeq.current += 1;
      setPreviewFile(cached);
      setPreviewError(null);
      return;
    }
    const req = ++previewSeq.current;
    const activeRepo = repoPath;
    setPreviewFile(null);
    setPreviewError(null);
    void backend
      .call("read_project_file", { path: activeRepo, file: selectedFile })
      .then((loaded) => {
        if (req !== previewSeq.current || repoPathRef.current !== activeRepo) return;
        const cache = previewCache.current;
        if (cache.size >= MAX_PREVIEW_CACHE) {
          const oldest = cache.keys().next().value;
          if (oldest !== undefined) cache.delete(oldest);
        }
        cache.set(selectedFile, loaded);
        setPreviewFile(loaded);
        setPreviewError(null);
      })
      .catch((error) => {
        if (req !== previewSeq.current || repoPathRef.current !== activeRepo) return;
        setPreviewFile(null);
        setPreviewError(toApiError(error).message);
      });
  }, [backend, repoPath, selectedFile, searchVersion]);

  const measurePreview = useCallback(() => {
    cancelAnimationFrame(previewFrame.current);
    previewFrame.current = requestAnimationFrame(() => {
      const element = previewView.current?.scrollDOM;
      setPreviewScroll({ top: element?.scrollTop ?? 0, height: element?.clientHeight ?? 0 });
    });
  }, []);

  useEffect(() => {
    return () => {
      cancelAnimationFrame(previewFrame.current);
      previewObserver.current?.disconnect();
      previewObserver.current = null;
    };
  }, []);

  useEffect(() => {
    if (previewHeight >= 0) measurePreview();
  }, [previewHeight, measurePreview]);

  const onPreviewView = useCallback(
    (_id: string, created: EditorView | null) => {
      previewObserver.current?.disconnect();
      previewObserver.current = null;
      previewView.current = created;
      if (created && typeof ResizeObserver !== "undefined") {
        const observer = new ResizeObserver(() => measurePreview());
        observer.observe(created.scrollDOM);
        previewObserver.current = observer;
      }
      measurePreview();
    },
    [measurePreview],
  );

  const onPreviewScroll = useCallback(() => measurePreview(), [measurePreview]);
  const noopExpand = useCallback(() => undefined, []);
  const emptyHidden = useMemo<[]>(() => [], []);

  const previewText = previewFile?.content === "text" ? previewFile.text : "";
  const previewLineCount = useMemo(
    () => (previewText ? previewText.split("\n").length : 1),
    [previewText],
  );
  const previewMap = useMemo(() => layout(previewLineCount, []), [previewLineCount]);

  const highlightLine =
    selectedMatch && previewFile?.content === "text" && previewFile.path === selectedMatch.file
      ? selectedMatch.line
      : null;

  const previewDecorate = useCallback<Decorate>(
    (doc: Text) => {
      if (!highlightLine || highlightLine < 1 || highlightLine > doc.lines) return [];
      return [targetLineDeco.range(doc.line(highlightLine).from)];
    },
    [highlightLine],
  );

  const previewSearchDecos = useMemo(() => {
    if (!selectedMatch || !previewFile || previewFile.content !== "text") return [];
    if (previewFile.path !== selectedMatch.file) return [];
    const range = previewMatchRange(previewFile.text, selectedMatch);
    if (!range) return [];
    const active: PaneMatch = {
      side: "unified",
      from: range.from,
      to: range.to,
      line: selectedMatch.line - 1,
    };
    return searchDecorations([active], active);
  }, [selectedMatch, previewFile]);

  useEffect(() => {
    if (!selectedMatch || !previewFile || previewFile.content !== "text") return;
    if (previewFile.path !== selectedMatch.file) return;
    const frameId = requestAnimationFrame(() => {
      const editor = previewView.current;
      if (!editor) return;
      const lineNum = Math.max(1, Math.min(selectedMatch.line, editor.state.doc.lines));
      const lineInfo = editor.state.doc.line(lineNum);
      editor.dispatch({
        effects: EditorView.scrollIntoView(lineInfo.from, { y: "center" }),
      });
      measurePreview();
    });
    return () => cancelAnimationFrame(frameId);
  }, [selectedMatch, previewFile, measurePreview]);

  const recordHistory = useCallback(
    (entry: string) => {
      if (entry.length === 0) return;
      const next = pushHistory(historyRef.current, entry);
      historyRef.current = next;
      setHistory(next);
      void backend
        .call("set_ui_value", { key: FIND_HISTORY_KEY, value: JSON.stringify(next) })
        .catch(() => undefined);
    },
    [backend],
  );

  const recordMask = useCallback(
    (entry: string) => {
      if (entry.length === 0) return;
      const next = pushHistory(maskHistoryRef.current, entry);
      maskHistoryRef.current = next;
      setMaskHistory(next);
      void backend
        .call("set_ui_value", { key: FIND_MASKS_KEY, value: JSON.stringify(next) })
        .catch(() => undefined);
    },
    [backend],
  );

  const savePreviewHeight = useCallback(
    (height: number) => {
      void backend
        .call("set_ui_value", { key: FIND_PREVIEW_HEIGHT_KEY, value: String(height) })
        .catch(() => undefined);
    },
    [backend],
  );

  const close = useCallback(() => showDialog(null), [showDialog]);

  const openMatch = useCallback(
    (match: ProjectSearchMatch) => {
      recordHistory(query);
      if (maskEnabled && fileMask.trim()) recordMask(fileMask.trim());
      if (workspaceMode !== "files") setWorkspaceMode("files");
      void expandProjectParents(match.file);
      void selectProjectFile(match.file, match.line);
      if (!pinned) showDialog(null);
    },
    [
      recordHistory,
      query,
      maskEnabled,
      fileMask,
      recordMask,
      workspaceMode,
      setWorkspaceMode,
      expandProjectParents,
      selectProjectFile,
      pinned,
      showDialog,
    ],
  );

  const selectedMatchRef = useRef<ProjectSearchMatch | null>(selectedMatch);
  selectedMatchRef.current = selectedMatch;
  const openMatchRef = useRef(openMatch);
  openMatchRef.current = openMatch;

  const previewExtraExtensions = useMemo<Extension[]>(
    () => [
      EditorView.domEventHandlers({
        dblclick(event, view) {
          const current = selectedMatchRef.current;
          if (!current) return false;
          const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
          const line = pos !== null ? view.state.doc.lineAt(pos).number : current.line;
          openMatchRef.current({ ...current, line });
          return true;
        },
      }),
    ],
    [],
  );

  const stepSelection = (delta: number) => {
    if (matches.length === 0) return;
    const next = Math.max(0, Math.min(matches.length - 1, activeIndex + delta));
    setSelectedIndex(next);
    virtualizer.scrollToIndex(next);
  };

  const onQueryKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.altKey && !event.ctrlKey && !event.metaKey) {
      if (event.code === "KeyC") {
        event.preventDefault();
        setMatchCase((value) => !value);
        return;
      }
      if (event.code === "KeyW") {
        event.preventDefault();
        setWholeWord((value) => !value);
        return;
      }
      if (event.code === "KeyX") {
        event.preventDefault();
        setRegex((value) => !value);
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        setMultiline((value) => !value);
        return;
      }
    }
    if (!multiline && event.key === "ArrowDown" && matches.length > 0) {
      event.preventDefault();
      stepSelection(1);
      return;
    }
    if (!multiline && event.key === "ArrowUp" && matches.length > 0) {
      event.preventDefault();
      stepSelection(-1);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && (!multiline || hasModifier(platform, event))) {
      event.preventDefault();
      if (selectedMatch) {
        openMatch(selectedMatch);
      } else if (query.length > 0) {
        recordHistory(query);
      }
    }
  };

  const rowIndexOf = (target: EventTarget | null): number | null => {
    if (!(target instanceof Element)) return null;
    const row = target.closest("[data-index]");
    if (!row) return null;
    const raw = row.getAttribute("data-index");
    if (raw === null) return null;
    const index = Number.parseInt(raw, 10);
    return Number.isInteger(index) && index >= 0 && index < matches.length ? index : null;
  };

  const onResultsClick = (event: MouseEvent<HTMLDivElement>) => {
    const index = rowIndexOf(event.target);
    if (index !== null) setSelectedIndex(index);
  };

  const onResultsDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    const index = rowIndexOf(event.target);
    const match = index !== null ? matches[index] : undefined;
    if (match) openMatch(match);
  };

  const onResultsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (matches.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      stepSelection(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      stepSelection(-1);
    } else if (event.key === "Enter" && selectedMatch) {
      event.preventDefault();
      openMatch(selectedMatch);
    }
  };

  if (!repo) return null;

  const summary = formatMatchSummary(result, query);
  const previewPath = selectedMatch ? splitPath(selectedMatch.file) : null;

  return (
    <Dialog
      label="Find in Files"
      className="dl-find-dialog"
      onClose={close}
      onBackdropClick={pinned ? undefined : close}
    >
      <div className="dl-find-head">
        <span className="dl-find-title">Find in Files</span>
        <span className="dl-find-summary">{summary}</span>
        <span className="dl-toolbar-spacer" />
        <span className="dl-find-mask-wrap">
          <Checkbox label="File mask:" checked={maskEnabled} onChange={setMaskEnabled} />
          <span className={`dl-find-mask${maskEnabled ? "" : " is-disabled"}`}>
            <input
              value={fileMask}
              aria-label="File mask"
              disabled={!maskEnabled}
              onChange={(event) => setFileMask(event.target.value)}
            />
            <button
              ref={maskButtonRef}
              className="dl-find-mask-btn"
              type="button"
              aria-label="Recent file masks"
              disabled={!maskEnabled}
              onClick={() => setMaskOpen((open) => !open)}
            >
              <Icon name="general-chevronDown" />
            </button>
          </span>
        </span>
        <button
          ref={filterButtonRef}
          className={`dl-tbtn${includeIgnored ? " is-toggled" : ""}`}
          type="button"
          aria-label="Filter"
          title="Filter"
          onClick={() => setFilterOpen((open) => !open)}
        >
          <Icon name="general-filter" />
        </button>
        <button
          className={`dl-tbtn dl-find-icon${pinned ? " is-toggled" : ""}`}
          type="button"
          aria-label="Pin window"
          aria-pressed={pinned}
          title="Pin window"
          onClick={() => setPinned((value) => !value)}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5.5 2.5h5M6.5 2.5l-.5 4.5-2 2v1h8v-1l-2-2-.5-4.5M8 10v4" />
          </svg>
        </button>
      </div>

      <div className={`dl-find-query${searchError ? " is-error" : ""}`}>
        <button
          ref={historyButtonRef}
          className="dl-find-history"
          type="button"
          aria-label="Search history"
          title="Search history"
          onClick={() => setHistoryOpen((open) => !open)}
        >
          <Icon name="general-search" />
          <svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true">
            <path d="M1.5 3l2.5 2.5L6.5 3z" />
          </svg>
        </button>
        {multiline ? (
          <textarea
            ref={textareaRef}
            className="dl-find-input"
            rows={3}
            aria-label="Search query"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onQueryKeyDown}
          />
        ) : (
          <input
            ref={inputRef}
            className="dl-find-input"
            aria-label="Search query"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onQueryKeyDown}
          />
        )}
        <span className="dl-find-controls">
          <button
            className="dl-tbtn"
            type="button"
            aria-label="Clear"
            title="Clear"
            onClick={() => {
              setQuery("");
              focusInput();
            }}
          >
            <Icon name="general-close" />
          </button>
          <button
            className={`dl-tbtn dl-find-icon${multiline ? " is-toggled" : ""}`}
            type="button"
            aria-label="New line"
            aria-pressed={multiline}
            title="New line"
            onClick={() => setMultiline((value) => !value)}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12.5 4.5v4h-8M7 6L4.5 8.5 7 11" />
            </svg>
          </button>
          <button
            className={`dl-tbtn dl-find-opt${matchCase ? " is-toggled" : ""}`}
            type="button"
            aria-label="Match Case"
            aria-pressed={matchCase}
            title="Match Case"
            onClick={() => setMatchCase((value) => !value)}
          >
            Cc
          </button>
          <button
            className={`dl-tbtn dl-find-opt${wholeWord ? " is-toggled" : ""}`}
            type="button"
            aria-label="Words"
            aria-pressed={wholeWord}
            title="Words"
            onClick={() => setWholeWord((value) => !value)}
          >
            W
          </button>
          <button
            className={`dl-tbtn dl-find-opt${regex ? " is-toggled" : ""}`}
            type="button"
            aria-label="Regex"
            aria-pressed={regex}
            title="Regex"
            onClick={() => setRegex((value) => !value)}
          >
            .*
          </button>
        </span>
      </div>

      {searchError && (
        <div className="dl-find-error" role="alert">
          {searchError}
        </div>
      )}

      <div className="dl-find-scopes" role="tablist" aria-label="Search scope">
        <button
          className={`dl-find-scope${scope === "project" ? " is-selected" : ""}`}
          type="button"
          role="tab"
          aria-selected={scope === "project"}
          onClick={() => setScope("project")}
        >
          In Project
        </button>
        <button
          className={`dl-find-scope${scope === "directory" ? " is-selected" : ""}`}
          type="button"
          role="tab"
          aria-selected={scope === "directory"}
          onClick={() => setScope("directory")}
        >
          Directory
        </button>
      </div>

      {scope === "directory" && (
        <div className="dl-find-dir-row">
          <input
            className="dl-field dl-find-dir-field"
            aria-label="Directory path"
            placeholder="Relative directory path"
            value={directory}
            onChange={(event) => setDirectory(event.target.value)}
          />
          <Checkbox label="Recursively" checked={recursive} onChange={setRecursive} />
        </div>
      )}

      <div
        ref={resultsRef}
        className="dl-find-results"
        role="listbox"
        aria-label="Search results"
        tabIndex={0}
        onClick={onResultsClick}
        onDoubleClick={onResultsDoubleClick}
        onKeyDown={onResultsKeyDown}
      >
        <div className="app-virtual" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const match = matches[virtualRow.index];
            if (!match) return null;
            const isSelected = virtualRow.index === activeIndex;
            const { before, hit, after } = splitMatchLine(match);
            const { name } = splitPath(match.file);
            return (
              <div
                key={`${match.file}:${match.line}:${match.column}:${virtualRow.index}`}
                className={`dl-find-row app-virtual-row${isSelected ? " is-selected" : ""}`}
                style={{ transform: `translateY(${virtualRow.start}px)` }}
                role="option"
                aria-selected={isSelected}
                tabIndex={-1}
                data-index={virtualRow.index}
              >
                <span className="dl-find-code">
                  {before}
                  {hit && <span className="dl-find-hl">{hit}</span>}
                  {after}
                </span>
                <span className="dl-find-loc">{`${name} ${match.line}`}</span>
              </div>
            );
          })}
        </div>
      </div>

      <Splitter
        vertical
        width={previewHeight}
        min={MIN_PREVIEW_HEIGHT}
        max={MAX_PREVIEW_HEIGHT}
        label="Resize preview pane"
        className="dl-find-split app-hsplit"
        onResize={setPreviewHeight}
        onResizeEnd={savePreviewHeight}
      />

      <div className="dl-find-preview" style={{ flexBasis: previewHeight }}>
        {selectedMatch && previewPath ? (
          <>
            <div className="dl-find-preview-head">
              <span className={`dl-i ${fileIcon(selectedMatch.file)}`} aria-hidden="true" />
              <span className="dl-find-preview-name">{previewPath.name}</span>
              {previewPath.folder && (
                <span className="dl-find-preview-path">{previewPath.folder}</span>
              )}
            </div>
            <div className="dl-find-preview-code app-find-preview-code">
              {previewError ? (
                <div className="dl-empty app-fill">
                  <span className="dl-empty-title">The file could not be read</span>
                  <span>{previewError}</span>
                </div>
              ) : !previewFile ? (
                <div className="dl-empty app-fill">
                  <span>Loading preview…</span>
                </div>
              ) : previewFile.content !== "text" ? (
                <div className="dl-empty app-fill">
                  <span>Cannot preview this file</span>
                </div>
              ) : (
                <div className="app-file-grid">
                  <LineNumbers
                    map={previewMap}
                    label={(line) => String(line + 1)}
                    lineClass={(line) => (highlightLine === line + 1 ? " is-target-line" : "")}
                    top={previewScroll.top}
                    height={previewScroll.height || previewLineCount * lineHeight}
                    className="is-project"
                  />
                  <div className="app-diff-right">
                    <CodePane
                      id="find-preview"
                      text={previewFile.text}
                      path={previewFile.path}
                      label={previewPath.name}
                      editable={false}
                      decorate={previewDecorate}
                      searchDecorations={previewSearchDecos}
                      extraExtensions={previewExtraExtensions}
                      hidden={emptyHidden}
                      onView={onPreviewView}
                      onScroll={onPreviewScroll}
                      onExpand={noopExpand}
                    />
                  </div>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="dl-empty app-fill">
            <span>{query ? "Nothing to preview" : "Type to search across files"}</span>
          </div>
        )}
      </div>

      {historyOpen && (
        <Popup
          label="Search history"
          role="menu"
          className="app-find-history-popup"
          anchor={historyButtonRef}
          style={historyStyle}
          onClose={() => setHistoryOpen(false)}
        >
          {history.length === 0 ? (
            <div className="dl-empty">No recent searches</div>
          ) : (
            history.map((item) => (
              <MenuRow
                key={item}
                onActivate={() => {
                  setQuery(item);
                  setHistoryOpen(false);
                  focusInput();
                }}
              >
                <span className="dl-row-name">{item}</span>
              </MenuRow>
            ))
          )}
        </Popup>
      )}

      {maskOpen && (
        <Popup
          label="Recent file masks"
          role="menu"
          className="app-find-mask-popup"
          anchor={maskButtonRef}
          style={maskStyle}
          onClose={() => setMaskOpen(false)}
        >
          {maskHistory.length === 0 ? (
            <div className="dl-empty">No recent masks</div>
          ) : (
            maskHistory.map((item) => (
              <MenuRow
                key={item}
                onActivate={() => {
                  setFileMask(item);
                  setMaskOpen(false);
                }}
              >
                <span className="dl-row-name">{item}</span>
              </MenuRow>
            ))
          )}
        </Popup>
      )}

      {filterOpen && (
        <Popup
          label="Search filter"
          role="menu"
          className="app-find-popup"
          anchor={filterButtonRef}
          style={filterStyle}
          onClose={() => setFilterOpen(false)}
        >
          <MenuRow
            onActivate={() => {
              setIncludeIgnored((value) => !value);
              setFilterOpen(false);
            }}
          >
            <Check on={includeIgnored} />
            <span className="dl-row-name">Include gitignored files</span>
          </MenuRow>
        </Popup>
      )}
    </Dialog>
  );
}
