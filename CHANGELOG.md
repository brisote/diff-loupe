# Changelog

Each release lists what changed for the person who uses Diffloupe, and every change to stored data with its migration.

## 0.8.0

Find in Files modal search across repository files in the Project view with live code preview and directory scoping.

### Project

- Open Find in Files with Shift+Command+F (Ctrl+Shift+F on Windows and Linux) from anywhere in Project view, with Command+F (Ctrl+F) from the Project tree or when no file is open, or by right-clicking any folder, file, or empty space in the Project tree.
- Search across the whole repository or a chosen directory (recursively or direct children only) with Match Case, Whole Words, Regular Expression, multiline queries, glob file masks, and an option to include gitignored files.
- Navigate matching lines with the keyboard while inspecting a resizable, syntax-highlighted preview pane, and press Enter or double-click a match or preview line to jump straight to that file and line.
- Keep Command+F (Ctrl+F) inside the open file viewer for in-file search, including switching rendered Markdown to raw view.

### Install

- Nothing in your stored data changes.

## 0.7.1

Fixes scrolling in the Project sidebar and switching to branches checked out in another git worktree.

### Project

- Enable vertical scrolling in the Project sidebar so long expanded file trees can be navigated.

### Branches

- Choosing a branch that is already checked out in another git worktree switches to that worktree instead of failing checkout.

### Install

- Nothing in your stored data changes.

## 0.7.0

A Project file browser in the sidebar with read-only file viewing, rendered Markdown, JSON and YAML formatting, and symbol navigation.

### Project

- Browse every file in the repository from the new Project sidebar tree.
- Open repository files in a read-only viewer with syntax highlighting and expanded file-type icons.
- View Markdown files rendered or raw, and inspect JSON and YAML files with pretty-printing.
- Command-click (Ctrl-click on Windows and Linux) any symbol to search and jump to declarations and references across the repository.

### Install

- Nothing in your stored data changes.

## 0.6.3

Simplified file list appearance in changes and commit history views.

### Changes

- Display only file names in the changed files list and commit history details without the trailing directory path.
- Keep the full relative path in the hover tooltip.

### Install

- Nothing in your stored data changes.

## 0.6.2

Kotlin backtick identifiers in syntax highlighting, and product copy refreshed around rendered Markdown diff review.

### Review

- Support backtick function and test names with single quotes in Kotlin syntax highlighting.
- Confine unclosed single-quote characters in Kotlin files to a single line.
- Present rendered Markdown diff review as the primary capability on the Welcome screen and About dialog.

### Install

- Nothing in your stored data changes.

## 0.6.1

Fixes for diff divider resizing and recent projects switcher freshness.

### Fixed

- Prevent pointer drag freezing when resizing the diff divider in Raw and Rendered views.
- Omit deleted repository folders from the recent projects switcher and refresh the list on open.

### Install

- Nothing in your stored data changes.

## 0.6.0

In-diff file editing in Local Changes and a draggable pane divider across Raw and Rendered views.

### Review

- Edit files directly in the right-hand pane of the Raw diff view when inspecting Local Changes.
- Edits save automatically to disk with full undo and redo support.
- Revert individual changed blocks in the gutter to restore the previous version.
- Drag the divider between diff panes to resize Before and After sides in Raw and Rendered Markdown views.
- Double-click the divider to reset to an equal split; divider positions persist across files and app restarts.

### Install

- Nothing in your stored data changes.

## 0.5.0

Multiple diff tabs across the editor island, context menu actions in the Changes list, and diagnostic error reports.

### Review

- Open multiple files in tabs across the editor island.
- Switch between open tabs, close tabs, and navigate through tabs without losing your place.
- Right-click or press Shift+F10 on any file in the Changes list to open it in a new tab.
- Tabs and active selections are remembered per repository.

### Fixed

- Diagnostic error reports now include UI diff mode, open tab counts, repository status, and sanitized backend commands.
- Internal React framework scheduler frames are filtered out of error stack traces.

### Install

- Nothing in your stored data changes.

## 0.4.0

Diffloupe comes to Windows as a per-user setup program, with the one-line PowerShell install command, updates and Uninstall.

### Windows

- Diffloupe runs on Windows 10 and 11 (64-bit).
- A per-user setup program installs without administrator rights.
- Install with one PowerShell command from diffloupe.com or download the setup program directly.
- The built-in terminal runs PowerShell, PowerShell 7 or Command Prompt.
- Line endings in CRLF working-tree files are converted before diffing and preserved on merge.
- The app updates itself silently from inside the app, and Uninstall removes every file Diffloupe owns.

### Install

- Nothing in your stored data changes.

## 0.3.0

Diffloupe comes to Linux as Debian and RPM packages, with the one-line install command, updates and Uninstall.

### Linux

- Diffloupe runs on Ubuntu 22.04+, Debian 12+ and Fedora 40+.
- Native .deb and .rpm packages install and update with your system package manager.
- Install with one command from diffloupe.com or download the package directly.
- The app updates itself from inside the app and Uninstall removes every file Diffloupe owns.

### Review

- A dedicated Local changes tab keeps uncommitted work separate from Review.
- Conflicted files open directly into the three-way merge view from the Review tab.

### Install

- Nothing in your stored data changes.

## 0.2.2

A branch log drawn as a commit graph, folded Markdown, and Markdown changes marked where they happen.

### Review

- The branch log draws the branch's commits as a graph.
- A target branch that is the same as the current branch is marked as an error.
- With Collapse Unchanged Fragments on, the rendered Markdown view folds the blocks that did not change.

### Git

- A commit's menu copies its message and its author.

### Look

- Every colour is slightly adjusted.

### Fixed

- In the rendered Markdown view, a change inside a nested list or a quote marks only the item that changed, not the whole section.
- In the rendered side-by-side view, each version scrolls in its own pane, so a wide table no longer runs into the other side.

### Install

- Nothing in your stored data changes.

## 0.2.1

A simpler branch log, a working Rollback and an update check on diffloupe.com.

### Review

- The branch log shows the branch's commit history, newest first, with merges as ordinary commits. It works on the default branch too.
- The target branch belongs to the Changes tab, and the current branch is no longer offered as a target.
- Rollback restores the files you tick to their last commit. Added files keep their copy unless you choose to delete it.

### Updates

- The update check is ready for more platforms. Each update is still checked against its SHA-256 checksum before it installs.

### Fixed

- An installed or updated Diffloupe shows in Spotlight at once.
- The Uninstall dialog no longer lists every file it deletes.

### Install

- Nothing in your stored data changes.

## 0.2.0

The first public release, open source on GitHub, with updates from inside the app. Install it with one Terminal command from diffloupe.com, or from the disk image.

### Review

- The Changes list refreshes live and compares the branch with the merge base of its target branch.
- Side-by-side and unified diffs with word highlights, folded unchanged lines and synchronised scrolling.
- The branch log shows only the branch's own commits, with merges from the target branch as divider rows.
- Rendered Markdown diffs, side by side or inline, with one placeholder line for a run of added or removed blocks.

### Git

- Commit, Commit and Push, branch switching, and merging the target branch into the branch.
- The 3-pane merge window for conflicts, with yours, the result and theirs.
- A terminal tool window that opens in the repository.

### Updates

- Diffloupe checks GitHub for a new version at start and once a day. Turn it off in Settings, under Updates.
- Update downloads the new version, checks its SHA-256 checksum and installs it when you restart or quit. Your settings stay.

### Also new

- After a week of use Diffloupe asks once for a star on GitHub, and once more a month after Not now.
- An unexpected error opens a report you can paste into a GitHub issue. Diffloupe sends nothing itself.

### Install

- The install command checks the SHA-256 checksum, replaces an older copy in Applications and keeps your data.
- Requires a Mac with Apple silicon and macOS 13 or later.
- Settings gain an Updates section, and settings from 0.1.0 get it with checks on. Nothing else in your stored data changes.

## 0.1.0

The first release.

- The Changes list refreshes live and compares the branch with the merge base of its target branch.
- Side-by-side and unified diffs with word highlights, folded unchanged lines and synchronised scrolling.
- The branch log shows only the branch's own commits, with merges from the target branch as divider rows.
- Rendered Markdown diffs, side by side or inline.
- Commit, Commit and Push, branch switching, and merging the target branch into the branch.
- The 3-pane merge window, with conflicts resolved by Claude Code as proposals you apply.
- Explain a selection, a file or a commit with Claude Code.
- A terminal tool window.
- Stored data: `state.db` schema 3 adds the `meta` table, which records the version that wrote the data. `settings.json` gets a `version` key, starting at 0. Stores from earlier development builds migrate on the first start, after a backup.
