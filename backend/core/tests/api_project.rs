#![allow(clippy::unwrap_used)]

use diffloupe_core::Core;
use diffloupe_core::events::NoEvents;
use diffloupe_core::testutil::{TempRepo, test_env};
use serde_json::{Value, json};
use std::fs;
use std::sync::Arc;

fn core() -> (tempfile::TempDir, Core) {
    let data = tempfile::tempdir().unwrap();
    let core = Core::new(data.path(), test_env(), Arc::new(NoEvents)).unwrap();
    (data, core)
}

fn call(core: &Core, cmd: &str, args: Value) -> Value {
    core.dispatch(cmd, args)
        .unwrap_or_else(|e| panic!("{cmd} failed: {e:?}"))
}

#[test]
fn list_project_dir_sorts_entries_hides_git_and_marks_ignored() {
    let repo = TempRepo::with_commit();
    repo.write(".gitignore", "target/\n*.log\n");
    repo.write("target/app.jar", "jar");
    repo.write("debug.log", "log");
    repo.write("src/main/App.java", "class App {}\n");
    repo.write("README.md", "# Title\n");

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let entries = call(
        &core,
        "list_project_dir",
        json!({ "path": path, "dir": "" }),
    );
    let list = entries.as_array().unwrap();
    assert!(!list.iter().any(|item| item["name"] == ".git"));

    let src = list.iter().find(|item| item["name"] == "src").unwrap();
    assert_eq!(src["isDir"], true);
    assert_eq!(src["ignored"], false);

    let target = list.iter().find(|item| item["name"] == "target").unwrap();
    assert_eq!(target["isDir"], true);
    assert_eq!(target["ignored"], true);

    let log = list
        .iter()
        .find(|item| item["name"] == "debug.log")
        .unwrap();
    assert_eq!(log["isDir"], false);
    assert_eq!(log["ignored"], true);

    let nested = call(
        &core,
        "list_project_dir",
        json!({ "path": path, "dir": "src/main" }),
    );
    let nested_list = nested.as_array().unwrap();
    assert_eq!(nested_list.len(), 1);
    assert_eq!(nested_list[0]["path"], "src/main/App.java");
}

#[test]
fn list_project_dir_rejects_traversal_and_missing_dirs() {
    let repo = TempRepo::with_commit();
    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let err = core
        .dispatch("list_project_dir", json!({ "path": path, "dir": "../" }))
        .unwrap_err();
    assert_eq!(json!(err)["code"], "invalidArgs");

    let git_dir = core
        .dispatch("list_project_dir", json!({ "path": path, "dir": ".git" }))
        .unwrap_err();
    assert_eq!(json!(git_dir)["code"], "invalidArgs");

    let git_config = core
        .dispatch(
            "read_project_file",
            json!({ "path": path, "file": ".git/config" }),
        )
        .unwrap_err();
    assert_eq!(json!(git_config)["code"], "invalidArgs");

    let missing = core
        .dispatch("list_project_dir", json!({ "path": path, "dir": "nope" }))
        .unwrap_err();
    assert_eq!(json!(missing)["code"], "notFound");
}

#[test]
fn read_project_file_handles_text_crlf_binary_image_and_missing() {
    let repo = TempRepo::with_commit();
    repo.write("hello.txt", "line1\r\nline2\r\n");
    fs::write(repo.path().join("raw.bin"), [0u8, 255, 1, 2]).unwrap();
    fs::write(repo.path().join("logo.png"), [137u8, 80, 78, 71]).unwrap();

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let text = call(
        &core,
        "read_project_file",
        json!({ "path": path, "file": "hello.txt" }),
    );
    assert_eq!(text["content"], "text");
    assert_eq!(text["crlf"], true);
    assert_eq!(text["text"], "line1\nline2\n");
    assert_eq!(text["encoding"], "UTF-8");

    let bin = call(
        &core,
        "read_project_file",
        json!({ "path": path, "file": "raw.bin" }),
    );
    assert_eq!(bin["content"], "binary");
    assert_eq!(bin["text"], "");

    let img = call(
        &core,
        "read_project_file",
        json!({ "path": path, "file": "logo.png" }),
    );
    assert_eq!(img["content"], "image");

    let missing = core
        .dispatch(
            "read_project_file",
            json!({ "path": path, "file": "missing.txt" }),
        )
        .unwrap_err();
    assert_eq!(json!(missing)["code"], "notFound");
}

#[cfg(unix)]
#[test]
fn read_project_file_rejects_symlink_escaping_repo() {
    let repo = TempRepo::with_commit();
    let outside = tempfile::tempdir().unwrap();
    let secret = outside.path().join("secret.txt");
    fs::write(&secret, "top secret").unwrap();
    std::os::unix::fs::symlink(&secret, repo.path().join("escape.txt")).unwrap();

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let err = core
        .dispatch(
            "read_project_file",
            json!({ "path": path, "file": "escape.txt" }),
        )
        .unwrap_err();
    assert_eq!(json!(err)["code"], "gitRefused");

    std::os::unix::fs::symlink(
        repo.path().join(".git/config"),
        repo.path().join("git-config-link"),
    )
    .unwrap();
    let git_link_err = core
        .dispatch(
            "read_project_file",
            json!({ "path": path, "file": "git-config-link" }),
        )
        .unwrap_err();
    assert_eq!(json!(git_link_err)["code"], "gitRefused");

    std::os::unix::fs::symlink(repo.path().join(".git"), repo.path().join("git-dir-link")).unwrap();
    let entries = call(
        &core,
        "list_project_dir",
        json!({ "path": path, "dir": "" }),
    );
    let git_dir_entry = entries
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["name"] == "git-dir-link")
        .unwrap();
    assert_eq!(git_dir_entry["isDir"], false);
}

#[test]
fn type_swap_queries_return_not_found() {
    let repo = TempRepo::with_commit();
    repo.write("src/main.rs", "fn main() {}\n");

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let dir_err = core
        .dispatch(
            "list_project_dir",
            json!({ "path": path, "dir": "src/main.rs" }),
        )
        .unwrap_err();
    assert_eq!(json!(dir_err)["code"], "notFound");

    let file_err = core
        .dispatch("read_project_file", json!({ "path": path, "file": "src" }))
        .unwrap_err();
    assert_eq!(json!(file_err)["code"], "notFound");
}

#[test]
fn search_symbol_deduplicates_unmerged_conflict_paths() {
    let repo = TempRepo::with_commit();
    repo.write("conflict.txt", "fn uniqueConflictSym() {}\n");
    repo.git(&["add", "conflict.txt"]);
    repo.git(&["commit", "-m", "base"]);
    repo.git(&["checkout", "-b", "side"]);
    repo.write("conflict.txt", "fn uniqueConflictSym() { 1 }\n");
    repo.git(&["commit", "-am", "side"]);
    repo.git(&["checkout", "main"]);
    repo.write("conflict.txt", "fn uniqueConflictSym() { 2 }\n");
    repo.git(&["commit", "-am", "main"]);
    let _ = std::process::Command::new("git")
        .current_dir(repo.path())
        .args(["merge", "side"])
        .output()
        .unwrap();

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let res = call(
        &core,
        "search_symbol",
        json!({ "path": path, "symbol": "uniqueConflictSym" }),
    );
    let matches = res["matches"].as_array().unwrap();
    let mut keys = std::collections::HashSet::new();
    for m in matches {
        let key = format!("{}:{}", m["file"], m["line"]);
        assert!(
            keys.insert(key),
            "duplicate match returned for unmerged file"
        );
    }
    assert!(!matches.is_empty());
}

#[test]
fn list_project_dir_handles_large_ignored_directory_without_pipe_deadlock() {
    let repo = TempRepo::with_commit();
    repo.write(".gitignore", "bulk/\n");
    let bulk = repo.path().join("bulk");
    fs::create_dir_all(&bulk).unwrap();
    for i in 0..1500 {
        fs::write(bulk.join(format!("ignored-entry-name-{i:04}.txt")), "").unwrap();
    }

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let entries = call(
        &core,
        "list_project_dir",
        json!({ "path": path, "dir": "bulk" }),
    );
    let list = entries.as_array().unwrap();
    assert_eq!(list.len(), 1500);
    assert!(list.iter().all(|item| item["ignored"] == true));
}

#[test]
fn search_symbol_truncates_when_matches_exceed_cap() {
    let repo = TempRepo::with_commit();
    let repeated = (0..300)
        .map(|i| format!("let v{i} = commonSymbol();"))
        .collect::<Vec<_>>()
        .join("\n");
    repo.write("src/many.ts", &repeated);

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let res = call(
        &core,
        "search_symbol",
        json!({ "path": path, "symbol": "commonSymbol" }),
    );
    assert_eq!(res["truncated"], true);
    assert_eq!(res["matches"].as_array().unwrap().len(), 200);
}

#[test]
fn search_symbol_ranks_declarations_first_skips_origin_and_ignored() {
    let repo = TempRepo::with_commit();
    repo.write(".gitignore", "ignored.java\n");
    repo.write(
        "src/Service.java",
        "public class Service {\n    public String getLatestObservation(long id)\n    {\n        return \"ok\";\n    }\n}\n",
    );
    repo.write(
        "src/Controller.java",
        "class Controller {\n    void run() {\n        service.getLatestObservation(1);\n    }\n}\n",
    );
    repo.write("ignored.java", "service.getLatestObservation(2);\n");
    fs::write(repo.path().join("bin.dat"), b"\0getLatestObservation\0").unwrap();

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let from_call = call(
        &core,
        "search_symbol",
        json!({
            "path": path,
            "symbol": "getLatestObservation",
            "currentFile": "src/Controller.java",
            "currentLine": 3
        }),
    );
    let matches = from_call["matches"].as_array().unwrap();
    assert_eq!(matches.len(), 1);
    assert_eq!(matches[0]["file"], "src/Service.java");
    assert_eq!(matches[0]["line"], 2);
    assert_eq!(matches[0]["isDeclaration"], true);

    let all = call(
        &core,
        "search_symbol",
        json!({
            "path": path,
            "symbol": "getLatestObservation"
        }),
    );
    let all_matches = all["matches"].as_array().unwrap();
    assert_eq!(all_matches.len(), 2);
    assert_eq!(all_matches[0]["file"], "src/Service.java");
    assert_eq!(all_matches[1]["file"], "src/Controller.java");
}

fn char_slice(text: &str, start: usize, end: usize) -> String {
    text.chars().skip(start).take(end - start).collect()
}

#[test]
fn search_project_files_plain_text_and_case_sensitivity() {
    let repo = TempRepo::with_commit();
    repo.write(
        "src/alpha.ts",
        "const first = 1;\n    const value = SearchNeedle + searchneedle;\n",
    );
    repo.write("src/beta.ts", "export const name = \"SEARCHNEEDLE\";\n");

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let insensitive = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "SearchNeedle"
        }),
    );
    assert_eq!(insensitive["truncated"], false);
    assert_eq!(insensitive["matchCount"], 3);
    assert_eq!(insensitive["fileCount"], 2);
    let matches = insensitive["matches"].as_array().unwrap();
    assert_eq!(matches.len(), 3);

    for m in matches {
        let line_text = m["lineText"].as_str().unwrap();
        let start = m["matchStart"].as_u64().unwrap() as usize;
        let end = m["matchEnd"].as_u64().unwrap() as usize;
        let length = m["length"].as_u64().unwrap() as usize;
        assert_eq!(end - start, length);
        assert_eq!(
            char_slice(line_text, start, end).to_lowercase(),
            "searchneedle"
        );
    }

    let first_alpha = matches
        .iter()
        .find(|m| m["file"] == "src/alpha.ts" && m["column"] == 19)
        .unwrap();
    assert_eq!(first_alpha["line"], 2);
    assert_eq!(first_alpha["length"], 12);
    assert_eq!(
        first_alpha["lineText"],
        "const value = SearchNeedle + searchneedle;"
    );
    assert_eq!(first_alpha["matchStart"], 14);
    assert_eq!(first_alpha["matchEnd"], 26);

    let sensitive = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "SearchNeedle",
            "matchCase": true
        }),
    );
    assert_eq!(sensitive["truncated"], false);
    assert_eq!(sensitive["matchCount"], 1);
    assert_eq!(sensitive["fileCount"], 1);
    let sensitive_matches = sensitive["matches"].as_array().unwrap();
    assert_eq!(sensitive_matches.len(), 1);
    assert_eq!(sensitive_matches[0]["file"], "src/alpha.ts");
    assert_eq!(sensitive_matches[0]["line"], 2);
    assert_eq!(sensitive_matches[0]["column"], 19);
    assert_eq!(
        char_slice(
            sensitive_matches[0]["lineText"].as_str().unwrap(),
            sensitive_matches[0]["matchStart"].as_u64().unwrap() as usize,
            sensitive_matches[0]["matchEnd"].as_u64().unwrap() as usize,
        ),
        "SearchNeedle"
    );
}

#[test]
fn search_project_files_whole_word() {
    let repo = TempRepo::with_commit();
    repo.write(
        "src/tokens.ts",
        "const token = tokenizer(my_token, token_1, token);\n",
    );

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let partial = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "token",
            "wholeWord": false
        }),
    );
    assert_eq!(partial["matchCount"], 5);
    assert_eq!(partial["fileCount"], 1);

    let whole = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "token",
            "wholeWord": true
        }),
    );
    assert_eq!(whole["matchCount"], 2);
    assert_eq!(whole["fileCount"], 1);
    let matches = whole["matches"].as_array().unwrap();
    assert_eq!(matches.len(), 2);
    assert_eq!(matches[0]["column"], 7);
    assert_eq!(matches[1]["column"], 44);
}

#[test]
fn search_project_files_regex_zero_length_and_invalid_regex() {
    let repo = TempRepo::with_commit();
    repo.write(
        "src/handlers.rs",
        "fn user_handler() {}\nfn order_handler() {}\nfn helper() {}\n",
    );

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let regex_res = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": r"fn\s+\w+_handler\(",
            "regex": true
        }),
    );
    assert_eq!(regex_res["matchCount"], 2);
    assert_eq!(regex_res["fileCount"], 1);
    let matches = regex_res["matches"].as_array().unwrap();
    assert_eq!(matches[0]["line"], 1);
    assert_eq!(matches[1]["line"], 2);

    let zero_len = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "^",
            "regex": true
        }),
    );
    assert!(zero_len["matchCount"].as_u64().unwrap() >= 1);
    assert!(zero_len["matches"].is_array());

    let invalid = core
        .dispatch(
            "search_project_files",
            json!({
                "path": path,
                "query": "[unclosed",
                "regex": true
            }),
        )
        .unwrap_err();
    assert_eq!(json!(invalid)["code"], "invalidRegex");
}

#[test]
fn search_project_files_multiline_and_crlf() {
    let repo = TempRepo::with_commit();
    repo.write("lf.txt", "header\nfirstLine\nsecondLine\nfooter\n");
    repo.write(
        "crlf.txt",
        "header\r\nfirstLine\r\nsecondLine\r\nfooter\r\n",
    );

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let plain_multiline = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "firstLine\nsecondLine"
        }),
    );
    assert_eq!(plain_multiline["matchCount"], 2);
    assert_eq!(plain_multiline["fileCount"], 2);
    for m in plain_multiline["matches"].as_array().unwrap() {
        assert_eq!(m["line"], 2);
        assert_eq!(m["column"], 1);
        assert!(!m["lineText"].as_str().unwrap().contains('\r'));
    }

    let regex_multiline = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": r"firstLine\s*\n\s*secondLine",
            "regex": true
        }),
    );
    assert_eq!(regex_multiline["matchCount"], 2);
    assert_eq!(regex_multiline["fileCount"], 2);

    let crlf_single = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "secondLine",
            "fileMask": "crlf.txt"
        }),
    );
    assert_eq!(crlf_single["matchCount"], 1);
    let m = &crlf_single["matches"].as_array().unwrap()[0];
    assert_eq!(m["file"], "crlf.txt");
    assert_eq!(m["line"], 3);
    assert_eq!(m["column"], 1);
    assert_eq!(m["lineText"], "secondLine");
}

#[test]
fn search_project_files_file_masks() {
    let repo = TempRepo::with_commit();
    repo.write("src/Service.java", "sharedMaskNeedle\n");
    repo.write("src/Helper.JAVA", "sharedMaskNeedle\n");
    repo.write("src/ServiceTest.java", "sharedMaskNeedle\n");
    repo.write("db/query.sql", "sharedMaskNeedle\n");
    repo.write("web/index.ts", "sharedMaskNeedle\n");

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let java_only = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "sharedMaskNeedle",
            "fileMask": "*.java"
        }),
    );
    let java_files: Vec<&str> = java_only["matches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["file"].as_str().unwrap())
        .collect();
    assert_eq!(java_only["fileCount"], 3);
    assert!(java_files.contains(&"src/Service.java"));
    assert!(java_files.contains(&"src/Helper.JAVA"));
    assert!(java_files.contains(&"src/ServiceTest.java"));

    let comma_masks = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "sharedMaskNeedle",
            "fileMask": "*.java, *.sql"
        }),
    );
    let comma_files: Vec<&str> = comma_masks["matches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["file"].as_str().unwrap())
        .collect();
    assert_eq!(comma_masks["fileCount"], 4);
    assert!(comma_files.contains(&"db/query.sql"));
    assert!(!comma_files.contains(&"web/index.ts"));

    let semicolon_masks = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "sharedMaskNeedle",
            "fileMask": "*.sql; *.ts"
        }),
    );
    let semicolon_files: Vec<&str> = semicolon_masks["matches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["file"].as_str().unwrap())
        .collect();
    assert_eq!(semicolon_masks["fileCount"], 2);
    assert!(semicolon_files.contains(&"db/query.sql"));
    assert!(semicolon_files.contains(&"web/index.ts"));

    let negated = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "sharedMaskNeedle",
            "fileMask": "!*.sql"
        }),
    );
    let negated_files: Vec<&str> = negated["matches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["file"].as_str().unwrap())
        .collect();
    assert_eq!(negated["fileCount"], 4);
    assert!(!negated_files.contains(&"db/query.sql"));

    let combined = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "sharedMaskNeedle",
            "fileMask": "*.java, !*Test.java"
        }),
    );
    let combined_files: Vec<&str> = combined["matches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["file"].as_str().unwrap())
        .collect();
    assert_eq!(combined["fileCount"], 2);
    assert!(combined_files.contains(&"src/Service.java"));
    assert!(combined_files.contains(&"src/Helper.JAVA"));
    assert!(!combined_files.contains(&"src/ServiceTest.java"));
}

#[test]
fn search_project_files_directory_scope_recursive_and_path_validation() {
    let repo = TempRepo::with_commit();
    repo.write("src/main/App.java", "scopeNeedle\n");
    repo.write("src/main/nested/Child.java", "scopeNeedle\n");
    repo.write("src/other/Other.java", "scopeNeedle\n");

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let recursive = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "scopeNeedle",
            "directory": "src/main",
            "recursive": true
        }),
    );
    let rec_files: Vec<&str> = recursive["matches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["file"].as_str().unwrap())
        .collect();
    assert_eq!(recursive["fileCount"], 2);
    assert!(rec_files.contains(&"src/main/App.java"));
    assert!(rec_files.contains(&"src/main/nested/Child.java"));
    assert!(!rec_files.contains(&"src/other/Other.java"));

    let non_recursive = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "scopeNeedle",
            "directory": "src/main",
            "recursive": false
        }),
    );
    let direct_files: Vec<&str> = non_recursive["matches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["file"].as_str().unwrap())
        .collect();
    assert_eq!(non_recursive["fileCount"], 1);
    assert_eq!(direct_files, vec!["src/main/App.java"]);

    for bad_dir in ["../", "src/../../outside", ".git", ".git/objects", path] {
        let err = core
            .dispatch(
                "search_project_files",
                json!({
                    "path": path,
                    "query": "scopeNeedle",
                    "directory": bad_dir
                }),
            )
            .unwrap_err();
        assert_eq!(json!(err)["code"], "invalidArgs");
    }
}

#[test]
fn search_project_files_gitignore_binary_image_and_git_dir() {
    let repo = TempRepo::with_commit();
    repo.write(".gitignore", "ignored.txt\nbuild/\n");
    repo.write("tracked.txt", "filterNeedle tracked\n");
    repo.write("ignored.txt", "filterNeedle ignored\n");
    repo.write("build/output.txt", "filterNeedle build\n");
    fs::write(repo.path().join("raw.bin"), b"\0filterNeedle\0").unwrap();
    fs::write(
        repo.path().join("logo.png"),
        b"\x89PNG\r\n\x1a\nfilterNeedle",
    )
    .unwrap();
    fs::write(
        repo.path().join(".git/needle.txt"),
        "filterNeedle inside git\n",
    )
    .unwrap();

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let default_res = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "filterNeedle",
            "includeIgnored": false
        }),
    );
    let default_files: Vec<&str> = default_res["matches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["file"].as_str().unwrap())
        .collect();
    assert_eq!(default_res["fileCount"], 1);
    assert_eq!(default_files, vec!["tracked.txt"]);

    let include_ignored = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": "filterNeedle",
            "includeIgnored": true
        }),
    );
    let ignored_files: Vec<&str> = include_ignored["matches"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["file"].as_str().unwrap())
        .collect();
    assert_eq!(include_ignored["fileCount"], 3);
    assert!(ignored_files.contains(&"tracked.txt"));
    assert!(ignored_files.contains(&"ignored.txt"));
    assert!(ignored_files.contains(&"build/output.txt"));
    assert!(!ignored_files.contains(&"raw.bin"));
    assert!(!ignored_files.contains(&"logo.png"));
    assert!(!ignored_files.iter().any(|f| f.starts_with(".git")));
}

#[test]
fn search_project_files_empty_query() {
    let repo = TempRepo::with_commit();
    repo.write("src/app.rs", "fn main() {}\n");

    let (_data, core) = core();
    let info = call(&core, "open_repo", json!({ "path": repo.path() }));
    let path = info["path"].as_str().unwrap();

    let res = call(
        &core,
        "search_project_files",
        json!({
            "path": path,
            "query": ""
        }),
    );
    assert_eq!(res["matches"].as_array().unwrap().len(), 0);
    assert_eq!(res["matchCount"], 0);
    assert_eq!(res["fileCount"], 0);
    assert_eq!(res["truncated"], false);
}
