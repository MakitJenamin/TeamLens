use std::path::Path;

use rusqlite::Connection;
use serde_json::json;

use super::*;

const SCHEMA: &str = include_str!("../../tests/fixtures/kilo_code/schema.sql");

fn events(values: Vec<serde_json::Value>) -> Vec<RawEvent> {
    values
        .into_iter()
        .enumerate()
        .map(|(i, value)| RawEvent {
            offset: Offset(i as u64),
            value,
        })
        .collect()
}

fn session_row(directory: &str) -> serde_json::Value {
    json!({ "table": "session", "id": "ses_a", "parent_id": null, "directory": directory,
            "version": "7.8.36", "time_created": 1_796_083_200_000_i64 })
}

#[test]
fn session_id_only_from_virtual_path() {
    let p = Path::new(r"C:\Users\dev\.local\share\kilo\kilo.db\ses_abc");
    assert_eq!(KiloCodeAdapter::session_id(p), Some("ses_abc"));
    assert_eq!(
        KiloCodeAdapter::session_id(Path::new(r"C:\x\other.db\ses_abc")),
        None
    );
    assert_eq!(
        KiloCodeAdapter::session_id(Path::new(r"C:\x\kilo.db")),
        None
    );
}

#[test]
fn windows_storage_path_and_empty_directory() {
    let s = normalize::normalize(
        "ses_a",
        &events(vec![
            session_row("C:/Users/dev/work/shop"),
            json!({ "table": "message", "id": "msg_1", "time_created": 1_796_083_200_000_i64,
                    "data": { "role": "user", "time": { "created": 1_796_083_200_000_i64 } } }),
            json!({ "table": "part", "id": "prt_1", "message_id": "msg_1",
                    "data": { "type": "text", "text": "xin chào" } }),
        ]),
    )
    .unwrap();
    assert_eq!(s.cwd.as_deref(), Some(Path::new(r"C:\Users\dev\work\shop")));

    // Không có `directory` lẫn message assistant: cwd trống, pipeline coi là ngoài phạm vi.
    let s = normalize::normalize(
        "ses_a",
        &events(vec![
            session_row(""),
            json!({ "table": "message", "id": "msg_1", "time_created": 1_796_083_200_000_i64,
                    "data": { "role": "user" } }),
            json!({ "table": "part", "id": "prt_1", "message_id": "msg_1",
                    "data": { "type": "text", "text": "xin chào" } }),
        ]),
    )
    .unwrap();
    assert_eq!(s.cwd, None);
    assert_eq!(s.turns[0].ts.timestamp_millis(), 1_796_083_200_000);
}

#[test]
fn no_session_row_or_no_turns_is_none() {
    assert!(normalize::normalize("ses_a", &events(vec![])).is_none());
    assert!(normalize::normalize("ses_a", &events(vec![session_row("C:/x")])).is_none());
    // Bản ghi hỏng (`Null`) không làm crash.
    assert!(normalize::normalize(
        "ses_a",
        &events(vec![serde_json::Value::Null, session_row("C:/x")])
    )
    .is_none());
}

#[test]
fn large_edit_without_patch_has_no_diff() {
    let s = normalize::normalize(
        "ses_a",
        &events(vec![
            session_row("C:/x"),
            json!({ "table": "message", "id": "msg_1", "time_created": 1_796_083_200_000_i64,
                    "data": { "role": "assistant", "modelID": "gpt-5", "tokens": { "input": 0, "output": 0, "reasoning": 0, "cache": { "read": 0, "write": 0 } } } }),
            json!({ "table": "part", "id": "prt_1", "message_id": "msg_1",
                    "data": { "type": "tool", "tool": "write", "state": {
                        "status": "completed", "input": { "filePath": "C:\\x\\big.json", "content": "..." },
                        "output": "", "metadata": { "filediff": { "file": "C:\\x\\big.json", "patch": "", "additions": 0, "deletions": 0 } },
                        "time": { "start": 1_796_083_201_000_i64, "end": 1_796_083_202_000_i64 } } } }),
        ]),
    )
    .unwrap();
    assert_eq!(s.turns.len(), 2);
    assert!(s.turns[0].diff.is_none());
    // Toàn số 0: không gắn usage.
    assert!(s.turns[0].usage.is_none());
}

/// DB thật: xóa dòng (revert) làm `size` giảm; sửa part làm `modified` tăng.
#[test]
fn discover_tracks_revert_and_updates() {
    let tmp = tempfile::tempdir().unwrap();
    let conn = Connection::open(tmp.path().join(DB_FILE)).unwrap();
    conn.execute_batch(SCHEMA).unwrap();
    conn.execute_batch(
        "INSERT INTO session (id, project_id, slug, directory, title, version, time_created, time_updated)
           VALUES ('ses_a', 'prj', 's', 'C:/x', 't', '7.8.36', 1000, 1000);
         INSERT INTO message VALUES ('msg_1', 'ses_a', 1000, 1000, '{\"role\":\"user\"}');
         INSERT INTO message VALUES ('msg_2', 'ses_a', 2000, 2000, '{\"role\":\"assistant\"}');
         INSERT INTO part VALUES ('prt_1', 'msg_1', 'ses_a', 1000, 1000, '{\"type\":\"text\",\"text\":\"a\"}');
         INSERT INTO part VALUES ('prt_2', 'msg_2', 'ses_a', 2000, 2500, '{\"type\":\"text\",\"text\":\"b\"}');",
    )
    .unwrap();
    let adapter = KiloCodeAdapter::new(tmp.path());
    let before = adapter.discover();
    assert_eq!(before.len(), 1);
    assert_eq!(before[0].size, 4);

    conn.execute("UPDATE part SET time_updated = 9000 WHERE id = 'prt_2'", [])
        .unwrap();
    let updated = adapter.discover();
    assert_eq!(updated[0].size, 4);
    assert!(updated[0].modified > before[0].modified);

    conn.execute_batch(
        "DELETE FROM part WHERE id = 'prt_2'; DELETE FROM message WHERE id = 'msg_2';",
    )
    .unwrap();
    assert_eq!(adapter.discover()[0].size, 2);
}
