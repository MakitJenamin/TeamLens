//! Adapter Antigravity (app 2.0, IDE, CLI `agy`).
//!
//! - Dữ liệu ở `%USERPROFILE%\.gemini\<app>\` với `<app>` là một trong [`APP_DIRS`].
//! - Mỗi cuộc hội thoại một file `brain\<uuid>\.system_generated\logs\transcript_full.jsonl`
//!   (mỗi dòng một bước, chỉ ghi thêm, không cắt). `transcript.jsonl` cạnh nó là bản đã cắt
//!   bớt, và `logs\chunks\` là bản chép lại: đều bỏ qua.
//! - Id session chỉ nằm ở tên thư mục `<uuid>` ([`AntigravityAdapter::conversation_id`]),
//!   `source_id = antigravity:<uuid>`.
//! - Transcript không ghi thư mục làm việc (bản CLI). Thư mục lấy từ
//!   `<app>\conversation_summaries.db` ([`workspace`]), rồi DB của các `<app>` khác (từ IDE
//!   1.107, DB trong `antigravity\` là chỉ mục chung của mọi bản); không có thì lấy `Cwd` của lệnh
//!   `run_command` đầu tiên; vẫn không có thì `cwd = None` và pipeline coi session nằm
//!   ngoài phạm vi (không gửi gì).
//! - Định dạng từng bước và cách chuẩn hóa ở [`normalize`].

mod normalize;
pub(crate) mod workspace;

use std::path::{Path, PathBuf};

use crate::{
    read_jsonl, Adapter, AgentKind, NormalizedSession, Offset, ParseError, RawEvent, SourceFile,
};

/// Thư mục dữ liệu của từng bản Antigravity trong `.gemini`: app 2.0, IDE, CLI.
pub const APP_DIRS: [&str; 3] = ["antigravity", "antigravity-ide", "antigravity-cli"];

/// Tên file transcript đầy đủ.
const TRANSCRIPT_FILE: &str = "transcript_full.jsonl";

/// Adapter đọc transcript của Antigravity.
#[derive(Debug, Clone)]
pub struct AntigravityAdapter {
    /// Thư mục `.gemini` (chứa các thư mục trong [`APP_DIRS`]).
    gemini_dir: PathBuf,
}

impl AntigravityAdapter {
    /// Adapter đọc từ thư mục `gemini_dir` (thư mục `.gemini`); dùng cho test.
    pub fn new(gemini_dir: impl Into<PathBuf>) -> Self {
        Self {
            gemini_dir: gemini_dir.into(),
        }
    }

    /// Adapter với thư mục mặc định: `%USERPROFILE%\.gemini` (hoặc `$HOME/.gemini`).
    /// `None` khi không xác định được home.
    pub fn from_env() -> Option<Self> {
        let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty());
        let home = var("USERPROFILE").or_else(|| var("HOME"))?;
        Some(Self::new(PathBuf::from(home).join(".gemini")))
    }

    /// Id cuộc hội thoại từ đường dẫn
    /// `brain\<uuid>\.system_generated\logs\transcript_full.jsonl`; `None` nếu đường dẫn
    /// không có dạng đó.
    pub fn conversation_id(path: &Path) -> Option<&str> {
        let conversation = conversation_dir(path)?;
        conversation
            .file_name()?
            .to_str()
            .filter(|id| !id.is_empty())
    }

    fn transcripts(&self, app: &str, out: &mut Vec<SourceFile>) {
        let Ok(entries) = std::fs::read_dir(self.gemini_dir.join(app).join("brain")) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry
                .path()
                .join(".system_generated")
                .join("logs")
                .join(TRANSCRIPT_FILE);
            let Ok(meta) = std::fs::metadata(&path) else {
                continue;
            };
            if meta.is_file() {
                out.push(SourceFile {
                    agent: AgentKind::Antigravity,
                    path,
                    size: meta.len(),
                    modified: meta.modified().ok(),
                });
            }
        }
    }
}

/// Thư mục `<uuid>` chứa transcript, sau khi kiểm đủ các cấp
/// `brain\<uuid>\.system_generated\logs\transcript_full.jsonl`.
fn conversation_dir(path: &Path) -> Option<&Path> {
    let name = |p: &Path| p.file_name().and_then(|n| n.to_str()).map(str::to_owned);
    if name(path)? != TRANSCRIPT_FILE {
        return None;
    }
    let logs = path.parent()?;
    let system = logs.parent()?;
    let conversation = system.parent()?;
    let brain = conversation.parent()?;
    (name(logs)? == "logs" && name(system)? == ".system_generated" && name(brain)? == "brain")
        .then_some(conversation)
}

impl Adapter for AntigravityAdapter {
    fn id(&self) -> AgentKind {
        AgentKind::Antigravity
    }

    fn watch_dirs(&self) -> Vec<PathBuf> {
        APP_DIRS
            .iter()
            .map(|app| self.gemini_dir.join(app).join("brain"))
            .collect()
    }

    /// Liệt kê transcript của mọi bản Antigravity, sắp theo đường dẫn. Thư mục không có
    /// hoặc không đọc được thì bỏ qua.
    fn discover(&self) -> Vec<SourceFile> {
        let mut files = Vec::new();
        for app in APP_DIRS {
            self.transcripts(app, &mut files);
        }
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

    /// Chuẩn hóa transcript của một cuộc hội thoại (tối đa một session). Đường dẫn không
    /// có dạng transcript thì không có session.
    fn normalize(&self, file: &SourceFile, events: Vec<RawEvent>) -> Vec<NormalizedSession> {
        let Some(id) = Self::conversation_id(&file.path) else {
            return Vec::new();
        };
        // `<app>` = cha của `brain`.
        let app_dir = conversation_dir(&file.path)
            .and_then(Path::parent)
            .and_then(Path::parent);
        // DB của chính bản đó trước, rồi DB của các bản khác: từ IDE 1.107, DB trong
        // `antigravity\` là chỉ mục chung, có cả hội thoại cũ của IDE và CLI.
        let cwd = app_dir
            .and_then(|dir| {
                let gemini = dir.parent()?;
                let others = APP_DIRS.iter().map(|app| gemini.join(app));
                std::iter::once(dir.to_path_buf())
                    .chain(others.filter(|d| d != dir))
                    .find_map(|d| workspace::lookup(&d, id))
            })
            .or_else(|| normalize::first_command_cwd(&events));
        normalize::normalize(id, cwd, &events).into_iter().collect()
    }
}

#[cfg(test)]
mod tests;
