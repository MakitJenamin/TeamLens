//! Snapshot test kho V2 của Kiro CLI (`tests/fixtures/kiro/cli-v2/`, dữ liệu tổng hợp sinh bằng
//! `make_cli_v2_fixture.py`): `discover` → đọc file → `normalize` → so JSON với snapshot, rồi dựng
//! `SessionEnvelope` như pipeline và kiểm tra với `packages/schema/session.v1.schema.json`.

use std::path::{Path, PathBuf};

use serde_json::Value;
use tl_adapters::kiro::{KiroAdapter, Store};
use tl_adapters::{Adapter, AgentKind, NormalizedSession, Offset};
use tl_core::paths::PathContext;
use tl_core::session::{IngestBatch, SessionEnvelope, ToolStatus, TurnKind};

const SID: &str = "5b2c8e1a-7d4f-4a3b-9c6e-0f1a2b3c4d5e";
const CWD: &str = r"C:\Users\dev\work\shop";

fn load() -> NormalizedSession {
    let adapter =
        KiroAdapter::new(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/kiro/cli-v2"));
    let files = adapter.discover();
    assert_eq!(files.len(), 1);
    let file = &files[0];
    let r = KiroAdapter::log_ref(&file.path).unwrap();
    assert_eq!((r.store, r.session), (Store::CliV2, SID));
    let (events, next) = adapter.read_incremental(file, Offset(0)).unwrap();
    assert_eq!(next.0, file.size, "phải đọc hết file");
    let mut sessions = adapter.normalize(file, events);
    assert_eq!(sessions.len(), 1);
    sessions.remove(0)
}

fn assert_schema_valid(normalized: &NormalizedSession) {
    let ctx = PathContext::new(Some(CWD), Some(r"C:\Users\dev"));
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
fn cli_v2_edit_shell_error_compaction_cancel() {
    let s = load();
    assert_schema_valid(&s);
    assert_eq!(s.session.agent, AgentKind::Kiro);
    assert_eq!(s.session.source_id, format!("kiro:{SID}"));
    assert_eq!(s.cwd, Some(PathBuf::from(CWD)));
    // Dòng bị cắt giữa chừng và kết quả của tool không có lời gọi.
    assert_eq!(s.parse_warnings, 2);
    let tools: Vec<_> = s
        .turns
        .iter()
        .filter(|t| t.kind == TurnKind::ToolCall)
        .map(|t| {
            let tool = t.tool.as_ref().unwrap();
            (tool.name.as_str(), tool.status, t.diff.is_some())
        })
        .collect();
    assert_eq!(
        tools,
        [
            ("fs_write", Some(ToolStatus::Ok), true),
            ("shell", Some(ToolStatus::Error), false),
            ("fs_write", Some(ToolStatus::Ok), true),
        ]
    );
    let usages: Vec<_> = s.turns.iter().filter_map(|t| t.usage.as_ref()).collect();
    assert_eq!(usages.len(), 2);
    assert_eq!((usages[0].input, usages[0].output), (1400, 310));
    assert!(s.turns.iter().any(|t| t.kind == TurnKind::Compaction));
    assert_eq!(s.turns.last().unwrap().interrupted, Some(true));
    assert_eq!(
        s.session.ended_at.unwrap().to_rfc3339(),
        "2026-11-30T09:05:20.500+00:00"
    );
    insta::assert_json_snapshot!(s);
}
