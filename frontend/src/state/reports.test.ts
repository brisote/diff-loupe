import { describe, expect, it } from "vitest";
import { commandTag } from "../api";
import {
  addFailure,
  cleanComponentStack,
  cleanMessage,
  cleanStack,
  failureLimit,
  hidePaths,
  historySize,
  recorded,
  remember,
  reportText,
  stackOf,
  unhandled,
} from "./reports";

const env = { version: "0.2.0", os: "macOS 26.1", arch: "aarch64", git: "2.50.1" };
const at = new Date(2026, 9, 24, 14, 12, 5, 42).getTime();
const failure = (message: string) => ({
  at,
  command: "set_ui_value",
  code: "store",
  message,
  detail: null,
  count: 1,
});

describe("error reports", () => {
  it("leaves errors the app explains to their own message", () => {
    const handled = [
      "notARepository",
      "bareRepository",
      "notFound",
      "targetNotFound",
      "notOpen",
      "noRepository",
    ];
    for (const code of [
      ...handled,
      "cancelled",
      "gitRefused",
      "update",
      "storeVersion",
      "consentRequired",
      "authRequired",
      "insufficientBalance",
      "aiService",
      "invalidRegex",
    ])
      expect(unhandled({ code, message: "", path: null } as never), code).toBe(false);
    expect(unhandled({ code: "invalidRegex", message: "bad regex", path: null })).toBe(false);
    for (const code of ["store", "io", "invalidArgs", "unknownCommand", "git", "ui"])
      expect(unhandled({ code, message: "", path: null } as never), code).toBe(true);
  });

  it("keeps the latest twenty commands and leaves terminal traffic out", () => {
    let calls = [] as ReturnType<typeof remember>;
    for (let index = 0; index < historySize + 5; index++)
      calls = remember(calls, { at: index, command: `c${index}`, result: "ok", ms: 1 });
    expect(calls).toHaveLength(historySize);
    expect(calls[0]?.command).toBe(`c${historySize + 4}`);
    expect(recorded("terminal_ack")).toBe(false);
    expect(recorded("status")).toBe(true);
  });

  it("counts a repeated error once and keeps at most ten", () => {
    let failures = addFailure([], failure("locked"));
    failures = addFailure(failures, failure("locked"));
    expect(failures).toHaveLength(1);
    expect(failures[0]?.count).toBe(2);
    for (let index = 0; index < failureLimit + 3; index++)
      failures = addFailure(failures, failure(`m${index}`));
    expect(failures).toHaveLength(failureLimit);
  });

  it("hides the home and every repository folder, only where a path ends", () => {
    expect(
      hidePaths(
        "/Users/ada/work/acme/a.txt, /Users/ada/work/acme-billing, /Volumes/x/repo and /Users/adam",
        "/Users/ada/",
        ["/Users/ada/work/acme", "/Volumes/x/repo"],
      ),
    ).toBe("<repository>/a.txt, ~/work/acme-billing, <repository> and /Users/adam");
  });

  it("drops quoted values from invalid arguments", () => {
    expect(cleanMessage("invalidArgs", 'invalid type: string "secret.txt", expected u32')).toBe(
      'invalid type: string "…", expected u32',
    );
    expect(cleanMessage("store", 'database "state.db" is locked')).toBe(
      'database "state.db" is locked',
    );
  });

  it("writes the versions, the build, the screen, the error and the recent commands", () => {
    const text = reportText(
      env,
      {
        screen: "Changes, terminal open",
        build: "tauri, production",
        state: "split diff, 2 tabs open",
        repo: "3 changed files, branch: main",
      },
      [{ ...failure("storage failed"), count: 3, detail: "TypeError: x\n    at render" }],
      [{ at, command: "set_ui_value (repo.tabs)", result: "store", ms: 5002.4 }],
    );
    expect(text).toContain("- Diffloupe 0.2.0 on macOS 26.1 (aarch64), git 2.50.1");
    expect(text).toContain("- Build: tauri, production");
    expect(text).toContain("- Screen: Changes, terminal open");
    expect(text).toContain("- State: split diff, 2 tabs open");
    expect(text).toContain("- Repo: 3 changed files, branch: main");
    expect(text).toContain(
      "- Error: `store` in `set_ui_value` at 14:12:05.042 on 2026-10-24 (3 times)",
    );
    expect(text).toContain("TypeError: x");
    expect(text).toContain("| 14:12:05.042 | set_ui_value (repo.tabs) | store | 5002 |");
  });

  it("cleans internal react and runtime noise from stack traces", () => {
    const raw = [
      "Editor@http://localhost:1420/src/main-window/Editor.tsx:327:38",
      "react_stack_bottom_frame@http://localhost:1420/node_modules/.vite/deps/react-dom_client.js:14142:21",
      "renderWithHooks@http://localhost:1420/node_modules/.vite/deps/react-dom_client.js:4400:37",
      "forEach@[native code]",
      "App@http://localhost:1420/src/App.tsx:26:30",
    ].join("\n");
    const cleaned = cleanStack(raw);
    expect(cleaned).toContain("Editor@http://localhost:1420/src/main-window/Editor.tsx:327:38");
    expect(cleaned).toContain("App@http://localhost:1420/src/App.tsx:26:30");
    expect(cleaned).not.toContain("react-dom_client.js");
    expect(cleaned).not.toContain("[native code]");
  });

  it("falls back to full stack when all frames are internal", () => {
    const raw = "at node_modules/react-dom/index.js:1:1\nat node_modules/react/index.js:2:2";
    expect(cleanStack(raw)).toBe(raw);
  });

  it("cleans anonymous DOM elements from component stacks", () => {
    const raw = [
      "Editor@http://localhost:1420/src/main-window/Editor.tsx:107:30",
      "div@unknown:0:0",
      "span@unknown:0:0",
      "MainWindow@http://localhost:1420/src/screens/MainWindow.tsx:23:24",
    ].join("\n");
    const cleaned = cleanComponentStack(raw);
    expect(cleaned).toContain("Editor");
    expect(cleaned).toContain("MainWindow");
    expect(cleaned).not.toContain("div@unknown");
    expect(cleaned).not.toContain("span@unknown");
  });

  it("combines cleaned stack and component stack in stackOf", () => {
    const err = new Error("failed");
    err.stack = "Editor@http://localhost:1420/src/main-window/Editor.tsx:10:1";
    const component =
      "Editor@http://localhost:1420/src/main-window/Editor.tsx:10:1\ndiv@unknown:0:0";
    const detail = stackOf(err, component);
    expect(detail).toContain("Editor@http://localhost:1420/src/main-window/Editor.tsx:10:1");
    expect(detail).not.toContain("div@unknown");
  });

  it("tags commands with non-sensitive identifiers", () => {
    expect(commandTag("get_ui_value", { key: "repo.tabs:/path/to/repo" })).toBe("repo.tabs");
    expect(commandTag("set_ui_value", { key: "editor.unified", value: "true" })).toBe(
      "editor.unified",
    );
    expect(commandTag("diff", { path: "p", file: "f", area: "staged" })).toBe("staged");
    expect(commandTag("diff", { path: "p", file: "f", commit: "abc" })).toBe("commit");
    expect(commandTag("diff", { path: "p", file: "f" })).toBe("unstaged");
    expect(commandTag("switch_branch", { path: "p", branch: "feat" })).toBe("feat");
    expect(commandTag("accept_side", { path: "p", files: [], side: "theirs" })).toBe("theirs");
    expect(commandTag("set_target", { path: "p", target: "main" })).toBe("target");
    expect(commandTag("set_target", { path: "p", target: null })).toBe("clear");
    expect(commandTag("status", { path: "p" })).toBeNull();
  });
});

describe("hidePaths on Windows", () => {
  it("hides repositories and the home folder whatever the separators and case", () => {
    const text =
      "failed in C:\\Users\\Ada\\work\\acme: C:/Users/ada/work/acme/src/a.kt and \\\\?\\C:\\Users\\ada\\notes";
    expect(hidePaths(text, "C:\\Users\\ada", ["C:\\Users\\ada\\work\\acme"])).toBe(
      "failed in <repository>: <repository>/src/a.kt and ~\\notes",
    );
  });

  it("does not hide a folder that only shares a prefix", () => {
    expect(hidePaths("C:\\Users\\adam\\x", "C:\\Users\\ada", [])).toBe("C:\\Users\\adam\\x");
  });
});
