//! Đọc `state.db` của Hermes (read-only, không tạo, không sửa).
//!
//! Hai bảng dùng tới (DDL ở `persistence/sqlite/_schema_ddl.py`, schema v34):
//!
//! - `sessions(id, source, model, parent_session_id, started_at, ended_at, input_tokens,
//!   output_tokens, cache_read_tokens, cache_write_tokens, cwd, git_branch, ...)`: một dòng mỗi
//!   session, token là tổng cả session.
//! - `messages(id INTEGER PRIMARY KEY AUTOINCREMENT, session_id, role, content, tool_call_id,
//!   tool_calls, tool_name, timestamp REAL, _compressed_summary, ...)`: một dòng mỗi message
//!   theo định dạng chat completions của OpenAI.
//!
//! Cột được chọn theo danh sách và lấy phần giao với cột thật của bảng (`PRAGMA table_info`),
//! vì DB của bản Hermes cũ thiếu cột mới. Thiếu cột bắt buộc ([`REQUIRED`]) thì báo
//! [`ParseError::UnsupportedFormat`]. Mỗi session thành một [`RawEvent`]
//! `{ "session": {cột: giá trị}, "messages": [{cột: giá trị}, ...] }`, message theo `id`.
//!
//! Hermes có thể đang ghi DB (chế độ WAL): mở read-only, chờ khóa tối đa [`BUSY_TIMEOUT`].

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags, Row};
use serde_json::{Map, Number, Value};

use crate::{Offset, ParseError, RawEvent};

/// Chờ tối đa khi DB đang bị khóa ghi.
const BUSY_TIMEOUT: Duration = Duration::from_millis(500);

/// Cột của `sessions` cần đọc.
const SESSION_COLUMNS: [&str; 11] = [
    "id",
    "model",
    "parent_session_id",
    "started_at",
    "ended_at",
    "input_tokens",
    "output_tokens",
    "cache_read_tokens",
    "cache_write_tokens",
    "cwd",
    "git_branch",
];

/// Cột của `messages` cần đọc (bỏ `reasoning*`: không gửi, và có thể rất lớn).
const MESSAGE_COLUMNS: [&str; 8] = [
    "id",
    "role",
    "content",
    "tool_call_id",
    "tool_calls",
    "tool_name",
    "timestamp",
    "_compressed_summary",
];

/// Cột phải có, thiếu thì không đọc được DB.
const REQUIRED: [(&str, &str); 6] = [
    ("sessions", "id"),
    ("sessions", "cwd"),
    ("messages", "id"),
    ("messages", "session_id"),
    ("messages", "role"),
    ("messages", "timestamp"),
];

fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    Ok(conn)
}

/// (`id`, thời điểm) của message mới nhất: dùng làm `size`/`modified` của [`crate::SourceFile`].
/// `None` khi DB không mở được, không có bảng `messages` hoặc chưa có message.
pub(crate) fn watermark(path: &Path) -> Option<(u64, SystemTime)> {
    let conn = open(path).ok()?;
    let (id, ts): (i64, f64) = conn
        .query_row(
            "SELECT id, timestamp FROM messages ORDER BY id DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok()?;
    let modified = UNIX_EPOCH.checked_add(Duration::try_from_secs_f64(ts).ok()?)?;
    Some((u64::try_from(id).ok()?, modified))
}

/// Mọi session có `cwd`, kèm message của nó.
pub(crate) fn read_sessions(path: &Path) -> Result<Vec<RawEvent>, ParseError> {
    let io = |e: rusqlite::Error| ParseError::Io {
        path: path.to_path_buf(),
        source: std::io::Error::other(e),
    };
    let conn = open(path).map_err(io)?;
    let session_table = table_columns(&conn, "sessions").map_err(io)?;
    let message_table = table_columns(&conn, "messages").map_err(io)?;
    for (table, col) in REQUIRED {
        let actual = if table == "sessions" {
            &session_table
        } else {
            &message_table
        };
        if !actual.iter().any(|c| c == col) {
            return Err(unsupported(path, format!("thiếu cột {table}.{col}")));
        }
    }
    let session_cols = intersect(&SESSION_COLUMNS, &session_table);
    let message_cols = intersect(&MESSAGE_COLUMNS, &message_table);

    let mut sessions_stmt = conn
        .prepare(&format!(
            "SELECT {} FROM sessions WHERE cwd IS NOT NULL AND trim(cwd) != '' ORDER BY started_at, id",
            session_cols.join(", ")
        ))
        .map_err(io)?;
    let mut messages_stmt = conn
        .prepare(&format!(
            "SELECT {} FROM messages WHERE session_id = ?1 ORDER BY id",
            message_cols.join(", ")
        ))
        .map_err(io)?;

    let sessions: Vec<Map<String, Value>> = sessions_stmt
        .query_map([], |r| Ok(row_object(r, &session_cols)))
        .map_err(io)?
        .collect::<Result<_, _>>()
        .map_err(io)?;
    let mut out = Vec::with_capacity(sessions.len());
    for session in sessions {
        let Some(id) = session.get("id").and_then(Value::as_str).map(str::to_owned) else {
            continue;
        };
        let messages: Vec<Value> = messages_stmt
            .query_map([&id], |r| Ok(Value::Object(row_object(r, &message_cols))))
            .map_err(io)?
            .collect::<Result<_, _>>()
            .map_err(io)?;
        let first = messages
            .first()
            .and_then(|m| m.get("id"))
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let mut value = Map::new();
        value.insert("session".into(), Value::Object(session));
        value.insert("messages".into(), Value::Array(messages));
        out.push(RawEvent {
            offset: Offset(first),
            value: Value::Object(value),
        });
    }
    Ok(out)
}

fn unsupported(path: &Path, reason: String) -> ParseError {
    ParseError::UnsupportedFormat {
        path: PathBuf::from(path),
        reason,
    }
}

/// Các cột trong `wanted` mà bảng có (`actual`), giữ thứ tự của `wanted`.
fn intersect(wanted: &[&'static str], actual: &[String]) -> Vec<&'static str> {
    wanted
        .iter()
        .copied()
        .filter(|c| actual.iter().any(|a| a == c))
        .collect()
}

/// Tên các cột của bảng; bảng không có thì rỗng.
fn table_columns(conn: &Connection, table: &str) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT name FROM pragma_table_info(?1)")?;
    let names = stmt.query_map([table], |r| r.get::<_, String>(0))?;
    names.collect()
}

/// Một dòng thành object JSON `{cột: giá trị}`; BLOB và số thực không hữu hạn → `null`.
fn row_object(row: &Row<'_>, columns: &[&str]) -> Map<String, Value> {
    columns
        .iter()
        .enumerate()
        .map(|(i, name)| {
            let value = match row.get_ref(i) {
                Ok(ValueRef::Integer(n)) => Value::from(n),
                Ok(ValueRef::Real(f)) => Number::from_f64(f).map_or(Value::Null, Value::Number),
                Ok(ValueRef::Text(t)) => Value::String(String::from_utf8_lossy(t).into_owned()),
                Ok(ValueRef::Null | ValueRef::Blob(_)) | Err(_) => Value::Null,
            };
            ((*name).to_owned(), value)
        })
        .collect()
}
