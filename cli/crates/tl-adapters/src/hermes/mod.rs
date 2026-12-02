//! Adapter Hermes Agent (Nous Research).
//!
//! - Hermes lưu mọi session trong một SQLite `state.db` ở thư mục home của nó: `HERMES_HOME`
//!   nếu có đặt, không thì `%LOCALAPPDATA%\hermes` (Windows) hoặc `~/.hermes`. Bản cũ trên
//!   Windows dùng `%USERPROFILE%\.hermes`, nên đọc cả hai. Mỗi profile là một home riêng ở
//!   `<home>\profiles\<tên>\state.db`.
//! - Mỗi `state.db` là một [`SourceFile`]; [`normalize`] trả mỗi session Hermes một session,
//!   `source_id = hermes:<sessions.id>`. Bảng và cột ở [`db`].
//! - `SourceFile::size` không phải số byte mà là id lớn nhất của bảng `messages` (tăng dần,
//!   không dùng lại), `modified` là `timestamp` của message mới nhất. Pipeline so hai giá trị
//!   này để biết có gì mới và session đã "ổn định" chưa; mtime của file thì không dùng được:
//!   Hermes ghi qua WAL (file chính chỉ đổi khi checkpoint) và có thể ghi DB liên tục vì việc
//!   khác (lease, gateway).
//! - Không có `watch_dirs`: daemon chỉ nghe file `.jsonl`, Hermes được nhặt ở lần quét định kỳ.
//! - Chỉ đọc đường dẫn Windows native. Hermes chạy trong WSL lưu DB trong ổ Linux
//!   (`\\wsl$\<distro>\home\<user>\.hermes`) và ghi `cwd` dạng `/home/...`, không khớp repo
//!   đã đăng ký trên Windows; đọc qua `\\wsl$` còn đánh thức máy ảo WSL ở mỗi lần quét.
//!
//! Nguồn: mã nguồn `NousResearch/hermes-agent`, commit `90f5ed2c` (2026-12-02):
//! `persistence/sqlite/_schema_ddl.py` (DDL), `persistence/sqlite/conversation/_store/messages.py`
//! (mã hóa `content`), `hermes_constants.py` (`get_hermes_home`), `tools/file_tools.py`
//! (tham số `write_file`, `patch`).

mod db;
mod normalize;

use std::path::{Path, PathBuf};

use crate::{Adapter, AgentKind, NormalizedSession, Offset, ParseError, RawEvent, SourceFile};

/// Tên file DB trong mỗi home của Hermes.
pub const DB_FILE: &str = "state.db";

/// Adapter đọc `state.db` của Hermes Agent.
#[derive(Debug, Clone)]
pub struct HermesAdapter {
    /// Các thư mục home ứng viên (có thể chưa tồn tại).
    homes: Vec<PathBuf>,
}

impl HermesAdapter {
    /// Adapter đọc từ các thư mục home `homes`; dùng cho test.
    pub fn new(homes: Vec<PathBuf>) -> Self {
        Self { homes }
    }

    /// Adapter với thư mục mặc định: `HERMES_HOME` nếu có đặt; không thì
    /// `%LOCALAPPDATA%\hermes` và `%USERPROFILE%\.hermes` (hoặc `$HOME/.hermes`).
    /// `None` khi không xác định được thư mục nào.
    pub fn from_env() -> Option<Self> {
        let var = |k: &str| {
            std::env::var_os(k)
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
        };
        if let Some(home) = var("HERMES_HOME") {
            return Some(Self::new(vec![home]));
        }
        let mut homes = Vec::new();
        if let Some(local) = var("LOCALAPPDATA") {
            homes.push(local.join("hermes"));
        }
        if let Some(user) = var("USERPROFILE").or_else(|| var("HOME")) {
            homes.push(user.join(".hermes"));
        }
        (!homes.is_empty()).then(|| Self::new(homes))
    }

    /// Đường dẫn là một `state.db` của Hermes (theo tên file).
    pub fn is_state_db(path: &Path) -> bool {
        path.file_name().is_some_and(|n| n == DB_FILE)
    }

    fn databases(&self) -> Vec<PathBuf> {
        let mut out = Vec::new();
        for home in &self.homes {
            out.push(home.join(DB_FILE));
            if let Ok(entries) = std::fs::read_dir(home.join("profiles")) {
                out.extend(entries.flatten().map(|e| e.path().join(DB_FILE)));
            }
        }
        out.retain(|p| p.is_file());
        out.sort();
        out.dedup();
        out
    }
}

impl Adapter for HermesAdapter {
    fn id(&self) -> AgentKind {
        AgentKind::Hermes
    }

    /// Liệt kê `state.db` của mọi home và profile, sắp theo đường dẫn. DB không mở được hoặc
    /// chưa có message thì bỏ qua.
    fn discover(&self) -> Vec<SourceFile> {
        self.databases()
            .into_iter()
            .filter_map(|path| {
                let (size, modified) = db::watermark(&path)?;
                Some(SourceFile {
                    agent: AgentKind::Hermes,
                    path,
                    size,
                    modified: Some(modified),
                })
            })
            .collect()
    }

    /// Đọc mọi session có thư mục làm việc (mỗi session một [`RawEvent`]); session không có
    /// `cwd` không thể thuộc repo nào nên không đọc message của nó.
    fn read_incremental(
        &self,
        f: &SourceFile,
        _from: Offset,
    ) -> Result<(Vec<RawEvent>, Offset), ParseError> {
        let events = db::read_sessions(&f.path)?;
        Ok((events, Offset(f.size)))
    }

    fn normalize(&self, _file: &SourceFile, events: Vec<RawEvent>) -> Vec<NormalizedSession> {
        events.iter().filter_map(normalize::normalize).collect()
    }
}

#[cfg(test)]
mod tests;
