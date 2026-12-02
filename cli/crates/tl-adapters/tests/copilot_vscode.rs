//! Snapshot test adapter Copilot VS Code trên chat **tổng hợp** (`tests/fixtures/copilot_vscode/`,
//! viết tay theo đúng cấu trúc thư mục và định dạng của VS Code, không chép log thật).
//!
//! Mỗi fixture: `discover` → đọc file → `normalize` → so JSON với snapshot, rồi dựng
//! `SessionEnvelope` như pipeline và kiểm tra với `packages/schema/session.v1.schema.json`.
//! Cập nhật snapshot: `cargo insta review` hoặc `INSTA_UPDATE=always`.

use std::path::{Path, PathBuf};

use serde_json::Value;
use tl_adapters::copilot_vscode::CopilotVscodeAdapter;
use tl_adapters::{Adapter, AgentKind, NormalizedSession, Offset, SourceFile};
use tl_core::paths::PathContext;
use tl_core::session::{IngestBatch, Role, SessionEnvelope, ToolStatus, TurnKind};

const AGENT_ID: &str = "7c1e2d3f-4a5b-4c6d-8e9f-a0b1c2d3e4f5";
const ASK_ID: &str = "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091";
const EMPTY_WINDOW_ID: &str = "3c4d5e6f-7081-4923-a4b5-c6d7e8f90a1b";

fn adapter() -> CopilotVscodeAdapter {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/copilot_vscode");
    CopilotVscodeAdapter::new(vec![
        root.join("Code").join("User"),
        root.join("Code - Insiders").join("User"),
    ])
}

fn stem(f: &SourceFile) -> &str {
    f.path.file_stem().and_then(|s| s.to_str()).unwrap()
}

fn load(id: &str) -> NormalizedSession {
    let adapter = adapter();
    let file = adapter
        .discover()
        .into_iter()
        .find(|f| stem(f) == id)
        .expect("discover phải thấy file chat");
    let (events, next) = adapter.read_incremental(&file, Offset(0)).unwrap();
    assert_eq!(next.0, file.size, "{id}: phải đọc hết file");
    let mut sessions = adapter.normalize(&file, events);
    assert_eq!(sessions.len(), 1);
    sessions.remove(0)
}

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

#[test]
fn discover_bo_ban_json_cu_khi_co_jsonl() {
    let files = adapter().discover();
    let names: Vec<String> = files
        .iter()
        .map(|f| f.path.file_name().unwrap().to_string_lossy().into_owned())
        .collect();
    assert_eq!(files.len(), 3, "{names:?}");
    assert!(files.iter().all(|f| f.agent == AgentKind::CopilotVscode));
    assert!(names.contains(&format!("{AGENT_ID}.jsonl")));
    assert!(!names.contains(&format!("{AGENT_ID}.json")));
}

#[test]
fn agent_log_jsonl_rounds_cancel() {
    let s = load(AGENT_ID);
    assert_schema_valid(&s);
    assert_eq!(s.session.source_id, format!("copilot_vscode:{AGENT_ID}"));
    assert_eq!(s.session.agent_version.as_deref(), Some("0.76.0"));
    assert_eq!(s.cwd, Some(PathBuf::from(r"C:\Users\dev\work\shop")));
    // Một dòng log hỏng.
    assert_eq!(s.parse_warnings, 1);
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
            ("read_file", Some(ToolStatus::Ok)),
            ("run_in_terminal", Some(ToolStatus::Error)),
            ("replace_string_in_file", Some(ToolStatus::Ok)),
            ("create_file", Some(ToolStatus::Ok)),
            ("multi_replace_string_in_file", Some(ToolStatus::Ok)),
            ("apply_patch", None),
        ]
    );
    let diffs: Vec<_> = s.turns.iter().filter_map(|t| t.diff.as_ref()).collect();
    assert_eq!(diffs.len(), 4);
    assert_eq!(diffs[0].path, r"c:\Users\dev\work\shop\src\cart.ts");
    assert_eq!((diffs[0].added, diffs[0].removed), (1, 2));
    // Sửa nhiều file có `.env`: diff và `path` là file nhạy cảm để pipeline bỏ nội dung.
    assert_eq!(diffs[2].path, r"c:\Users\dev\work\shop\.env");
    assert_eq!(diffs[3].path, r"C:\Users\dev\work\shop\src\cart.test.ts");
    // Token của cả lượt gắn vào turn assistant cuối của request đầu.
    let usage: Vec<_> = s.turns.iter().filter_map(|t| t.usage.as_ref()).collect();
    assert_eq!((usage[0].input, usage[0].output), (48210, 1320));
    // Request thứ hai bị hủy: model từ round, turn cuối bị ngắt.
    let last = s.turns.last().unwrap();
    assert_eq!(last.interrupted, Some(true));
    assert_eq!(last.model, Some(Some("gpt-6-luna".into())));
    assert!(s
        .turns
        .iter()
        .filter(|t| t.role == Role::Assistant)
        .take(3)
        .all(|t| t.model == Some(Some("claude-sonnet-5".into()))));
    insta::assert_json_snapshot!(s);
}

#[test]
fn ask_mode_json_cu() {
    let s = load(ASK_ID);
    assert_schema_valid(&s);
    assert_eq!(s.session.agent_version.as_deref(), Some("0.31.2"));
    // Request thiếu timestamp.
    assert_eq!(s.parse_warnings, 1);
    let kinds: Vec<TurnKind> = s.turns.iter().map(|t| t.kind).collect();
    assert_eq!(
        kinds,
        vec![
            TurnKind::Prompt,
            TurnKind::Reply,
            TurnKind::ToolCall,
            TurnKind::Reply
        ]
    );
    assert_eq!(
        s.turns[1].text.as_deref(),
        Some("Hàm `total` cộng giá các món rồi trừ giảm giá.")
    );
    insta::assert_json_snapshot!(s);
}

#[test]
fn cua_so_trong_khong_co_cwd() {
    let s = load(EMPTY_WINDOW_ID);
    assert_eq!(s.cwd, None);
    assert_eq!(s.turns.len(), 2);
}
