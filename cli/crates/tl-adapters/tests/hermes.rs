//! Snapshot test adapter Hermes trên hai `state.db` dựng từ `tests/fixtures/hermes/`:
//!
//! - `0.19.0/state.sql`: dump bảng `sessions`, `messages` từ `state.db` thật của
//!   hermes-agent 0.19.0 (PyPI) chạy trên Windows với server LLM giả, đường dẫn đã thay.
//! - `main-v34/state.sql`: DDL schema v34 của mã nguồn `main`, dữ liệu dựng tay cho các tình
//!   huống bản 0.19.0 không sinh ra (ảnh, nén ngữ cảnh, session con, V4A thành công...).
//!
//! Test dựng thư mục home giả `<tmp>\state.db` (0.19.0) và profile
//! `<tmp>\profiles\work\state.db` (v34), rồi `discover` → đọc → `normalize` → so JSON với
//! snapshot và kiểm tra với `packages/schema/session.v1.schema.json`.
//!
//! Cập nhật snapshot sau khi sửa adapter có chủ đích: `cargo insta review`, hoặc chạy
//! test với `INSTA_UPDATE=always` rồi xem lại diff trong git.

use std::path::{Path, PathBuf};

use serde_json::Value;
use tl_adapters::hermes::HermesAdapter;
use tl_adapters::{Adapter, NormalizedSession, Offset};
use tl_core::paths::PathContext;
use tl_core::session::{AttachmentKind, IngestBatch, Role, SessionEnvelope, ToolStatus, TurnKind};

fn fixture(name: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/hermes")
        .join(name)
        .join("state.sql");
    std::fs::read_to_string(path).unwrap()
}

fn create_db(path: &Path, sql: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    rusqlite::Connection::open(path)
        .unwrap()
        .execute_batch(sql)
        .unwrap();
}

/// Home giả: DB 0.19.0 ở gốc, DB v34 trong profile `work`.
fn home() -> tempfile::TempDir {
    let tmp = tempfile::tempdir().unwrap();
    create_db(&tmp.path().join("state.db"), &fixture("0.19.0"));
    create_db(
        &tmp.path().join("profiles/work/state.db"),
        &fixture("main-v34"),
    );
    tmp
}

/// Mọi session của mọi DB tìm thấy trong `home`.
fn load_all(home: &Path) -> Vec<NormalizedSession> {
    let adapter = HermesAdapter::new(vec![home.to_path_buf()]);
    let files = adapter.discover();
    assert_eq!(files.len(), 2, "gốc và profile `work`");
    files
        .iter()
        .flat_map(|f| {
            let (events, _) = adapter.read_incremental(f, Offset(0)).unwrap();
            adapter.normalize(f, events)
        })
        .collect()
}

fn find<'a>(sessions: &'a [NormalizedSession], id: &str) -> &'a NormalizedSession {
    let source_id = format!("hermes:{id}");
    sessions
        .iter()
        .find(|s| s.session.source_id == source_id)
        .unwrap_or_else(|| panic!("thiếu session {id}"))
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

fn tools(s: &NormalizedSession) -> Vec<(&str, Option<ToolStatus>)> {
    s.turns
        .iter()
        .filter(|t| t.kind == TurnKind::ToolCall)
        .map(|t| {
            let tool = t.tool.as_ref().unwrap();
            (tool.name.as_str(), tool.status)
        })
        .collect()
}

/// Tổng token mọi turn (server cộng như vậy).
fn usage_total(s: &NormalizedSession) -> (u64, u64) {
    s.turns
        .iter()
        .filter_map(|t| t.usage.as_ref())
        .fold((0, 0), |(i, o), u| (i + u.input, o + u.output))
}

#[test]
fn discover_watermark_is_last_message() {
    let tmp = home();
    let adapter = HermesAdapter::new(vec![tmp.path().to_path_buf()]);
    let files = adapter.discover();
    let sizes: Vec<u64> = files.iter().map(|f| f.size).collect();
    // `size` = id message lớn nhất của từng DB.
    assert_eq!(sizes, vec![17, 17]);
    assert!(files.iter().all(|f| HermesAdapter::is_state_db(&f.path)));
    let profile = files
        .iter()
        .find(|f| f.path.ends_with("profiles/work/state.db"))
        .unwrap();
    assert_eq!(
        profile.modified,
        Some(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_796_119_200))
    );
}

#[test]
fn real_0_19_0_write_patch_terminal() {
    let tmp = home();
    let all = load_all(tmp.path());
    let s = find(&all, "20261202_183756_c3aabd");
    assert_schema_valid(s);
    assert_eq!(s.cwd, Some(PathBuf::from(r"C:\Users\dev\work\shop")));
    assert_eq!(s.parse_warnings, 0);
    assert_eq!(
        s.turns[0].text.as_deref(),
        Some("Viết hàm total cho giỏ hàng, làm tròn 2 chữ số")
    );
    assert_eq!(
        tools(s),
        vec![
            ("write_file", Some(ToolStatus::Ok)),
            ("patch", Some(ToolStatus::Ok)),
            ("terminal", Some(ToolStatus::Ok)),
        ]
    );
    let diffs: Vec<_> = s.turns.iter().filter_map(|t| t.diff.as_ref()).collect();
    assert_eq!(diffs.len(), 2);
    assert!(diffs
        .iter()
        .all(|d| d.path == r"C:\Users\dev\work\shop\cart.py"));
    assert_eq!((diffs[0].added, diffs[0].removed), (2, 0));
    assert_eq!((diffs[1].added, diffs[1].removed), (1, 1));
    assert!(s
        .turns
        .iter()
        .filter(|t| t.role == Role::Assistant)
        .all(|t| t.model == Some(Some("mock-model".into()))));
    // Tổng token của session nằm ở đúng một turn (assistant cuối).
    assert_eq!(usage_total(s), (7200, 480));
    let with_usage: Vec<_> = s.turns.iter().filter(|t| t.usage.is_some()).collect();
    assert_eq!(with_usage.len(), 1);
    assert_eq!(with_usage[0].seq, s.turns.last().unwrap().seq);
    insta::assert_json_snapshot!(s);
}

#[test]
fn real_0_19_0_terminal_error_and_rejected_v4a() {
    let tmp = home();
    let all = load_all(tmp.path());
    let s = find(&all, "20261202_184231_2cfe9a");
    assert_schema_valid(s);
    // pytest không có (exit_code khác 0); bản 0.19.0 chưa nhận `patch` dạng V4A.
    assert_eq!(
        tools(s),
        vec![
            ("terminal", Some(ToolStatus::Error)),
            ("patch", Some(ToolStatus::Error)),
        ]
    );
    // Sửa file thất bại thì không có diff.
    assert!(s.turns.iter().all(|t| t.diff.is_none()));
    let outputs: Vec<&str> = s
        .turns
        .iter()
        .filter_map(|t| t.output.as_ref().map(|o| o.text.as_str()))
        .collect();
    assert_eq!(outputs[1], "path required");

    // Session chỉ có prompt (server LLM không trả lời): vẫn là một session.
    let failed = find(&all, "20261202_184042_4295d6");
    assert_eq!(failed.turns.len(), 1);
    assert_eq!(failed.turns[0].kind, TurnKind::Prompt);
    assert_eq!(usage_total(failed), (0, 0));
    insta::assert_json_snapshot!(s);
}

#[test]
fn v34_image_v4a_compaction_child() {
    let tmp = home();
    let all = load_all(tmp.path());
    // Session Telegram không có cwd: không đọc.
    assert!(all
        .iter()
        .all(|s| s.session.source_id != "hermes:20261201_100000_0a0b0c"));

    let s = find(&all, "20261201_090000_a1b2c3");
    assert_schema_valid(s);
    assert_eq!(s.session.branch.as_deref(), Some("feat/cart"));
    assert_eq!(s.session.parent_source_id, None);
    // Tool không ghép được, tool_calls hỏng, role lạ.
    assert_eq!(s.parse_warnings, 3);
    let prompt = &s.turns[0];
    assert_eq!(
        prompt.text.as_deref(),
        Some("Ảnh chụp lỗi giỏ hàng, sửa giúp")
    );
    assert_eq!(prompt.attachments.len(), 1);
    assert_eq!(prompt.attachments[0].kind, AttachmentKind::Image);
    assert_eq!(
        tools(s),
        vec![
            ("read_file", Some(ToolStatus::Ok)),
            ("patch", Some(ToolStatus::Ok)),
            ("write_file", Some(ToolStatus::Error)),
        ]
    );
    let diffs: Vec<_> = s.turns.iter().filter_map(|t| t.diff.as_ref()).collect();
    assert_eq!(diffs.len(), 1, "write_file bị từ chối nên không có diff");
    assert_eq!(diffs[0].path, r"C:\Users\dev\work\shop\src\cart.py");
    assert_eq!((diffs[0].added, diffs[0].removed), (1, 1));
    assert_eq!(usage_total(s), (15000, 900));

    let child = find(&all, "20261201_091500_d4e5f6");
    assert_schema_valid(child);
    assert_eq!(
        child.session.parent_source_id.as_deref(),
        Some("hermes:20261201_090000_a1b2c3")
    );
    assert_eq!(child.turns[0].kind, TurnKind::Compaction);
    assert_eq!(child.turns[0].role, Role::System);
    assert_eq!(tools(child), vec![("terminal", Some(ToolStatus::Error))]);
    insta::assert_json_snapshot!("v34_parent", s);
    insta::assert_json_snapshot!("v34_child", child);
}

#[test]
fn old_db_without_cwd_column_is_unsupported() {
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("state.db");
    create_db(
        &db,
        "CREATE TABLE sessions (id TEXT PRIMARY KEY, started_at REAL);
         CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT,
           role TEXT, content TEXT, timestamp REAL);
         INSERT INTO messages (session_id, role, content, timestamp) VALUES ('s', 'user', 'x', 1.0);",
    );
    let adapter = HermesAdapter::new(vec![tmp.path().to_path_buf()]);
    let files = adapter.discover();
    assert_eq!(files.len(), 1);
    assert!(adapter.read_incremental(&files[0], Offset(0)).is_err());
}
