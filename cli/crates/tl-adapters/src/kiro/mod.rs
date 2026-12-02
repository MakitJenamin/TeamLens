//! Adapter Kiro (Amazon): kho session chung của Kiro IDE 1.x và Kiro CLI (engine KAS).
//!
//! - Dữ liệu ở `KIRO_HOME` (mặc định `%USERPROFILE%\.kiro`). Mỗi session một thư mục
//!   `sessions\<nhóm>\<id>\`: `session.json` (metadata, ghi đè mỗi lần lưu) và
//!   `messages.jsonl` (mỗi dòng một bản ghi, chỉ ghi thêm). `<nhóm>` là 16 ký tự hex đầu của
//!   SHA-256 danh sách thư mục workspace, hoặc `_global` khi không mở thư mục nào.
//! - Việc của subagent nằm ở `sub-executions\<subExecutionId>.jsonl` trong thư mục session,
//!   đọc thành session con `kiro:<id>:<subExecutionId>` có `parent_source_id = kiro:<id>`.
//!   Subagent chạy thành session riêng thì có `parentSessionId` trong `session.json`.
//!   `tool-outputs\`, `diagrams\` bỏ qua.
//! - Kiro IDE và Kiro CLI cùng ghi kho này bằng cùng một engine và **không lưu** client nào tạo
//!   session, nên mọi session là agent `kiro`, không phân biệt IDE hay CLI.
//! - `sessions\cli\` là kho V2 riêng của Kiro CLI (`<uuid>.json` + `<uuid>.jsonl`), CLI tự
//!   chuyển sang kho này; adapter bỏ qua để không đọc trùng.
//! - Id session là tên thư mục (dạng `sess_<...>`, trùng `id` trong `session.json`),
//!   `source_id = kiro:<id>`.
//! - Thư mục làm việc: `workspacePaths` của `session.json` khi có đúng một thư mục. Workspace
//!   nhiều thư mục và `_global` không có `cwd`, pipeline coi là ngoài phạm vi.
//! - Kho cũ trước Kiro IDE 1.0 (`%APPDATA%\Kiro\User\globalStorage\kiro.kiroagent\`, file
//!   `.chat` và `workspace-sessions\`) không đọc.
//!
//! Nguồn định dạng: mã extension `kiro.kiroAgent` 1.1.873 đóng gói trong Kiro IDE 1.4.154
//! (bản cài chính thức từ kiro.dev, `extensions/kiro.kiro-agent/dist/extension.js`): lớp
//! `SessionPersistence`, hàm `computeWorkspaceHash`, schema zod của `session.json` và từng
//! dòng `messages.jsonl`. Chi tiết từng bản ghi ở [`normalize`].

mod normalize;

use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::{
    read_jsonl, Adapter, AgentKind, NormalizedSession, Offset, ParseError, RawEvent, SourceFile,
};

/// Biến môi trường đổi thư mục dữ liệu của Kiro.
pub const HOME_ENV: &str = "KIRO_HOME";

/// Thư mục chứa các session (trong thư mục dữ liệu).
const SESSIONS_DIR: &str = "sessions";

/// Kho V2 riêng của Kiro CLI trong `sessions\`, không đọc.
const CLI_BUCKET: &str = "cli";

/// Log của một session.
const MESSAGES_FILE: &str = "messages.jsonl";

/// Thư mục log subagent trong thư mục session.
const SUB_EXECUTIONS_DIR: &str = "sub-executions";

/// Metadata của một session.
const SESSION_FILE: &str = "session.json";

/// Một file log trong kho: session chính hoặc log subagent của nó.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LogRef<'a> {
    /// Id session (tên thư mục).
    pub session: &'a str,
    /// Id subagent (`sub-executions\<id>.jsonl`); `None` với `messages.jsonl`.
    pub sub: Option<&'a str>,
}

/// Adapter đọc kho session của Kiro.
#[derive(Debug, Clone)]
pub struct KiroAdapter {
    /// Thư mục dữ liệu (chứa `sessions\`).
    root: PathBuf,
}

impl KiroAdapter {
    /// Adapter đọc từ thư mục `root` (thư mục chứa `sessions\`); dùng cho test.
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// Adapter với thư mục mặc định: `KIRO_HOME` nếu có, không thì `%USERPROFILE%\.kiro`
    /// (hoặc `$HOME/.kiro`). `None` khi không xác định được home.
    pub fn from_env() -> Option<Self> {
        let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty());
        let root = match var(HOME_ENV) {
            Some(dir) => PathBuf::from(dir),
            None => PathBuf::from(var("USERPROFILE").or_else(|| var("HOME"))?).join(".kiro"),
        };
        Some(Self::new(root))
    }

    /// Nhận ra `sessions\<nhóm>\<id>\messages.jsonl` hoặc
    /// `sessions\<nhóm>\<id>\sub-executions\<sub>.jsonl`; `None` với đường dẫn khác hoặc nhóm `cli`.
    pub fn log_ref(path: &Path) -> Option<LogRef<'_>> {
        fn name(p: &Path) -> Option<&str> {
            p.file_name().and_then(|n| n.to_str())
        }
        let file = name(path)?;
        let (session_dir, sub) = if file == MESSAGES_FILE {
            (path.parent()?, None)
        } else {
            let sub = file.strip_suffix(".jsonl").filter(|s| valid_id(s))?;
            let dir = path.parent()?;
            if name(dir)? != SUB_EXECUTIONS_DIR {
                return None;
            }
            (dir.parent()?, Some(sub))
        };
        let bucket = session_dir.parent()?;
        if name(bucket.parent()?)? != SESSIONS_DIR || name(bucket)? == CLI_BUCKET {
            return None;
        }
        let session = name(session_dir).filter(|id| valid_id(id))?;
        Some(LogRef { session, sub })
    }

    /// Id session của file log (cả log subagent); `None` nếu không phải file của kho.
    pub fn session_id(path: &Path) -> Option<&str> {
        Self::log_ref(path).map(|r| r.session)
    }
}

/// Id hợp lệ theo Kiro (`isValidSessionId`): chữ, số, `_`, `-`, tối đa 128 ký tự.
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn source_file(path: PathBuf) -> Option<SourceFile> {
    KiroAdapter::log_ref(&path)?;
    let meta = std::fs::metadata(&path).ok().filter(|m| m.is_file())?;
    Some(SourceFile {
        agent: AgentKind::Kiro,
        size: meta.len(),
        modified: meta.modified().ok(),
        path,
    })
}

impl Adapter for KiroAdapter {
    fn id(&self) -> AgentKind {
        AgentKind::Kiro
    }

    fn watch_dirs(&self) -> Vec<PathBuf> {
        vec![self.root.join(SESSIONS_DIR)]
    }

    /// Liệt kê `messages.jsonl` và log subagent của mọi session, sắp theo đường dẫn. Thư mục
    /// không có hoặc không đọc được thì bỏ qua.
    fn discover(&self) -> Vec<SourceFile> {
        let Ok(buckets) = std::fs::read_dir(self.root.join(SESSIONS_DIR)) else {
            return Vec::new();
        };
        let mut files = Vec::new();
        for bucket in buckets.flatten() {
            let Ok(sessions) = std::fs::read_dir(bucket.path()) else {
                continue;
            };
            for session in sessions.flatten() {
                let dir = session.path();
                files.extend(source_file(dir.join(MESSAGES_FILE)));
                let Ok(subs) = std::fs::read_dir(dir.join(SUB_EXECUTIONS_DIR)) else {
                    continue;
                };
                files.extend(subs.flatten().filter_map(|e| source_file(e.path())));
            }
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

    /// Chuẩn hóa một file log (tối đa một session). `session.json` thiếu hoặc hỏng thì vẫn
    /// đọc log, chỉ mất `cwd`/model mặc định và cộng một cảnh báo.
    fn normalize(&self, file: &SourceFile, events: Vec<RawEvent>) -> Vec<NormalizedSession> {
        let Some(log) = Self::log_ref(&file.path) else {
            return Vec::new();
        };
        let session_dir = match log.sub {
            Some(_) => file.path.parent().and_then(Path::parent),
            None => file.path.parent(),
        };
        let meta = session_dir
            .map(|dir| dir.join(SESSION_FILE))
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .filter(Value::is_object);
        normalize::normalize(log.session, log.sub, meta.as_ref(), &events)
            .into_iter()
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nhan_ra_file_log_tu_duong_dan() {
        let p = Path::new(r"C:\u\.kiro\sessions\0123456789abcdef\sess_a-1\messages.jsonl");
        assert_eq!(
            KiroAdapter::log_ref(p),
            Some(LogRef {
                session: "sess_a-1",
                sub: None
            })
        );
        let p = Path::new(r"C:\u\.kiro\sessions\_global\sess_b\sub-executions\x1.jsonl");
        assert_eq!(
            KiroAdapter::log_ref(p),
            Some(LogRef {
                session: "sess_b",
                sub: Some("x1")
            })
        );
        let bad = [
            r"C:\u\.kiro\sessions\cli\sess_c\messages.jsonl",
            r"C:\u\.kiro\sessions\cli\0d4a.jsonl",
            r"C:\u\.kiro\sessions\0123\sess_d\tool-outputs\x.jsonl",
            r"C:\u\.kiro\other\0123\sess_d\messages.jsonl",
            r"C:\u\.kiro\sessions\0123\sess d\messages.jsonl",
        ];
        for p in bad {
            assert_eq!(KiroAdapter::log_ref(Path::new(p)), None, "{p}");
        }
    }

    #[test]
    fn discover_bo_qua_kho_cli_va_thu_muc_khong_co_log() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = dir.path().join(SESSIONS_DIR);
        let ws = sessions.join("0123456789abcdef");
        std::fs::create_dir_all(ws.join("sess_a").join(SUB_EXECUTIONS_DIR)).unwrap();
        std::fs::create_dir_all(ws.join("sess_b")).unwrap();
        std::fs::write(ws.join("sess_a").join(MESSAGES_FILE), "{}\n").unwrap();
        let sub = ws.join("sess_a").join(SUB_EXECUTIONS_DIR).join("e1.jsonl");
        std::fs::write(sub, "{}\n").unwrap();
        std::fs::create_dir_all(sessions.join(CLI_BUCKET).join("x")).unwrap();
        std::fs::write(sessions.join(CLI_BUCKET).join("x").join(MESSAGES_FILE), "").unwrap();
        std::fs::write(sessions.join(CLI_BUCKET).join("u1.jsonl"), "{}\n").unwrap();
        let files = KiroAdapter::new(dir.path()).discover();
        let refs: Vec<_> = files
            .iter()
            .map(|f| KiroAdapter::log_ref(&f.path).unwrap())
            .collect();
        assert_eq!(
            refs,
            [
                LogRef {
                    session: "sess_a",
                    sub: None
                },
                LogRef {
                    session: "sess_a",
                    sub: Some("e1")
                },
            ]
        );
        assert!(files.iter().all(|f| f.agent == AgentKind::Kiro));
    }
}
