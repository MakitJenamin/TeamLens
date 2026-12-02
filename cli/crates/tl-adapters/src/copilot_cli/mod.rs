//! Adapter GitHub Copilot CLI (lệnh `copilot`, gói npm `@github/copilot`).
//!
//! - Dữ liệu ở `COPILOT_HOME` (mặc định `%USERPROFILE%\.copilot`). Mỗi session một thư mục
//!   `session-state\<uuid>\`, log là `events.jsonl` trong đó (mỗi dòng một sự kiện, chỉ ghi
//!   thêm). `workspace.yaml`, `checkpoints\`, `files\` cạnh nó bỏ qua.
//! - Id session là tên thư mục `<uuid>` (trùng `data.sessionId` của `session.start`),
//!   `source_id = copilot_cli:<uuid>`.
//! - Thư mục làm việc nằm ngay trong log (`session.start.data.context.cwd`), phiên bản ở
//!   `session.start.data.copilotVersion`. Định dạng từng sự kiện và cách chuẩn hóa ở
//!   [`normalize`].

mod normalize;

use std::path::{Path, PathBuf};

use crate::{
    read_jsonl, Adapter, AgentKind, NormalizedSession, Offset, ParseError, RawEvent, SourceFile,
};

/// Biến môi trường đổi thư mục dữ liệu của Copilot CLI.
pub const HOME_ENV: &str = "COPILOT_HOME";

/// Thư mục chứa các session.
const SESSIONS_DIR: &str = "session-state";

/// Tên file log của một session.
const EVENTS_FILE: &str = "events.jsonl";

/// Adapter đọc `events.jsonl` của Copilot CLI.
#[derive(Debug, Clone)]
pub struct CopilotCliAdapter {
    /// Thư mục dữ liệu (chứa `session-state\`).
    root: PathBuf,
}

impl CopilotCliAdapter {
    /// Adapter đọc từ thư mục `root` (thư mục chứa `session-state\`); dùng cho test.
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// Adapter với thư mục mặc định: `COPILOT_HOME` nếu có, không thì
    /// `%USERPROFILE%\.copilot` (hoặc `$HOME/.copilot`). `None` khi không xác định được home.
    pub fn from_env() -> Option<Self> {
        let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty());
        let root = match var(HOME_ENV) {
            Some(dir) => PathBuf::from(dir),
            None => PathBuf::from(var("USERPROFILE").or_else(|| var("HOME"))?).join(".copilot"),
        };
        Some(Self::new(root))
    }

    /// Id session từ đường dẫn `session-state\<uuid>\events.jsonl`; `None` nếu đường dẫn
    /// không có dạng đó.
    pub fn session_id(path: &Path) -> Option<&str> {
        fn name(p: &Path) -> Option<&str> {
            p.file_name().and_then(|n| n.to_str())
        }
        if name(path)? != EVENTS_FILE {
            return None;
        }
        let session = path.parent()?;
        (name(session.parent()?)? == SESSIONS_DIR)
            .then(|| name(session))
            .flatten()
            .filter(|id| !id.is_empty() && !id.starts_with('.'))
    }
}

impl Adapter for CopilotCliAdapter {
    fn id(&self) -> AgentKind {
        AgentKind::CopilotCli
    }

    fn watch_dirs(&self) -> Vec<PathBuf> {
        vec![self.root.join(SESSIONS_DIR)]
    }

    /// Liệt kê `events.jsonl` của mọi session, sắp theo đường dẫn. Thư mục không có hoặc
    /// không đọc được thì bỏ qua.
    fn discover(&self) -> Vec<SourceFile> {
        let Ok(entries) = std::fs::read_dir(self.root.join(SESSIONS_DIR)) else {
            return Vec::new();
        };
        let mut files: Vec<SourceFile> = entries
            .flatten()
            .filter_map(|entry| {
                let path = entry.path().join(EVENTS_FILE);
                Self::session_id(&path)?;
                let meta = std::fs::metadata(&path).ok().filter(|m| m.is_file())?;
                Some(SourceFile {
                    agent: AgentKind::CopilotCli,
                    path,
                    size: meta.len(),
                    modified: meta.modified().ok(),
                })
            })
            .collect();
        files.sort_by(|a, b| a.path.cmp(&b.path));
        files
    }

    fn read_incremental(
        &self,
        f: &SourceFile,
        from: Offset,
    ) -> Result<(Vec<RawEvent>, Offset), ParseError> {
        read_jsonl(&f.path, from)
    }

    /// Chuẩn hóa log của một session (tối đa một session).
    fn normalize(&self, file: &SourceFile, events: Vec<RawEvent>) -> Vec<NormalizedSession> {
        let Some(id) = Self::session_id(&file.path) else {
            return Vec::new();
        };
        normalize::normalize(id, &events).into_iter().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_id_tu_duong_dan() {
        let p = Path::new(r"C:\u\.copilot\session-state\b759-1\events.jsonl");
        assert_eq!(CopilotCliAdapter::session_id(p), Some("b759-1"));
        assert_eq!(
            CopilotCliAdapter::session_id(Path::new(r"C:\x\b759-1\events.jsonl")),
            None
        );
        assert_eq!(
            CopilotCliAdapter::session_id(Path::new(r"C:\x\session-state\b759-1\other.jsonl")),
            None
        );
    }

    #[test]
    fn discover_bo_qua_thu_muc_khong_co_log() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = dir.path().join(SESSIONS_DIR);
        std::fs::create_dir_all(sessions.join("a")).unwrap();
        std::fs::create_dir_all(sessions.join("b")).unwrap();
        std::fs::create_dir_all(sessions.join(".session-operation-locks")).unwrap();
        std::fs::write(sessions.join("a").join(EVENTS_FILE), "{}\n").unwrap();
        let files = CopilotCliAdapter::new(dir.path()).discover();
        assert_eq!(files.len(), 1);
        assert_eq!(CopilotCliAdapter::session_id(&files[0].path), Some("a"));
        assert_eq!(files[0].agent, AgentKind::CopilotCli);
    }
}
