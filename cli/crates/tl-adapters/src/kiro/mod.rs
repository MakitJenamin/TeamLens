//! Adapter Kiro (Amazon): kho session chung của Kiro IDE 1.x và Kiro CLI (engine KAS).
//!
//! - Dữ liệu ở `KIRO_HOME` (mặc định `%USERPROFILE%\.kiro`). Mỗi session một thư mục
//!   `sessions\<nhóm>\<id>\`: `session.json` (metadata, ghi đè mỗi lần lưu) và
//!   `messages.jsonl` (mỗi dòng một bản ghi, chỉ ghi thêm). `<nhóm>` là 16 ký tự hex đầu của
//!   SHA-256 danh sách thư mục workspace, hoặc `_global` khi không mở thư mục nào.
//! - Việc của subagent nằm ở `sub-executions\<subExecutionId>.jsonl` trong thư mục session,
//!   đọc thành session con `kiro:<key>:<subExecutionId>` có `parent_source_id = kiro:<key>`
//!   (`<key>` xem [`source_key`]).
//!   Subagent chạy thành session riêng thì có `parentSessionId` trong `session.json`.
//!   `tool-outputs\`, `diagrams\` bỏ qua.
//! - Kiro IDE và Kiro CLI cùng ghi kho này bằng cùng một engine và **không lưu** client nào tạo
//!   session, nên mọi session là agent `kiro`, không phân biệt IDE hay CLI.
//! - `sessions\cli\` là kho V2 riêng của Kiro CLI (`<uuid>.jsonl` + `<uuid>.json`), nguồn thứ
//!   hai của adapter ([`Store::CliV2`], định dạng ở [`cli_v2`]). Kiro CLI 3.x vẫn ghi kho này khi
//!   chạy engine V2: `--no-interactive` hoặc stdin là pipe (không kèm `--trust-all-tools`),
//!   `--v2`/`chat.agentEngine = v2`, người dùng 2.0 chưa chọn engine, `--resume-id` một session
//!   V2. CLI chỉ chép session V2 sang kho KAS khi resume nó bằng engine V3 (bản gốc vẫn còn);
//!   bản chép có id `sess_<uuid>` (bản cũ: `cli_<uuid>_<hậu tố>`). Có bản chép thì bỏ bản V2 để
//!   không đọc trùng, và hai bản cùng `source_id = kiro:<uuid>` ([`source_key`]) nên session đã
//!   gửi từ kho V2 được server (upsert theo `source_id`, turn theo `seq`) thay bằng bản KAS.
//!   Ca biên: bản KAS có ít turn hơn bản V2 đã gửi thì các turn `seq` cao của bản V2 còn lại
//!   trên server; tiếp tục ở V2 sau khi đã chép thì phần mới chỉ có ở V2 nhưng bị bỏ (bản KAS
//!   được đọc). Id session V2 là `<uuid>` (tên file).
//! - Id session KAS là tên thư mục (dạng `sess_<...>`, trùng `id` trong `session.json`);
//!   `source_id = kiro:<id bỏ tiền tố sess_>` ([`source_key`]).
//! - Thư mục làm việc: `workspacePaths` của `session.json` khi có đúng một thư mục. Workspace
//!   nhiều thư mục và `_global` không có `cwd`, pipeline coi là ngoài phạm vi.
//! - Kho cũ trước Kiro IDE 1.0 (`%APPDATA%\Kiro\User\globalStorage\kiro.kiroagent\`, file
//!   `.chat` và `workspace-sessions\`) không đọc.
//!
//! Nguồn định dạng: mã extension `kiro.kiroAgent` 1.1.873 đóng gói trong Kiro IDE 1.4.154
//! (bản cài chính thức từ kiro.dev, `extensions/kiro.kiro-agent/dist/extension.js`): lớp
//! `SessionPersistence`, hàm `computeWorkspaceHash`, schema zod của `session.json` và từng
//! dòng `messages.jsonl`. Chi tiết từng bản ghi ở [`normalize`].

mod cli_v2;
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

/// Kho V2 riêng của Kiro CLI trong `sessions\`.
const CLI_BUCKET: &str = "cli";

/// Log của một session.
const MESSAGES_FILE: &str = "messages.jsonl";

/// Thư mục log subagent trong thư mục session.
const SUB_EXECUTIONS_DIR: &str = "sub-executions";

/// Metadata của một session.
const SESSION_FILE: &str = "session.json";

/// Kho chứa file log.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Store {
    /// Kho KAS chung của IDE và CLI: `sessions\<nhóm>\<id>\`.
    Kas,
    /// Kho V2 riêng của Kiro CLI: `sessions\cli\<uuid>.jsonl`.
    CliV2,
}

/// Một file log trong kho: session chính hoặc log subagent của nó.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LogRef<'a> {
    pub store: Store,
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

    /// Nhận ra `sessions\<nhóm>\<id>\messages.jsonl`,
    /// `sessions\<nhóm>\<id>\sub-executions\<sub>.jsonl` (nhóm khác `cli`) hoặc
    /// `sessions\cli\<uuid>.jsonl`; `None` với đường dẫn khác.
    pub fn log_ref(path: &Path) -> Option<LogRef<'_>> {
        fn name(p: &Path) -> Option<&str> {
            p.file_name().and_then(|n| n.to_str())
        }
        let file = name(path)?;
        let dir = path.parent()?;
        if name(dir)? == CLI_BUCKET && name(dir.parent()?)? == SESSIONS_DIR {
            let session = file.strip_suffix(".jsonl").filter(|s| valid_id(s))?;
            return Some(LogRef {
                store: Store::CliV2,
                session,
                sub: None,
            });
        }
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
        Some(LogRef {
            store: Store::Kas,
            session,
            sub,
        })
    }

    /// Id session của file log (cả log subagent); `None` nếu không phải file của kho.
    pub fn session_id(path: &Path) -> Option<&str> {
        Self::log_ref(path).map(|r| r.session)
    }
}

/// Id gốc dùng trong `source_id`: bản chép từ kho V2 sang KAS (`sess_<uuid>`, bản cũ
/// `cli_<uuid>_<hậu tố>`) và bản V2 (`<uuid>`) ra cùng `kiro:<uuid>`, để server (upsert theo
/// `source_id`) thay bản V2 bằng bản KAS thay vì giữ hai session. Session KAS thường cũng có id
/// `sess_<uuid>` nên cũng thành `kiro:<uuid>`.
pub fn source_key(id: &str) -> &str {
    if let Some(rest) = id.strip_prefix("sess_").filter(|r| !r.is_empty()) {
        return rest;
    }
    if let Some(rest) = id.strip_prefix("cli_") {
        if let Some((uuid, suffix)) = rest.split_at_checked(36) {
            if is_uuid(uuid) && suffix.starts_with('_') {
                return uuid;
            }
        }
    }
    id
}

/// Chuỗi dạng UUID `8-4-4-4-12` chữ số hex.
fn is_uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit(),
        })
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

    /// Liệt kê `messages.jsonl` và log subagent của mọi session KAS, cùng `<uuid>.jsonl` của
    /// kho V2 chưa được chép sang KAS; sắp theo đường dẫn. Thư mục không có hoặc không đọc được
    /// thì bỏ qua.
    fn discover(&self) -> Vec<SourceFile> {
        let Ok(buckets) = std::fs::read_dir(self.root.join(SESSIONS_DIR)) else {
            return Vec::new();
        };
        let mut files = Vec::new();
        for bucket in buckets.flatten() {
            if bucket.file_name() == CLI_BUCKET {
                continue;
            }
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
        let kas: Vec<String> = files
            .iter()
            .filter_map(|f| Self::log_ref(&f.path))
            .map(|r| source_key(r.session).to_ascii_lowercase())
            .collect();
        let imported = |uuid: &str| kas.contains(&uuid.to_ascii_lowercase());
        if let Ok(entries) = std::fs::read_dir(self.root.join(SESSIONS_DIR).join(CLI_BUCKET)) {
            files.extend(
                entries
                    .flatten()
                    .filter_map(|e| source_file(e.path()))
                    .filter(|f| Self::session_id(&f.path).is_some_and(|id| !imported(id))),
            );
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

    /// Chuẩn hóa một file log (tối đa một session). `session.json` (kho V2: `<uuid>.json`) thiếu hoặc hỏng thì vẫn
    /// đọc log, chỉ mất `cwd`/model mặc định và cộng một cảnh báo.
    fn normalize(&self, file: &SourceFile, events: Vec<RawEvent>) -> Vec<NormalizedSession> {
        let Some(log) = Self::log_ref(&file.path) else {
            return Vec::new();
        };
        let read_meta = |p: PathBuf| {
            std::fs::read(p)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
                .filter(Value::is_object)
        };
        let session = match log.store {
            Store::CliV2 => {
                let meta = read_meta(file.path.with_extension("json"));
                cli_v2::normalize(log.session, meta.as_ref(), &events)
            }
            Store::Kas => {
                let session_dir = match log.sub {
                    Some(_) => file.path.parent().and_then(Path::parent),
                    None => file.path.parent(),
                };
                let meta = session_dir
                    .map(|d| d.join(SESSION_FILE))
                    .and_then(read_meta);
                normalize::normalize(log.session, log.sub, meta.as_ref(), &events)
            }
        };
        session.into_iter().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kas<'a>(session: &'a str, sub: Option<&'a str>) -> LogRef<'a> {
        LogRef {
            store: Store::Kas,
            session,
            sub,
        }
    }

    #[test]
    fn nhan_ra_file_log_tu_duong_dan() {
        let p = Path::new(r"C:\u\.kiro\sessions\0123456789abcdef\sess_a-1\messages.jsonl");
        assert_eq!(KiroAdapter::log_ref(p), Some(kas("sess_a-1", None)));
        let p = Path::new(r"C:\u\.kiro\sessions\_global\sess_b\sub-executions\x1.jsonl");
        assert_eq!(KiroAdapter::log_ref(p), Some(kas("sess_b", Some("x1"))));
        let p = Path::new(r"C:\u\.kiro\sessions\cli\0d4a-1.jsonl");
        assert_eq!(
            KiroAdapter::log_ref(p),
            Some(LogRef {
                store: Store::CliV2,
                session: "0d4a-1",
                sub: None
            })
        );
        let bad = [
            r"C:\u\.kiro\sessions\cli\sess_c\messages.jsonl",
            r"C:\u\.kiro\sessions\cli\0d4a.json",
            r"C:\u\.kiro\other\cli\0d4a.jsonl",
            r"C:\u\.kiro\sessions\0123\sess_d\tool-outputs\x.jsonl",
            r"C:\u\.kiro\other\0123\sess_d\messages.jsonl",
            r"C:\u\.kiro\sessions\0123\sess d\messages.jsonl",
        ];
        for p in bad {
            assert_eq!(KiroAdapter::log_ref(Path::new(p)), None, "{p}");
        }
    }

    #[test]
    fn discover_doc_kho_v2_tru_session_da_chep_sang_kas() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = dir.path().join(SESSIONS_DIR);
        let ws = sessions.join("0123456789abcdef");
        std::fs::create_dir_all(ws.join("sess_a").join(SUB_EXECUTIONS_DIR)).unwrap();
        std::fs::create_dir_all(ws.join("sess_b")).unwrap();
        std::fs::write(ws.join("sess_a").join(MESSAGES_FILE), "{}\n").unwrap();
        let sub = ws.join("sess_a").join(SUB_EXECUTIONS_DIR).join("e1.jsonl");
        std::fs::write(sub, "{}\n").unwrap();
        // Bản chép sang KAS của hai session V2: dạng mới `sess_<uuid>` và dạng cũ.
        for copy in [
            "sess_AAAAAAAA-0000-4000-8000-000000000001",
            "cli_bbbbbbbb-0000-4000-8000-000000000002_x9",
        ] {
            std::fs::create_dir_all(ws.join(copy)).unwrap();
            std::fs::write(ws.join(copy).join(MESSAGES_FILE), "{}\n").unwrap();
        }
        let cli = sessions.join(CLI_BUCKET);
        std::fs::create_dir_all(cli.join("x")).unwrap();
        std::fs::write(cli.join("x").join(MESSAGES_FILE), "").unwrap();
        for id in [
            "aaaaaaaa-0000-4000-8000-000000000001",
            "bbbbbbbb-0000-4000-8000-000000000002",
            "cccc-3",
        ] {
            std::fs::write(cli.join(format!("{id}.jsonl")), "{}\n").unwrap();
            std::fs::write(cli.join(format!("{id}.json")), "{}").unwrap();
        }
        let files = KiroAdapter::new(dir.path()).discover();
        let refs: Vec<_> = files
            .iter()
            .map(|f| KiroAdapter::log_ref(&f.path).unwrap())
            .collect();
        assert_eq!(
            refs,
            [
                kas("cli_bbbbbbbb-0000-4000-8000-000000000002_x9", None),
                kas("sess_AAAAAAAA-0000-4000-8000-000000000001", None),
                kas("sess_a", None),
                kas("sess_a", Some("e1")),
                LogRef {
                    store: Store::CliV2,
                    session: "cccc-3",
                    sub: None
                },
            ]
        );
        assert!(files.iter().all(|f| f.agent == AgentKind::Kiro));
    }

    #[test]
    fn source_key_bo_tien_to_ban_chep_kas() {
        let uuid = "0d4adea4-4b59-46e1-a536-c9ee556000a8";
        assert_eq!(source_key(&format!("sess_{uuid}")), uuid);
        assert_eq!(source_key(&format!("cli_{uuid}_k2")), uuid);
        assert_eq!(source_key(uuid), uuid);
        assert_eq!(source_key("cli_abc_x"), "cli_abc_x");
        assert_eq!(source_key("sess_"), "sess_");
        assert_eq!(source_key("sess_global01"), "global01");
    }
}
