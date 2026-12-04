import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "./App";
import type { Platform } from "./api";
import { fakeCore, renderWithStore, repoInfo } from "./test/render";

function projectCore(platform: Platform) {
  return fakeCore(
    {
      current_repo: () => repoInfo("acme-billing", "gs/invoice-export"),
      merge_state: () => null,
      list_project_dir: (args) => {
        const { dir } = args as { dir: string };
        if (dir === "") {
          return [
            { name: "src", path: "src", isDir: true, ignored: false },
            { name: "main.rs", path: "main.rs", isDir: false, ignored: false },
          ];
        }
        return [];
      },
      read_project_file: (args) => {
        const { file } = args as { file: string };
        return {
          path: file,
          content: "text" as const,
          text: 'fn main() {\n  println!("hello");\n}\n',
          crlf: false,
          encoding: "UTF-8",
          size: 35,
        };
      },
      search_project_files: () => ({
        matches: [],
        fileCount: 0,
        truncated: false,
      }),
    },
    platform,
  );
}

it("opens diff search on mod+f and closes on escape", async () => {
  const user = userEvent.setup();
  const core = fakeCore({
    current_repo: () => ({
      ...repoInfo("acme-billing", "gs/invoice-export"),
      lastSelection: "src/main.rs",
    }),
    status: () => [
      {
        path: "src/main.rs",
        oldPath: null,
        headPath: null,
        kind: "modified",
        staged: false,
        unstaged: true,
        unchanged: false,
      },
    ],
    diff: () => ({
      path: "src/main.rs",
      oldPath: null,
      content: "text",
      left: {
        exists: true,
        text: "fn old() {}\n",
        crlf: false,
        encoding: "UTF-8",
        revision: null,
        title: null,
      },
      right: {
        exists: true,
        text: "fn new() {}\n",
        crlf: false,
        encoding: "UTF-8",
        revision: null,
        title: null,
      },
      blocks: [],
    }),
  });

  const { container, store } = await renderWithStore(<App />, core);
  await screen.findByText("Current version");

  expect(store.getState().searchOpen).toBe(false);
  expect(container.querySelector(".dl-diff-search")).not.toBeInTheDocument();

  await user.keyboard("{Meta>}f{/Meta}");
  await waitFor(() => expect(store.getState().searchOpen).toBe(true));
  await waitFor(() => expect(container.querySelector(".dl-diff-search")).toBeInTheDocument());

  await user.keyboard("{Escape}");
  await waitFor(() => expect(store.getState().searchOpen).toBe(false));
  await waitFor(() => expect(container.querySelector(".dl-diff-search")).not.toBeInTheDocument());
});

describe("Project view Find in Files shortcuts", () => {
  it.each<Platform>(["macos", "windows", "linux"])(
    "handles Mod+F and Mod+Shift+F across focus areas on %s",
    async (platform) => {
      const user = userEvent.setup();
      const mod = platform === "macos" ? "Meta" : "Control";
      const { container, store } = await renderWithStore(<App />, projectCore(platform));

      await user.click(await screen.findByRole("button", { name: "Project" }));
      const tree = await screen.findByRole("tree", { name: "Project files" });
      await screen.findByText("main.rs");

      await user.keyboard(`{${mod}>}f{/${mod}}`);
      await waitFor(() => expect(store.getState().dialog).toBe("findInFiles"));
      expect(store.getState().searchOpen).toBe(false);

      await user.keyboard("{Escape}");
      await waitFor(() => expect(store.getState().dialog).toBeNull());

      await user.click(screen.getByText("main.rs"));
      await waitFor(() => expect(store.getState().projectFile?.path).toBe("main.rs"));

      tree.focus();
      await user.keyboard(`{${mod}>}f{/${mod}}`);
      await waitFor(() => expect(store.getState().dialog).toBe("findInFiles"));
      expect(store.getState().searchOpen).toBe(false);

      await user.keyboard("{Escape}");
      await waitFor(() => expect(store.getState().dialog).toBeNull());

      const editorContent = container.querySelector(
        ".app-editor .cm-content",
      ) as HTMLElement | null;
      expect(editorContent).not.toBeNull();
      if (!editorContent) return;

      editorContent.focus();
      fireEvent.keyDown(editorContent, {
        key: "f",
        metaKey: platform === "macos",
        ctrlKey: platform !== "macos",
      });
      await waitFor(() => expect(store.getState().searchOpen).toBe(true));
      expect(store.getState().dialog).toBeNull();

      store.getState().closeSearch();

      editorContent.focus();
      fireEvent.keyDown(editorContent, {
        key: "F",
        shiftKey: true,
        metaKey: platform === "macos",
        ctrlKey: platform !== "macos",
      });
      await waitFor(() => expect(store.getState().dialog).toBe("findInFiles"));
    },
  );
});
