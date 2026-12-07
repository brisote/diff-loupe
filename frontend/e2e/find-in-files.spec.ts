import { expect, git, test, type Workspace } from "./fixtures";

function makeSearchRepo(workspace: Workspace): string {
  const repo = workspace.repo("find-in-files");

  workspace.write(repo, ".gitignore", "target/\n");
  workspace.write(
    repo,
    "target/ignored.txt",
    "uniqueIgnoredToken\nobservation in ignored target\n",
  );
  workspace.write(repo, "README.md", "# Search Repo\n\nGeneral overview and observation notes.\n");
  workspace.write(
    repo,
    "src/main/java/ObservationService.java",
    [
      "public class ObservationService {",
      "    public String getLatestObservation(long id) {",
      '        String label = "Observation";',
      '        String helper = "ObservationHelper";',
      '        return label + helper + " observation";',
      "    }",
      "}",
      "",
    ].join("\n"),
  );
  workspace.write(
    repo,
    "src/main/java/ObservationController.java",
    [
      "public class ObservationController {",
      "    void handle() {",
      "        service.getLatestObservation(1);",
      "    }",
      "}",
      "",
    ].join("\n"),
  );
  workspace.write(
    repo,
    "src/notes/summary.txt",
    ["Daily observation report", "Summary of Observation metrics", ""].join("\n"),
  );

  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Initial commit");
  return repo;
}

test("opens Find in Files with macOS shortcuts and preserves in-file search inside FileViewer", async ({
  page,
  workspace,
  startApp,
}) => {
  const repo = makeSearchRepo(workspace);
  await startApp({ open: [repo], platform: "macos" });

  await page.getByRole("button", { name: "Project", exact: true }).click();
  const tree = page.getByRole("tree", { name: "Project files" });
  await expect(tree).toBeVisible();

  await page.keyboard.press("Meta+f");
  const dialog = page.getByRole("dialog", { name: "Find in Files" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();

  await tree.getByRole("treeitem", { name: "src" }).click();
  await tree.getByRole("treeitem", { name: "main" }).click();
  await tree.getByRole("treeitem", { name: "java" }).click();
  await tree.getByRole("treeitem", { name: "ObservationService.java" }).click();

  const viewer = page.getByRole("region", { name: "File viewer" });
  const editorContent = viewer.locator(".cm-content");
  await expect(editorContent).toContainText("ObservationService");
  await editorContent.click();

  await page.keyboard.press("Meta+f");
  await expect(page.locator(".dl-diff-search")).toBeVisible();
  await expect(dialog).not.toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".dl-diff-search")).not.toBeVisible();

  await editorContent.click();
  await page.keyboard.press("Meta+Shift+f");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();

  await tree.focus();
  await page.keyboard.press("Meta+f");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();

  await tree.getByRole("treeitem", { name: "README.md" }).click();
  const renderedMd = viewer.locator(".dl-file-md");
  await expect(renderedMd).toContainText("Search Repo");
  await renderedMd.click();

  await page.keyboard.press("Meta+f");
  await expect(page.locator(".dl-diff-search")).toBeVisible();
  await expect(dialog).not.toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".dl-diff-search")).not.toBeVisible();

  await viewer.getByRole("button", { name: "Rendered" }).click();
  await expect(renderedMd).toBeVisible();
  await renderedMd.click();
  await page.keyboard.press("Meta+Shift+f");
  await expect(dialog).toBeVisible();
});

test("opens Find in Files with Windows shortcuts", async ({ page, workspace, startApp }) => {
  const repo = makeSearchRepo(workspace);
  await startApp({ open: [repo], platform: "windows" });

  await page.getByRole("button", { name: "Project", exact: true }).click();
  const tree = page.getByRole("tree", { name: "Project files" });
  await expect(tree).toBeVisible();

  const dialog = page.getByRole("dialog", { name: "Find in Files" });
  await page.keyboard.press("Control+f");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();

  await tree.getByRole("treeitem", { name: "README.md" }).click();
  const viewer = page.getByRole("region", { name: "File viewer" });
  await viewer.getByRole("button", { name: "Raw" }).click();
  await viewer.locator(".cm-content").click();

  await page.keyboard.press("Control+f");
  await expect(page.locator(".dl-diff-search")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".dl-diff-search")).not.toBeVisible();

  await viewer.locator(".cm-content").click();
  await page.keyboard.press("Control+Shift+f");
  await expect(dialog).toBeVisible();
});

test("opens Find in Files with Linux Ctrl+F and Ctrl+Shift+F", async ({
  page,
  workspace,
  startApp,
}) => {
  const repo = makeSearchRepo(workspace);
  await startApp({ open: [repo], platform: "linux" });

  await page.getByRole("button", { name: "Project", exact: true }).click();
  await expect(page.getByRole("tree", { name: "Project files" })).toBeVisible();

  const dialog = page.getByRole("dialog", { name: "Find in Files" });
  await page.keyboard.press("Control+Shift+f");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();

  await page.keyboard.press("Control+f");
  await expect(dialog).toBeVisible();
});

test("opens Find in Files from Project tree context menu for folders and files", async ({
  page,
  workspace,
  startApp,
}) => {
  const repo = makeSearchRepo(workspace);
  await startApp({ open: [repo], platform: "macos" });

  await page.getByRole("button", { name: "Project", exact: true }).click();
  const tree = page.getByRole("tree", { name: "Project files" });
  await expect(tree).toBeVisible();

  await tree.getByRole("treeitem", { name: "src" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: /Find in Files…/ }).click();

  const dialog = page.getByRole("dialog", { name: "Find in Files" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Directory" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(dialog.getByRole("textbox", { name: "Directory path" })).toHaveValue("src");

  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();

  await tree.getByRole("treeitem", { name: "README.md" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: /Find in Files…/ }).click();

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "In Project" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("supports live search, case, whole word, regex, invalid regex alert, file mask, and gitignored filter", async ({
  page,
  workspace,
  startApp,
}) => {
  const repo = makeSearchRepo(workspace);
  await startApp({ open: [repo], platform: "macos" });

  await page.getByRole("button", { name: "Project", exact: true }).click();
  await expect(page.getByRole("tree", { name: "Project files" })).toBeVisible();

  await page.keyboard.press("Meta+Shift+f");
  const dialog = page.getByRole("dialog", { name: "Find in Files" });
  await expect(dialog).toBeVisible();

  const queryInput = dialog.getByRole("textbox", { name: "Search query" });
  const results = dialog.getByRole("listbox", { name: "Search results" });
  const options = results.getByRole("option");

  await queryInput.fill("observation");
  await expect(options.first()).toBeVisible();
  const insensitiveCount = await options.count();
  expect(insensitiveCount).toBeGreaterThan(3);
  await expect(results).not.toContainText("ignored.txt");

  const matchCaseBtn = dialog.getByRole("button", { name: "Match Case" });
  await matchCaseBtn.click();
  await expect(matchCaseBtn).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => options.count()).toBeLessThan(insensitiveCount);
  await matchCaseBtn.click();

  const wordsBtn = dialog.getByRole("button", { name: "Words" });
  await queryInput.fill("Observation");
  await expect(results).toContainText("ObservationHelper");
  await wordsBtn.click();
  await expect(wordsBtn).toHaveAttribute("aria-pressed", "true");
  await expect(results).not.toContainText("ObservationHelper");
  await expect(options.first()).toBeVisible();
  await wordsBtn.click();

  const regexBtn = dialog.getByRole("button", { name: "Regex" });
  await regexBtn.click();
  await expect(regexBtn).toHaveAttribute("aria-pressed", "true");
  await queryInput.fill("getLatest\\w+");
  await expect(options).toHaveCount(2);

  await queryInput.fill("[invalid(");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("dialog", { name: /Error report/i })).not.toBeVisible();
  await regexBtn.click();

  await queryInput.fill("observation");
  await expect(results).toContainText("summary.txt");
  const maskCheckbox = dialog.getByRole("checkbox", { name: "File mask:" });
  await maskCheckbox.check({ force: true });
  const maskInput = dialog.getByRole("textbox", { name: "File mask" });
  await maskInput.fill("*.java");
  await expect(results).toContainText("ObservationService.java");
  await expect(results).not.toContainText("summary.txt");
  await maskCheckbox.uncheck({ force: true });

  await queryInput.fill("uniqueIgnoredToken");
  await expect(options).toHaveCount(0);
  await dialog.getByRole("button", { name: "Filter" }).click();
  await page.getByRole("menuitem", { name: "Include gitignored files" }).click();
  await expect(options).toHaveCount(1);
  await expect(results).toContainText("ignored.txt");
});

test("navigates preview with arrows and opens target file at matched line via Enter and double-click", async ({
  page,
  workspace,
  startApp,
}) => {
  const repo = makeSearchRepo(workspace);
  await startApp({ open: [repo], platform: "macos" });

  await page.getByRole("button", { name: "Project", exact: true }).click();
  const tree = page.getByRole("tree", { name: "Project files" });
  await expect(tree).toBeVisible();

  await page.keyboard.press("Meta+Shift+f");
  const dialog = page.getByRole("dialog", { name: "Find in Files" });
  const queryInput = dialog.getByRole("textbox", { name: "Search query" });
  await queryInput.fill("getLatestObservation");

  const options = dialog.getByRole("listbox", { name: "Search results" }).getByRole("option");
  await expect(options).toHaveCount(2);

  const previewName = dialog.locator(".dl-find-preview-name");
  const previewCode = dialog.locator(".dl-find-preview .cm-content");
  await expect(previewName).toBeVisible();
  const firstFileName = (await previewName.textContent()) ?? "";
  expect(firstFileName.length).toBeGreaterThan(0);
  await expect(previewCode).toContainText("getLatestObservation");

  await page.keyboard.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(previewName).not.toHaveText(firstFileName);
  const secondFileName = (await previewName.textContent()) ?? "";
  await expect(previewCode).toContainText("getLatestObservation");

  await page.keyboard.press("ArrowUp");
  await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(previewName).toHaveText(firstFileName);

  await page.keyboard.press("Enter");
  await expect(dialog).not.toBeVisible();

  const viewer = page.getByRole("region", { name: "File viewer" });
  await expect(viewer.locator(".dl-file-name")).toHaveText(firstFileName);
  await expect(viewer.locator(".cm-line.is-target-line")).toContainText("getLatestObservation");
  await expect(tree.getByRole("treeitem", { name: firstFileName })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await page.getByRole("button", { name: "Collapse all" }).click();
  await expect(tree.getByRole("treeitem", { name: secondFileName })).not.toBeVisible();

  await page.keyboard.press("Meta+Shift+f");
  await expect(dialog).toBeVisible();
  await queryInput.fill("getLatestObservation");
  await expect(options).toHaveCount(2);

  await options.nth(1).dblclick();
  await expect(dialog).not.toBeVisible();

  await expect(viewer.locator(".dl-file-name")).toHaveText(secondFileName);
  await expect(viewer.locator(".cm-line.is-target-line")).toContainText("getLatestObservation");
  await expect(tree.getByRole("treeitem", { name: secondFileName })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
