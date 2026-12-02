//! Adapter GitHub Copilot Chat trong VS Code (bản Stable và Insiders).
//!
//! - Dữ liệu ở `%APPDATA%\<bản>\User\` với `<bản>` trong [`EDITIONS`]. Mỗi cuộc chat một
//!   file trong `workspaceStorage\<hash>\chatSessions\` (cửa sổ có mở thư mục) hoặc
//!   `globalStorage\emptyWindowChatSessions\` (cửa sổ trống).
//! - Hai dạng file, cùng tên `<sessionId>`: `.json` (cả cuộc chat, ghi đè mỗi lần lưu) và
//!   `.jsonl` (log biến đổi, mặc định từ khi có `chat.useLogSessionStorage`). Có cả hai thì
//!   chỉ đọc `.jsonl`. Cách dựng lại trạng thái từ `.jsonl` ở [`normalize::replay`].
//! - `source_id = copilot_vscode:<sessionId>`.
//! - Thư mục làm việc: `workingDirectory` của cuộc chat nếu có, không thì thư mục trong
//!   `workspaceStorage\<hash>\workspace.json` (`{"folder": "file:///c%3A/..."}`). Workspace
//!   nhiều thư mục (`.code-workspace`), thư mục remote và cửa sổ trống không có `cwd`, nên
//!   pipeline coi là ngoài phạm vi (không gửi gì).
//!
//! Nguồn định dạng: `microsoft/vscode` commit `9ae533a5ef3a`,
//! `src/vs/workbench/contrib/chat/common/model/{chatSessionStore,chatModel,objectMutationLog}.ts`
//! và `extensions/copilot/src/extension/intents/node/toolCallingLoop.ts`.

mod normalize;

use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::antigravity::workspace::file_uri_to_path;
use crate::{
    read_jsonl, Adapter, AgentKind, NormalizedSession, Offset, ParseError, RawEvent, SourceFile,
    MAX_LINE_BYTES,
};

/// Thư mục dữ liệu của từng bản VS Code trong `%APPDATA%`.
pub const EDITIONS: [&str; 2] = ["Code", "Code - Insiders"];

/// Thư mục chứa chat của cửa sổ có mở thư mục (trong `workspaceStorage\<hash>\`).
const WORKSPACE_SESSIONS: &str = "chatSessions";
/// Thư mục chứa chat của cửa sổ trống (trong `globalStorage\`).
const EMPTY_WINDOW_SESSIONS: &str = "emptyWindowChatSessions";

/// Adapter đọc chat Copilot của VS Code.
#[derive(Debug, Clone)]
pub struct CopilotVscodeAdapter {
    /// Các thư mục `User` của VS Code (chứa `workspaceStorage\`, `globalStorage\`).
    user_dirs: Vec<PathBuf>,
}

impl CopilotVscodeAdapter {
    /// Adapter đọc từ các thư mục `User` cho trước; dùng cho test.
    pub fn new(user_dirs: Vec<PathBuf>) -> Self {
        Self { user_dirs }
    }

    /// Adapter với thư mục mặc định: `%APPDATA%\<bản>\User` (hoặc `$HOME/.config/<bản>/User`)
    /// cho mọi bản trong [`EDITIONS`]. `None` khi không xác định được thư mục.
    pub fn from_env() -> Option<Self> {
        let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty());
        let base = match var("APPDATA") {
            Some(dir) => PathBuf::from(dir),
            None => PathBuf::from(var("HOME")?).join(".config"),
        };
        Some(Self::new(
            EDITIONS.iter().map(|e| base.join(e).join("User")).collect(),
        ))
    }

    /// `true` nếu đường dẫn là file chat của VS Code (`chatSessions\<id>.json[l]` hoặc
    /// `emptyWindowChatSessions\<id>.json[l]`).
    pub fn is_session_file(path: &Path) -> bool {
        let ext_ok = path
            .extension()
            .is_some_and(|e| e == "json" || e == "jsonl");
        let dir = path.parent().and_then(Path::file_name);
        ext_ok
            && dir.is_some_and(|d| d == WORKSPACE_SESSIONS || d == EMPTY_WINDOW_SESSIONS)
            && path.file_stem().is_some_and(|s| !s.is_empty())
    }

    fn session_dirs(&self) -> Vec<PathBuf> {
        let mut dirs = Vec::new();
        for user in &self.user_dirs {
            dirs.push(user.join("globalStorage").join(EMPTY_WINDOW_SESSIONS));
            let Ok(entries) = std::fs::read_dir(user.join("workspaceStorage")) else {
                continue;
            };
            for entry in entries.flatten() {
                dirs.push(entry.path().join(WORKSPACE_SESSIONS));
            }
        }
        dirs
    }
}

impl Adapter for CopilotVscodeAdapter {
    fn id(&self) -> AgentKind {
        AgentKind::CopilotVscode
    }

    fn watch_dirs(&self) -> Vec<PathBuf> {
        self.user_dirs
            .iter()
            .flat_map(|u| {
                [
                    u.join("workspaceStorage"),
                    u.join("globalStorage").join(EMPTY_WINDOW_SESSIONS),
                ]
            })
            .collect()
    }

    /// Liệt kê file chat của mọi bản VS Code, sắp theo đường dẫn; `<id>.json` bị bỏ khi đã
    /// có `<id>.jsonl` cùng thư mục.
    fn discover(&self) -> Vec<SourceFile> {
        let mut files = Vec::new();
        for dir in self.session_dirs() {
            let Ok(entries) = std::fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                if !Self::is_session_file(&path) {
                    continue;
                }
                if path.extension().is_some_and(|e| e == "json")
                    && path.with_extension("jsonl").is_file()
                {
                    continue;
                }
                let Ok(meta) = entry.metadata() else {
                    continue;
                };
                if meta.is_file() {
                    files.push(SourceFile {
                        agent: AgentKind::CopilotVscode,
                        path,
                        size: meta.len(),
                        modified: meta.modified().ok(),
                    });
                }
            }
        }
        files.sort_by(|a, b| a.path.cmp(&b.path));
        files
    }

    /// `.jsonl`: từng dòng như mọi adapter. `.json`: cả file là một bản ghi (VS Code ghi đè
    /// nguyên file nên luôn đọc lại từ đầu).
    fn read_incremental(
        &self,
        f: &SourceFile,
        from: Offset,
    ) -> Result<(Vec<RawEvent>, Offset), ParseError> {
        if f.path.extension().is_some_and(|e| e == "jsonl") {
            return read_jsonl(&f.path, from);
        }
        let bytes = std::fs::read(&f.path).map_err(|source| ParseError::Io {
            path: f.path.clone(),
            source,
        })?;
        let value = (bytes.len() <= MAX_LINE_BYTES)
            .then(|| serde_json::from_slice::<Value>(&bytes).ok())
            .flatten();
        let event = match value {
            Some(value) => RawEvent {
                offset: Offset(0),
                value,
            },
            None => RawEvent::unparsed(Offset(0)),
        };
        Ok((vec![event], Offset(bytes.len() as u64)))
    }

    fn normalize(&self, file: &SourceFile, events: Vec<RawEvent>) -> Vec<NormalizedSession> {
        let log = file.path.extension().is_some_and(|e| e == "jsonl");
        let (state, mut warnings) = if log {
            normalize::replay(&events)
        } else {
            match events.into_iter().next() {
                Some(e) if !e.is_unparsed() => (Some(e.value), 0),
                _ => (None, 1),
            }
        };
        let Some(state) = state else {
            return Vec::new();
        };
        let stem = file.path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        let id = state
            .get("sessionId")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(stem)
            .to_owned();
        let cwd = state
            .get("workingDirectory")
            .and_then(Value::as_str)
            .and_then(file_uri_to_path)
            .or_else(|| workspace_folder(&file.path));
        let Some(mut session) = normalize::normalize(&id, cwd, &state) else {
            return Vec::new();
        };
        warnings += session.parse_warnings;
        session.parse_warnings = warnings;
        vec![session]
    }
}

/// Thư mục mở trong cửa sổ, từ `workspaceStorage\<hash>\workspace.json` cạnh `chatSessions\`.
fn workspace_folder(session_file: &Path) -> Option<PathBuf> {
    let dir = session_file.parent()?;
    if dir.file_name()? != WORKSPACE_SESSIONS {
        return None;
    }
    let text = std::fs::read_to_string(dir.parent()?.join("workspace.json")).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    file_uri_to_path(value.get("folder")?.as_str()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nhan_ra_file_chat() {
        let ok = [
            r"C:\U\workspaceStorage\ab12\chatSessions\5f1c.jsonl",
            r"C:\U\globalStorage\emptyWindowChatSessions\5f1c.json",
        ];
        for p in ok {
            assert!(CopilotVscodeAdapter::is_session_file(Path::new(p)), "{p}");
        }
        let bad = [
            r"C:\U\workspaceStorage\ab12\chatEditingSessions\5f1c.json",
            r"C:\U\workspaceStorage\ab12\chatSessions\5f1c.txt",
        ];
        for p in bad {
            assert!(!CopilotVscodeAdapter::is_session_file(Path::new(p)), "{p}");
        }
    }

    #[test]
    fn discover_uu_tien_jsonl() {
        let dir = tempfile::tempdir().unwrap();
        let user = dir.path().join("Code").join("User");
        let ws = user
            .join("workspaceStorage")
            .join("ab12")
            .join(WORKSPACE_SESSIONS);
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::write(ws.join("s1.json"), "{}").unwrap();
        std::fs::write(ws.join("s1.jsonl"), "{}\n").unwrap();
        std::fs::write(ws.join("s2.json"), "{}").unwrap();
        let files = CopilotVscodeAdapter::new(vec![user]).discover();
        let names: Vec<_> = files
            .iter()
            .map(|f| f.path.file_name().unwrap().to_str().unwrap().to_owned())
            .collect();
        assert_eq!(names, ["s1.jsonl", "s2.json"]);
    }
}
