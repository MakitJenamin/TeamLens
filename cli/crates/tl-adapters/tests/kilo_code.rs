//! Snapshot test adapter Kilo Code trên dữ liệu tổng hợp (`tests/fixtures/kilo_code/`): máy
//! dev chưa có log thật của Kilo, nên các dòng được dựng tay theo đúng tên trường trong mã
//! nguồn Kilo-Org/kilocode (xem `docs/FLOW.md`).
//!
//! Mỗi test dựng một `kilo.db` thật trong thư mục tạm (`schema.sql` + `7.8.36/kilo.json`), rồi
//! `discover` → `read_incremental` → `normalize` → so JSON với snapshot và kiểm tra
//! `SessionEnvelope` với `packages/schema/session.v1.schema.json`.
//!
//! Cập nhật snapshot: `cargo insta review`, hoặc `INSTA_UPDATE=always` rồi xem diff trong git.

use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde_json::Value;
use tl_adapters::kilo_code::{KiloCodeAdapter, DB_FILE};
use tl_adapters::{Adapter, NormalizedSession, Offset, SourceFile};
use tl_core::paths::PathContext;
use tl_core::session::{IngestBatch, Role, SessionEnvelope, ToolStatus, TurnKind};

const PARENT: &str = "ses_3a9f1c2e7ffeKiloEditBash01";
const CHILD: &str = "ses_3a9f1d0b4ffeKiloCliChild02";

fn fixture_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/kilo_code")
}

/// Dựng `kilo.db` trong `dir` từ fixture. `data` là chuỗi thì ghi nguyên văn (dòng hỏng).
fn build_db(dir: &Path) {
    let fixtures = fixture_dir();
    let conn = Connection::open(dir.join(DB_FILE)).unwrap();
    conn.execute_batch(&std::fs::read_to_string(fixtures.join("schema.sql")).unwrap())
        .unwrap();
    let rows: Value =
        serde_json::from_str(&std::fs::read_to_string(fixtures.join("7.8.36/kilo.json")).unwrap())
            .unwrap();
    let text = |v: &Value| match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    for s in rows["sessions"].as_array().unwrap() {
        conn.execute(
            "INSERT INTO session (id, project_id, parent_id, slug, directory, title, version,
                                  time_created, time_updated)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            rusqlite::params![
                s["id"].as_str(),
                s["project_id"].as_str(),
                s["parent_id"].as_str(),
                s["slug"].as_str(),
                s["directory"].as_str(),
                s["title"].as_str(),
                s["version"].as_str(),
                s["time_created"].as_i64(),
                s["time_updated"].as_i64(),
            ],
        )
        .unwrap();
    }
    for m in rows["messages"].as_array().unwrap() {
        conn.execute(
            "INSERT INTO message VALUES (?1, ?2, ?3, ?4, ?5)",
            rusqlite::params![
                m["id"].as_str(),
                m["session_id"].as_str(),
                m["time_created"].as_i64(),
                m["time_updated"].as_i64(),
                text(&m["data"]),
            ],
        )
        .unwrap();
    }
    for p in rows["parts"].as_array().unwrap() {
        conn.execute(
            "INSERT INTO part VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            rusqlite::params![
                p["id"].as_str(),
                p["message_id"].as_str(),
                p["session_id"].as_str(),
                p["time_created"].as_i64(),
                p["time_updated"].as_i64(),
                text(&p["data"]),
            ],
        )
        .unwrap();
    }
}

fn find(adapter: &KiloCodeAdapter, id: &str) -> SourceFile {
    adapter
        .discover()
        .into_iter()
        .find(|f| KiloCodeAdapter::session_id(&f.path) == Some(id))
        .expect("discover phải thấy session")
}

fn load(dir: &Path, id: &str) -> NormalizedSession {
    let adapter = KiloCodeAdapter::new(dir);
    let file = find(&adapter, id);
    let (events, next) = adapter.read_incremental(&file, Offset(0)).unwrap();
    assert_eq!(next.0, file.size);
    let mut sessions = adapter.normalize(&file, events);
    assert_eq!(sessions.len(), 1, "{id}: mỗi session một NormalizedSession");
    sessions.remove(0)
}

/// Mô phỏng phần tối thiểu của pipeline rồi kiểm tra với JSON Schema v1.
fn assert_schema_valid(normalized: &NormalizedSession) {
    let cwd = normalized.cwd.as_ref().expect("fixture có cwd");
    let ctx = PathContext::new(cwd.to_str(), Some(r"C:\Users\dev"));
    let mut envelope = SessionEnvelope {
        session: normalized.session.clone(),
        turns: normalized.turns.clone(),
    };
    envelope.session.repo_remote = "github.com/acme/shop".into();
    envelope.session.cwd_relative = Some(String::new());
    for turn in &mut envelope.turns {
        if let Some(diff) = turn.diff.as_mut() {
            diff.path = ctx.relativize_path(&diff.path);
        }
    }
    let batch = IngestBatch::new(uuid::Uuid::nil(), vec![envelope]);
    let schema_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../packages/schema/session.v1.schema.json");
    let schema: Value =
        serde_json::from_str(&std::fs::read_to_string(schema_path).unwrap()).unwrap();
    let validator = jsonschema::options()
        .should_validate_formats(true)
        .build(&schema)
        .unwrap();
    let value = serde_json::to_value(&batch).unwrap();
    let errors: Vec<String> = validator
        .iter_errors(&value)
        .map(|e| format!("{e} tại {}", e.instance_path()))
        .collect();
    assert!(errors.is_empty(), "không hợp lệ: {errors:#?}");
}

fn kinds(s: &NormalizedSession) -> Vec<TurnKind> {
    s.turns.iter().map(|t| t.kind).collect()
}

#[test]
fn discover_lists_sessions_as_virtual_files() {
    let tmp = tempfile::tempdir().unwrap();
    build_db(tmp.path());
    let adapter = KiloCodeAdapter::new(tmp.path());
    let files = adapter.discover();
    let ids: Vec<&str> = files
        .iter()
        .filter_map(|f| KiloCodeAdapter::session_id(&f.path))
        .collect();
    assert_eq!(ids, vec![PARENT, CHILD]);
    // size = số dòng message + part; modified = time_updated lớn nhất.
    assert_eq!(files[0].size, 5 + 16);
    assert_eq!(files[1].size, 7 + 9);
    let ms = |f: &SourceFile| {
        f.modified
            .unwrap()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis()
    };
    assert_eq!(ms(&files[0]), 1_796_083_200_000 + 400_000);
    assert_eq!(ms(&files[1]), 1_796_083_200_000 + 1_300_000);
}

#[test]
fn extension_edit_patch_error_abort() {
    let tmp = tempfile::tempdir().unwrap();
    build_db(tmp.path());
    let s = load(tmp.path(), PARENT);
    assert_schema_valid(&s);
    assert_eq!(s.session.source_id, format!("kilo_code:{PARENT}"));
    assert_eq!(s.session.agent_version.as_deref(), Some("7.8.36"));
    assert_eq!(s.session.parent_source_id, None);
    assert_eq!(s.cwd, Some(PathBuf::from(r"C:\Users\dev\work\shop")));
    assert_eq!(s.parse_warnings, 0);

    // Part `synthetic` không vào prompt; ảnh chỉ đếm.
    let first = &s.turns[0];
    assert_eq!(
        first.text.as_deref(),
        Some("Giỏ hàng tính sai tổng khi có mã giảm giá, sửa giúp mình")
    );
    assert_eq!(first.attachments.len(), 1);
    assert!(s
        .turns
        .iter()
        .filter(|t| t.role == Role::Assistant)
        .all(
            |t| t.model == Some(Some("anthropic/claude-sonnet-4.5".into()))
                && t.reasoning_effort == Some(Some("high".into()))
        ));

    let tools: Vec<(&str, Option<ToolStatus>)> = s
        .turns
        .iter()
        .filter(|t| t.kind == TurnKind::ToolCall)
        .map(|t| {
            let tool = t.tool.as_ref().unwrap();
            (tool.name.as_str(), tool.status)
        })
        .collect();
    assert_eq!(
        tools,
        vec![
            ("read", Some(ToolStatus::Ok)),
            ("edit", Some(ToolStatus::Ok)),
            ("bash", Some(ToolStatus::Error)),
            ("apply_patch", Some(ToolStatus::Ok)),
            ("bash", None),
        ]
    );

    let edit = s
        .turns
        .iter()
        .find(|t| t.tool.as_ref().is_some_and(|x| x.name == "edit") && t.kind == TurnKind::ToolCall)
        .unwrap();
    let diff = edit.diff.as_ref().unwrap();
    assert_eq!(diff.path, r"C:\Users\dev\work\shop\src\cart.ts");
    assert!(diff.patch.starts_with("@@ -10,4 +10,4 @@"));
    assert_eq!((diff.added, diff.removed), (1, 1));

    let patch = s
        .turns
        .iter()
        .find(|t| {
            t.tool.as_ref().is_some_and(|x| x.name == "apply_patch") && t.kind == TurnKind::ToolCall
        })
        .unwrap()
        .diff
        .as_ref()
        .unwrap();
    assert_eq!((patch.added, patch.removed), (2, 1));
    assert!(patch
        .patch
        .contains(r"--- C:\Users\dev\work\shop\src\config.ts"));

    // Token của message gắn vào turn assistant đầu tiên của message; output gồm reasoning.
    let usage = s.turns[1].usage.as_ref().unwrap();
    assert_eq!((usage.input, usage.output), (3200, 530));
    assert_eq!(
        (usage.cache_read, usage.cache_write),
        (Some(14000), Some(900))
    );

    // Người dùng dừng: turn cuối của message bị ngắt; tool đang chạy chưa có kết quả.
    let last = s.turns.last().unwrap();
    assert_eq!(last.kind, TurnKind::ToolCall);
    assert_eq!(last.interrupted, Some(true));
    insta::assert_json_snapshot!("extension_edit_patch_error_abort", s);
}

#[test]
fn cli_subagent_compaction_and_broken_rows() {
    let tmp = tempfile::tempdir().unwrap();
    build_db(tmp.path());
    let s = load(tmp.path(), CHILD);
    assert_schema_valid(&s);
    assert_eq!(
        s.session.parent_source_id.as_deref(),
        Some(format!("kilo_code:{PARENT}").as_str())
    );
    // `directory` trống: lấy `path.cwd` của message assistant đầu tiên.
    assert_eq!(s.cwd, Some(PathBuf::from(r"C:\Users\dev\work\shop\api")));
    // Part loại lạ, part hỏng, message hỏng và part của nó.
    assert_eq!(s.parse_warnings, 4);
    assert_eq!(
        kinds(&s),
        vec![
            TurnKind::Prompt,
            TurnKind::ToolCall,
            TurnKind::ToolResult,
            TurnKind::Compaction,
            TurnKind::Prompt,
            TurnKind::Reply,
        ]
    );
    assert_eq!(s.turns[3].role, Role::System);
    insta::assert_json_snapshot!("cli_subagent_compaction_and_broken_rows", s);
}

#[test]
fn missing_db_or_unknown_session_reads_nothing() {
    let tmp = tempfile::tempdir().unwrap();
    let adapter = KiloCodeAdapter::new(tmp.path());
    assert!(adapter.discover().is_empty());

    build_db(tmp.path());
    let ghost = SourceFile {
        agent: adapter.id(),
        path: tmp.path().join(DB_FILE).join("ses_khong_co"),
        size: 0,
        modified: None,
    };
    let (events, _) = adapter.read_incremental(&ghost, Offset(0)).unwrap();
    assert!(events.is_empty());
    assert!(adapter.normalize(&ghost, events).is_empty());
}
