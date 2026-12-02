//! Thư mục làm việc của cuộc hội thoại, đọc từ `conversation_summaries.db` của Antigravity.
//!
//! Bảng `conversation_summaries(conversation_id TEXT PRIMARY KEY, workspace_uris TEXT, ...)`,
//! `workspace_uris` là mảng JSON các URI `file:///C:/...` (bản IDE có thể mã hóa phần trăm:
//! `file:///c%3A/...`). Lấy URI `file://` đầu tiên.
//!
//! Antigravity có thể đang mở DB (chế độ WAL), nên chỉ mở read-only, không tạo, không sửa;
//! mọi lỗi đều trả `None`.

use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{Connection, OpenFlags};

/// Tên file DB trong thư mục của từng bản Antigravity.
pub(crate) const DB_FILE: &str = "conversation_summaries.db";

/// Chờ tối đa khi DB đang bị khóa ghi.
const BUSY_TIMEOUT: Duration = Duration::from_millis(500);

/// Thư mục làm việc của cuộc hội thoại `id`, từ `<app_dir>\conversation_summaries.db`.
pub(crate) fn lookup(app_dir: &Path, id: &str) -> Option<PathBuf> {
    let db = app_dir.join(DB_FILE);
    if !db.is_file() {
        return None;
    }
    let conn = Connection::open_with_flags(
        &db,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    conn.busy_timeout(BUSY_TIMEOUT).ok()?;
    let uris: String = conn
        .query_row(
            "SELECT workspace_uris FROM conversation_summaries WHERE conversation_id = ?1",
            [id],
            |row| row.get(0),
        )
        .ok()?;
    let uris: Vec<String> = serde_json::from_str(&uris).ok()?;
    uris.iter().find_map(|u| file_uri_to_path(u))
}

/// `file:///C:/a%20b` → `C:\a b`; `file:///home/x` → `/home/x`. URI khác (`file://máy/...`,
/// scheme khác) → `None`.
pub(crate) fn file_uri_to_path(uri: &str) -> Option<PathBuf> {
    let rest = uri.strip_prefix("file://")?;
    if !rest.starts_with('/') {
        return None;
    }
    let decoded = percent_decode(rest)?;
    let bytes = decoded.as_bytes();
    let is_drive = bytes.len() >= 3
        && bytes[1].is_ascii_alphabetic()
        && bytes[2] == b':'
        && bytes.get(3).is_none_or(|&b| b == b'/');
    if is_drive {
        let drive = char::from(bytes[1].to_ascii_uppercase());
        let tail = decoded[3..].replace('/', "\\");
        let tail = if tail.is_empty() {
            "\\".to_owned()
        } else {
            tail
        };
        return Some(PathBuf::from(format!("{drive}:{tail}")));
    }
    Some(PathBuf::from(decoded))
}

/// Giải mã `%XX`; chuỗi sai dạng hoặc kết quả không phải UTF-8 → `None`.
fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}
