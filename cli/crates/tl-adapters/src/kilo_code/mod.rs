//! Adapter Kilo Code (extension VS Code/JetBrains từ bản 7, CLI `kilo`).
//!
//! Kilo Code bản 7 dựng trên opencode: extension, plugin JetBrains và CLI cùng chạy một
//! backend `kilo` và cùng ghi một SQLite `kilo.db` trong thư mục dữ liệu
//! `%XDG_DATA_HOME%\kilo` (không đặt thì `%USERPROFILE%\.local\share\kilo`, kể cả trên
//! Windows). Nguồn: `packages/core/src/global.ts`, `database/database.ts`,
//! `session/sql.ts` của Kilo-Org/kilocode (chi tiết ở `docs/FLOW.md`).
//!
//! - Mỗi session của Kilo là một [`SourceFile`] với **đường dẫn ảo** `<kilo.db>\<id
//!   session>` ([`KiloCodeAdapter::session_id`]); `source_id = kilo_code:<id>`.
//! - DB bị sửa tại chỗ chứ không chỉ ghi thêm, nên `size` của file ảo là **số dòng**
//!   `message` + `part` của session, `modified` là `time_updated` lớn nhất trong ba bảng.
//!   Revert xóa dòng → `size` giảm → pipeline quên tiến độ và gửi lại từ đầu; part được
//!   ghi đè (text dài thêm, tool chạy xong) → `modified` đổi → đọc lại.
//! - [`Adapter::read_incremental`] luôn đọc cả session (pipeline đọc lại từ đầu mỗi lần,
//!   xem `teamlens::sync::incremental`); offset trả về bằng `size`.
//! - Không có `watch_dirs`: daemon chỉ nghe file `.jsonl`, nên session Kilo được thấy ở
//!   vòng quét định kỳ.
//! - Extension bản 5 trở về trước lưu `tasks\<id>\api_conversation_history.json` trong
//!   `globalStorage` của VS Code: không đọc. Bản 7 tự chuyển các task đó vào `kilo.db`, đọc
//!   cả hai sẽ gửi trùng.
//! - DB có thể đang mở (WAL): chỉ mở read-only, không tạo, không sửa ([`db`]).
//! - Định dạng message/part và cách chuẩn hóa ở [`normalize`].

mod db;
mod normalize;

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use crate::{Adapter, AgentKind, NormalizedSession, Offset, ParseError, RawEvent, SourceFile};

/// Tên file DB trong thư mục dữ liệu của Kilo.
pub const DB_FILE: &str = "kilo.db";

/// Adapter đọc session của Kilo Code từ `kilo.db`.
#[derive(Debug, Clone)]
pub struct KiloCodeAdapter {
    /// Thư mục dữ liệu của Kilo (chứa [`DB_FILE`]).
    data_dir: PathBuf,
}

impl KiloCodeAdapter {
    /// Adapter đọc từ thư mục dữ liệu `data_dir` (chứa `kilo.db`); dùng cho test.
    pub fn new(data_dir: impl Into<PathBuf>) -> Self {
        Self {
            data_dir: data_dir.into(),
        }
    }

    /// Adapter với thư mục mặc định của Kilo: `%XDG_DATA_HOME%\kilo`, không đặt thì
    /// `%USERPROFILE%\.local\share\kilo` (hoặc `$HOME/.local/share/kilo`). `None` khi không
    /// xác định được home.
    pub fn from_env() -> Option<Self> {
        let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty());
        let data = match var("XDG_DATA_HOME") {
            Some(dir) => PathBuf::from(dir),
            None => PathBuf::from(var("USERPROFILE").or_else(|| var("HOME"))?)
                .join(".local")
                .join("share"),
        };
        Some(Self::new(data.join("kilo")))
    }

    fn db_path(&self) -> PathBuf {
        self.data_dir.join(DB_FILE)
    }

    /// Id session từ đường dẫn ảo `<...>\kilo.db\<id>`; `None` nếu đường dẫn không có
    /// dạng đó.
    pub fn session_id(path: &Path) -> Option<&str> {
        let parent = path.parent()?;
        if parent.file_name()? != DB_FILE {
            return None;
        }
        path.file_name()?.to_str().filter(|id| !id.is_empty())
    }
}

impl Adapter for KiloCodeAdapter {
    fn id(&self) -> AgentKind {
        AgentKind::KiloCode
    }

    /// Mỗi session trong `kilo.db` một file ảo, sắp theo id. Không có DB hoặc DB không đọc
    /// được (đang ghi dở, khác định dạng) thì không có gì.
    fn discover(&self) -> Vec<SourceFile> {
        let db = self.db_path();
        if !db.is_file() {
            return Vec::new();
        }
        let Ok(stats) = db::session_stats(&db) else {
            return Vec::new();
        };
        stats
            .into_iter()
            .map(|s| SourceFile {
                agent: AgentKind::KiloCode,
                path: db.join(&s.id),
                size: s.rows,
                modified: u64::try_from(s.updated_ms)
                    .ok()
                    .map(|ms| SystemTime::UNIX_EPOCH + Duration::from_millis(ms)),
            })
            .collect()
    }

    fn read_incremental(
        &self,
        f: &SourceFile,
        _from: Offset,
    ) -> Result<(Vec<RawEvent>, Offset), ParseError> {
        let unsupported = |reason: String| ParseError::UnsupportedFormat {
            path: f.path.clone(),
            reason,
        };
        let id = Self::session_id(&f.path)
            .ok_or_else(|| unsupported("không phải đường dẫn session của kilo.db".into()))?;
        let db = f.path.parent().unwrap_or(&f.path);
        let values = db::load_session(db, id).map_err(|e| unsupported(e.to_string()))?;
        let events = values
            .into_iter()
            .enumerate()
            .map(|(i, value)| RawEvent {
                offset: Offset(i as u64),
                value,
            })
            .collect();
        Ok((events, Offset(f.size)))
    }

    fn normalize(&self, file: &SourceFile, events: Vec<RawEvent>) -> Vec<NormalizedSession> {
        let Some(id) = Self::session_id(&file.path) else {
            return Vec::new();
        };
        normalize::normalize(id, &events).into_iter().collect()
    }
}

#[cfg(test)]
mod tests;
