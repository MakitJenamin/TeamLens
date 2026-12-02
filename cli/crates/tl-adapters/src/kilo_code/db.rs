//! Đọc `kilo.db` (SQLite, chế độ WAL, Kilo có thể đang ghi).
//!
//! Chỉ dùng các cột có từ migration đầu tiên của Kilo (`20260127222353_familiar_lady_ursula`)
//! để đọc được cả DB cũ lẫn mới:
//!
//! - `session(id, parent_id, directory, version, time_created, time_updated, ...)`
//! - `message(id, session_id, time_created, time_updated, data)`: `data` là JSON của message
//!   đã bỏ `id`, `sessionID`.
//! - `part(id, message_id, session_id, time_created, time_updated, data)`: `data` là JSON của
//!   part đã bỏ `id`, `messageID`, `sessionID`.
//!
//! Thời gian là mili giây Unix. Id tăng dần theo thời gian tạo (`msg_…`, `prt_…`).

use std::path::Path;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde_json::{json, Value};

/// Chờ tối đa khi DB đang bị khóa ghi.
const BUSY_TIMEOUT: Duration = Duration::from_millis(500);

/// Thống kê một session để xét đã đổi chưa.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SessionStat {
    pub id: String,
    /// Số dòng `message` + `part`.
    pub rows: u64,
    /// `time_updated` lớn nhất của session, message, part (mili giây).
    pub updated_ms: i64,
}

fn open(db: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open_with_flags(
        db,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    Ok(conn)
}

/// Mọi session trong DB, sắp theo id.
pub(crate) fn session_stats(db: &Path) -> rusqlite::Result<Vec<SessionStat>> {
    let conn = open(db)?;
    let mut stmt = conn.prepare(
        "SELECT s.id,
                (SELECT count(*) FROM message m WHERE m.session_id = s.id)
                  + (SELECT count(*) FROM part p WHERE p.session_id = s.id),
                max(s.time_updated,
                    coalesce((SELECT max(m.time_updated) FROM message m WHERE m.session_id = s.id), 0),
                    coalesce((SELECT max(p.time_updated) FROM part p WHERE p.session_id = s.id), 0))
         FROM session s
         ORDER BY s.id",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(SessionStat {
            id: row.get(0)?,
            rows: u64::try_from(row.get::<_, i64>(1)?).unwrap_or(0),
            updated_ms: row.get(2)?,
        })
    })?;
    rows.collect()
}

/// Các bản ghi của session `id`, theo thứ tự: một bản `session`, các `message` (theo thời
/// gian tạo rồi id), các `part` (theo id). `data` không phải JSON → `Value::Null` (bản ghi
/// hỏng, normalize đếm vào `parse_warnings`). Session không có trong DB → rỗng.
///
/// - `{"table": "session", "id", "parent_id", "directory", "version", "time_created"}`
/// - `{"table": "message", "id", "time_created", "data"}`
/// - `{"table": "part", "id", "message_id", "data"}`
pub(crate) fn load_session(db: &Path, id: &str) -> rusqlite::Result<Vec<Value>> {
    let conn = open(db)?;
    let session = conn
        .query_row(
            "SELECT parent_id, directory, version, time_created FROM session WHERE id = ?1",
            [id],
            |row| {
                Ok(json!({
                    "table": "session",
                    "id": id,
                    "parent_id": row.get::<_, Option<String>>(0)?,
                    "directory": row.get::<_, String>(1)?,
                    "version": row.get::<_, String>(2)?,
                    "time_created": row.get::<_, i64>(3)?,
                }))
            },
        )
        .optional()?;
    let Some(session) = session else {
        return Ok(Vec::new());
    };
    let mut out = vec![session];

    let mut stmt = conn.prepare(
        "SELECT id, time_created, data FROM message WHERE session_id = ?1
         ORDER BY time_created, id",
    )?;
    let messages = stmt.query_map([id], |row| {
        let (message_id, created, data): (String, i64, String) =
            (row.get(0)?, row.get(1)?, row.get(2)?);
        Ok(parsed(&data).map_or(Value::Null, |data| {
            json!({ "table": "message", "id": message_id, "time_created": created, "data": data })
        }))
    })?;
    out.extend(messages.collect::<rusqlite::Result<Vec<_>>>()?);

    let mut stmt =
        conn.prepare("SELECT id, message_id, data FROM part WHERE session_id = ?1 ORDER BY id")?;
    let parts = stmt.query_map([id], |row| {
        let (part_id, message_id, data): (String, String, String) =
            (row.get(0)?, row.get(1)?, row.get(2)?);
        Ok(parsed(&data).map_or(Value::Null, |data| {
            json!({ "table": "part", "id": part_id, "message_id": message_id, "data": data })
        }))
    })?;
    out.extend(parts.collect::<rusqlite::Result<Vec<_>>>()?);
    Ok(out)
}

/// JSON object trong cột `data`; không parse được hoặc không phải object → `None`.
fn parsed(data: &str) -> Option<Value> {
    serde_json::from_str::<Value>(data)
        .ok()
        .filter(Value::is_object)
}
