//! Snapshot test adapter Antigravity trên transcript tổng hợp (`tests/fixtures/antigravity/`,
//! dựng tay theo đúng cấu trúc thư mục và định dạng thật, không chép log thật).
//!
//! Mỗi fixture: `discover` → đọc file → `normalize` → so JSON với snapshot, rồi dựng
//! `SessionEnvelope` như pipeline và kiểm tra với `packages/schema/session.v1.schema.json`.
//!
//! Cập nhật snapshot sau khi sửa adapter có chủ đích: `cargo insta review`, hoặc chạy
//! test với `INSTA_UPDATE=always` rồi xem lại diff trong git.

use std::path::{Path, PathBuf};

use serde_json::Value;
use tl_adapters::antigravity::AntigravityAdapter;
use tl_adapters::{Adapter, NormalizedSession, Offset};
use tl_core::paths::PathContext;
use tl_core::session::{IngestBatch, Role, SessionEnvelope, ToolStatus, TurnKind};

const IDE_ID: &str = "3f1c9a2e-5b7d-4e8f-a1b2-c3d4e5f60718";
const CLI_ID: &str = "8d2e4f60-1a3b-4c5d-9e7f-a0b1c2d3e4f5";

fn fixture_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/antigravity")
}

/// Chuẩn hóa transcript của cuộc hội thoại `id` tìm thấy trong thư mục `.gemini` `gemini`.
fn load(gemini: &Path, id: &str) -> NormalizedSession {
    let adapter = AntigravityAdapter::new(gemini);
    let file = adapter
        .discover()
        .into_iter()
        .find(|f| AntigravityAdapter::conversation_id(&f.path) == Some(id))
        .expect("discover phải thấy transcript");
    let (events, next) = adapter.read_incremental(&file, Offset(0)).unwrap();
    assert_eq!(next.0, file.size, "{id}: phải đọc hết file");
    let mut sessions = adapter.normalize(&file, events);
    assert_eq!(sessions.len(), 1, "{id}: mỗi transcript là một session");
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
fn ide_edit_error_checkpoint() {
    let s = load(&fixture_dir(), IDE_ID);
    assert_schema_valid(&s);
    assert_eq!(s.session.source_id, format!("antigravity:{IDE_ID}"));
    // Không có DB: thư mục làm việc lấy từ `Cwd` của run_command đầu tiên, không lấy từ
    // "Active Document".
    assert_eq!(s.cwd, Some(PathBuf::from(r"C:\Users\dev\work\shop")));
    assert_eq!(s.parse_warnings, 0);

    let first = &s.turns[0];
    assert_eq!(
        first.text.as_deref(),
        Some("Giỏ hàng tính sai tổng khi có mã giảm giá, sửa giúp mình")
    );
    assert!(s
        .turns
        .iter()
        .filter_map(|t| t.text.as_deref())
        .all(|t| !t.contains('<')));
    assert!(s
        .turns
        .iter()
        .filter(|t| t.role == Role::Assistant)
        .all(|t| t.model == Some(Some("Gemini 4 Neon".into()))
            && t.reasoning_effort == Some(Some("high".into()))));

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
            ("view_file", Some(ToolStatus::Ok)),
            ("run_command", Some(ToolStatus::Error)),
            ("write_to_file", Some(ToolStatus::Ok)),
            ("replace_file_content", Some(ToolStatus::Error)),
            ("replace_file_content", Some(ToolStatus::Ok)),
            ("list_dir", None),
            ("run_command", Some(ToolStatus::Ok)),
        ]
    );
    let diffs: Vec<_> = s.turns.iter().filter_map(|t| t.diff.as_ref()).collect();
    // Lần sửa thất bại (ERROR_MESSAGE) không có diff.
    assert_eq!(diffs.len(), 2);
    assert_eq!(
        diffs[0].path,
        r"C:\Users\dev\work\shop\src\discount.test.ts"
    );
    assert_eq!((diffs[0].added, diffs[0].removed), (5, 0));
    assert_eq!(diffs[1].path, r"C:\Users\dev\work\shop\src\cart.ts");
    assert_eq!((diffs[1].added, diffs[1].removed), (3, 3));
    assert_eq!(
        kinds(&s)
            .iter()
            .filter(|k| **k == TurnKind::Compaction)
            .count(),
        1
    );
    assert_eq!(
        s.turns.last().unwrap().text.as_deref(),
        Some("Test đã qua hết.")
    );
    insta::assert_json_snapshot!(s);
}

#[test]
fn cli_workspace_from_db_usage_and_broken_line() {
    // Chép fixture sang thư mục tạm rồi tạo `conversation_summaries.db` cạnh `brain`.
    let tmp = tempfile::tempdir().unwrap();
    let rel =
        format!("antigravity-cli/brain/{CLI_ID}/.system_generated/logs/transcript_full.jsonl");
    let dest = tmp.path().join(&rel);
    std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
    std::fs::copy(fixture_dir().join(&rel), &dest).unwrap();

    // Chưa có DB: không đoán thư mục làm việc (session sẽ bị coi là ngoài phạm vi).
    assert_eq!(load(tmp.path(), CLI_ID).cwd, None);

    let conn =
        rusqlite::Connection::open(tmp.path().join("antigravity-cli/conversation_summaries.db"))
            .unwrap();
    conn.execute_batch(
        "CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, \
         workspace_uris TEXT NOT NULL, app_data_dir TEXT)",
    )
    .unwrap();
    conn.execute(
        "INSERT INTO conversation_summaries VALUES (?1, 'Thanh toán', ?2, NULL)",
        [CLI_ID, r#"["file:///C:/Users/dev/work/shop"]"#],
    )
    .unwrap();
    drop(conn);

    let s = load(tmp.path(), CLI_ID);
    assert_schema_valid(&s);
    assert_eq!(s.cwd, Some(PathBuf::from(r"C:\Users\dev\work\shop")));
    assert_eq!(
        s.turns[0].text.as_deref(),
        Some("Tìm chỗ gọi API thanh toán")
    );
    // Dòng bị cắt giữa chừng.
    assert_eq!(s.parse_warnings, 1);
    assert!(s
        .turns
        .iter()
        .filter(|t| t.role == Role::Assistant)
        .all(|t| t.model == Some(Some("Gemini 4 Flash".into()))
            && t.reasoning_effort == Some(Some("low".into()))));
    // Token cộng lại khớp log: `input_tokens` không gồm phần đọc từ cache.
    let (input, cached, output) = s
        .turns
        .iter()
        .filter_map(|t| t.usage.as_ref())
        .fold((0, 0, 0), |(i, c, o), u| {
            (i + u.input, c + u.cache_read.unwrap_or(0), o + u.output)
        });
    assert_eq!(input, 7504 + 9120 + 9800);
    assert_eq!(cached, 7000 + 9000);
    assert_eq!(output, 31 + 40 + 120);
    insta::assert_json_snapshot!(s);
}
