import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fakeCore, renderWithStore, repoInfo } from "../test/render";
import { ProjectTree } from "./ProjectTree";

describe("ProjectTree", () => {
  it("loads root lazily, expands folders on click, and selects files", async () => {
    const listDir = vi.fn((args: unknown) => {
      const { dir } = args as { dir: string };
      if (dir === "") {
        return [
          { name: "src", path: "src", isDir: true, ignored: false },
          { name: "target", path: "target", isDir: true, ignored: true },
          { name: "README.md", path: "README.md", isDir: false, ignored: false },
        ];
      }
      if (dir === "src") {
        return [
          { name: "application.yml", path: "src/application.yml", isDir: false, ignored: false },
        ];
      }
      return [];
    });
    const readFile = vi.fn((args: unknown) => {
      const { file } = args as { file: string };
      return {
        path: file,
        content: "text" as const,
        text: "port: 8080\n",
        crlf: false,
        encoding: "UTF-8",
        size: 11,
      };
    });
    const core = fakeCore({
      current_repo: () => repoInfo("acme-billing", "gs/invoice-export"),
      list_project_dir: listDir,
      read_project_file: readFile,
    });

    const { store } = await renderWithStore(<ProjectTree width={360} />, core);

    await waitFor(() => {
      expect(screen.getByText("src")).toBeInTheDocument();
    });
    expect(screen.getByText("target").closest(".dl-row")).toHaveClass("is-ignored");

    fireEvent.click(screen.getByText("src"));
    await waitFor(() => {
      expect(screen.getByText("application.yml")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("application.yml"));
    await waitFor(() => {
      expect(store.getState().projectSelectedFile).toBe("src/application.yml");
      expect(store.getState().projectFile?.text).toBe("port: 8080\n");
    });

    fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    await waitFor(() => {
      expect(screen.queryByText("application.yml")).not.toBeInTheDocument();
    });

    const srcRow = screen.getByText("src").closest(".dl-row");
    expect(srcRow).not.toBeNull();
    if (srcRow) {
      fireEvent.keyDown(srcRow, { key: "Enter" });
      await waitFor(() => {
        expect(screen.getByText("application.yml")).toBeInTheDocument();
      });
    }
  });

  it("opens context menu on folder right-click and scopes Find in Files to that folder", async () => {
    const core = fakeCore({
      current_repo: () => repoInfo("acme-billing", "gs/invoice-export"),
      list_project_dir: (args) => {
        const { dir } = args as { dir: string };
        if (dir === "") {
          return [
            { name: "src", path: "src", isDir: true, ignored: false },
            { name: "README.md", path: "README.md", isDir: false, ignored: false },
          ];
        }
        return [];
      },
    });

    const { store } = await renderWithStore(<ProjectTree width={360} />, core);
    const srcText = await screen.findByText("src");
    const srcRow = srcText.closest(".dl-row");
    expect(srcRow).not.toBeNull();
    if (!srcRow) return;

    fireEvent.contextMenu(srcRow, { clientX: 80, clientY: 120 });

    const menu = await screen.findByRole("menu");
    expect(menu).toBeInTheDocument();
    const item = screen.getByRole("menuitem", { name: /Find in Files…/ });
    expect(item).toHaveTextContent("⇧⌘F");

    fireEvent.click(item);
    expect(store.getState().dialog).toBe("findInFiles");
    expect(store.getState().findInFilesDir).toBe("src");
  });

  it("opens context menu on file right-click and empty tree area with project scope", async () => {
    const core = fakeCore(
      {
        current_repo: () => repoInfo("acme-billing", "gs/invoice-export"),
        list_project_dir: (args) => {
          const { dir } = args as { dir: string };
          if (dir === "") {
            return [
              { name: "src", path: "src", isDir: true, ignored: false },
              { name: "README.md", path: "README.md", isDir: false, ignored: false },
            ];
          }
          return [];
        },
      },
      "windows",
    );

    const { store } = await renderWithStore(<ProjectTree width={360} />, core);
    const readmeText = await screen.findByText("README.md");
    const readmeRow = readmeText.closest(".dl-row");
    expect(readmeRow).not.toBeNull();
    if (!readmeRow) return;

    fireEvent.contextMenu(readmeRow, { clientX: 80, clientY: 140 });
    const fileItem = await screen.findByRole("menuitem", { name: /Find in Files…/ });
    expect(fileItem).toHaveTextContent("Ctrl+Shift+F");

    fireEvent.click(fileItem);
    expect(store.getState().dialog).toBe("findInFiles");
    expect(store.getState().findInFilesDir).toBeNull();

    store.getState().showDialog(null);

    const tree = screen.getByRole("tree", { name: "Project files" });
    fireEvent.contextMenu(tree, { clientX: 120, clientY: 320 });
    const emptyItem = await screen.findByRole("menuitem", { name: /Find in Files…/ });

    fireEvent.click(emptyItem);
    expect(store.getState().dialog).toBe("findInFiles");
    expect(store.getState().findInFilesDir).toBeNull();
  });

  it("opens context menu on ContextMenu key and Shift+F10 for the focused folder row", async () => {
    const core = fakeCore({
      current_repo: () => repoInfo("acme-billing", "gs/invoice-export"),
      list_project_dir: (args) => {
        const { dir } = args as { dir: string };
        if (dir === "") {
          return [
            { name: "src", path: "src", isDir: true, ignored: false },
            { name: "README.md", path: "README.md", isDir: false, ignored: false },
          ];
        }
        return [];
      },
    });

    const { store } = await renderWithStore(<ProjectTree width={360} />, core);
    const srcText = await screen.findByText("src");
    const srcRow = srcText.closest(".dl-row") as HTMLElement | null;
    expect(srcRow).not.toBeNull();
    if (!srcRow) return;

    const tree = screen.getByRole("tree", { name: "Project files" });
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    fireEvent.keyDown(srcRow, { key: "ContextMenu" });

    const menuItem = await screen.findByRole("menuitem", { name: /Find in Files…/ });
    fireEvent.click(menuItem);
    expect(store.getState().dialog).toBe("findInFiles");
    expect(store.getState().findInFilesDir).toBe("src");

    store.getState().showDialog(null);

    tree.focus();
    fireEvent.keyDown(srcRow, { key: "F10", shiftKey: true });

    const shiftMenuItem = await screen.findByRole("menuitem", { name: /Find in Files…/ });
    fireEvent.click(shiftMenuItem);
    expect(store.getState().dialog).toBe("findInFiles");
    expect(store.getState().findInFilesDir).toBe("src");
  });
});
