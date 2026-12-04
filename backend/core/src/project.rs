use crate::api::{
    ProjectEntry, ProjectFile, ProjectSearchArgs, ProjectSearchMatch, ProjectSearchResult,
    SymbolMatch, SymbolSearchResult,
};
use crate::error::{Error, Result};
use crate::filediff::{self, Content};
use crate::platform;
use crate::shellenv::ShellEnv;
use regex::RegexBuilder;
use std::borrow::Cow;
use std::collections::HashSet;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

const SEARCH_FILE_LIMIT: u64 = 2 * 1024 * 1024;
const SEARCH_TOTAL_BYTES_LIMIT: u64 = 32 * 1024 * 1024;
const SEARCH_RAW_MATCH_LIMIT: usize = 1000;
const SEARCH_MATCH_LIMIT: usize = 200;
const PROJECT_SEARCH_MATCH_LIMIT: usize = 1000;
const SEARCH_TIME_LIMIT: Duration = Duration::from_millis(1500);
const PREVIEW_LIMIT: usize = 160;
const PROJECT_PREVIEW_LIMIT: usize = 240;

pub fn list_dir(env: &ShellEnv, root: &Path, dir: &str) -> Result<Vec<ProjectEntry>> {
    let rel = validate_relative(dir, true)?;
    let target = resolve_inside(root, &rel)?;
    if !target.is_dir() {
        return Err(Error::NotFound(format!("'{dir}' is not a directory")));
    }
    let prefix = rel_to_slash(&rel);
    let mut entries = Vec::new();
    for item in std::fs::read_dir(&target)? {
        let item = item?;
        let name = item.file_name().to_string_lossy().into_owned();
        if name.eq_ignore_ascii_case(".git") {
            continue;
        }
        let item_path = item.path();
        let file_type = item.file_type()?;
        let is_dir = if file_type.is_symlink() {
            platform::canonicalize(&item_path)
                .ok()
                .filter(|real| {
                    real.starts_with(root) && !real.strip_prefix(root).is_ok_and(has_git_component)
                })
                .is_some_and(|real| real.is_dir())
        } else {
            file_type.is_dir()
        };
        let path = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        entries.push(ProjectEntry {
            name,
            path,
            is_dir,
            ignored: false,
        });
    }
    let ignored = check_ignored(env, root, &entries);
    for entry in &mut entries {
        entry.ignored = ignored.contains(&entry.path);
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| {
                a.name
                    .to_ascii_lowercase()
                    .cmp(&b.name.to_ascii_lowercase())
            })
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(entries)
}

pub fn read_file(root: &Path, file: &str) -> Result<ProjectFile> {
    let rel = validate_relative(file, false)?;
    let target = resolve_inside(root, &rel)?;
    let meta = std::fs::metadata(&target)?;
    if !meta.is_file() {
        return Err(Error::NotFound(format!("'{file}' is not a file")));
    }
    let size = meta.len();
    let path = rel_to_slash(&rel);
    if filediff::is_image(&path) {
        return Ok(ProjectFile {
            path,
            content: Content::Image,
            text: String::new(),
            crlf: false,
            encoding: "UTF-8".to_string(),
            size,
        });
    }
    if size > filediff::SIZE_LIMIT as u64 {
        return Ok(ProjectFile {
            path,
            content: Content::TooLarge,
            text: String::new(),
            crlf: false,
            encoding: "UTF-8".to_string(),
            size,
        });
    }
    let handle = std::fs::File::open(&target)?;
    let mut bytes = Vec::with_capacity(size.min(filediff::SIZE_LIMIT as u64) as usize);
    handle
        .take((filediff::SIZE_LIMIT as u64) + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > filediff::SIZE_LIMIT {
        return Ok(ProjectFile {
            path,
            content: Content::TooLarge,
            text: String::new(),
            crlf: false,
            encoding: "UTF-8".to_string(),
            size: bytes.len() as u64,
        });
    }
    if filediff::is_binary(&bytes) {
        return Ok(ProjectFile {
            path,
            content: Content::Binary,
            text: String::new(),
            crlf: false,
            encoding: "UTF-8".to_string(),
            size,
        });
    }
    let (raw, encoding) = match std::str::from_utf8(&bytes) {
        Ok(text) => (text.to_string(), "UTF-8"),
        Err(_) => (bytes.iter().map(|&b| b as char).collect(), "ISO-8859-1"),
    };
    let crlf = raw.contains("\r\n");
    let text = if crlf { raw.replace("\r\n", "\n") } else { raw };
    Ok(ProjectFile {
        path,
        content: Content::Text,
        text,
        crlf,
        encoding: encoding.to_string(),
        size,
    })
}

pub fn search_symbol(
    env: &ShellEnv,
    root: &Path,
    symbol: &str,
    current_file: Option<&str>,
    current_line: Option<u32>,
) -> Result<SymbolSearchResult> {
    let symbol = symbol.trim();
    if symbol.is_empty() || !symbol.bytes().all(is_ident_byte) {
        return Err(Error::InvalidArgs("invalid symbol name".into()));
    }
    let files = list_searchable_files(env, root)?;
    let current_normalized = current_file.map(|f| f.replace('\\', "/"));
    let started = Instant::now();
    let mut scanned_bytes: u64 = 0;
    let mut truncated = false;
    let mut matches = Vec::new();
    for rel in files {
        if started.elapsed() >= SEARCH_TIME_LIMIT
            || scanned_bytes >= SEARCH_TOTAL_BYTES_LIMIT
            || matches.len() >= SEARCH_RAW_MATCH_LIMIT
        {
            truncated = true;
            break;
        }
        let Ok(rel_path) = validate_relative(&rel, false) else {
            continue;
        };
        let Ok(target) = resolve_inside(root, &rel_path) else {
            continue;
        };
        let Ok(meta) = std::fs::metadata(&target) else {
            continue;
        };
        if !meta.is_file() || meta.len() > SEARCH_FILE_LIMIT || filediff::is_image(&rel) {
            continue;
        }
        let Ok(handle) = std::fs::File::open(&target) else {
            continue;
        };
        let mut bytes = Vec::new();
        let mut limited = handle.take(SEARCH_FILE_LIMIT + 1);
        if limited.by_ref().take(8192).read_to_end(&mut bytes).is_err() {
            continue;
        }
        if filediff::is_binary(&bytes) {
            scanned_bytes = scanned_bytes.saturating_add(bytes.len() as u64);
            continue;
        }
        if limited.read_to_end(&mut bytes).is_err() {
            continue;
        }
        scanned_bytes = scanned_bytes.saturating_add(bytes.len() as u64);
        if bytes.len() as u64 > SEARCH_FILE_LIMIT {
            continue;
        }
        let Ok(text) = std::str::from_utf8(&bytes) else {
            continue;
        };
        let is_current_file = current_normalized.as_deref() == Some(rel.as_str());
        for (idx, raw_line) in text.lines().enumerate() {
            let line_num = (idx + 1) as u32;
            if is_current_file && current_line == Some(line_num) {
                continue;
            }
            if let Some(col) = find_whole_word(raw_line, symbol) {
                let preview: String = raw_line.trim().chars().take(PREVIEW_LIMIT).collect();
                let char_col = raw_line[..col].chars().count() as u32 + 1;
                matches.push(SymbolMatch {
                    file: rel.clone(),
                    line: line_num,
                    column: char_col,
                    preview,
                    is_declaration: is_declaration_line(raw_line, symbol),
                });
                if matches.len() >= SEARCH_RAW_MATCH_LIMIT {
                    truncated = true;
                    break;
                }
            }
        }
    }
    matches.sort_by(|a, b| {
        b.is_declaration
            .cmp(&a.is_declaration)
            .then_with(|| a.file.cmp(&b.file))
            .then_with(|| a.line.cmp(&b.line))
    });
    if matches.len() > SEARCH_MATCH_LIMIT {
        truncated = true;
        matches.truncate(SEARCH_MATCH_LIMIT);
    }
    Ok(SymbolSearchResult {
        symbol: symbol.to_string(),
        matches,
        truncated,
    })
}

pub fn search_files(
    env: &ShellEnv,
    root: &Path,
    args: &ProjectSearchArgs,
) -> Result<ProjectSearchResult> {
    if args.query.is_empty() {
        return Ok(ProjectSearchResult {
            matches: Vec::new(),
            match_count: 0,
            file_count: 0,
            truncated: false,
        });
    }
    let (scope_prefix, scope_root, recursive) = match args.directory.as_deref() {
        Some(dir) => {
            let rel = validate_relative(dir, true)?;
            let target = resolve_inside(root, &rel)?;
            if !target.is_dir() {
                return Err(Error::NotFound(format!("'{dir}' is not a directory")));
            }
            (rel_to_slash(&rel), target, args.recursive)
        }
        None => (String::new(), root.to_path_buf(), true),
    };
    let re = build_search_regex(&args.query, args.match_case, args.whole_word, args.regex)?;
    let mask = FileMask::parse(args.file_mask.as_deref());
    let started = Instant::now();
    let (mut files, mut truncated) = if args.include_ignored {
        walk_all_files(root, &scope_root, &scope_prefix, recursive, started)
    } else {
        let listed = list_searchable_files(env, root)?
            .into_iter()
            .filter(|file| in_scope(file, &scope_prefix, recursive))
            .collect();
        (listed, false)
    };
    files.sort();
    let mut scanned_bytes: u64 = 0;
    let mut matches = Vec::new();
    for rel in files {
        if !mask.matches(&rel) {
            continue;
        }
        if started.elapsed() >= SEARCH_TIME_LIMIT || scanned_bytes >= SEARCH_TOTAL_BYTES_LIMIT {
            truncated = true;
            break;
        }
        let Ok(rel_path) = validate_relative(&rel, false) else {
            continue;
        };
        let Ok(target) = resolve_inside(root, &rel_path) else {
            continue;
        };
        let Ok(meta) = std::fs::metadata(&target) else {
            continue;
        };
        if !meta.is_file() || meta.len() > SEARCH_FILE_LIMIT || filediff::is_image(&rel) {
            continue;
        }
        let Ok(handle) = std::fs::File::open(&target) else {
            continue;
        };
        let mut bytes = Vec::new();
        let mut limited = handle.take(SEARCH_FILE_LIMIT + 1);
        if limited.by_ref().take(8192).read_to_end(&mut bytes).is_err() {
            continue;
        }
        if filediff::is_binary(&bytes) {
            scanned_bytes = scanned_bytes.saturating_add(bytes.len() as u64);
            continue;
        }
        if limited.read_to_end(&mut bytes).is_err() {
            continue;
        }
        scanned_bytes = scanned_bytes.saturating_add(bytes.len() as u64);
        if bytes.len() as u64 > SEARCH_FILE_LIMIT {
            continue;
        }
        let Ok(raw_text) = std::str::from_utf8(&bytes) else {
            continue;
        };
        let text: Cow<'_, str> = if raw_text.contains("\r\n") {
            Cow::Owned(raw_text.replace("\r\n", "\n"))
        } else {
            Cow::Borrowed(raw_text)
        };
        if scan_text_matches(&rel, &text, &re, &mut matches, PROJECT_SEARCH_MATCH_LIMIT) {
            truncated = true;
            break;
        }
    }
    matches.sort_by(|a, b| {
        a.file
            .cmp(&b.file)
            .then_with(|| a.line.cmp(&b.line))
            .then_with(|| a.column.cmp(&b.column))
    });
    let match_count = matches.len() as u32;
    let file_count = matches
        .iter()
        .map(|m| m.file.as_str())
        .collect::<HashSet<_>>()
        .len() as u32;
    Ok(ProjectSearchResult {
        matches,
        match_count,
        file_count,
        truncated,
    })
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn build_search_regex(
    query: &str,
    match_case: bool,
    whole_word: bool,
    is_regex: bool,
) -> Result<regex::Regex> {
    let normalized = if query.contains("\r\n") {
        Cow::Owned(query.replace("\r\n", "\n"))
    } else {
        Cow::Borrowed(query)
    };
    let base = if is_regex {
        normalized.as_ref().to_string()
    } else {
        regex::escape(&normalized)
    };
    let pattern = if whole_word {
        if is_regex {
            format!(r"\b(?:{base})\b")
        } else {
            let prefix = if normalized.chars().next().is_some_and(is_word_char) {
                r"\b"
            } else {
                ""
            };
            let suffix = if normalized.chars().next_back().is_some_and(is_word_char) {
                r"\b"
            } else {
                ""
            };
            format!("{prefix}(?:{base}){suffix}")
        }
    } else {
        base
    };
    RegexBuilder::new(&pattern)
        .case_insensitive(!match_case)
        .multi_line(true)
        .build()
        .map_err(|err| Error::InvalidRegex(err.to_string()))
}

fn in_scope(file: &str, scope_prefix: &str, recursive: bool) -> bool {
    if scope_prefix.is_empty() {
        return recursive || !file.contains('/');
    }
    let Some(rest) = file
        .strip_prefix(scope_prefix)
        .and_then(|tail| tail.strip_prefix('/'))
    else {
        return false;
    };
    recursive || !rest.contains('/')
}

fn walk_all_files(
    root: &Path,
    scope_root: &Path,
    scope_prefix: &str,
    recursive: bool,
    started: Instant,
) -> (Vec<String>, bool) {
    let mut files = Vec::new();
    let mut truncated = false;
    let mut visited = HashSet::new();
    visited.insert(scope_root.to_path_buf());
    let mut stack = vec![(scope_root.to_path_buf(), scope_prefix.to_string())];
    while let Some((dir_path, prefix)) = stack.pop() {
        if started.elapsed() >= SEARCH_TIME_LIMIT {
            truncated = true;
            break;
        }
        let Ok(read_dir) = std::fs::read_dir(&dir_path) else {
            continue;
        };
        for entry in read_dir {
            let Ok(item) = entry else {
                continue;
            };
            let name = item.file_name().to_string_lossy().into_owned();
            if name.eq_ignore_ascii_case(".git") {
                continue;
            }
            let Ok(file_type) = item.file_type() else {
                continue;
            };
            let rel = if prefix.is_empty() {
                name
            } else {
                format!("{prefix}/{name}")
            };
            let item_path = item.path();
            if file_type.is_symlink() {
                let Ok(real) = platform::canonicalize(&item_path) else {
                    continue;
                };
                if !real.starts_with(root) || real.strip_prefix(root).is_ok_and(has_git_component) {
                    continue;
                }
                if real.is_dir() {
                    if recursive && visited.insert(real.clone()) {
                        stack.push((real, rel));
                    }
                } else if real.is_file() {
                    files.push(rel);
                }
            } else if file_type.is_dir() {
                if recursive
                    && let Ok(real) = platform::canonicalize(&item_path)
                    && real.starts_with(root)
                    && !real.strip_prefix(root).is_ok_and(has_git_component)
                    && visited.insert(real.clone())
                {
                    stack.push((real, rel));
                }
            } else if file_type.is_file() {
                files.push(rel);
            }
        }
    }
    (files, truncated)
}

fn scan_text_matches(
    file: &str,
    text: &str,
    re: &regex::Regex,
    out: &mut Vec<ProjectSearchMatch>,
    limit: usize,
) -> bool {
    let mut line_starts: Option<Vec<usize>> = None;
    let mut offset = 0;
    while offset <= text.len() {
        let Some(m) = re.find_at(text, offset) else {
            break;
        };
        if out.len() >= limit {
            return true;
        }
        let starts = line_starts.get_or_insert_with(|| compute_line_starts(text));
        let line_idx = match starts.binary_search(&m.start()) {
            Ok(idx) => idx,
            Err(idx) => idx.saturating_sub(1),
        };
        let line_byte_start = starts[line_idx];
        let mut line_byte_end = if line_idx + 1 < starts.len() {
            starts[line_idx + 1] - 1
        } else {
            text.len()
        };
        if line_byte_end > line_byte_start && text.as_bytes()[line_byte_end - 1] == b'\r' {
            line_byte_end -= 1;
        }
        let raw_line = &text[line_byte_start..line_byte_end];
        let col_byte = m
            .start()
            .saturating_sub(line_byte_start)
            .min(raw_line.len());
        let end_in_line_byte = m
            .end()
            .min(line_byte_end)
            .saturating_sub(line_byte_start)
            .max(col_byte);
        let column = raw_line[..col_byte].chars().count() as u32 + 1;
        let length = raw_line[col_byte..end_in_line_byte].chars().count() as u32;
        let (line_text, match_start, match_end) =
            format_match_line(raw_line, col_byte, end_in_line_byte, PROJECT_PREVIEW_LIMIT);
        out.push(ProjectSearchMatch {
            file: file.to_string(),
            line: (line_idx + 1) as u32,
            column,
            length,
            line_text,
            match_start,
            match_end,
        });
        if m.start() == m.end() {
            if m.end() >= text.len() {
                break;
            }
            offset = text[m.end()..]
                .chars()
                .next()
                .map_or(text.len() + 1, |c| m.end() + c.len_utf8());
        } else {
            offset = m.end();
        }
    }
    false
}

fn compute_line_starts(text: &str) -> Vec<usize> {
    let mut starts = vec![0];
    for (idx, b) in text.bytes().enumerate() {
        if b == b'\n' {
            starts.push(idx + 1);
        }
    }
    starts
}

fn format_match_line(
    raw_line: &str,
    col_byte: usize,
    end_byte: usize,
    max_chars: usize,
) -> (String, u32, u32) {
    let lead_trim = (raw_line.len() - raw_line.trim_start().len()).min(col_byte);
    let trimmed_end = raw_line.trim_end().len().max(end_byte);
    let trimmed = &raw_line[lead_trim..trimmed_end];
    let start_char = trimmed[..(col_byte - lead_trim)].chars().count();
    let end_char = trimmed[..(end_byte - lead_trim)].chars().count();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= max_chars {
        return (trimmed.to_string(), start_char as u32, end_char as u32);
    }
    let match_len = end_char.saturating_sub(start_char);
    if match_len >= max_chars {
        let win_end = (start_char + max_chars).min(chars.len());
        let snippet: String = chars[start_char..win_end].iter().collect();
        return (snippet, 0, (win_end - start_char) as u32);
    }
    let context = (max_chars - match_len) / 2;
    let mut win_start = start_char.saturating_sub(context);
    let win_end = (win_start + max_chars).min(chars.len());
    win_start = win_end.saturating_sub(max_chars);
    let snippet: String = chars[win_start..win_end].iter().collect();
    (
        snippet,
        (start_char - win_start) as u32,
        (end_char - win_start) as u32,
    )
}

struct FileMaskPattern {
    chars: Vec<char>,
    match_path: bool,
}

struct FileMask {
    includes: Vec<FileMaskPattern>,
    excludes: Vec<FileMaskPattern>,
}

impl FileMask {
    fn parse(raw: Option<&str>) -> Self {
        let mut includes = Vec::new();
        let mut excludes = Vec::new();
        let Some(raw) = raw else {
            return Self { includes, excludes };
        };
        for token in raw.split([',', ';']) {
            let trimmed = token.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(neg) = trimmed.strip_prefix('!') {
                let pat = neg.trim();
                if let Some(compiled) = FileMaskPattern::new(pat) {
                    excludes.push(compiled);
                }
            } else if let Some(compiled) = FileMaskPattern::new(trimmed) {
                includes.push(compiled);
            }
        }
        Self { includes, excludes }
    }

    fn matches(&self, file: &str) -> bool {
        let included = self.includes.is_empty() || self.includes.iter().any(|p| p.matches(file));
        if !included {
            return false;
        }
        !self.excludes.iter().any(|p| p.matches(file))
    }
}

impl FileMaskPattern {
    fn new(pattern: &str) -> Option<Self> {
        let normalized = pattern.replace('\\', "/");
        let cleaned = normalized
            .strip_prefix("./")
            .unwrap_or(&normalized)
            .trim_start_matches('/');
        if cleaned.is_empty() {
            return None;
        }
        let match_path = cleaned.contains('/');
        let chars = cleaned.to_lowercase().chars().collect();
        Some(Self { chars, match_path })
    }

    fn matches(&self, file: &str) -> bool {
        let target = if self.match_path {
            file
        } else {
            file.rsplit('/').next().unwrap_or(file)
        };
        let target_chars: Vec<char> = target.to_lowercase().chars().collect();
        glob_match(&self.chars, &target_chars)
    }
}

fn glob_match(pattern: &[char], text: &[char]) -> bool {
    let (mut p, mut t) = (0usize, 0usize);
    let mut star_p: Option<usize> = None;
    let mut star_t: usize = 0;
    while t < text.len() {
        if p < pattern.len() && (pattern[p] == '?' || pattern[p] == text[t]) {
            p += 1;
            t += 1;
        } else if p < pattern.len() && pattern[p] == '*' {
            star_p = Some(p);
            star_t = t;
            p += 1;
        } else if let Some(sp) = star_p {
            p = sp + 1;
            star_t += 1;
            t = star_t;
        } else {
            return false;
        }
    }
    while p < pattern.len() && pattern[p] == '*' {
        p += 1;
    }
    p == pattern.len()
}

fn list_searchable_files(env: &ShellEnv, root: &Path) -> Result<Vec<String>> {
    let mut cmd = env.git(root);
    cmd.args([
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
    ])
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    let output = cmd
        .output()
        .map_err(|err| Error::Git(format!("failed to run git ls-files: {err}")))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(Error::Git(if stderr.is_empty() {
            "git ls-files failed".to_string()
        } else {
            stderr
        }));
    }
    let mut seen = HashSet::new();
    let mut files = Vec::new();
    for slice in output.stdout.split(|&b| b == 0) {
        if slice.is_empty() {
            continue;
        }
        let path = String::from_utf8_lossy(slice).replace('\\', "/");
        if seen.insert(path.clone()) {
            files.push(path);
        }
    }
    Ok(files)
}

fn is_ident_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn find_whole_word(line: &str, symbol: &str) -> Option<usize> {
    let bytes = line.as_bytes();
    let sym_len = symbol.len();
    let mut start = 0;
    while let Some(offset) = line[start..].find(symbol) {
        let pos = start + offset;
        let before_ok = pos == 0 || !is_ident_byte(bytes[pos - 1]);
        let after_pos = pos + sym_len;
        let after_ok = after_pos >= bytes.len() || !is_ident_byte(bytes[after_pos]);
        if before_ok && after_ok {
            return Some(pos);
        }
        start = pos + 1;
    }
    None
}

fn is_declaration_line(line: &str, symbol: &str) -> bool {
    let trimmed = line.trim();
    let prefixes = [
        "fn ",
        "fun ",
        "func ",
        "def ",
        "function ",
        "class ",
        "interface ",
        "struct ",
        "enum ",
        "trait ",
        "type ",
        "const ",
        "let ",
        "var ",
        "val ",
    ];
    for kw in prefixes {
        let pattern = format!("{kw}{symbol}");
        if let Some(idx) = trimmed.find(&pattern) {
            let after = idx + pattern.len();
            let before_ok = idx == 0 || !is_ident_byte(trimmed.as_bytes()[idx - 1]);
            let after_ok = after >= trimmed.len() || !is_ident_byte(trimmed.as_bytes()[after]);
            if before_ok && after_ok {
                return true;
            }
        }
    }
    let modifiers = ["public ", "private ", "protected "];
    if modifiers.iter().any(|m| trimmed.starts_with(m)) && !trimmed.ends_with(';') {
        let call = format!("{symbol}(");
        let mut start = 0;
        while let Some(offset) = trimmed[start..].find(&call) {
            let pos = start + offset;
            if pos == 0 || !is_ident_byte(trimmed.as_bytes()[pos - 1]) {
                return true;
            }
            start = pos + 1;
        }
    }
    false
}

fn check_ignored(env: &ShellEnv, root: &Path, entries: &[ProjectEntry]) -> HashSet<String> {
    if entries.is_empty() {
        return HashSet::new();
    }
    let mut cmd = env.git(root);
    cmd.args(["check-ignore", "--stdin", "-z"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let Ok(mut child) = cmd.spawn() else {
        return HashSet::new();
    };
    let stdin = child.stdin.take();
    let output = std::thread::scope(|scope| {
        if let Some(mut stdin) = stdin {
            scope.spawn(move || {
                for entry in entries {
                    if stdin.write_all(entry.path.as_bytes()).is_err()
                        || stdin.write_all(b"\0").is_err()
                    {
                        break;
                    }
                }
            });
        }
        child.wait_with_output()
    });
    let Ok(output) = output else {
        return HashSet::new();
    };
    output
        .stdout
        .split(|&b| b == 0)
        .filter(|slice| !slice.is_empty())
        .map(|slice| {
            String::from_utf8_lossy(slice)
                .trim_end_matches('/')
                .to_string()
        })
        .collect()
}

fn validate_relative(raw: &str, allow_empty: bool) -> Result<PathBuf> {
    let normalized = raw.replace('\\', "/");
    let trimmed = normalized.trim_end_matches('/');
    if trimmed.is_empty() {
        if allow_empty {
            return Ok(PathBuf::new());
        }
        return Err(Error::InvalidArgs("file path is empty".into()));
    }
    let path = Path::new(trimmed);
    if path.is_absolute()
        || path.components().any(|component| {
            matches!(
                component,
                Component::ParentDir | Component::Prefix(_) | Component::RootDir
            )
        })
    {
        return Err(Error::InvalidArgs(format!(
            "{raw} is outside the repository"
        )));
    }
    if has_git_component(path) {
        return Err(Error::InvalidArgs(format!("{raw} is inside .git")));
    }
    Ok(path.to_path_buf())
}

fn has_git_component(path: &Path) -> bool {
    path.components().any(|component| match component {
        Component::Normal(part) => part
            .to_str()
            .is_some_and(|name| name.eq_ignore_ascii_case(".git")),
        _ => false,
    })
}

fn resolve_inside(root: &Path, relative: &Path) -> Result<PathBuf> {
    let target = if relative.as_os_str().is_empty() {
        root.to_path_buf()
    } else {
        root.join(relative)
    };
    if !target.exists() {
        return Err(Error::NotFound(relative.display().to_string()));
    }
    let canonical = platform::canonicalize(&target)?;
    if !canonical.starts_with(root) {
        return Err(Error::GitRefused(format!(
            "{} points outside the repository",
            relative.display()
        )));
    }
    if canonical.strip_prefix(root).is_ok_and(has_git_component) {
        return Err(Error::GitRefused(format!(
            "{} points inside .git",
            relative.display()
        )));
    }
    Ok(canonical)
}

fn rel_to_slash(path: &Path) -> String {
    path.components()
        .filter_map(|component| match component {
            Component::Normal(part) => Some(part.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn rejects_path_traversal_and_absolute_paths() {
        assert!(validate_relative("../secret", false).is_err());
        assert!(validate_relative("a/../../b", true).is_err());
        assert!(validate_relative("/etc/passwd", false).is_err());
        assert!(validate_relative(".git", true).is_err());
        assert!(validate_relative(".git/config", false).is_err());
        assert!(validate_relative(".GIT/HEAD", false).is_err());
        assert!(validate_relative("sub/.git/config", false).is_err());
        assert!(validate_relative(".gitignore", false).is_ok());
        assert!(validate_relative(".github/workflows/ci.yml", false).is_ok());
        assert!(validate_relative("", false).is_err());
        assert!(validate_relative("", true).is_ok());
    }

    #[test]
    fn sorts_directories_first_case_insensitively_and_hides_git() {
        let dir = tempdir().unwrap();
        let root = platform::canonicalize(dir.path()).unwrap();
        std::fs::create_dir(root.join(".git")).unwrap();
        std::fs::create_dir(root.join("Zebra")).unwrap();
        std::fs::create_dir(root.join("alpha")).unwrap();
        std::fs::write(root.join("README.md"), "# hi\n").unwrap();
        std::fs::write(root.join("a.txt"), "hello\n").unwrap();
        let env = ShellEnv::from_path("");
        let entries = list_dir(&env, &root, "").unwrap();
        let names: Vec<&str> = entries.iter().map(|entry| entry.name.as_str()).collect();
        assert_eq!(names, vec!["alpha", "Zebra", "a.txt", "README.md"]);
        assert!(entries[0].is_dir);
        assert!(entries[1].is_dir);
        assert!(!entries[2].is_dir);
    }

    #[test]
    fn classifies_text_binary_and_image_files() {
        let dir = tempdir().unwrap();
        let root = platform::canonicalize(dir.path()).unwrap();
        std::fs::write(root.join("note.txt"), "a\r\nb\r\n").unwrap();
        std::fs::write(root.join("bin.dat"), [0u8, 1, 2, 3]).unwrap();
        std::fs::write(root.join("pic.png"), [137u8, 80, 78, 71]).unwrap();

        let text = read_file(&root, "note.txt").unwrap();
        assert_eq!(text.content, Content::Text);
        assert!(text.crlf);
        assert_eq!(text.text, "a\nb\n");

        let bin = read_file(&root, "bin.dat").unwrap();
        assert_eq!(bin.content, Content::Binary);
        assert!(bin.text.is_empty());

        let img = read_file(&root, "pic.png").unwrap();
        assert_eq!(img.content, Content::Image);
        assert!(img.text.is_empty());
    }

    #[test]
    fn matches_whole_words_and_ranks_declarations() {
        assert_eq!(find_whole_word("fooBar foo_1 foo()", "foo"), Some(13));
        assert_eq!(find_whole_word("foobar", "foo"), None);
        assert!(is_declaration_line(
            "pub fn getLatestObservation(id: u64) {",
            "getLatestObservation"
        ));
        assert!(is_declaration_line(
            "public Optional<Obs> getLatestObservation(long id)",
            "getLatestObservation"
        ));
        assert!(!is_declaration_line(
            "let x = svc.getLatestObservation(id);",
            "getLatestObservation"
        ));
        assert!(!is_declaration_line("public void fooBar() {", "Bar"));
        assert!(is_declaration_line("public void Bar() {", "Bar"));
    }

    #[test]
    fn file_mask_matches_globs_separators_negations_and_paths() {
        let all = FileMask::parse(None);
        assert!(all.matches("src/main.rs"));

        let java = FileMask::parse(Some("*.java"));
        assert!(java.matches("src/App.java"));
        assert!(java.matches("src/HELPER.JAVA"));
        assert!(!java.matches("src/App.kt"));

        let multi = FileMask::parse(Some("*.rs, *.ts; !*Test.ts"));
        assert!(multi.matches("src/lib.rs"));
        assert!(multi.matches("web/app.ts"));
        assert!(!multi.matches("web/AppTest.ts"));

        let neg_only = FileMask::parse(Some("!*.sql"));
        assert!(neg_only.matches("src/lib.rs"));
        assert!(!neg_only.matches("db/schema.sql"));

        let path_mask = FileMask::parse(Some("src/api/*.rs"));
        assert!(path_mask.matches("src/api/mod.rs"));
        assert!(!path_mask.matches("other/api/mod.rs"));

        let single_char = FileMask::parse(Some("a?.txt"));
        assert!(single_char.matches("dir/a1.txt"));
        assert!(!single_char.matches("dir/a12.txt"));

        let empty_tokens = FileMask::parse(Some("./, /, !/"));
        assert!(empty_tokens.matches("src/main.rs"));
    }

    #[test]
    fn format_match_line_trims_and_centers_long_lines() {
        let raw = "    const value = SearchNeedle + other;   ";
        let start = raw.find("SearchNeedle").unwrap();
        let end = start + "SearchNeedle".len();
        let (line_text, ms, me) = format_match_line(raw, start, end, 240);
        assert_eq!(line_text, "const value = SearchNeedle + other;");
        assert_eq!(&line_text[ms as usize..me as usize], "SearchNeedle");

        let prefix = "a".repeat(200);
        let suffix = "b".repeat(200);
        let long_line = format!("{prefix}NEEDLE{suffix}");
        let lstart = long_line.find("NEEDLE").unwrap();
        let lend = lstart + "NEEDLE".len();
        let (snippet, sms, sme) = format_match_line(&long_line, lstart, lend, 100);
        assert_eq!(snippet.chars().count(), 100);
        let matched: String = snippet
            .chars()
            .skip(sms as usize)
            .take((sme - sms) as usize)
            .collect();
        assert_eq!(matched, "NEEDLE");
    }

    #[test]
    fn scan_text_matches_handles_whole_word_multiline_and_zero_length() {
        let whole_re = build_search_regex("token", false, true, false).unwrap();
        let mut whole_matches = Vec::new();
        scan_text_matches(
            "a.ts",
            "token tokenizer my_token token",
            &whole_re,
            &mut whole_matches,
            100,
        );
        assert_eq!(whole_matches.len(), 2);
        assert_eq!(whole_matches[0].column, 1);
        assert_eq!(whole_matches[1].column, 26);

        let multi_re = build_search_regex("one\ntwo", true, false, false).unwrap();
        let mut multi_matches = Vec::new();
        scan_text_matches(
            "b.txt",
            "zero\n  one\ntwo\nthree",
            &multi_re,
            &mut multi_matches,
            100,
        );
        assert_eq!(multi_matches.len(), 1);
        assert_eq!(multi_matches[0].line, 2);
        assert_eq!(multi_matches[0].column, 3);
        assert_eq!(multi_matches[0].length, 3);
        assert_eq!(multi_matches[0].line_text, "one");
        assert_eq!(multi_matches[0].match_start, 0);
        assert_eq!(multi_matches[0].match_end, 3);

        let zero_re = build_search_regex("^", false, false, true).unwrap();
        let mut zero_matches = Vec::new();
        let hit_limit = scan_text_matches("c.txt", "α\nβ\n", &zero_re, &mut zero_matches, 100);
        assert!(!hit_limit);
        assert!(zero_matches.len() >= 2);
        assert_eq!(zero_matches[0].line, 1);
        assert_eq!(zero_matches[1].line, 2);
    }

    #[test]
    fn whole_word_handles_non_word_boundary_characters() {
        let path_re = build_search_regex("latest/v2/", false, true, false).unwrap();
        let mut path_matches = Vec::new();
        scan_text_matches(
            "routes.ts",
            "\"/latest/v2/\" \"/mylatest/v2/\" \"/latest/v2/items\"",
            &path_re,
            &mut path_matches,
            100,
        );
        assert_eq!(path_matches.len(), 2);
        assert_eq!(path_matches[0].column, 3);
        assert_eq!(path_matches[1].column, 33);

        let dollar_re = build_search_regex("$foo", false, true, false).unwrap();
        let mut dollar_matches = Vec::new();
        scan_text_matches(
            "vars.sh",
            "$foo $foobar",
            &dollar_re,
            &mut dollar_matches,
            100,
        );
        assert_eq!(dollar_matches.len(), 1);
        assert_eq!(dollar_matches[0].column, 1);

        let paren_re = build_search_regex("(bar)", false, true, false).unwrap();
        let mut paren_matches = Vec::new();
        scan_text_matches("expr.rs", "x(bar)y", &paren_re, &mut paren_matches, 100);
        assert_eq!(paren_matches.len(), 1);
        assert_eq!(paren_matches[0].column, 2);
    }

    #[test]
    fn scan_text_matches_truncates_only_when_exceeding_limit() {
        let re = build_search_regex("hit", false, false, false).unwrap();

        let mut exact = Vec::new();
        let exact_truncated = scan_text_matches("a.txt", "hit\nhit\n", &re, &mut exact, 2);
        assert!(!exact_truncated);
        assert_eq!(exact.len(), 2);

        let mut over = Vec::new();
        let over_truncated = scan_text_matches("a.txt", "hit\nhit\nhit\n", &re, &mut over, 2);
        assert!(over_truncated);
        assert_eq!(over.len(), 2);
    }

    #[test]
    fn search_files_skips_oversized_files() {
        let dir = tempdir().unwrap();
        let root = platform::canonicalize(dir.path()).unwrap();
        let oversized = format!(
            "oversizedNeedle\n{}",
            "a".repeat(SEARCH_FILE_LIMIT as usize)
        );
        std::fs::write(root.join("huge.txt"), oversized).unwrap();
        std::fs::write(root.join("small.txt"), "oversizedNeedle\n").unwrap();

        let env = ShellEnv::from_path("");
        let args = ProjectSearchArgs {
            path: root.display().to_string(),
            query: "oversizedNeedle".to_string(),
            match_case: false,
            whole_word: false,
            regex: false,
            directory: None,
            recursive: true,
            file_mask: None,
            include_ignored: true,
        };
        let res = search_files(&env, &root, &args).unwrap();
        assert_eq!(res.match_count, 1);
        assert_eq!(res.file_count, 1);
        assert_eq!(res.matches[0].file, "small.txt");
    }
}
