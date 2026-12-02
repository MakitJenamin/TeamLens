//! Snapshot test adapter Copilot CLI trên log thật đã che (`tests/fixtures/copilot_cli/1.0.118/`,
//! sinh bằng `sanitize.py` từ hai phiên `copilot -p` chạy trong repo giả).
//!
//! Mỗi fixture: `discover` → đọc file → `normalize` → so JSON với snapshot, rồi dựng
//! `SessionEnvelope` như pipeline và kiểm tra với `packages/schema/session.v1.schema.json`.
//! Cập nhật snapshot: `cargo insta review` hoặc `INSTA_UPDATE=always`.

use std::path::{Path, PathBuf};

use serde_json::Value;
use tl_adapters::copilot_cli::CopilotCliAdapter;
use tl_adapters::{Adapter, AgentKind, NormalizedSession, Offset};
use tl_core::paths::PathContext;
use tl_core::session::{IngestBatch, SessionEnvelope, ToolStatus, TurnKind};

const EDIT_RUN_ID: &str = "b75953d0-645b-4dfd-919a-7b27f1ac92f2";
const FAILED_CMD_ID: &str = "0d4adea4-4b59-46e1-a536-c9ee556000a8";

fn load(id: &str) -> NormalizedSession {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/copilot_cli/1.0.118");
    let adapter = CopilotCliAdapter::new(root);
    let file = adapter
        .discover()
        .into_iter()
        .find(|f| CopilotCliAdapter::session_id(&f.path) == Some(id))
        .expect("discover phải thấy events.jsonl");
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

#[test]
fn edit_run_1_0_118() {
    let s = load(EDIT_RUN_ID);
    assert_schema_valid(&s);
    assert_eq!(s.session.agent, AgentKind::CopilotCli);
    assert_eq!(s.session.source_id, format!("copilot_cli:{EDIT_RUN_ID}"));
    assert_eq!(s.session.agent_version.as_deref(), Some("1.0.118"));
    assert_eq!(s.cwd, Some(PathBuf::from(r"C:\Users\dev\work\shop")));
    assert_eq!(s.parse_warnings, 0);
    assert_eq!(s.turns[0].kind, TurnKind::Prompt);
    assert_eq!(
        tools(&s),
        vec![
            ("powershell", Some(ToolStatus::Ok)),
            ("powershell", Some(ToolStatus::Ok)),
            ("apply_patch", Some(ToolStatus::Ok)),
            ("powershell", Some(ToolStatus::Ok)),
            ("powershell", Some(ToolStatus::Ok)),
        ]
    );
    // apply_patch tạo hello.py và sửa README.md: một diff ghép hai file.
    let diff = s.turns.iter().find_map(|t| t.diff.as_ref()).unwrap();
    assert_eq!(diff.path, r"C:\Users\dev\work\shop\hello.py");
    assert_eq!((diff.added, diff.removed), (2, 1));
    // Bốn lần gọi model, token cộng lại khớp `session.shutdown` (input 61199 gồm cache).
    let usages: Vec<_> = s.turns.iter().filter_map(|t| t.usage.as_ref()).collect();
    assert_eq!(usages.len(), 4);
    let total: u64 = usages
        .iter()
        .map(|u| u.input + u.cache_read.unwrap() + u.cache_write.unwrap())
        .sum();
    assert_eq!(total, 61199);
    assert_eq!(usages.iter().map(|u| u.output).sum::<u64>(), 340);
    assert_eq!(s.turns.last().unwrap().kind, TurnKind::Reply);
    insta::assert_json_snapshot!(s);
}

#[test]
fn failed_command_1_0_118() {
    let s = load(FAILED_CMD_ID);
    assert_schema_valid(&s);
    assert_eq!(s.parse_warnings, 0);
    // Lệnh thoát mã 2 (log ghi `success: true`) vẫn là lỗi.
    assert_eq!(
        tools(&s),
        vec![
            ("apply_patch", Some(ToolStatus::Ok)),
            ("apply_patch", Some(ToolStatus::Ok)),
            ("powershell", Some(ToolStatus::Error)),
        ]
    );
    let diffs: Vec<_> = s.turns.iter().filter_map(|t| t.diff.as_ref()).collect();
    assert_eq!(diffs.len(), 2);
    assert_eq!((diffs[1].added, diffs[1].removed), (1, 1));
    insta::assert_json_snapshot!(s);
}
