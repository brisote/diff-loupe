import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ProjectFile, ProjectSearchArgs, ProjectSearchResult } from "../api";
import type { Handler } from "../api/fake";
import { fakeCore, renderWithStore, repoInfo } from "../test/render";
import { FindInFilesDialog } from "./FindInFilesDialog";

const repo = repoInfo("acme-billing", "gs/invoice-export");

const defaultResult: ProjectSearchResult = {
  matches: [
    {
      file: "src/main/java/live/kiting/server/observations/ObservationController.java",
      line: 38,
      column: 18,
      length: 10,
      lineText: '@GetMapping("/latest/v2/{weatherStationId}")',
      matchStart: 14,
      matchEnd: 24,
    },
    {
      file: "sql/analytics.sql",
      line: 148,
      column: 31,
      length: 10,
      lineText: "AND r.uri = '/api/observations/latest/v2/20111'",
      matchStart: 31,
      matchEnd: 41,
    },
  ],
  matchCount: 2,
  fileCount: 2,
  truncated: false,
};

const sampleFiles: Record<string, ProjectFile> = {
  "src/main/java/live/kiting/server/observations/ObservationController.java": {
    path: "src/main/java/live/kiting/server/observations/ObservationController.java",
    content: "text",
    text: [
      "package live.kiting.server.observations;",
      "",
      "public class ObservationController {",
      '    @GetMapping("/latest/v2/{weatherStationId}")',
      "    public String getLatest() { return null; }",
      "}",
    ].join("\n"),
    crlf: false,
    encoding: "UTF-8",
    size: 160,
  },
  "sql/analytics.sql": {
    path: "sql/analytics.sql",
    content: "text",
    text: [
      "SELECT *",
      "FROM requests r",
      "WHERE r.status = 200",
      "AND r.uri = '/api/observations/latest/v2/20111'",
    ].join("\n"),
    crlf: false,
    encoding: "UTF-8",
    size: 98,
  },
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function openDialog(handlers: Record<string, Handler> = {}) {
  const uiValues = new Map<string, string>();
  const transport = fakeCore({
    current_repo: () => repo,
    merge_state: () => ({ operation: null, theirs: null, conflicts: [], message: null }),
    get_ui_value: (args) => {
      const { key } = args as { key: string };
      return uiValues.get(key) ?? null;
    },
    set_ui_value: (args) => {
      const { key, value } = args as { key: string; value: string };
      uiValues.set(key, value);
      return null;
    },
    search_project_files: () => defaultResult,
    read_project_file: (args) => {
      const { file } = args as { file: string };
      return (
        sampleFiles[file] ?? {
          path: file,
          content: "text",
          text: `content of ${file}`,
          crlf: false,
          encoding: "UTF-8",
          size: 20,
        }
      );
    },
    ...handlers,
  });
  const view = await renderWithStore(<FindInFilesDialog />, transport);
  view.store.getState().showDialog("findInFiles");
  return { ...view, transport, uiValues };
}

function searchCalls(transport: ReturnType<typeof fakeCore>): ProjectSearchArgs[] {
  return transport.calls
    .filter((call) => call.cmd === "search_project_files")
    .map((call) => call.args as ProjectSearchArgs);
}

describe("FindInFilesDialog", () => {
  it("searches live, displays summary and highlighted results, and loads the first match preview", async () => {
    const user = userEvent.setup();
    const { transport } = await openDialog();

    const input = screen.getByLabelText("Search query");
    await user.type(input, "latest/v2/");

    await waitFor(() => {
      expect(searchCalls(transport).length).toBeGreaterThan(0);
    });
    const lastCall = searchCalls(transport).at(-1);
    expect(lastCall).toMatchObject({
      path: repo.path,
      query: "latest/v2/",
      matchCase: false,
      wholeWord: false,
      regex: false,
      recursive: true,
      includeIgnored: false,
    });

    expect(await screen.findByText("2 matches in 2 files")).toBeInTheDocument();

    const listbox = screen.getByRole("listbox", { name: "Search results" });
    const options = within(listbox).getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(options[0]).toHaveTextContent("ObservationController.java");
    expect(options[0]).toHaveTextContent("38");
    expect(options[0]).toHaveTextContent('@GetMapping("/latest/v2/{weatherStationId}")');
    expect(options[0]?.querySelector(".dl-find-hl")).toHaveTextContent("latest/v2/");
    expect(options[1]).toHaveTextContent("analytics.sql");
    expect(options[1]).toHaveTextContent("148");

    await waitFor(() => {
      expect(
        transport.calls.some(
          (call) =>
            call.cmd === "read_project_file" &&
            (call.args as { file: string }).file ===
              "src/main/java/live/kiting/server/observations/ObservationController.java",
        ),
      ).toBe(true);
    });
    expect(
      await screen.findByText("src/main/java/live/kiting/server/observations"),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "ObservationController.java" })).toHaveTextContent(
        /public class ObservationController/,
      );
    });
  });

  it("shows Nothing found when no matches return and indicates truncated results", async () => {
    const user = userEvent.setup();
    let mode: "empty" | "truncated" = "empty";
    await openDialog({
      search_project_files: () =>
        mode === "empty"
          ? { matches: [], matchCount: 0, fileCount: 0, truncated: false }
          : { ...defaultResult, matchCount: 100, fileCount: 12, truncated: true },
    });

    const input = screen.getByLabelText("Search query");
    await user.type(input, "nomatch");
    expect(await screen.findByText("Nothing found")).toBeInTheDocument();

    mode = "truncated";
    await user.clear(input);
    await user.type(input, "many");
    await waitFor(() => {
      expect(screen.getByText(/100\+ matches in 12 files|truncated|\+/i)).toBeInTheDocument();
    });
  });

  it("sends Match Case, Words, Regex, multiline, File mask, Directory scope, Recursively, and Include gitignored options", async () => {
    const user = userEvent.setup();
    const { transport } = await openDialog();

    const input = screen.getByLabelText("Search query");
    await user.type(input, "invoice");
    await waitFor(() => {
      expect(searchCalls(transport).at(-1)?.query).toBe("invoice");
    });

    await user.click(screen.getByRole("button", { name: "Match Case" }));
    await waitFor(() => {
      expect(searchCalls(transport).at(-1)?.matchCase).toBe(true);
    });

    await user.click(screen.getByRole("button", { name: "Words" }));
    await waitFor(() => {
      expect(searchCalls(transport).at(-1)?.wholeWord).toBe(true);
    });

    await user.click(screen.getByRole("button", { name: "Regex" }));
    await waitFor(() => {
      expect(searchCalls(transport).at(-1)?.regex).toBe(true);
    });

    await user.click(screen.getByRole("button", { name: "New line" }));
    expect(screen.getByLabelText("Search query").tagName).toBe("TEXTAREA");

    await user.click(screen.getByRole("checkbox", { name: "File mask:" }));
    const maskInput = screen.getByLabelText("File mask");
    expect(maskInput).not.toBeDisabled();
    await user.clear(maskInput);
    await user.type(maskInput, "*.java");
    await waitFor(() => {
      expect(searchCalls(transport).at(-1)?.fileMask).toBe("*.java");
    });

    await user.click(screen.getByRole("tab", { name: "Directory" }));
    const dirInput = screen.getByLabelText("Directory path");
    const recursiveBox = screen.getByRole("checkbox", { name: "Recursively" });
    expect(recursiveBox).toBeChecked();

    await user.clear(dirInput);
    await user.type(dirInput, "src/main");
    await waitFor(() => {
      const last = searchCalls(transport).at(-1);
      expect(last?.directory).toBe("src/main");
      expect(last?.recursive).toBe(true);
    });

    await user.click(recursiveBox);
    await waitFor(() => {
      expect(searchCalls(transport).at(-1)?.recursive).toBe(false);
    });

    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(await screen.findByText("Include gitignored files"));
    await waitFor(() => {
      expect(searchCalls(transport).at(-1)?.includeIgnored).toBe(true);
    });

    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByLabelText("Search query")).toHaveValue("");
  });

  it("shows an inline alert for invalidRegex without recording an unhandled failure", async () => {
    const user = userEvent.setup();
    const { store } = await openDialog({
      search_project_files: () => {
        throw {
          code: "invalidRegex",
          message: "Invalid regular expression: unclosed character class",
          path: null,
        };
      },
    });

    await user.click(screen.getByRole("button", { name: "Regex" }));
    await user.type(screen.getByLabelText("Search query"), "latest/([[0-9");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Invalid regular expression: unclosed character class");
    expect(store.getState().errorReport).toBeNull();
  });

  it("navigates results with ArrowDown and ArrowUp, updates preview, and keeps focus in search input", async () => {
    const user = userEvent.setup();
    const { transport } = await openDialog();

    const input = screen.getByLabelText("Search query");
    await user.type(input, "latest/v2/");
    await screen.findByText("2 matches in 2 files");

    await user.keyboard("{ArrowDown}");
    const options = within(screen.getByRole("listbox", { name: "Search results" })).getAllByRole(
      "option",
    );
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveFocus();

    await waitFor(() => {
      expect(
        transport.calls.some(
          (call) =>
            call.cmd === "read_project_file" &&
            (call.args as { file: string }).file === "sql/analytics.sql",
        ),
      ).toBe(true);
    });
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "analytics.sql" })).toHaveTextContent(
        "FROM requests r",
      );
    });

    await user.keyboard("{ArrowUp}");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveFocus();
  });

  it("opens the selected match on Enter and double-click, closing only when unpinned", async () => {
    const user = userEvent.setup();
    const { store, transport } = await openDialog();

    const input = screen.getByLabelText("Search query");
    await user.type(input, "latest/v2/");
    await screen.findByText("2 matches in 2 files");

    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(store.getState().projectSelectedFile).toBe(
        "src/main/java/live/kiting/server/observations/ObservationController.java",
      );
    });
    expect(store.getState().projectTargetLine).toMatchObject({
      file: "src/main/java/live/kiting/server/observations/ObservationController.java",
      line: 38,
    });
    expect(store.getState().projectExpanded).toMatchObject({
      src: true,
      "src/main": true,
      "src/main/java": true,
      "src/main/java/live": true,
      "src/main/java/live/kiting": true,
      "src/main/java/live/kiting/server": true,
      "src/main/java/live/kiting/server/observations": true,
    });
    expect(store.getState().dialog).toBeNull();
    expect(
      transport.calls.some(
        (call) =>
          call.cmd === "read_project_file" &&
          (call.args as { file: string }).file ===
            "src/main/java/live/kiting/server/observations/ObservationController.java",
      ),
    ).toBe(true);

    store.getState().showDialog("findInFiles");
    await user.click(screen.getByRole("button", { name: "Pin window" }));
    expect(screen.getByRole("button", { name: "Pin window" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const options = within(screen.getByRole("listbox", { name: "Search results" })).getAllByRole(
      "option",
    );
    const secondOption = options[1];
    expect(secondOption).toBeDefined();
    if (secondOption) await user.dblClick(secondOption);

    await waitFor(() => {
      expect(store.getState().projectSelectedFile).toBe("sql/analytics.sql");
    });
    expect(store.getState().projectTargetLine).toMatchObject({
      file: "sql/analytics.sql",
      line: 148,
    });
    expect(store.getState().projectExpanded).toMatchObject({ sql: true });
    expect(store.getState().dialog).toBe("findInFiles");
  });

  it("closes on outside backdrop click when unpinned and stays open when pinned", async () => {
    const user = userEvent.setup();
    const { store } = await openDialog();

    const dialog = screen.getByRole("dialog", { name: "Find in Files" });
    const backdrop = dialog.parentElement as HTMLElement;
    fireEvent.pointerDown(backdrop);
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(store.getState().dialog).toBeNull();

    store.getState().showDialog("findInFiles");
    await user.click(screen.getByRole("button", { name: "Pin window" }));

    const pinnedDialog = screen.getByRole("dialog", { name: "Find in Files" });
    const pinnedBackdrop = pinnedDialog.parentElement as HTMLElement;
    fireEvent.pointerDown(pinnedBackdrop);
    fireEvent.mouseDown(pinnedBackdrop);
    fireEvent.click(pinnedBackdrop);
    expect(store.getState().dialog).toBe("findInFiles");
  });

  it("discards stale out-of-order search_project_files responses", async () => {
    const user = userEvent.setup();
    const first = deferred<ProjectSearchResult>();
    const second = deferred<ProjectSearchResult>();
    let count = 0;

    await openDialog({
      search_project_files: () => {
        count += 1;
        return count === 1 ? first.promise : second.promise;
      },
    });

    const input = screen.getByLabelText("Search query");
    await user.type(input, "a");
    await waitFor(() => {
      expect(count).toBe(1);
    });

    await user.type(input, "b");
    await waitFor(() => {
      expect(count).toBe(2);
    });

    second.resolve({
      matches: [
        {
          file: "src/latest.ts",
          line: 10,
          column: 1,
          length: 2,
          lineText: "const ab = 2;",
          matchStart: 6,
          matchEnd: 8,
        },
      ],
      matchCount: 1,
      fileCount: 1,
      truncated: false,
    });
    expect(await screen.findByText("1 match in 1 file")).toBeInTheDocument();
    expect(screen.getByText("latest.ts 10")).toBeInTheDocument();

    first.resolve({
      matches: [
        {
          file: "src/stale.ts",
          line: 1,
          column: 1,
          length: 1,
          lineText: "const a = 1;",
          matchStart: 6,
          matchEnd: 7,
        },
      ],
      matchCount: 1,
      fileCount: 1,
      truncated: false,
    });

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.getByText("latest.ts 10")).toBeInTheDocument();
    expect(screen.queryByText("stale.ts 1")).not.toBeInTheDocument();
  });

  it("persists search history via set_ui_value and recalls queries from the history popup", async () => {
    const user = userEvent.setup();
    const { transport } = await openDialog();

    const input = screen.getByLabelText("Search query");
    await user.type(input, "latest/v2/");
    await screen.findByText("2 matches in 2 files");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(
        transport.calls.some(
          (call) =>
            call.cmd === "set_ui_value" &&
            typeof (call.args as { value?: string }).value === "string" &&
            (call.args as { value: string }).value.includes("latest/v2/"),
        ),
      ).toBe(true);
    });

    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(input).toHaveValue("");

    await user.click(screen.getByRole("button", { name: "Search history" }));
    const historyItem = await screen.findByText("latest/v2/");
    await user.click(historyItem);

    expect(input).toHaveValue("latest/v2/");
    await waitFor(() => {
      expect(searchCalls(transport).at(-1)?.query).toBe("latest/v2/");
    });
  });

  it("shows an inline alert for invalid directory paths without calling the backend or recording an errorReport", async () => {
    const user = userEvent.setup();
    const { store, transport } = await openDialog();

    await user.click(screen.getByRole("tab", { name: "Directory" }));
    const dirInput = screen.getByLabelText("Directory path");
    await user.type(dirInput, "../outside");
    await user.type(screen.getByLabelText("Search query"), "invoice");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/\.\./);
    expect(searchCalls(transport)).toHaveLength(0);
    expect(store.getState().errorReport).toBeNull();
  });

  it("lets ArrowDown move inside the multiline textarea without changing the selected result", async () => {
    const user = userEvent.setup();
    await openDialog();

    const input = screen.getByLabelText("Search query");
    await user.type(input, "latest/v2/");
    await screen.findByText("2 matches in 2 files");

    await user.click(screen.getByRole("button", { name: "New line" }));
    const textarea = screen.getByLabelText("Search query");
    expect(textarea.tagName).toBe("TEXTAREA");
    textarea.focus();

    await user.keyboard("{ArrowDown}");
    const options = within(screen.getByRole("listbox", { name: "Search results" })).getAllByRole(
      "option",
    );
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(options[1]).toHaveAttribute("aria-selected", "false");
  });

  it("does not close the dialog on backdrop click when a popup menu is open", async () => {
    const user = userEvent.setup();
    const { store } = await openDialog();

    await user.click(screen.getByRole("button", { name: "Filter" }));
    expect(await screen.findByText("Include gitignored files")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 10));

    const dialog = screen.getByRole("dialog", { name: "Find in Files" });
    const backdrop = dialog.parentElement as HTMLElement;
    fireEvent.pointerDown(backdrop);
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(store.getState().dialog).toBe("findInFiles");
    await waitFor(() => {
      expect(screen.queryByText("Include gitignored files")).not.toBeInTheDocument();
    });
  });

  it("opens the file at the clicked line on double-clicking the preview pane", async () => {
    const user = userEvent.setup();
    const { store } = await openDialog();

    await user.type(screen.getByLabelText("Search query"), "latest/v2/");
    await screen.findByText("2 matches in 2 files");
    const preview = await screen.findByRole("textbox", { name: "ObservationController.java" });
    await waitFor(() => {
      expect(preview).toHaveTextContent(/public class ObservationController/);
    });

    fireEvent.doubleClick(preview);

    await waitFor(() => {
      expect(store.getState().projectSelectedFile).toBe(
        "src/main/java/live/kiting/server/observations/ObservationController.java",
      );
    });
    expect(store.getState().projectTargetLine).toMatchObject({
      file: "src/main/java/live/kiting/server/observations/ObservationController.java",
      line: 1,
    });
    expect(store.getState().dialog).toBeNull();
  });
});
